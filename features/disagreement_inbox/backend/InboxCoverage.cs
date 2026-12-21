using Features.GapCollector.Backend;

namespace Features.DisagreementInbox.Backend;

public sealed record ProviderCoverage(string Provider, int UsableCaptures, int RetainedIncidents);
public sealed record CoverageWindow(DateTimeOffset From, DateTimeOffset Through, int Scheduled, int Saved, ProviderCoverage[] Providers);
public sealed record InboxCoverage(CoverageWindow Day, CoverageWindow Week)
{
    public static InboxCoverage Summarize(CollectedInterval[] intervals, DisagreementEvent[] events, DateTimeOffset now)
    {
        var end = GapCaptureStore.Slot(now);
        CoverageWindow Window(int days)
        {
            var start = end - days * 86_400;
            var saved = intervals.Where(item => item.Slot >= start && item.Slot < end).ToArray();
            var retained = events.Where(item =>
            {
                var at = item.Trigger.CapturedAt.ToUnixTimeSeconds();
                return at >= start && at < end;
            }).ToArray();
            return new(DateTimeOffset.FromUnixTimeSeconds(start), DateTimeOffset.FromUnixTimeSeconds(end),
                days * 86_400 / GapCaptureStore.IntervalSeconds, saved.Length,
                DisagreementDetector.Providers.Select(provider => new ProviderCoverage(provider,
                    saved.Count(item => DisagreementDetector.ReadObservation(item.Capture, provider) is not null),
                    retained.Count(item => item.Provider == provider))).ToArray());
        }

        return new(Window(1), Window(7));
    }
}
