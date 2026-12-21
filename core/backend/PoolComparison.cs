using Microsoft.Extensions.Caching.Memory;
using System.Collections.Concurrent;
using System.Net;
using System.Text.Json;
using static Core.Backend.ProviderJson;

namespace Core.Backend;

public sealed class PoolComparisonServices : IServices
{
    public void Add(IServiceCollection services)
    {
        services.AddHttpClient("pool-data", client =>
        {
            client.Timeout = TimeSpan.FromSeconds(7);
            client.MaxResponseContentBufferSize = 1024 * 1024;
            client.DefaultRequestHeaders.UserAgent.ParseAdd("DEX-Pool-Explorer/1.0");
        }).AddHttpMessageHandler<ProviderRequestHandler>();
        services.AddSingleton<ProviderRequestBudget>();
        services.AddTransient<ProviderRequestHandler>();
        services.AddSingleton<PoolDirectory>();
        services.AddSingleton<PoolComparison>();
        services.AddSingleton<PoolMarketData>();
    }
}

public sealed record TradeCounts(int? Buys, int? Sells);
public sealed record Reading(
    string Provider, DateTimeOffset FetchedAt,
    decimal? Price, decimal? Liquidity, decimal? Volume,
    string? Error = null, IReadOnlyDictionary<string, TradeCounts>? Trades = null, decimal? QuotePrice = null,
    Reading? LastSuccessful = null, string? ErrorCode = null, DateTimeOffset? RetryAt = null, bool Cached = false);
public sealed record Snapshot(Pool Pool, DateTimeOffset CapturedAt, Reading[] Readings);

public sealed class PoolComparison(IHttpClientFactory clients, ILogger<PoolComparison> logger, PoolDirectory directory,
    TimeProvider? clock = null, IConfiguration? configuration = null) : IDisposable
{
    private static readonly (string Window, string StandardKey)[] TradeWindows =
        [("5m", "m5"), ("1h", "h1"), ("6h", "h6"), ("24h", "h24")];
    private sealed record Feed(string Id, Func<PoolNetwork, string, string> Url, Func<JsonElement, Pool, PoolNetwork, Reading> Parse);
    private sealed record FeedFailure(string Code, string Message, DateTimeOffset ObservedAt, DateTimeOffset? RetryAt = null);
    private const string RateLimited = "rate_limited";
    private const string CreditsExhausted = "credits_exhausted";
    private const string AccessDenied = "access_denied";
    private static readonly Feed[] Feeds =
    [
        new("dexscreener", (network, address) => network.DexPoolUrl(address), DexScreener),
        new("geckoterminal", (network, address) => network.GeckoPoolUrl(address), GeckoTerminal),
        new("dexpaprika", (network, address) => network.PaprikaPoolUrl(address), DexPaprika)
    ];

    public static bool IsProvider(string id) => Feeds.Any(feed => feed.Id == id);
    private sealed class Cache(Pool? pool)
    {
        public Pool? Pool { get; set; } = pool;
        public SemaphoreSlim Gate { get; } = new(1);
        public Snapshot? Latest { get; set; }
    }

    private readonly MemoryCache caches = new(new MemoryCacheOptions { SizeLimit = 64 });
    private readonly ConcurrentDictionary<string, FeedFailure> blockedFeeds = new();
    private readonly object cacheLock = new();
    private readonly TimeProvider time = clock ?? TimeProvider.System;
    private readonly string? paprikaApiKey = configuration?["DEXPAPRIKA_API_KEY"]?.Trim();

    public void Dispose() => caches.Dispose();

    public async Task<Snapshot?> Get(PoolNetwork network, string id, CancellationToken cancellation,
        IReadOnlyCollection<string>? skipProviders = null)
    {
        var curated = PoolDirectory.FindCurated(network, id);
        if (curated is null && !network.IsAddress(id)) return null;
        var poolId = curated?.Id ?? network.NormalizeAddress(id);
        var key = (network.Id, poolId);
        Cache cache;
        lock (cacheLock)
        {
            cache = caches.GetOrCreate(key, entry =>
            {
                entry.Size = 1;
                entry.SlidingExpiration = TimeSpan.FromMinutes(15);
                return new Cache(curated);
            })!;
        }

        await cache.Gate.WaitAsync(cancellation);
        try
        {
            if (cache.Latest is { } recent && time.GetUtcNow() - recent.CapturedAt < TimeSpan.FromSeconds(25))
                return recent;

            var pool = cache.Pool ??= await directory.Resolve(network, poolId, cancellation);
            if (pool is null) return null;
            using var client = clients.CreateClient("pool-data");
            var readings = await Task.WhenAll(Feeds.Select(feed =>
            {
                var previous = cache.Latest?.Readings.FirstOrDefault(reading => reading.Provider == feed.Id);
                return previous?.Error is not null && skipProviders?.Contains(feed.Id) == true &&
                    previous.ErrorCode is not (CreditsExhausted or AccessDenied) && ActiveBlock(feed.Id) is null
                    ? Task.FromResult(previous) : Read(client, network, pool, feed, previous, cancellation);
            }));
            return cache.Latest = new Snapshot(pool, time.GetUtcNow(), readings);
        }
        finally
        {
            cache.Gate.Release();
        }
    }

    public async Task<Reading?> Retry(PoolNetwork network, string id, string provider, CancellationToken cancellation,
        bool manual = false)
    {
        var feed = Feeds.FirstOrDefault(feed => feed.Id == provider);
        var curated = PoolDirectory.FindCurated(network, id);
        if (feed is null || (curated is null && !network.IsAddress(id))) return null;
        var key = (network.Id, curated?.Id ?? network.NormalizeAddress(id));
        if (!caches.TryGetValue<Cache>(key, out var cache) || cache is null) return null;

        await cache.Gate.WaitAsync(cancellation);
        try
        {
            if (cache.Latest is not { } latest) return null;
            var previous = latest.Readings.First(reading => reading.Provider == provider);
            if (previous.Error is null) return previous;
            using var client = clients.CreateClient("pool-data");
            var updated = await Read(client, network, latest.Pool, feed, previous, cancellation, manual);
            cache.Latest = latest with
            {
                Readings = latest.Readings.Select(reading => reading.Provider == provider ? updated : reading).ToArray()
            };
            return updated;
        }
        finally
        {
            cache.Gate.Release();
        }
    }

    private FeedFailure? ActiveBlock(string provider) =>
        blockedFeeds.TryGetValue(provider, out var failure) &&
        (failure.RetryAt is null || failure.RetryAt > time.GetUtcNow()) ? failure : null;

    private async Task<Reading> Read(HttpClient client, PoolNetwork network, Pool pool, Feed feed, Reading? previous,
        CancellationToken cancellation, bool manual = false)
    {
        var block = ActiveBlock(feed.Id);
        if (block is not null && (!manual || block.RetryAt.HasValue)) return Failed(block);
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, feed.Url(network, pool.Address));
            if (feed.Id == "dexpaprika" && !DexPaprikaAuth.TryApply(request, paprikaApiKey))
                return Block(new(AccessDenied, "Invalid DexPaprika API key configuration", time.GetUtcNow()));
            using var response = await client.SendAsync(request, cancellation);
            if (!response.IsSuccessStatusCode)
            {
                var now = time.GetUtcNow();
                return response.StatusCode switch
                {
                    HttpStatusCode.TooManyRequests => Block(new(RateLimited, "Rate limited", now,
                        RetryAfter(response.Headers.RetryAfter, now) ?? now.AddMinutes(1))),
                    HttpStatusCode.PaymentRequired when feed.Id == "dexpaprika" =>
                        Block(new(CreditsExhausted, "Out of credits", now)),
                    HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden =>
                        Block(new(AccessDenied, "Provider rejected access", now)),
                    HttpStatusCode.NotFound => Failed(new("unavailable", "Pool unavailable from this provider", now)),
                    _ => Failed(block ?? new("unavailable", "Provider temporarily unavailable", now,
                        RetryAfter(response.Headers.RetryAfter, now))),
                };
            }
            await using var body = await response.Content.ReadAsStreamAsync(cancellation);
            using var document = await JsonDocument.ParseAsync(body, cancellationToken: cancellation);
            var reading = feed.Parse(document.RootElement, pool, network) with
            {
                FetchedAt = ObservedAt(response) ?? time.GetUtcNow(),
                Cached = response.Headers.Contains(ProviderRequestBudget.CacheHitHeader)
            };
            if (block is not null) blockedFeeds.TryRemove(new KeyValuePair<string, FeedFailure>(feed.Id, block));
            return reading;
        }
        catch (Exception error) when (!cancellation.IsCancellationRequested &&
            error is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException)
        {
            logger.LogWarning("Pool provider {Provider} failed ({Failure}).", feed.Id, error.GetType().Name);
            return Failed(block ?? new("unavailable", error is TaskCanceledException ? "Provider timed out" :
                error is JsonException or InvalidOperationException ? "Unexpected provider response" : "Provider unreachable",
                time.GetUtcNow()));
        }

        Reading Block(FeedFailure failure) => Failed(blockedFeeds.AddOrUpdate(feed.Id, failure, (_, current) =>
            current.RetryAt is null && failure.RetryAt is not null || current.RetryAt > failure.RetryAt ? current : failure));

        Reading Failed(FeedFailure failure) => new(feed.Id, failure.ObservedAt, null, null, null, failure.Message,
            LastSuccessful: previous?.Error is null ? previous : previous.LastSuccessful,
            ErrorCode: failure.Code, RetryAt: failure.RetryAt);
    }

    private static Reading DexScreener(JsonElement root, Pool pool, PoolNetwork network)
    {
        var pairs = Field(root, "pairs");
        if (pairs.ValueKind != JsonValueKind.Array) throw new JsonException();
        foreach (var pair in pairs.EnumerateArray())
        {
            if (!Matches(Field(pair, "pairAddress"), pool.Address, network.AddressComparison)) continue;
            bool tokenIsBase = Matches(Field(Field(pair, "baseToken"), "address"), pool.BaseAddress, network.AddressComparison);
            bool tokenIsQuote = Matches(Field(Field(pair, "quoteToken"), "address"), pool.BaseAddress, network.AddressComparison);
            var usd = Number(pair, "priceUsd");
            var ratio = Number(pair, "priceNative");
            return new("dexscreener", default,
                SelectedPrice(usd, ratio, tokenIsBase, tokenIsQuote),
                Number(Field(pair, "liquidity"), "usd"), Number(Field(pair, "volume"), "h24"),
                Trades: ReadTrades(Field(pair, "txns"), tokenIsBase, tokenIsQuote),
                QuotePrice: SelectedPrice(usd, ratio, tokenIsQuote, tokenIsBase));
        }
        throw new JsonException();
    }

    private static Reading GeckoTerminal(JsonElement root, Pool pool, PoolNetwork network)
    {
        var data = Field(root, "data");
        var attributes = Field(data, "attributes");
        if (!Matches(Field(attributes, "address"), pool.Address, network.AddressComparison)) throw new JsonException();
        var relationships = Field(data, "relationships");
        bool IsSelectedToken(string side) =>
            Matches(Field(Field(Field(relationships, side), "data"), "id"), $"{network.GeckoId}_{pool.BaseAddress}", network.AddressComparison);
        bool tokenIsBase = IsSelectedToken("base_token");
        bool tokenIsQuote = IsSelectedToken("quote_token");
        var price = tokenIsBase ? Number(attributes, "base_token_price_usd") :
            tokenIsQuote ? Number(attributes, "quote_token_price_usd") : null;
        return new("geckoterminal", default, price,
            Number(attributes, "reserve_in_usd"), Number(Field(attributes, "volume_usd"), "h24"),
            Trades: ReadTrades(Field(attributes, "transactions"), tokenIsBase, tokenIsQuote),
            QuotePrice: tokenIsBase ? Number(attributes, "quote_token_price_usd") :
                tokenIsQuote ? Number(attributes, "base_token_price_usd") : null);
    }

    private static Reading DexPaprika(JsonElement root, Pool pool, PoolNetwork network)
    {
        if (!Matches(Field(root, "id"), pool.Address, network.AddressComparison)) throw new JsonException();
        bool tokenIsBase = Matches(Field(root, "base_token_id"), pool.BaseAddress, network.AddressComparison);
        bool tokenIsQuote = Matches(Field(root, "quote_token_id"), pool.BaseAddress, network.AddressComparison);
        var usd = Number(root, "last_price_usd");
        var ratio = Number(root, "last_price");
        return new("dexpaprika", default,
            SelectedPrice(usd, ratio, tokenIsBase, tokenIsQuote),
            Number(root, "liquidity_usd"), Number(Field(root, "24h"), "volume_usd"),
            Trades: ReadTrades(root, tokenIsBase, tokenIsQuote, usesWindowNames: true),
            QuotePrice: SelectedPrice(usd, ratio, tokenIsQuote, tokenIsBase));
    }

    private static decimal? SelectedPrice(decimal? baseUsd, decimal? quotePerBase, bool tokenIsBase, bool tokenIsQuote)
    {
        if (tokenIsBase) return baseUsd;
        if (!tokenIsQuote || baseUsd is not decimal usd || quotePerBase is not decimal rate || rate <= 0 ||
            (rate < 1 && usd > decimal.MaxValue * rate))
            return null;
        return usd / rate;
    }

    private static IReadOnlyDictionary<string, TradeCounts>? ReadTrades(
        JsonElement windows, bool tokenIsBase, bool tokenIsQuote, bool usesWindowNames = false)
    {
        if ((!tokenIsBase && !tokenIsQuote) || windows.ValueKind != JsonValueKind.Object)
            return null;

        var trades = new Dictionary<string, TradeCounts>();
        foreach (var (window, standardKey) in TradeWindows)
        {
            var data = Field(windows, usesWindowNames ? window : standardKey);
            var buys = Count(data, "buys");
            var sells = Count(data, "sells");
            if (buys is null && sells is null) continue;
            // Each feed counts trades relative to its base token.
            trades[window] = tokenIsBase ? new(buys, sells) : new(sells, buys);
        }
        return trades;
    }

    private static int? Count(JsonElement element, string property) =>
        Number(element, property) is decimal count && count <= int.MaxValue && count == decimal.Truncate(count)
            ? (int)count : null;

}
