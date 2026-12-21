using Core.Backend;

namespace Features.GapCollector.Backend.Api;

public sealed class CollectedGapsApi(GapCaptureStore store, GapCollectorWorker collector) : IApi
{
    public void Map(IEndpointRouteBuilder api)
    {
        api.MapGet("/", async (string? range, HttpContext context) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            var days = range switch { null or "24h" => 1, "7d" => 7, _ => 0 };
            if (days == 0) return Results.BadRequest(new { error = "Choose 24h or 7d." });

            var through = DateTimeOffset.UtcNow;
            var from = through.AddDays(-days);
            try
            {
                var captures = await store.Read(from, through, context.RequestAborted);
                return Results.Ok(new
                {
                    collector.Enabled, collector.Error, intervalMinutes = GapCaptureStore.IntervalMinutes,
                    from, through, captures, left = GapCollectorWorker.Ethereum, right = GapCollectorWorker.Base
                });
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            {
                return Results.Json(new { error = "The local history could not be read." }, statusCode: 503);
            }
        });
    }
}
