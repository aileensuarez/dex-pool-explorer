using Core.Backend;

namespace Features.GapInspection.Backend.Api;

public sealed class GapEvidenceApi(PoolMarketData evidence) : IApi
{
    private sealed record Inspection(DateTimeOffset HourStartsAt, bool HourComplete, EvidenceSection<PoolCandle> GeckoTerminal,
        EvidenceSection<PoolCandle> DexPaprika, PoolSwap? NearestSwap, string? SwapNote);

    public void Map(IEndpointRouteBuilder api)
    {
        api.MapGet("/{address}", async (string address, string? network, string? token,
            DateTimeOffset? at, HttpContext context) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            var chain = PoolNetwork.Find(network);
            var now = DateTimeOffset.UtcNow;
            if (chain is null || !chain.IsAddress(address) || token is null || !chain.IsAddress(token) ||
                at is null || at.Value < DateTimeOffset.UnixEpoch || at.Value > now.AddMinutes(2))
                return Results.BadRequest(new { error = "Choose a valid pool, token, and capture time." });

            var capture = at.Value;
            var seconds = capture.ToUnixTimeSeconds();
            var hour = DateTimeOffset.FromUnixTimeSeconds(seconds - seconds % 3600);
            var end = hour.AddHours(1);
            if (hour < now.AddDays(-7))
            {
                var old = new EvidenceSection<PoolCandle>([], "Outside the seven-day inspection window.");
                return Results.Ok(new Inspection(hour, true, old, old, null, old.Error));
            }

            var poolAddress = chain.NormalizeAddress(address);
            var asset = chain.NormalizeAddress(token);
            var cancellation = context.RequestAborted;
            var trades = evidence.GetRecentSwaps(chain, poolAddress, asset, cancellation);
            var pending = new EvidenceSection<PoolCandle>([], "The selected UTC hour is still in progress.");
            var complete = end <= now;
            var candles = complete ? await evidence.GetHour(chain, poolAddress, asset, hour, cancellation) : (pending, pending);
            var recent = await trades;
            var nearest = recent.Items.Where(swap => swap.OccurredAt >= hour && swap.OccurredAt < end)
                .MinBy(swap => Math.Abs((swap.OccurredAt - capture).TotalSeconds));
            return Results.Ok(new Inspection(hour, complete, candles.Item1, candles.Item2, nearest, nearest is null
                ? recent.Error ?? "No swap from this hour is available in GeckoTerminal’s recent trades." : null));
        });
    }
}
