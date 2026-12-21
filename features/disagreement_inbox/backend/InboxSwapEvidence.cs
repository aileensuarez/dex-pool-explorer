using Features.GapCollector.Backend;
using Features.TradeEvidence.Backend;
using Core.Backend;

namespace Features.DisagreementInbox.Backend;

public sealed record ArchivedSwapEvidence(DateTimeOffset CheckedAt, OnChainSwap? Swap, string? Error = null, int Attempts = 1);

public sealed class InboxSwapEvidence(OnChainSwapEvidence swaps)
{
    private static readonly TimeSpan RetryDelay = TimeSpan.FromMinutes(2);

    private static bool Due(ArchivedSwapEvidence? evidence, DateTimeOffset now) =>
        evidence is null || (evidence.Error is not null && evidence.Attempts < 3 && now - evidence.CheckedAt >= RetryDelay);

    public async Task<InboxState> AddNext(InboxState state, DateTimeOffset now, CancellationToken cancellation)
    {
        var index = Array.FindIndex(state.Events, item => Due(item.EthereumSwap, now) || Due(item.BaseSwap, now));
        if (index < 0) return state;

        var item = state.Events[index];
        // Multiple providers can flag the same snapshot. They share the two pool-level lookups.
        var matching = state.Events.Where(other => other.Trigger.CapturedAt == item.Trigger.CapturedAt).ToArray();
        var ethereum = matching.Select(other => other.EthereumSwap).FirstOrDefault(value => value is not null);
        var @base = matching.Select(other => other.BaseSwap).FirstOrDefault(value => value is not null);
        var result = await Task.WhenAll(
            Check(GapCollectorWorker.Ethereum, ethereum, item.Trigger.CapturedAt, now, cancellation),
            Check(GapCollectorWorker.Base, @base, item.Trigger.CapturedAt, now, cancellation));
        return state with { Events = state.Events.Select(other => other.Trigger.CapturedAt == item.Trigger.CapturedAt
            ? other with { EthereumSwap = result[0], BaseSwap = result[1] }
            : other).ToArray() };
    }

    private async Task<ArchivedSwapEvidence?> Check(Pool pool, ArchivedSwapEvidence? previous, DateTimeOffset capturedAt,
        DateTimeOffset now, CancellationToken cancellation)
    {
        if (!Due(previous, now)) return previous;
        var result = await swaps.GetAtOrBefore(pool, capturedAt, cancellation);
        return new(DateTimeOffset.UtcNow, result.Swap, result.Error, (previous?.Attempts ?? 0) + 1);
    }
}
