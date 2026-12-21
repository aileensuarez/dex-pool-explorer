using Core.Backend;
using Microsoft.Extensions.Caching.Memory;

namespace Features.TradeEvidence.Backend;

public sealed class TradeEvidenceServices : IServices
{
    public void Add(IServiceCollection services)
    {
        services.AddSingleton<PoolEvidence>();
        services.AddSingleton<OnChainSwapEvidence>();
    }
}

public sealed record TradeEvidence(DateTimeOffset FetchedAt, DateTimeOffset WindowEnd,
    EvidenceSection<PoolCandle> Candles, EvidenceSection<PoolCandle> DexPaprikaCandles, EvidenceSection<PoolSwap> Swaps);

public sealed class PoolEvidence(PoolMarketData market, TimeProvider? clock = null) : IDisposable
{
    private sealed class CachedEvidence
    {
        public SemaphoreSlim Gate { get; } = new(1);
        public TradeEvidence? Evidence { get; set; }
        public CachedSource<PoolCandle> Gecko { get; } = new();
        public CachedSource<PoolCandle> Paprika { get; } = new();
        public CachedSource<PoolSwap> Swaps { get; } = new();
    }

    private sealed class CachedSource<T>
    {
        public EvidenceSection<T>? Section { get; set; }
        public DateTimeOffset RefreshAfter { get; set; }
    }

    private readonly MemoryCache cache = new(new MemoryCacheOptions { SizeLimit = 64 });
    private readonly object cacheLock = new();
    private readonly TimeProvider time = clock ?? TimeProvider.System;

    public void Dispose() => cache.Dispose();

    public async Task<TradeEvidence> Get(PoolNetwork network, string address, string token, CancellationToken cancellation)
    {
        CachedEvidence entry;
        lock (cacheLock)
        {
            entry = cache.GetOrCreate((network.Id, address, token), item =>
            {
                item.Size = 1;
                item.SlidingExpiration = TimeSpan.FromMinutes(10);
                return new CachedEvidence();
            })!;
        }

        await entry.Gate.WaitAsync(cancellation);
        try
        {
            var now = time.GetUtcNow();
            if (entry.Evidence is { } recent && now - recent.FetchedAt < TimeSpan.FromMinutes(1)) return recent;

            const long secondsPerHour = 3600;
            var seconds = now.ToUnixTimeSeconds();
            var windowEnd = DateTimeOffset.FromUnixTimeSeconds(seconds - seconds % secondsPerHour);
            var candles = Refresh(entry.Gecko, () => market.GetGeckoHours(network, address, token, cancellation));
            var paprika = Refresh(entry.Paprika, () => market.GetPaprikaHours(network, address, token, windowEnd, cancellation));
            var swaps = Refresh(entry.Swaps, () => market.GetRecentSwaps(network, address, token, cancellation, limit: 20));

            await Task.WhenAll(candles, paprika, swaps);
            return entry.Evidence = new TradeEvidence(time.GetUtcNow(), windowEnd, await candles, await paprika, await swaps);
        }
        finally
        {
            entry.Gate.Release();
        }
    }

    private async Task<EvidenceSection<T>> Refresh<T>(CachedSource<T> source, Func<Task<EvidenceSection<T>>> read)
    {
        if (source.Section is { } recent && time.GetUtcNow() < source.RefreshAfter) return recent;

        var result = await read();
        source.RefreshAfter = result.RetryAt ?? time.GetUtcNow().AddMinutes(1);
        return source.Section = result;
    }
}
