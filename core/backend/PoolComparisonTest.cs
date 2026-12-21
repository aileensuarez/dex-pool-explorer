using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Core.Backend;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;

namespace Core.Tests;

public sealed class PoolComparisonTest
{
    [Theory]
    [InlineData(429, 90, "rate_limited", 90)]
    [InlineData(429, -90, "rate_limited", 90)]
    [InlineData(429, 0, "rate_limited", 60)]
    [InlineData(402, 0, "credits_exhausted", 0)]
    [InlineData(401, 0, "access_denied", 0)]
    [InlineData(503, 0, "unavailable", 0)]
    public async Task ClassifiesFailuresAndRespectsSharedQuota(int status, int retryHeader, string code, int wait)
    {
        const string provider = "dexpaprika";
        const string host = "api.dexpaprika.com";
        const string ethereum = "weth-usdc-005";
        const string basePool = "base-weth-usdc-030";
        var clock = new TestClock();
        var calls = 0;
        var available = false;
        var factory = new TestClientFactory(_ => "{}", respond: request =>
        {
            if (request.RequestUri!.Host != host) return null;
            Interlocked.Increment(ref calls);
            if (available)
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent($$"""{"id":"{{request.RequestUri.Segments[^1]}}","liquidity_usd":123}""")
                };
            var response = new HttpResponseMessage((HttpStatusCode)status);
            if (retryHeader != 0)
                response.Headers.RetryAfter = retryHeader > 0
                    ? new RetryConditionHeaderValue(TimeSpan.FromSeconds(retryHeader))
                    : new RetryConditionHeaderValue(clock.Now.AddSeconds(-retryHeader));
            return response;
        });
        using var comparison = new PoolComparison(factory, NullLogger<PoolComparison>.Instance, new PoolDirectory(factory), clock);
        var first = await comparison.Get(PoolNetwork.Ethereum, ethereum, CancellationToken.None);
        var failed = Assert.Single(first!.Readings, reading => reading.Provider == provider);
        Assert.Equal(code, failed.ErrorCode);
        Assert.Equal(wait > 0 ? clock.Now.AddSeconds(wait) : (DateTimeOffset?)null, failed.RetryAt);

        var pair = await comparison.Get(PoolNetwork.Base, basePool, CancellationToken.None);
        Assert.Equal(code, Assert.Single(pair!.Readings, reading => reading.Provider == provider).ErrorCode);
        Assert.Equal(status == 503 ? 2 : 1, calls);
        available = true;
        if (status != 503)
        {
            var auto = await comparison.Retry(PoolNetwork.Ethereum, ethereum, provider, CancellationToken.None);
            Assert.Equal(code, auto!.ErrorCode);
            Assert.Equal(1, calls);
        }

        if (wait > 0)
        {
            var early = await comparison.Retry(PoolNetwork.Ethereum, ethereum, provider, CancellationToken.None, manual: true);
            Assert.Equal(code, early!.ErrorCode);
            Assert.Equal(1, calls);
            clock.Now += TimeSpan.FromSeconds(wait);
        }
        var recovered = await comparison.Retry(PoolNetwork.Ethereum, ethereum, provider, CancellationToken.None, manual: true);
        Assert.Equal(123m, recovered!.Liquidity);
        Assert.Null(recovered.ErrorCode);
        if (status is 402 or 401)
        {
            clock.Now += TimeSpan.FromSeconds(30);
            var resumed = await comparison.Get(PoolNetwork.Base, basePool, CancellationToken.None, [provider]);
            Assert.Equal(123m, Assert.Single(resumed!.Readings, reading => reading.Provider == provider).Liquidity);
        }
    }

    [Theory]
    [InlineData(null)]
    [InlineData("  api_local_fixture  ")]
    public async Task SendsTheOptionalKeyOnlyToDexPaprikaOnRefreshAndRetry(string? key)
    {
        const string paprika = "api.dexpaprika.com";
        const string poolId = "weth-usdc-005";
        const string address = "0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640";
        const string weth = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";
        var requests = new ConcurrentQueue<(string Host, string? Authorization)>();
        var unavailable = true;
        var factory = new TestClientFactory(host => host switch
        {
            paprika when unavailable => throw new HttpRequestException(),
            paprika => $$"""{"id":"{{address}}","base_token_id":"{{weth}}","last_price_usd":1500}""",
            _ => "{}",
        }, request => requests.Enqueue((request.RequestUri!.Host, request.Headers.Authorization?.ToString())));
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?> { ["DEXPAPRIKA_API_KEY"] = key }).Build();
        using var comparison = new PoolComparison(factory, NullLogger<PoolComparison>.Instance,
            new PoolDirectory(factory), configuration: configuration);

        await comparison.Get(PoolNetwork.Ethereum, poolId, CancellationToken.None);
        Assert.Equal(3, requests.Count);
        Assert.All(requests, request => Assert.Equal(request.Host == paprika ? key?.Trim() : null, request.Authorization));

        unavailable = false;
        requests.Clear();
        var recovered = await comparison.Retry(PoolNetwork.Ethereum, poolId, "dexpaprika", CancellationToken.None);
        Assert.Equal(1500m, recovered!.Price);
        Assert.Equal((paprika, key?.Trim()), Assert.Single(requests));
    }

    [Fact]
    public async Task RetriesOnlyTheFailedFeedAndKeepsItsLastSuccessfulReading()
    {
        const string poolId = "weth-usdc-005";
        const string provider = "geckoterminal";
        const string gecko = "api.geckoterminal.com";
        const string address = "0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640";
        const string weth = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";
        var calls = new ConcurrentQueue<string>();
        var clock = new TestClock();
        var available = true;
        var price = 1500;
        var factory = new TestClientFactory(host =>
        {
            calls.Enqueue(host);
            return host switch
            {
                gecko when available => $$"""
                    {"data":{"attributes":{"address":"{{address}}","base_token_price_usd":{{price}}},
                    "relationships":{"base_token":{"data":{"id":"eth_{{weth}}"} } } } }
                    """,
                gecko => throw new HttpRequestException(),
                "api.dexscreener.com" => $$"""
                    {"pairs":[{"pairAddress":"{{address}}","baseToken":{"address":"{{weth}}"},"priceUsd":1500}]}
                    """,
                _ => $$"""{"id":"{{address}}","base_token_id":"{{weth}}","last_price_usd":1500}"""
            };
        });
        using var comparison = new PoolComparison(factory, NullLogger<PoolComparison>.Instance, new PoolDirectory(factory), clock);
        var network = PoolNetwork.Ethereum;
        var initial = await comparison.Get(network, poolId, CancellationToken.None);
        var lastSuccessful = Assert.Single(initial!.Readings, reading => reading.Provider == provider);
        Assert.Equal(1500m, lastSuccessful.Price);

        available = false;
        clock.Now += TimeSpan.FromSeconds(30);
        var failed = await comparison.Get(network, poolId, CancellationToken.None);
        var failedReading = Assert.Single(failed!.Readings, reading => reading.Provider == provider);
        Assert.Null(failedReading.Price);
        Assert.Same(lastSuccessful, failedReading.LastSuccessful);

        calls.Clear();
        clock.Now += TimeSpan.FromSeconds(1);
        var retried = await comparison.Retry(network, poolId, provider, CancellationToken.None);
        Assert.Equal(new[] { gecko }, calls.ToArray());
        Assert.NotNull(retried!.Error);
        Assert.Same(lastSuccessful, retried.LastSuccessful);

        calls.Clear();
        clock.Now += TimeSpan.FromSeconds(30);
        var scheduled = await comparison.Get(network, poolId, CancellationToken.None, [provider]);
        Assert.Equal(2, calls.Count);
        Assert.DoesNotContain(gecko, calls);
        Assert.Same(retried, Assert.Single(scheduled!.Readings, reading => reading.Provider == provider));

        calls.Clear();
        available = true;
        price = 1501;
        var recovered = await comparison.Retry(network, poolId, provider, CancellationToken.None);
        Assert.Equal(new[] { gecko }, calls.ToArray());
        Assert.Equal(1501m, recovered!.Price);
        Assert.Null(recovered.Error);
        Assert.Null(recovered.LastSuccessful);
        var cached = await comparison.Get(network, poolId, CancellationToken.None);
        Assert.Same(recovered, Assert.Single(cached!.Readings, reading => reading.Provider == provider));
        Assert.Equal(scheduled.Readings.Where(reading => reading.Provider != provider),
            cached.Readings.Where(reading => reading.Provider != provider));
    }

    private sealed class TestClock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = DateTimeOffset.UnixEpoch;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task MapsProviderWindowsAndExpressesDirectionsRelativeToWeth(bool geckoWethIsBase)
    {
        const string address = "0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640";
        const string weth = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";
        const string usdc = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
        const string standard = """
            "m5":{"buys":0,"sells":2},"h1":{"buys":3,"sells":5},
            "h6":{"buys":13,"sells":21},"h24":{"buys":34}
            """;
        var geckoBase = geckoWethIsBase ? weth : usdc;
        var geckoQuote = geckoWethIsBase ? usdc : weth;
        var geckoBasePrice = geckoWethIsBase ? 1500 : 1;
        var geckoQuotePrice = geckoWethIsBase ? 1 : 1500;
        var factory = new TestClientFactory(host => host switch
        {
            "api.dexscreener.com" => $$"""
                {"pairs":[{"pairAddress":"{{address}}","baseToken":{"address":"{{weth}}"},"priceUsd":1500,"priceNative":1500,"txns":{ {{standard}} } } ] }
                """,
            "api.geckoterminal.com" => $$$"""
                {"data":{"attributes":{"address":"{{{address}}}","base_token_price_usd":{{{geckoBasePrice}}},"quote_token_price_usd":{{{geckoQuotePrice}}},"transactions":{ {{{standard}}} }},
                "relationships":{"base_token":{"data":{"id":"eth_{{{geckoBase}}}"}},
                "quote_token":{"data":{"id":"eth_{{{geckoQuote}}}" } } } } }
                """,
            "api.dexpaprika.com" => $$"""
                {"id":"{{address}}","base_token_id":"{{weth}}","last_price":1500,"last_price_usd":1500,"5m":{"buys":0,"sells":2},
                "1h":{"buys":3,"sells":5},"6h":{"buys":13,"sells":21},"24h":{"buys":34} }
                """,
            _ => throw new InvalidOperationException(host)
        });

        using var comparison = new PoolComparison(factory, NullLogger<PoolComparison>.Instance, new PoolDirectory(factory));
        var snapshot = await comparison.Get(PoolNetwork.Ethereum, "weth-usdc-005", CancellationToken.None);

        Assert.NotNull(snapshot);
        Assert.Equal(3, snapshot.Readings.Length);
        foreach (var reading in snapshot.Readings)
        {
            Assert.Null(reading.Error);
            Assert.Equal(1500m, reading.Price);
            Assert.Equal(1m, reading.QuotePrice);
            Assert.NotNull(reading.Trades);
            bool reversed = reading.Provider == "geckoterminal" && !geckoWethIsBase;
            Assert.Equal(Expected(0, 2), reading.Trades["5m"]);
            Assert.Equal(Expected(3, 5), reading.Trades["1h"]);
            Assert.Equal(Expected(13, 21), reading.Trades["6h"]);
            Assert.Equal(Expected(34, null), reading.Trades["24h"]);

            TradeCounts Expected(int? buys, int? sells) => reversed ? new(sells, buys) : new(buys, sells);
        }
    }

    private sealed class TestClientFactory(Func<string, string> payload, Action<HttpRequestMessage>? inspect = null,
        Func<HttpRequestMessage, HttpResponseMessage?>? respond = null) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(new TestHandler(payload, inspect, respond));
    }

    private sealed class TestHandler(Func<string, string> payload, Action<HttpRequestMessage>? inspect,
        Func<HttpRequestMessage, HttpResponseMessage?>? respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            inspect?.Invoke(request);
            return Task.FromResult(respond?.Invoke(request) ?? new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(payload(request.RequestUri!.Host), Encoding.UTF8, "application/json")
            });
        }
    }
}
