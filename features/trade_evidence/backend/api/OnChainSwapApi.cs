using Core.Backend;

namespace Features.TradeEvidence.Backend.Api;

public sealed class OnChainSwapApi(OnChainSwapEvidence onChain) : IApi
{
    public void Map(IEndpointRouteBuilder api)
    {
        api.MapGet("", async (string address, string? network, HttpContext context) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            var chain = PoolNetwork.Find(network);
            if (chain is null || !chain.IsAddress(address))
                return Results.BadRequest(new { error = "Choose a valid pool address and network." });
            if (PoolDirectory.FindCurated(chain, address) is not { OnChainSwapEvidence: true } pool)
                return Results.NotFound(new { error = "On-chain evidence is available for the supported WETH/USDC pools." });

            return Results.Ok(await onChain.Get(pool, context.RequestAborted));
        });
    }
}
