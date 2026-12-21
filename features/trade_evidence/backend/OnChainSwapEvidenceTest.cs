using Core.Backend;
using System.Net;
using System.Numerics;
using System.Text.Json;
using System.Globalization;

namespace Features.TradeEvidence.Backend;

public sealed class OnChainSwapEvidenceTest
{
    [Theory]
    [InlineData("ethereum", "weth-usdc-005", false)]
    [InlineData("base", "base-weth-usdc-005", true)]
    public async Task LatestValidEventUsesActualTokenAmountsAndMatchedBlock(string chain, string id, bool wethIsToken0)
    {
        var pool = PoolDirectory.FindCurated(PoolNetwork.Find(chain)!, id)!;
        var rpc = new SwapRpc(pool.Address, wethIsToken0);
        var evidence = new OnChainSwapEvidence(rpc);

        var result = await evidence.Get(pool, default);

        var swap = Assert.IsType<OnChainSwap>(result.Swap);
        Assert.Equal(1550.125m, swap.PriceUsdcPerWeth);
        Assert.Equal(255, swap.BlockNumber);
        Assert.Equal(DateTimeOffset.FromUnixTimeSeconds(1_700_000_000), swap.BlockTime);
        Assert.Equal(SwapRpc.LatestTransaction, swap.TransactionHash);
        Assert.Same(result, await evidence.Get(pool, default));
        Assert.Equal(3, rpc.RequestCount);
    }

    [Fact]
    public async Task UnsupportedPoolDoesNotCallPublicRpc()
    {
        var pool = PoolDirectory.FindCurated(PoolNetwork.Solana, "solana-sol-usdc-orca")!;
        var rpc = new SwapRpc(pool.Address, true);
        Assert.Null((await new OnChainSwapEvidence(rpc).Get(pool, default)).Swap);
        Assert.Equal(0, rpc.RequestCount);
    }

    [Theory]
    [InlineData(239, true)]
    [InlineData(199, false)]
    public async Task CaptureUsesTheNewestPrecedingSwapWithinFiveMinutes(int previousBlock, bool expected)
    {
        var pool = PoolDirectory.FindCurated(PoolNetwork.Find("base")!, "base-weth-usdc-030")!;
        var rpc = new SwapRpc(pool.Address, true, previousBlock);
        var capture = SwapRpc.BlockTime(300).AddMilliseconds(123);

        var result = await new OnChainSwapEvidence(rpc).GetAtOrBefore(pool, capture, default);

        Assert.Null(result.Error);
        if (expected)
        {
            var swap = Assert.IsType<OnChainSwap>(result.Swap);
            Assert.Equal(previousBlock, swap.BlockNumber);
            Assert.Equal(SwapRpc.LatestTransaction, swap.TransactionHash);
            Assert.Equal(1550.125m, swap.PriceUsdcPerWeth);
            Assert.Equal(SwapRpc.BlockTime(previousBlock), swap.BlockTime);
        }
        else Assert.Null(result.Swap);
    }

    private sealed class SwapRpc(string address, bool wethIsToken0, int? previousBlock = null) : HttpMessageHandler, IHttpClientFactory
    {
        private const string SwapTopic = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";
        public static readonly string LatestTransaction = "0x" + new string('a', 64);
        private static readonly string BlockHash = "0x" + new string('b', 64);
        public int RequestCount { get; private set; }
        public static DateTimeOffset BlockTime(long block) => DateTimeOffset.FromUnixTimeSeconds(1_700_000_000 + block * 3);

        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            RequestCount++;
            using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(cancellationToken));
            var root = body.RootElement;
            var method = root.GetProperty("method").GetString();
            if (previousBlock is { } recordedBlock)
            {
                var args = root.GetProperty("params");
                if (method == "eth_getBlockByNumber")
                {
                    var tag = args[0].GetString()!;
                    var block = tag == "latest" ? 350 : int.Parse(tag.AsSpan(2), NumberStyles.HexNumber);
                    return Json(new { timestamp = Hex(BlockTime(block).ToUnixTimeSeconds()), number = Hex(block), hash = BlockHash });
                }
                Assert.Equal("eth_getLogs", method);
                var filter = args[0];
                var from = int.Parse(filter.GetProperty("fromBlock").GetString()!.AsSpan(2), NumberStyles.HexNumber);
                var to = int.Parse(filter.GetProperty("toBlock").GetString()!.AsSpan(2), NumberStyles.HexNumber);
                Assert.True(to - from < 50);
                Assert.True(to <= 300);
                var future = Log("0x1", Hex(301), "0x" + new string('c', 64), 100, false);
                return Json(recordedBlock >= from && recordedBlock <= to
                    ? new[] { future, Log("0x2", Hex(recordedBlock), LatestTransaction, 1_550_125_000, false) }
                    : new[] { future });
            }
            if (method == "eth_getLogs")
            {
                var filter = root.GetProperty("params")[0];
                Assert.Equal(address, filter.GetProperty("address").GetString());
                Assert.Equal(SwapTopic, filter.GetProperty("topics")[0].GetString());
            }
            object result = method switch
            {
                "eth_blockNumber" => "0x100",
                "eth_getLogs" => new[]
                {
                    Log("0x1", "0xfe", LatestTransaction, 250, false),
                    Log("0xa", "0xff", LatestTransaction, 1_550_125_000, false),
                    Log("0x2", "0xff", "0x" + new string('c', 64), 100, false),
                    Log("0x1", "0x100", LatestTransaction, 10, true)
                },
                "eth_getBlockByNumber" => new { timestamp = "0x6553f100", number = "0xff", hash = BlockHash },
                _ => throw new InvalidOperationException()
            };
            return Json(result);
        }

        private static string Hex(long number) => $"0x{number:x}";
        private static HttpResponseMessage Json(object result) =>
            new(HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(new { result })) };

        private object Log(string logIndex, string blockNumber, string transactionHash, long usdc, bool removed)
        {
            var weth = -BigInteger.Pow(10, 18);
            var (amount0, amount1) = wethIsToken0 ? (weth, new BigInteger(usdc)) : (new BigInteger(usdc), weth);
            return new
            {
                address, blockNumber, logIndex, transactionHash, removed, blockHash = BlockHash,
                topics = new[] { SwapTopic, BlockHash, BlockHash },
                data = "0x" + Word(amount0) + Word(amount1) + new string('0', 192)
            };
        }

        private static string Word(BigInteger amount) => Convert.ToHexString(amount.ToByteArray(isBigEndian: true))
            .PadLeft(64, amount.Sign < 0 ? 'F' : '0');
    }
}
