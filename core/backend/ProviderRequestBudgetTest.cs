using Microsoft.Extensions.DependencyInjection;
using System.Net;
using System.Net.Http.Headers;

namespace Core.Backend;

public sealed class ProviderRequestBudgetTest
{
    [Fact]
    public async Task CooldownAppliesAcrossProviderRoutesAndLeavesOtherProvidersAvailable()
    {
        var upstream = new MockUpstream();
        using var services = Services(upstream);
        using var client = services.GetRequiredService<IHttpClientFactory>().CreateClient("pool-data");

        using var search = await client.GetAsync("https://api.geckoterminal.com/api/v2/search/pools?query=WETH");
        using var candles = await client.GetAsync("https://api.geckoterminal.com/api/v2/networks/eth/pools/address/ohlcv/hour");
        using var other = await client.GetAsync("https://api.dexscreener.com/latest/dex/search?q=WETH");

        Assert.Equal(HttpStatusCode.TooManyRequests, search.StatusCode);
        Assert.Equal(search.Headers.RetryAfter?.Date, candles.Headers.RetryAfter?.Date);
        Assert.Equal(HttpStatusCode.TooManyRequests, candles.StatusCode);
        Assert.True(other.IsSuccessStatusCode);
        Assert.Equal(2, upstream.Requests);
    }

    [Fact]
    public async Task PublicGeckoTerminalBudgetCapsDistinctCallsWithoutThrottlingOtherProviders()
    {
        var upstream = new MockUpstream(throttleGecko: false);
        using var services = Services(upstream);
        using var client = services.GetRequiredService<IHttpClientFactory>().CreateClient("pool-data");
        const string search = "https://api.geckoterminal.com/api/v2/search/pools?query=WETH";
        for (var index = 0; index < 10; index++)
        {
            using var response = await client.GetAsync(search + index);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        }

        using var limited = await client.GetAsync(search + "10");
        using var cached = await client.GetAsync(search + "0");
        using var other = await client.GetAsync("https://api.dexscreener.com/latest/dex/search?q=WETH");
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        Assert.NotNull(limited.Headers.RetryAfter?.Date);
        Assert.True(cached.Headers.Contains("X-Dex-Cache-Hit"));
        Assert.Equal(HttpStatusCode.OK, other.StatusCode);
        Assert.Equal(11, upstream.Requests);
    }

    [Fact]
    public async Task IdenticalConcurrentRequestsShareRawResponseAndOriginalTimestamp()
    {
        var upstream = new MockUpstream();
        using var services = Services(upstream);
        using var client = services.GetRequiredService<IHttpClientFactory>().CreateClient("pool-data");
        const string url = "https://api.dexscreener.com/latest/dex/search?q=WETH";
        var results = await Task.WhenAll(client.GetAsync(url), client.GetAsync(url));
        using var first = results[0];
        using var second = results[1];

        Assert.Equal(1, upstream.Requests);
        Assert.Equal(first.Headers.GetValues("X-Dex-Observed-At").Single(), second.Headers.GetValues("X-Dex-Observed-At").Single());
        Assert.Single(results, response => response.Headers.Contains("X-Dex-Cache-Hit"));
        Assert.Equal(await first.Content.ReadAsStringAsync(), await second.Content.ReadAsStringAsync());
    }

    private static ServiceProvider Services(MockUpstream upstream)
    {
        var services = new ServiceCollection();
        new PoolComparisonServices().Add(services);
        services.AddHttpClient("pool-data").ConfigurePrimaryHttpMessageHandler(() => upstream);
        return services.BuildServiceProvider();
    }

    private sealed class MockUpstream(bool throttleGecko = true) : HttpMessageHandler
    {
        private int requests;
        public int Requests => requests;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Interlocked.Increment(ref requests);
            await Task.Yield();
            if (throttleGecko && request.RequestUri?.Host == "api.geckoterminal.com")
                return new HttpResponseMessage(HttpStatusCode.TooManyRequests)
                {
                    Headers = { RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(25)) }
                };
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{}") };
        }
    }
}
