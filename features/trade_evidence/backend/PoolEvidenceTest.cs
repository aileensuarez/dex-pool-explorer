using Core.Backend;
using Microsoft.Extensions.Configuration;
using System.Net;
using System.Text.Json;

namespace Features.TradeEvidence.Backend;

public sealed class PoolEvidenceTest
{
    private const string BaseToken = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";
    private const string QuoteToken = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
    private const string PoolAddress = "0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640";

    [Fact]
    public async Task EvidenceUsesSelectedTokenAndCachesRequests()
    {
        var hash = "0x" + new string('a', 64);
        var trades = JsonSerializer.Serialize(new
        {
            data = new[] { Trade("valid", hash), Trade("invalid", "invalid-hash") }
        });
        var handler = new MockClient(
            $$$"""
            {
              "data": { "attributes": { "ohlcv_list": [[3600,1,1,1,1,0],[0,2,2,2,2,25]] } },
              "meta": {
                "base": { "address": "{{{BaseToken}}}" },
                "quote": { "address": "{{{QuoteToken}}}" }
              }
            }
            """,
            trades);
        using var evidence = new PoolEvidence(new PoolMarketData(handler));

        var snapshot = await evidence.Get(PoolNetwork.Ethereum, PoolAddress, QuoteToken, default);
        Assert.Equal(new decimal[] { 2, 1 }, snapshot.Candles.Items.Select(candle => candle.Close));
        var swap = Assert.Single(snapshot.Swaps.Items);
        Assert.Equal("Buy", swap.Side);
        Assert.Equal(45m, swap.Amount);
        Assert.Equal(hash, swap.Hash);
        Assert.Same(snapshot, await evidence.Get(PoolNetwork.Ethereum, PoolAddress, QuoteToken, default));
        Assert.Equal(3, handler.RequestCount);
        Assert.Contains("token=" + QuoteToken, handler.CandleQuery);
    }

    [Fact]
    public async Task OneUnavailableFeedDoesNotHideTheOther()
    {
        using var evidence = new PoolEvidence(new PoolMarketData(new MockClient(null, """{"data":[]}""")));
        var result = await evidence.Get(PoolNetwork.Ethereum, PoolAddress, BaseToken, default);

        Assert.Contains("rate limited", result.Candles.Error);
        Assert.Empty(result.Candles.Items);
        Assert.Contains("out of credits", result.DexPaprikaCandles.Error);
        Assert.Null(result.Swaps.Error);
        Assert.Empty(result.Swaps.Items);
    }

    [Fact]
    public async Task DexPaprikaUsesQuoteOrientationAndKeepsOnlyCompleteCandles()
    {
        const string candles = """
            [
              { "time_open": "2026-12-15T10:00:00Z", "time_close": "2026-12-15T11:00:00Z", "close": 1.01, "volume": 150 },
              { "time_open": "2026-12-15T11:00:00Z", "time_close": "2026-12-15T11:10:00Z", "close": 1.02, "volume": 200 }
            ]
            """;
        var handler = new MockClient(null, """{"data":[]}""", candles);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["DEXPAPRIKA_API_KEY"] = "mock-key"
        }).Build();
        using var evidence = new PoolEvidence(new PoolMarketData(handler, configuration: config));

        var snapshot = await evidence.Get(PoolNetwork.Ethereum, PoolAddress, QuoteToken, default);

        var candle = Assert.Single(snapshot.DexPaprikaCandles.Items);
        Assert.Equal(1.01m, candle.Close);
        Assert.Equal(150m, candle.Volume);
        Assert.Contains("inversed=true", handler.PaprikaQuery);
        Assert.Contains("interval=1h", handler.PaprikaQuery);
        Assert.Equal(2, handler.AuthenticatedRequests);
        Assert.Equal(4, handler.RequestCount);
    }

    private static object Trade(string id, string hash) => new
    {
        id,
        attributes = new
        {
            tx_hash = hash, block_timestamp = "2026-12-15T12:00:00Z", kind = "sell",
            from_token_address = BaseToken, to_token_address = QuoteToken,
            from_token_amount = "0.025", to_token_amount = "45", volume_in_usd = "44.95"
        }
    };

    private sealed class MockClient(string? candles, string swaps, string? paprikaCandles = null) : HttpMessageHandler, IHttpClientFactory
    {
        private int requestCount;
        public int RequestCount => requestCount;
        public string? CandleQuery { get; private set; }
        public string? PaprikaQuery { get; private set; }
        public int AuthenticatedRequests { get; private set; }

        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Interlocked.Increment(ref requestCount);
            var path = request.RequestUri!;
            if (path.Host == "api.dexpaprika.com")
            {
                if (request.Headers.Authorization?.Scheme == "mock-key") AuthenticatedRequests++;
                if (paprikaCandles is null) return Task.FromResult(new HttpResponseMessage(HttpStatusCode.PaymentRequired));
                if (path.AbsolutePath.EndsWith("/ohlcv", StringComparison.Ordinal))
                {
                    PaprikaQuery = path.Query;
                    return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(paprikaCandles) });
                }
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent($$"""{"id":"{{PoolAddress}}","base_token_id":"{{BaseToken}}","quote_token_id":"{{QuoteToken}}"}""")
                });
            }
            Assert.Null(request.Headers.Authorization);
            if (path.AbsolutePath.EndsWith("/trades", StringComparison.Ordinal))
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(swaps) });
            CandleQuery = path.Query;
            return Task.FromResult(candles is null
                ? new HttpResponseMessage(HttpStatusCode.TooManyRequests)
                : new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(candles) });
        }
    }
}
