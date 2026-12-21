using Core.Backend;

namespace Features.TradeEvidence.Backend.Api;

public sealed class TradeEvidenceApi(PoolEvidence evidence) : IApi
{
    public void Map(IEndpointRouteBuilder api)
    {
        api.MapGet("", async (string address, string? network, string? token, HttpContext context) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            var chain = PoolNetwork.Find(network);
            if (chain is null || !chain.IsAddress(address) || token is null || !chain.IsAddress(token))
                return Results.BadRequest(new { error = "Choose a valid pool and token." });

            return Results.Ok(await evidence.Get(chain, chain.NormalizeAddress(address),
                chain.NormalizeAddress(token), context.RequestAborted));
        });
    }
}
