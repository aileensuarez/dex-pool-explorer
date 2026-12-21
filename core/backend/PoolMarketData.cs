using System.Globalization;
using System.Net;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using static Core.Backend.ProviderJson;

namespace Core.Backend;

public sealed record PoolCandle(DateTimeOffset StartsAt, decimal Close, decimal Volume);
public sealed record PoolSwap(string Id, string Hash, DateTimeOffset OccurredAt, string Side, decimal Amount, decimal? Volume, decimal? TokenPriceUsd = null);
public sealed record EvidenceSection<T>(T[] Items, string? Error = null, DateTimeOffset? FetchedAt = null,
    [property: JsonIgnore] DateTimeOffset? RetryAt = null);
public sealed class PoolMarketData(IHttpClientFactory clients, TimeProvider? clock = null, IConfiguration? configuration = null)
{
    private sealed record SourceResult<T>(T? Value, string? Error = null, DateTimeOffset? RetryAt = null, DateTimeOffset? FetchedAt = null) where T : class;

    private readonly TimeProvider time = clock ?? TimeProvider.System;
    private readonly string? paprikaApiKey = configuration?["DEXPAPRIKA_API_KEY"]?.Trim();
    private static readonly Regex EvmHash = new(@"\A0x[0-9a-fA-F]{64}\z");
    private static readonly Regex SolanaSignature = new(@"\A[1-9A-HJ-NP-Za-km-z]{64,88}\z");

    public async Task<(EvidenceSection<PoolCandle> GeckoTerminal, EvidenceSection<PoolCandle> DexPaprika)> GetHour(
        PoolNetwork network, string address, string token, DateTimeOffset hour, CancellationToken cancellation)
    {
        var end = hour.AddHours(1);
        var gecko = GetGeckoHours(network, address, token, cancellation, limit: 2, before: end);
        var paprika = paprikaApiKey?.Length > 0 || hour >= time.GetUtcNow().AddHours(-24)
            ? GetPaprikaHours(network, address, token, end, cancellation, hours: 1)
            : Task.FromResult(new EvidenceSection<PoolCandle>([], "Outside the keyless DexPaprika lookback."));

        await Task.WhenAll(gecko, paprika);
        return (AtHour(await gecko), AtHour(await paprika));

        EvidenceSection<PoolCandle> AtHour(EvidenceSection<PoolCandle> result) =>
            result with { Items = result.Items.Where(candle => candle.StartsAt == hour).ToArray() };
    }

    public async Task<EvidenceSection<PoolCandle>> GetGeckoHours(PoolNetwork network, string address, string token,
        CancellationToken cancellation, int limit = 25, DateTimeOffset? before = null)
    {
        using var client = clients.CreateClient("pool-data");
        var query = $"limit={limit}&currency=usd&token={token}";
        if (before is { } end) query += $"&before_timestamp={end.ToUnixTimeSeconds()}";
        return Section(await Read(client, "GeckoTerminal", $"{network.GeckoPoolUrl(address)}/ohlcv/hour?{query}",
            root => ReadCandles(root, network, token), cancellation));
    }

    public async Task<EvidenceSection<PoolCandle>> GetPaprikaHours(PoolNetwork network, string address, string token,
        DateTimeOffset windowEnd, CancellationToken cancellation, int hours = 24)
    {
        using var client = clients.CreateClient("pool-data");
        return Section(await ReadPaprikaCandles(client, network, address, token, windowEnd, cancellation, hours));
    }

    public async Task<EvidenceSection<PoolSwap>> GetRecentSwaps(PoolNetwork network, string address, string token,
        CancellationToken cancellation, int limit = 300)
    {
        using var client = clients.CreateClient("pool-data");
        return Section(await Read(client, "GeckoTerminal", $"{network.GeckoPoolUrl(address)}/trades",
            root => ReadSwaps(root, network, token, limit), cancellation));
    }

    private static EvidenceSection<T> Section<T>(SourceResult<T[]> result) =>
        new(result.Value ?? [], result.Error, result.FetchedAt, result.RetryAt);

    private async Task<SourceResult<PoolCandle[]>> ReadPaprikaCandles(HttpClient client, PoolNetwork network,
        string address, string token, DateTimeOffset windowEnd, CancellationToken cancellation, int hours = 24)
    {
        const string provider = "DexPaprika";
        var url = network.PaprikaPoolUrl(address);
        var side = await Read(client, provider, url, root =>
        {
            if (!Matches(Field(root, "id"), address, network.AddressComparison)) throw new JsonException();
            if (Matches(Field(root, "base_token_id"), token, network.AddressComparison)) return "false";
            if (Matches(Field(root, "quote_token_id"), token, network.AddressComparison)) return "true";
            return "";
        }, cancellation, isPaprika: true);

        if (side.Value is null) return new(null, side.Error, side.RetryAt);
        if (side.Value.Length == 0) return new(null, "DexPaprika could not match the selected token for this pool.");

        var start = hours == 24 && string.IsNullOrEmpty(paprikaApiKey) ? "-24h" :
            windowEnd.AddHours(-hours).ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture);
        var query = $"start={start}&end={windowEnd.ToUnixTimeSeconds()}&interval=1h&limit={hours}&inversed={side.Value}";
        return await Read(client, provider, $"{url}/ohlcv?{query}", ReadPaprikaHours, cancellation, isPaprika: true);
    }

    private async Task<SourceResult<T>> Read<T>(HttpClient client, string provider, string url,
        Func<JsonElement, T> parse, CancellationToken cancellation, bool isPaprika = false) where T : class
    {
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, url);
            if (isPaprika && !DexPaprikaAuth.TryApply(request, paprikaApiKey))
                return new(null, "Invalid DexPaprika API key configuration.");

            using var response = await client.SendAsync(request, cancellation);
            if (response.StatusCode == HttpStatusCode.TooManyRequests)
            {
                var now = time.GetUtcNow();
                var retryAt = RetryAfter(response.Headers.RetryAfter, now) ?? now.AddMinutes(1);
                return new(null, $"{provider} is rate limited.", retryAt);
            }
            if (response.StatusCode == HttpStatusCode.PaymentRequired && isPaprika)
                return new(null, "DexPaprika is out of credits.");
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
                return new(null, $"{provider} denied access to this data.");
            if (response.StatusCode == HttpStatusCode.NotFound)
                return new(null, $"{provider} does not cover this pool.");

            response.EnsureSuccessStatusCode();
            await using var body = await response.Content.ReadAsStreamAsync(cancellation);
            using var document = await JsonDocument.ParseAsync(body, cancellationToken: cancellation);
            return new(parse(document.RootElement), FetchedAt: ObservedAt(response) ?? time.GetUtcNow());
        }
        catch (Exception error) when (!cancellation.IsCancellationRequested &&
            error is HttpRequestException or TaskCanceledException or JsonException)
        {
            return new(null, $"{provider} data is temporarily unavailable.");
        }
    }

    private static PoolCandle[] ReadPaprikaHours(JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Array) throw new JsonException("Missing DexPaprika candles.");

        var result = new List<PoolCandle>();
        foreach (var candle in root.EnumerateArray())
        {
            if (!DateTimeOffset.TryParse(Text(candle, "time_open"), CultureInfo.InvariantCulture,
                    DateTimeStyles.AssumeUniversal, out var starts) ||
                starts.ToUnixTimeSeconds() % 3600 != 0 ||
                !DateTimeOffset.TryParse(Text(candle, "time_close"), CultureInfo.InvariantCulture,
                    DateTimeStyles.AssumeUniversal, out var ends) ||
                ends - starts != TimeSpan.FromHours(1) ||
                Number(candle, "close") is not { } close || close == 0 ||
                Number(candle, "volume") is not { } volume)
                continue;
            result.Add(new(starts.ToUniversalTime(), close, volume));
        }

        return OrderedCandles(result);
    }

    private static PoolCandle[] OrderedCandles(List<PoolCandle> candles) =>
        candles.DistinctBy(candle => candle.StartsAt).OrderBy(candle => candle.StartsAt).ToArray();

    private static PoolCandle[] ReadCandles(JsonElement root, PoolNetwork network, string token)
    {
        var meta = Field(root, "meta");
        if (!Matches(Field(Field(meta, "base"), "address"), token, network.AddressComparison) &&
            !Matches(Field(Field(meta, "quote"), "address"), token, network.AddressComparison))
            throw new JsonException("The selected token is absent from GeckoTerminal's pool.");

        var candles = Field(Field(Field(root, "data"), "attributes"), "ohlcv_list");
        if (candles.ValueKind != JsonValueKind.Array) throw new JsonException("Missing candles.");

        var result = new List<PoolCandle>();
        foreach (var candle in candles.EnumerateArray())
        {
            if (candle.ValueKind != JsonValueKind.Array || candle.GetArrayLength() < 6 ||
                candle[0].ValueKind != JsonValueKind.Number || !candle[0].TryGetInt64(out var seconds) ||
                seconds is < 0 or > 253402300799 || seconds % 3600 != 0 ||
                candle[4].ValueKind != JsonValueKind.Number || !candle[4].TryGetDecimal(out var close) || close <= 0 ||
                candle[5].ValueKind != JsonValueKind.Number || !candle[5].TryGetDecimal(out var volume) || volume < 0)
                continue;
            result.Add(new(DateTimeOffset.FromUnixTimeSeconds(seconds), close, volume));
        }

        return OrderedCandles(result);
    }

    private static PoolSwap[] ReadSwaps(JsonElement root, PoolNetwork network, string token, int limit)
    {
        var trades = Field(root, "data");
        if (trades.ValueKind != JsonValueKind.Array) throw new JsonException("Missing swaps.");

        var hashPattern = network == PoolNetwork.Solana ? SolanaSignature : EvmHash;
        var result = new List<PoolSwap>();
        foreach (var trade in trades.EnumerateArray())
        {
            var id = Text(trade, "id");
            var attributes = Field(trade, "attributes");
            var hash = Text(attributes, "tx_hash");
            if (string.IsNullOrEmpty(id) || hash is null || !hashPattern.IsMatch(hash) ||
                !DateTimeOffset.TryParse(Text(attributes, "block_timestamp"), CultureInfo.InvariantCulture,
                    DateTimeStyles.AssumeUniversal, out var occurredAt)) continue;

            var buy = Matches(Field(attributes, "to_token_address"), token, network.AddressComparison);
            var sell = Matches(Field(attributes, "from_token_address"), token, network.AddressComparison);
            if (buy == sell || Number(attributes, buy ? "to_token_amount" : "from_token_amount")
                is not { } amount || amount == 0) continue;
            result.Add(new(id, hash, occurredAt, buy ? "Buy" : "Sell", amount, Number(attributes, "volume_in_usd"),
                Number(attributes, buy ? "price_to_in_usd" : "price_from_in_usd")));
        }

        return result.OrderByDescending(swap => swap.OccurredAt).DistinctBy(swap => swap.Id).Take(limit).ToArray();
    }
}
