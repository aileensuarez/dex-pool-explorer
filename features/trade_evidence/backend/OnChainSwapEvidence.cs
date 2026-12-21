using Core.Backend;
using Microsoft.Extensions.Caching.Memory;
using System.Globalization;
using System.Net.Http.Json;
using System.Numerics;
using System.Text.Json;
using static Core.Backend.ProviderJson;

namespace Features.TradeEvidence.Backend;

public sealed record OnChainSwap(decimal PriceUsdcPerWeth, long BlockNumber, DateTimeOffset BlockTime, string TransactionHash);
public sealed record OnChainSwapResult(OnChainSwap? Swap, string? Error = null);

public sealed class OnChainSwapEvidence(IHttpClientFactory clients, TimeProvider? clock = null) : IDisposable
{
    // Uniswap v3 Swap(address,address,int256,int256,uint160,uint128,int24).
    internal const string SwapTopic = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";
    private static readonly string[] EthereumRpc = ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org"];
    private static readonly string[] BaseRpc = ["https://base-rpc.publicnode.com", "https://mainnet.base.org"];
    private static readonly string[] EthereumCaptureRpc = ["https://ethereum-rpc.publicnode.com", "https://gateway.tenderly.co/public/mainnet"];
    private static readonly string[] BaseCaptureRpc = ["https://base-rpc.publicnode.com", "https://gateway.tenderly.co/public/base"];
    private static readonly int[] BlockBatches = [32, 96, 384];
    private const int DisplayScale = 100_000_000;
    private static readonly BigInteger PriceScale = BigInteger.Pow(10, 12) * DisplayScale;
    private readonly MemoryCache cache = new(new MemoryCacheOptions { SizeLimit = 64 });
    private readonly object cacheLock = new();
    private readonly TimeProvider time = clock ?? TimeProvider.System;

    private sealed class CachedSwap
    {
        public SemaphoreSlim Gate { get; } = new(1);
        public OnChainSwapResult? Result { get; set; }
        public DateTimeOffset RefreshAfter { get; set; }
    }

    private sealed record SwapLog(long Block, long Index, string BlockHash, string TransactionHash, decimal Price);

    public async Task<OnChainSwapResult> Get(Pool pool, CancellationToken cancellation)
    {
        if (!pool.OnChainSwapEvidence || pool.QuoteAddress is null || pool.Network is not ("ethereum" or "base"))
            return new(null, "This pool does not support on-chain swap evidence.");

        CachedSwap cached;
        lock (cacheLock)
        {
            cached = cache.GetOrCreate((pool.Network, pool.Address), entry =>
            {
                entry.Size = 1;
                entry.SlidingExpiration = TimeSpan.FromMinutes(2);
                return new CachedSwap();
            })!;
        }
        await cached.Gate.WaitAsync(cancellation);
        try
        {
            if (cached.Result is { } recent && time.GetUtcNow() < cached.RefreshAfter) return recent;

            using var client = clients.CreateClient("pool-data");
            var result = await ReadLatest(client, pool, cancellation);
            cached.RefreshAfter = time.GetUtcNow().AddSeconds(30);
            return cached.Result = result;
        }
        finally
        {
            cached.Gate.Release();
        }
    }

    public void Dispose() => cache.Dispose();

    public async Task<OnChainSwapResult> GetAtOrBefore(Pool pool, DateTimeOffset capturedAt, CancellationToken cancellation)
    {
        if (!pool.OnChainSwapEvidence || pool.QuoteAddress is null || pool.Network is not ("ethereum" or "base"))
            return new(null, "This pool does not support on-chain swap evidence.");

        using var client = clients.CreateClient("pool-data");
        foreach (var endpoint in pool.Network == "ethereum" ? EthereumCaptureRpc : BaseCaptureRpc)
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
            timeout.CancelAfter(TimeSpan.FromSeconds(18));
            try
            {
                return new(await FindHistoricalSwap(client, endpoint, pool, capturedAt, timeout.Token));
            }
            catch (Exception error) when (!cancellation.IsCancellationRequested &&
                error is HttpRequestException or JsonException or OperationCanceledException)
            {
                // Retry a bounded lookup on the other public RPC.
            }
        }

        return new(null, "Public RPCs could not load swap evidence for this capture.");
    }

    private sealed record ChainBlock(long Number, DateTimeOffset At, string Hash);

    private static async Task<ChainBlock> BlockAt(HttpClient client, string endpoint, string tag, CancellationToken cancellation)
    {
        var block = await Rpc(client, endpoint, "eth_getBlockByNumber", [tag, false], cancellation);
        if (Quantity(Field(block, "number")) is not { } number ||
            (tag != "latest" && Hex(number) != tag) ||
            Quantity(Field(block, "timestamp")) is not { } timestamp || timestamp > 253402300799 ||
            HexValue(block, "hash", 64) is not { } hash)
            throw new JsonException("Invalid RPC block.");

        return new(number, DateTimeOffset.FromUnixTimeSeconds(timestamp), hash);
    }

    private static async Task<OnChainSwap?> FindHistoricalSwap(HttpClient client, string endpoint, Pool pool,
        DateTimeOffset capturedAt, CancellationToken cancellation)
    {
        var head = await BlockAt(client, endpoint, "latest", cancellation);
        var earliest = capturedAt.AddMinutes(-5);
        if (head.At <= capturedAt) throw new JsonException("RPC head has not passed the capture.");

        // Start near the target time, then widen to a known block bound when the estimate is off.
        var secondsPerBlock = pool.Network == "ethereum" ? 12 : 2;
        var guess = Math.Clamp(head.Number - (long)((head.At - capturedAt).TotalSeconds / secondsPerBlock), 0, head.Number);
        var low = Math.Max(0, guess - 256);
        var high = Math.Min(head.Number, guess + 256);
        if ((await BlockAt(client, endpoint, Hex(low), cancellation)).At > capturedAt) low = 0;
        if (high < head.Number && (await BlockAt(client, endpoint, Hex(high), cancellation)).At <= capturedAt)
            high = head.Number;

        while (low < high)
        {
            var mid = low + (high - low + 1) / 2;
            if ((await BlockAt(client, endpoint, Hex(mid), cancellation)).At <= capturedAt) low = mid;
            else high = mid - 1;
        }

        // Public endpoints cap log ranges, so scan backward in short batches until the time window ends.
        var batchSize = pool.Network == "ethereum" ? 32 : 50;
        for (var end = low; end >= 0;)
        {
            var start = Math.Max(0, end - batchSize + 1);
            var last = await LatestLog(client, endpoint, pool, start, end, cancellation);
            if (last is not null)
            {
                var swap = await VerifiedSwap(client, endpoint, last, cancellation);
                if (swap.BlockTime > capturedAt) throw new JsonException("Swap is after the capture.");
                return swap.BlockTime >= earliest ? swap : null;
            }
            if (start == 0 || (await BlockAt(client, endpoint, Hex(start), cancellation)).At < earliest) break;
            end = start - 1;
        }
        return null;
    }

    private static async Task<OnChainSwapResult> ReadLatest(HttpClient client, Pool pool, CancellationToken cancellation)
    {
        foreach (var endpoint in pool.Network == "ethereum" ? EthereumRpc : BaseRpc)
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
            timeout.CancelAfter(TimeSpan.FromSeconds(4));
            try
            {
                return new(await FindSwap(client, endpoint, pool, timeout.Token));
            }
            catch (Exception error) when (!cancellation.IsCancellationRequested &&
                error is HttpRequestException or JsonException or OperationCanceledException)
            {
                // Inconsistent or unavailable public RPC responses can be retried on the other endpoint.
            }
        }

        return new(null, "Public RPCs could not load an on-chain swap. Try again shortly.");
    }

    private static async Task<OnChainSwap?> FindSwap(HttpClient client, string endpoint, Pool pool, CancellationToken cancellation)
    {
        var head = await Rpc(client, endpoint, "eth_blockNumber", [], cancellation);
        var end = Quantity(head) ?? throw new JsonException("Missing RPC chain head.");
        foreach (var count in BlockBatches)
        {
            var start = Math.Max(0, end - count + 1);
            var latest = await LatestLog(client, endpoint, pool, start, end, cancellation);
            if (latest is not null) return await VerifiedSwap(client, endpoint, latest, cancellation);

            if (start == 0) break;
            end = start - 1;
        }

        return null;
    }

    private static async Task<SwapLog?> LatestLog(HttpClient client, string endpoint, Pool pool, long start, long end,
        CancellationToken cancellation)
    {
        // Uniswap v3 orders token0 and token1 by address. Curated pools use canonical WETH and USDC.
        var wethIsToken0 = string.Compare(pool.BaseAddress, pool.QuoteAddress, StringComparison.OrdinalIgnoreCase) < 0;
        var logs = await Rpc(client, endpoint, "eth_getLogs", [new
        {
            address = pool.Address, fromBlock = Hex(start), toBlock = Hex(end), topics = new[] { SwapTopic }
        }], cancellation);
        if (logs.ValueKind != JsonValueKind.Array) throw new JsonException("Invalid RPC log list.");
        return logs.EnumerateArray().Select(log => ReadSwapLog(log, pool.Address, wethIsToken0))
            .Where(log => log is not null && log.Block >= start && log.Block <= end)
            .OrderByDescending(log => log!.Block).ThenByDescending(log => log!.Index).FirstOrDefault();
    }

    private static async Task<OnChainSwap> VerifiedSwap(HttpClient client, string endpoint, SwapLog log,
        CancellationToken cancellation)
    {
        var block = await BlockAt(client, endpoint, Hex(log.Block), cancellation);
        if (!string.Equals(block.Hash, log.BlockHash, StringComparison.OrdinalIgnoreCase))
            throw new JsonException("RPC block does not match the swap log.");

        return new(log.Price, log.Block, block.At, log.TransactionHash);
    }

    private static SwapLog? ReadSwapLog(JsonElement log, string address, bool wethIsToken0)
    {
        var topics = Field(log, "topics");
        if (Field(log, "removed").ValueKind == JsonValueKind.True || !Matches(Field(log, "address"), address) ||
            topics.ValueKind != JsonValueKind.Array || topics.GetArrayLength() != 3 || !Matches(topics[0], SwapTopic) ||
            Quantity(Field(log, "blockNumber")) is not { } block || Quantity(Field(log, "logIndex")) is not { } index ||
            HexValue(log, "blockHash", 64) is not { } blockHash ||
            HexValue(log, "transactionHash", 64) is not { } transactionHash ||
            HexValue(log, "data", 320) is not { } data)
            return null;

        var amount0 = new BigInteger(Convert.FromHexString(data.AsSpan(2, 64)), isBigEndian: true);
        var amount1 = new BigInteger(Convert.FromHexString(data.AsSpan(66, 64)), isBigEndian: true);
        if (amount0.IsZero || amount1.IsZero || amount0.Sign == amount1.Sign) return null;

        var weth = BigInteger.Abs(wethIsToken0 ? amount0 : amount1);
        var usdc = BigInteger.Abs(wethIsToken0 ? amount1 : amount0);
        // WETH uses 18 decimals and USDC uses 6. The ratio is the realized swap price.
        var scaledPrice = (usdc * PriceScale + weth / 2) / weth;
        return scaledPrice > 0 && scaledPrice <= (BigInteger)decimal.MaxValue
            ? new(block, index, blockHash, transactionHash, (decimal)scaledPrice / DisplayScale) : null;
    }

    private static string? HexValue(JsonElement objectValue, string property, int digits) =>
        Text(objectValue, property) is { } value && value.Length == digits + 2 &&
        value.StartsWith("0x", StringComparison.Ordinal) && value.Skip(2).All(Uri.IsHexDigit) ? value : null;

    private static long? Quantity(JsonElement value) => value.ValueKind == JsonValueKind.String &&
        value.GetString() is { } text && text.StartsWith("0x", StringComparison.Ordinal) &&
        long.TryParse(text.AsSpan(2), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out var number) &&
        number >= 0 ? number : null;

    private static string Hex(long number) => $"0x{number:x}";

    private static async Task<JsonElement> Rpc(HttpClient client, string endpoint, string method, object[] parameters,
        CancellationToken cancellation)
    {
        using var response = await client.PostAsJsonAsync(endpoint, new
        {
            jsonrpc = "2.0", id = 1, method, @params = parameters
        }, cancellation);
        response.EnsureSuccessStatusCode();
        await using var stream = await response.Content.ReadAsStreamAsync(cancellation);
        using var document = await JsonDocument.ParseAsync(stream, cancellationToken: cancellation);
        var result = Field(document.RootElement, "result");
        if (result.ValueKind is JsonValueKind.Undefined or JsonValueKind.Null)
            throw new JsonException("Public RPC did not return a result.");
        return result.Clone();
    }
}
