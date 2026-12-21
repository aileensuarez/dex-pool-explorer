using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using static Core.Backend.ProviderJson;

namespace Core.Backend;

public sealed record Pool(string Id, string Address, string? Fee, string BaseSymbol, string QuoteSymbol,
    string BaseAddress, string Dex = "Uniswap v3", string Network = "ethereum", string? QuoteAddress = null, bool OnChainSwapEvidence = false);
public sealed record PoolSearchResult(Pool Pool, decimal? Liquidity);

public sealed partial class PoolDirectory(IHttpClientFactory clients)
{
    private const string GeckoInclude = "include=base_token,quote_token";

    private static readonly Pool[] Curated = LoadPools();

    public static bool IsQuery(PoolNetwork network, string value) =>
        value.Length is >= 2 and <= 80 && (value.StartsWith("0x", StringComparison.OrdinalIgnoreCase)
            ? network.IsAddress(value) : PairQuery().IsMatch(value));

    public static Pool? FindCurated(PoolNetwork network, string id) =>
        Curated.FirstOrDefault(pool => pool.Network == network.Id &&
            (pool.Id == id || pool.Address.Equals(id, network.AddressComparison)));

    public async Task<Pool?> Resolve(PoolNetwork network, string address, CancellationToken cancellation) =>
        (await Search(network, address, cancellation)).FirstOrDefault()?.Pool;

    public async Task<PoolSearchResult[]> Search(PoolNetwork network, string query, CancellationToken cancellation)
    {
        if (!IsQuery(network, query)) throw new ArgumentException("Invalid pool search query.", nameof(query));
        using var client = clients.CreateClient("pool-data");
        if (network.IsAddress(query))
        {
            var address = network.NormalizeAddress(query);
            if (FindCurated(network, address) is { } curated) return [new(curated, null)];
            return await Find(client, network, network.DexPoolUrl(address),
                $"{network.GeckoPoolUrl(address)}?{GeckoInclude}", query, address, cancellation);
        }

        var encoded = Uri.EscapeDataString(query);
        return await Find(client, network, $"https://api.dexscreener.com/latest/dex/search?q={encoded}",
            $"https://api.geckoterminal.com/api/v2/search/pools?network={network.GeckoId}&{GeckoInclude}&query={encoded}",
            query, null, cancellation);
    }

    private static async Task<PoolSearchResult[]> Find(HttpClient client, PoolNetwork network, string dexUrl, string geckoUrl,
        string query, string? address, CancellationToken cancellation)
    {
        using var dex = await Fetch(client, dexUrl, cancellation);
        var results = dex is null ? [] : Filter(DexResults(dex.RootElement, network, address is null), query, address);
        if (results.Length > 0) return results;

        using var gecko = await Fetch(client, geckoUrl, cancellation);
        results = gecko is null ? [] : Filter(GeckoResults(gecko.RootElement, network, address is null), query, address);
        if (results.Length == 0 && (dex is null || gecko is null))
            throw new HttpRequestException("Pool discovery is unavailable.");
        return results;
    }

    private static PoolSearchResult[] Filter(IEnumerable<PoolSearchResult> results, string query, string? address)
    {
        if (address is not null)
            return results.Where(result => result.Pool.Address == address).Take(1).ToArray();

        var symbols = query.Split('/', StringSplitOptions.TrimEntries);
        if (symbols.Length == 2 && symbols.All(symbol => symbol.Length > 0))
            results = results.Where(result =>
                (Same(result.Pool.BaseSymbol, symbols[0]) && Same(result.Pool.QuoteSymbol, symbols[1])) ||
                (Same(result.Pool.BaseSymbol, symbols[1]) && Same(result.Pool.QuoteSymbol, symbols[0])));

        return results.OrderByDescending(result => result.Liquidity)
            .DistinctBy(result => result.Pool.Address).Take(10).ToArray();
    }

    private static async Task<JsonDocument?> Fetch(HttpClient client, string url, CancellationToken cancellation)
    {
        try
        {
            using var response = await client.GetAsync(url, cancellation);
            if (response.StatusCode == HttpStatusCode.NotFound) return JsonDocument.Parse("{}");
            response.EnsureSuccessStatusCode();
            await using var body = await response.Content.ReadAsStreamAsync(cancellation);
            return await JsonDocument.ParseAsync(body, cancellationToken: cancellation);
        }
        catch (Exception error) when (!cancellation.IsCancellationRequested &&
            error is HttpRequestException or TaskCanceledException or JsonException)
        {
            return null;
        }
    }

    private static IEnumerable<PoolSearchResult> DexResults(JsonElement root, PoolNetwork network, bool checkSymbols)
    {
        foreach (var pair in Items(Field(root, "pairs")))
        {
            if (!Matches(Field(pair, "chainId"), network.Id)) continue;
            var labels = Items(Field(pair, "labels"));
            var version = labels.FirstOrDefault(label => label.ValueKind == JsonValueKind.String &&
                label.GetString() is "v2" or "v3");
            var dex = Text(pair, "dexId");
            if (version.ValueKind == JsonValueKind.String && dex is not null) dex += " " + version.GetString();
            var token = Field(pair, "baseToken");
            var quote = Field(pair, "quoteToken");
            if (ReadPool(network, Text(pair, "pairAddress"), token, quote, dex, null, checkSymbols) is { } pool)
                yield return new(pool, Number(Field(pair, "liquidity"), "usd"));
        }
    }

    private static IEnumerable<PoolSearchResult> GeckoResults(JsonElement root, PoolNetwork network, bool checkSymbols)
    {
        var tokens = Items(Field(root, "included")).Where(entry => Matches(Field(entry, "type"), "token")).ToArray();
        var data = Field(root, "data");
        foreach (var pair in data.ValueKind == JsonValueKind.Object ? new[] { data } : Items(data))
        {
            if (Text(pair, "id") is not { } poolId || !poolId.StartsWith(network.GeckoId + "_", StringComparison.Ordinal))
                continue;
            var relationships = Field(pair, "relationships");
            string? Id(string key) => Text(Field(Field(relationships, key), "data"), "id");
            JsonElement Token(string key) => Id(key) is { } id
                ? Field(tokens.FirstOrDefault(entry => Matches(Field(entry, "id"), id, network.AddressComparison)), "attributes") : default;
            var token = Token("base_token");
            var quote = Token("quote_token");
            var attributes = Field(pair, "attributes");
            var fee = (Text(attributes, "name") ?? "").Split(' ').Last();
            if (ReadPool(network, Text(attributes, "address"), token, quote,
                Id("dex"), FeeLabel().IsMatch(fee) ? fee : null, checkSymbols) is { } pool)
                yield return new(pool, Number(attributes, "reserve_in_usd"));
        }
    }

    private static Pool? ReadPool(PoolNetwork network, string? address, JsonElement baseToken, JsonElement quoteToken,
        string? dex, string? fee, bool checkSymbols)
    {
        var baseAddress = Text(baseToken, "address");
        var quoteAddress = Text(quoteToken, "address");
        var token = Text(baseToken, "symbol");
        var quote = Text(quoteToken, "symbol");
        if (!network.IsAddress(address) || !network.IsAddress(baseAddress) || !DisplayText(token, 24) ||
            !DisplayText(quote, 24) || !DisplayText(dex, 48)) return null;

        if (checkSymbols && network == PoolNetwork.Solana &&
            (!MatchesSolanaSymbol(token!, baseAddress) || !MatchesSolanaSymbol(quote!, quoteAddress)))
            return null;

        var id = network.NormalizeAddress(address!);
        var dexLabel = dex!.Replace('-',' ').Replace('_',' ');
        dexLabel = char.ToUpperInvariant(dexLabel[0]) + dexLabel[1..];
        return FindCurated(network, id) ?? new Pool(id, id, fee, token!, quote!, network.NormalizeAddress(baseAddress!),
            dexLabel, network.Id, network.IsAddress(quoteAddress) ? network.NormalizeAddress(quoteAddress!) : null);
    }

    // Tickers can be reused. For these Solana symbols, use the published mint addresses.
    private static bool MatchesSolanaSymbol(string symbol, string? address) => symbol.ToUpperInvariant() switch
    {
        "SOL" or "WSOL" => address is "So11111111111111111111111111111111111111112" or
            "9pan9bMn5HatX4EJdBwg9VgCa7Uz5HLN1m5D3NdXejP",
        "USDC" => address == "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        _ => true
    };

    private static bool DisplayText(string? value, int limit) =>
        value is { Length: > 0 } && value.Length <= limit && !string.IsNullOrWhiteSpace(value) && !value.Any(char.IsControl);

    private static bool Same(string a, string b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);
    private static IEnumerable<JsonElement> Items(JsonElement node) =>
        node.ValueKind == JsonValueKind.Array ? node.EnumerateArray() : [];

    private static Pool[] LoadPools()
    {
        using var catalog = typeof(PoolDirectory).Assembly.GetManifestResourceStream("core.pools.json")
            ?? throw new InvalidOperationException("The pool catalog is missing.");
        return JsonSerializer.Deserialize<Pool[]>(catalog, new JsonSerializerOptions(JsonSerializerDefaults.Web))
            ?? throw new InvalidOperationException("The pool catalog is invalid.");
    }

    [GeneratedRegex(@"\A[\p{L}\p{N} $._/\-]+\z")]
    private static partial Regex PairQuery();

    [GeneratedRegex(@"\A[0-9]{1,2}(?:\.[0-9]{1,5})?%\z")]
    private static partial Regex FeeLabel();
}
