using Core.Backend;
using Features.GapCollector.Backend;
using System.Text.Json.Serialization;

namespace Features.DisagreementInbox.Backend;

public sealed record GapObservation(DateTimeOffset CapturedAt, decimal Ethereum, decimal Base,
    DateTimeOffset? EthereumFetchedAt = null, DateTimeOffset? BaseFetchedAt = null)
{
    [JsonIgnore] public decimal Dollars => Base - Ethereum;
    [JsonIgnore] public double RelativeGap => (double)Dollars / (double)Ethereum;
    [JsonIgnore] public bool AboveThreshold => Math.Abs(Dollars) > Ethereum * DisagreementDetector.Threshold;
}

public sealed record IncidentTimeline(GapObservation[] Qualifying, GapObservation Peak, GapObservation LatestAbove,
    GapObservation? Resolution = null, DateTimeOffset? InterruptedAt = null)
{
    [JsonIgnore] public bool IsOpen => Resolution is null && InterruptedAt is null;
}

public sealed record GapStreak(string Provider, int Count, DateTimeOffset StartedAt, GapObservation[]? Qualifying = null);
public sealed record DisagreementEvent(string Provider, DateTimeOffset StartedAt, decimal Dollars, double RelativeGap,
    CollectedCapture Trigger, ArchivedSwapEvidence? EthereumSwap = null, ArchivedSwapEvidence? BaseSwap = null,
    IncidentTimeline? Timeline = null);

public sealed record InboxState(long? LastSlot, DateTimeOffset? LastCapturedAt, GapStreak[] Streaks, DisagreementEvent[] Events)
{
    public static InboxState Empty { get; } = new(null, null, [], []);
}

public static class DisagreementDetector
{
    internal static IReadOnlyList<string> Providers { get; } = ["dexscreener", "geckoterminal", "dexpaprika"];
    public const decimal Threshold = .001m;
    public const int MinimumCaptures = 3;
    private const int MaxEvents = 100;

    public static InboxState Advance(InboxState state, CollectedInterval interval)
    {
        if (state.LastSlot is { } last && interval.Slot <= last) return state;

        var capture = interval.Capture;
        var consecutive = interval.Slot == state.LastSlot + GapCaptureStore.IntervalSeconds;
        var streaks = new List<GapStreak>();
        var newEvents = new List<DisagreementEvent>();
        var events = state.Events;
        foreach (var provider in Providers)
        {
            var observation = ReadObservation(capture, provider);
            var activeIndex = Array.FindIndex(events, item => item.Provider == provider && item.Timeline is { IsOpen: true });
            if (activeIndex >= 0)
            {
                var active = events[activeIndex];
                var timeline = active.Timeline!;
                if (!consecutive && state.LastSlot is { } lastSlot)
                    timeline = timeline with { InterruptedAt = DateTimeOffset.FromUnixTimeSeconds(lastSlot + GapCaptureStore.IntervalSeconds) };
                else if (observation is null)
                    timeline = timeline with { InterruptedAt = capture.CapturedAt };
                else if (!observation.AboveThreshold)
                    timeline = timeline with { Resolution = observation };
                else
                    timeline = timeline with { LatestAbove = observation, Peak = LargerGap(timeline.Peak, observation) };

                if (ReferenceEquals(events, state.Events)) events = (DisagreementEvent[])events.Clone();
                events[activeIndex] = active with { Timeline = timeline };
            }

            if (observation is not { AboveThreshold: true }) continue;
            var previous = consecutive ? state.Streaks.FirstOrDefault(streak => streak.Provider == provider) : null;
            if (previous is { Count: MinimumCaptures })
            {
                streaks.Add(previous);
                continue;
            }
            var qualifying = previous?.Qualifying ?? [];
            qualifying = [.. qualifying, observation];
            var startedAt = qualifying[0].CapturedAt;
            streaks.Add(new GapStreak(provider, qualifying.Length, startedAt, qualifying));
            if (qualifying.Length == MinimumCaptures)
            {
                var timeline = new IncidentTimeline(qualifying, qualifying.Aggregate(LargerGap), observation);
                newEvents.Add(new DisagreementEvent(provider, startedAt, observation.Dollars, observation.RelativeGap, capture, Timeline: timeline));
            }
        }

        return new InboxState(interval.Slot, capture.CapturedAt, [.. streaks],
            newEvents.Count == 0 ? events : [.. newEvents.Concat(events).Take(MaxEvents)]);
    }

    public static InboxState RestoreTimelines(InboxState state, CollectedInterval[] intervals)
    {
        state = RestoreMissingTimelines(state, intervals);
        static bool MissingTime(GapObservation observation) =>
            observation.EthereumFetchedAt is null || observation.BaseFetchedAt is null;
        if (!state.Events.Any(item => item.Timeline is { } timeline &&
                (timeline.Qualifying.Any(MissingTime) || MissingTime(timeline.Peak) || MissingTime(timeline.LatestAbove) ||
                    timeline.Resolution is { } resolution && MissingTime(resolution))) &&
            !state.Streaks.Any(streak => streak.Qualifying?.Any(MissingTime) == true)) return state;

        var savedCaptures = intervals.ToLookup(interval => interval.Capture.CapturedAt, interval => interval.Capture);
        GapObservation RestoreTimes(string provider, GapObservation observation, CollectedCapture? trigger = null)
        {
            if (!MissingTime(observation)) return observation;
            var capture = trigger?.CapturedAt == observation.CapturedAt ? trigger : savedCaptures[observation.CapturedAt].FirstOrDefault();
            if (capture is null || ReadObservation(capture, provider) is not { } saved ||
                saved.Ethereum != observation.Ethereum || saved.Base != observation.Base) return observation;
            return observation with
            {
                EthereumFetchedAt = observation.EthereumFetchedAt ?? saved.EthereumFetchedAt,
                BaseFetchedAt = observation.BaseFetchedAt ?? saved.BaseFetchedAt
            };
        }

        var events = state.Events.Select(item =>
        {
            if (item.Timeline is not { } timeline) return item;
            GapObservation Restore(GapObservation observation) => RestoreTimes(item.Provider, observation, item.Trigger);
            return item with
            {
                Timeline = timeline with
                {
                    Qualifying = timeline.Qualifying.Select(Restore).ToArray(),
                    Peak = Restore(timeline.Peak),
                    LatestAbove = Restore(timeline.LatestAbove),
                    Resolution = timeline.Resolution is { } resolution ? Restore(resolution) : null
                }
            };
        }).ToArray();
        var streaks = state.Streaks.Select(streak => streak.Qualifying is { } qualifying
            ? streak with { Qualifying = qualifying.Select(observation => RestoreTimes(streak.Provider, observation)).ToArray() }
            : streak).ToArray();
        return state with { Events = events, Streaks = streaks };
    }

    private static InboxState RestoreMissingTimelines(InboxState state, CollectedInterval[] intervals)
    {
        if (state.Events.All(item => item.Timeline is not null) && state.Streaks.All(streak => streak.Qualifying is not null))
            return state;

        var replay = intervals.TakeWhile(interval => interval.Slot <= state.LastSlot).Aggregate(InboxState.Empty, Advance);
        var timelines = replay.Events.ToDictionary(item => (item.Provider, item.Trigger.CapturedAt), item => item.Timeline);
        return state with
        {
            Events = state.Events.Select(item => item.Timeline is null &&
                timelines.TryGetValue((item.Provider, item.Trigger.CapturedAt), out var timeline)
                    ? item with { Timeline = timeline } : item).ToArray(),
            Streaks = state.Streaks.Select(streak => streak.Qualifying is null && replay.LastSlot == state.LastSlot
                ? replay.Streaks.FirstOrDefault(saved => saved.Provider == streak.Provider && saved.StartedAt == streak.StartedAt)
                    ?? streak
                : streak).ToArray()
        };
    }

    private static GapObservation LargerGap(GapObservation first, GapObservation second) =>
        Math.Abs(second.RelativeGap) > Math.Abs(first.RelativeGap) ? second : first;

    internal static GapObservation? ReadObservation(CollectedCapture capture, string provider)
    {
        var left = capture.Left?.Readings.FirstOrDefault(reading => reading.Provider == provider);
        var right = capture.Right?.Readings.FirstOrDefault(reading => reading.Provider == provider);
        return left is { Error: null, Price: > 0 } && right is { Error: null, Price: > 0 }
            ? new(capture.CapturedAt, left.Price.Value, right.Price.Value, left.FetchedAt, right.FetchedAt)
            : null;
    }
}
