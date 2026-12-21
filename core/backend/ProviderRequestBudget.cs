using Microsoft.Extensions.Caching.Memory;
using System.Net;
using System.Net.Http.Headers;

namespace Core.Backend;

public sealed class ProviderRequestBudget : IDisposable
{
    internal const string ObservedHeader = "X-Dex-Observed-At";
    internal const string CacheHitHeader = "X-Dex-Cache-Hit";
    private readonly MemoryCache cache = new(new MemoryCacheOptions { SizeLimit = 256 });
    private readonly object cacheLock = new();
    private readonly Dictionary<string, Budget> budgets = new()
    {
        ["api.dexscreener.com"] = new(60),
        ["api.geckoterminal.com"] = new(10),
        ["api.dexpaprika.com"] = new(30)
    };

    private sealed class Budget(int limit)
    {
        public int Limit { get; } = limit;
        public Queue<DateTimeOffset> Sent { get; } = new();
        public DateTimeOffset PauseUntil { get; set; }
        public DateTimeOffset CreditsUntil { get; set; }
    }

    private sealed class RequestEntry
    {
        public SemaphoreSlim Gate { get; } = new(1);
        public byte[]? Body { get; set; }
        public DateTimeOffset ObservedAt { get; set; }
    }

    internal async Task<HttpResponseMessage> Send(HttpRequestMessage request,
        Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> send, CancellationToken cancellation)
    {
        if (request.Method != HttpMethod.Get || request.RequestUri is not { Scheme: "https", IsDefaultPort: true } uri ||
            !budgets.TryGetValue(uri.Host, out var budget))
            return await send(request, cancellation);

        var authenticated = request.Headers.Authorization is not null;
        RequestEntry entry;
        lock (cacheLock)
        {
            entry = cache.GetOrCreate((uri, authenticated), item =>
            {
                item.Size = 1;
                item.SlidingExpiration = TimeSpan.FromMinutes(2);
                return new RequestEntry();
            })!;
        }

        await entry.Gate.WaitAsync(cancellation);
        try
        {
            var now = DateTimeOffset.UtcNow;
            if (entry.Body is { } saved && now - entry.ObservedAt < TimeSpan.FromSeconds(15))
                return Ok(saved, entry.ObservedAt, cached: true);

            lock (budget)
            {
                if (budget.CreditsUntil > now) return new HttpResponseMessage(HttpStatusCode.PaymentRequired);
                if (budget.PauseUntil > now) return Throttled(budget.PauseUntil);
                while (budget.Sent.TryPeek(out var oldest) && now - oldest >= TimeSpan.FromMinutes(1))
                    budget.Sent.Dequeue();
                var limit = uri.Host == "api.dexpaprika.com" && !authenticated ? 15 : budget.Limit;
                if (budget.Sent.Count >= limit) return Throttled(budget.Sent.Peek().AddMinutes(1));
                budget.Sent.Enqueue(now);
            }

            var response = await send(request, cancellation);
            var received = DateTimeOffset.UtcNow;
            if (response.IsSuccessStatusCode)
            {
                using (response)
                {
                    await response.Content.LoadIntoBufferAsync(1024 * 1024, cancellation);
                    var body = await response.Content.ReadAsByteArrayAsync(cancellation);
                    entry.Body = body;
                    entry.ObservedAt = received;
                    return Ok(body, received);
                }
            }

            lock (budget)
            {
                if (response.StatusCode == HttpStatusCode.TooManyRequests)
                {
                    var retry = ProviderJson.RetryAfter(response.Headers.RetryAfter, received) ?? received.AddMinutes(1);
                    if (retry > budget.PauseUntil) budget.PauseUntil = retry;
                    response.Headers.RetryAfter = new RetryConditionHeaderValue(budget.PauseUntil);
                }
                if (response.StatusCode == HttpStatusCode.PaymentRequired && uri.Host == "api.dexpaprika.com")
                    budget.CreditsUntil = received.AddMinutes(1);
            }
            return response;
        }
        finally
        {
            entry.Gate.Release();
        }
    }

    private static HttpResponseMessage Throttled(DateTimeOffset until)
    {
        var response = new HttpResponseMessage(HttpStatusCode.TooManyRequests);
        response.Headers.RetryAfter = new RetryConditionHeaderValue(until);
        return response;
    }

    private static HttpResponseMessage Ok(byte[] body, DateTimeOffset observed, bool cached = false)
    {
        var response = new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(body) };
        response.Headers.TryAddWithoutValidation(ObservedHeader, observed.ToString("O"));
        if (cached) response.Headers.TryAddWithoutValidation(CacheHitHeader, "1");
        return response;
    }

    public void Dispose() => cache.Dispose();
}

internal sealed class ProviderRequestHandler(ProviderRequestBudget budget) : DelegatingHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
        budget.Send(request, base.SendAsync, cancellationToken);
}
