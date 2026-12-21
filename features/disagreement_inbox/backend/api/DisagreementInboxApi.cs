using Core.Backend;
using Features.GapCollector.Backend;

namespace Features.DisagreementInbox.Backend.Api;

public sealed class DisagreementInboxApi(DisagreementMonitor monitor, GapCollectorWorker collector) : IApi
{
    public void Map(IEndpointRouteBuilder api)
    {
        api.MapGet("/", (HttpContext context) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            var inbox = monitor.Current;
            var now = DateTimeOffset.UtcNow;
            var collectionCurrent = collector.Enabled && collector.Error is null && inbox.Error is null &&
                inbox.State.LastSlot is { } slot && now.ToUnixTimeSeconds() < slot + GapCaptureStore.IntervalSeconds + 60;
            return Results.Ok(new
            {
                inbox.Ready, inbox.Error, collector.Enabled, inbox.State.LastCapturedAt, collectionCurrent, inbox.Coverage,
                collectorError = collector.Error,
                inbox.State.Events, threshold = DisagreementDetector.Threshold, minimumCaptures = DisagreementDetector.MinimumCaptures,
                left = GapCollectorWorker.Ethereum, right = GapCollectorWorker.Base
            });
        });
    }
}
