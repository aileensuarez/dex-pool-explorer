namespace Core.Backend.Api;

public sealed class PoolComparisonApi(PoolComparison comparison, PoolDirectory directory) : IApi
{
    public void Map(IEndpointRouteBuilder api)
    {
        api.MapGet("/search", async (string? q, string? network, HttpContext context) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            var chain = PoolNetwork.Find(network);
            if (chain is null) return Results.BadRequest(new { error = "Choose Ethereum, Base, or Solana." });
            var query = q?.Trim() ?? "";
            if (!PoolDirectory.IsQuery(chain, query))
                return Results.BadRequest(new { error = $"Enter a token pair or a valid {chain.Name} pool address." });

            try
            {
                return Results.Ok(await directory.Search(chain, query, context.RequestAborted));
            }
            catch (HttpRequestException)
            {
                return Results.Json(new { error = "Pool search is temporarily unavailable." }, statusCode: 503);
            }
        });

        api.MapGet("/{id}", async (string id, string? network, string? skipProviders, HttpContext context) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            var chain = PoolNetwork.Find(network);
            if (chain is null) return Results.BadRequest(new { error = "Choose Ethereum, Base, or Solana." });
            var skip = skipProviders?.Split(',');
            if (skip is not null && (skip.Length > 3 || skip.Any(provider => !PoolComparison.IsProvider(provider))))
                return Results.BadRequest(new { error = "Choose supported providers to skip." });
            try
            {
                var snapshot = await comparison.Get(chain, id, context.RequestAborted, skip);
                return snapshot is null ? Results.NotFound(new { error = "Unknown pool" }) : Results.Ok(snapshot);
            }
            catch (HttpRequestException)
            {
                return Results.Json(new { error = "Pool lookup is temporarily unavailable." }, statusCode: 503);
            }
        });

        api.MapGet("/{id}/providers/{provider}", async (string id, string provider, string? network, bool? manual, HttpContext context) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            var chain = PoolNetwork.Find(network);
            if (chain is null || !PoolComparison.IsProvider(provider) ||
                (PoolDirectory.FindCurated(chain, id) is null && !chain.IsAddress(id)))
                return Results.BadRequest(new { error = "Choose a valid pool and provider." });

            var reading = await comparison.Retry(chain, id, provider, context.RequestAborted, manual == true);
            return reading is null
                ? Results.Conflict(new { error = "Refresh the comparison before retrying this provider." })
                : Results.Ok(reading);
        });
    }
}
