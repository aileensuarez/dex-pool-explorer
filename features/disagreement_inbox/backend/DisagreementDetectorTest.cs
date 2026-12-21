using Core.Backend;
using Features.DisagreementInbox.Backend;
using Features.GapCollector.Backend;

public sealed class DisagreementDetectorTest
{
    private static readonly DateTimeOffset Start = new(2026, 12, 20, 12, 0, 0, TimeSpan.Zero);

    [Fact]
    public void FlagsTheThirdCaptureOncePerStreakUsingTheExactTrigger()
    {
        var state = InboxState.Empty;
        state = DisagreementDetector.Advance(state, Capture(0, 1496m));
        state = DisagreementDetector.Advance(state, Capture(1, 1501.51m));
        Assert.Empty(state.Events);
        var trigger = Capture(2, 1497.125m);
        state = DisagreementDetector.Advance(state, trigger);
        var flagged = Assert.Single(state.Events);
        Assert.Equal("dexscreener", flagged.Provider);
        Assert.Equal(Start, flagged.StartedAt);
        Assert.Equal(-2.875m, flagged.Dollars);
        Assert.Same(trigger.Capture, flagged.Trigger);
        var timeline = Assert.IsType<IncidentTimeline>(flagged.Timeline);
        Assert.Equal([Start, Start.AddMinutes(5), Start.AddMinutes(10)],
            timeline.Qualifying.Select(observation => observation.CapturedAt));
        Assert.Equal(Start, timeline.Peak.CapturedAt);
        Assert.Equal(Start.AddMilliseconds(-200.125), timeline.Peak.EthereumFetchedAt);
        Assert.Equal(Start.AddMilliseconds(-100.25), timeline.Peak.BaseFetchedAt);
        Assert.True(timeline.IsOpen);
        Assert.Same(state, DisagreementDetector.Advance(state, trigger));
        state = DisagreementDetector.Advance(state, Capture(3, 1510m));
        var ongoing = Assert.Single(state.Events).Timeline!;
        Assert.Equal(Start.AddMinutes(15), ongoing.Peak.CapturedAt);
        Assert.Equal(10m, ongoing.Peak.Dollars);

        state = DisagreementDetector.Advance(state, Capture(4, 1501.5m)); // Exactly 0.1%.
        Assert.Empty(state.Streaks);
        var resolved = Assert.Single(state.Events).Timeline!;
        Assert.Equal(Start.AddMinutes(20), resolved.Resolution?.CapturedAt);
        Assert.Null(resolved.InterruptedAt);
        foreach (var interval in Enumerable.Range(5, 3))
            state = DisagreementDetector.Advance(state, Capture(interval, 1503m));
        Assert.Equal(2, state.Events.Length);
        Assert.Equal(Start.AddMinutes(25), state.Events[0].StartedAt);
        Assert.Equal(resolved, state.Events[1].Timeline);
    }

    [Fact]
    public void AddsFetchTimesToArchivedTimelineFromRetainedReadings()
    {
        var intervals = Enumerable.Range(0, 3).Select(index => Capture(index, 1496m)).ToArray();
        var state = intervals.Aggregate(InboxState.Empty, DisagreementDetector.Advance);
        var item = Assert.Single(state.Events);
        var timeline = item.Timeline!;
        static GapObservation WithoutTimes(GapObservation value) => value with { EthereumFetchedAt = null, BaseFetchedAt = null };
        var archived = item with { Timeline = timeline with
        {
            Qualifying = timeline.Qualifying.Select(WithoutTimes).ToArray(),
            Peak = WithoutTimes(timeline.Peak),
            LatestAbove = WithoutTimes(timeline.LatestAbove)
        }};
        var restored = Assert.Single(DisagreementDetector.RestoreTimelines(state with { Events = [archived] }, intervals[1..]).Events).Timeline!;
        Assert.Null(restored.Qualifying[0].EthereumFetchedAt);
        Assert.Equal(timeline.Qualifying[1].EthereumFetchedAt, restored.Qualifying[1].EthereumFetchedAt);
        Assert.Equal(timeline.LatestAbove.BaseFetchedAt, restored.LatestAbove.BaseFetchedAt);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void MissingIntervalsAndUnusablePricesLeaveTheIncidentOutcomeUnknown(bool missedInterval)
    {
        var state = Enumerable.Range(0, 3).Select(index => Capture(index, 1496m)).Aggregate(InboxState.Empty, DisagreementDetector.Advance);
        state = DisagreementDetector.Advance(state, missedInterval ? Capture(4, 1500m) : Capture(3, 1500m, error: "Rate limited"));
        state = DisagreementDetector.Advance(state, Capture(5, 1500m));

        var timeline = Assert.Single(state.Events).Timeline!;
        Assert.False(timeline.IsOpen);
        Assert.Null(timeline.Resolution);
        Assert.Equal(Start.AddMinutes(15), timeline.InterruptedAt);
    }

    [Fact]
    public void RestoresLegacyIncidentsFromRetainedCapturesWithoutReplacingTheEvent()
    {
        var intervals = new[] { Capture(0, 1496m), Capture(1, 1507m), Capture(2, 1496m), Capture(3, 1500m) };
        var state = intervals.Aggregate(InboxState.Empty, DisagreementDetector.Advance);
        var archivedSwap = new ArchivedSwapEvidence(Start, null, "Unavailable");
        var legacy = state with { Events = [state.Events[0] with { Timeline = null, EthereumSwap = archivedSwap }] };

        var restored = Assert.Single(DisagreementDetector.RestoreTimelines(legacy, intervals).Events);

        Assert.Same(archivedSwap, restored.EthereumSwap);
        Assert.Same(legacy.Events[0].Trigger, restored.Trigger);
        Assert.Equal(3, restored.Timeline!.Qualifying.Length);
        Assert.Equal(Start.AddMinutes(15), restored.Timeline.Resolution?.CapturedAt);
        Assert.Null(Assert.Single(DisagreementDetector.RestoreTimelines(legacy, intervals[2..]).Events).Timeline);
    }

    [Fact]
    public void CountsProvidersSeparatelyAndResetsForStaleReadingsAndMissingIntervals()
    {
        var state = DisagreementDetector.Advance(InboxState.Empty, Capture(0, 1503m));
        state = DisagreementDetector.Advance(state, Capture(1, 1504m, 1495m));
        state = DisagreementDetector.Advance(state, Capture(2, 1504m, 1495m, "Rate limited"));
        Assert.Empty(state.Events);
        Assert.Equal("geckoterminal", Assert.Single(state.Streaks).Provider);
        state = DisagreementDetector.Advance(state, Capture(4, 1504m, 1495m));
        Assert.All(state.Streaks, streak => Assert.Equal(1, streak.Count));
        state = DisagreementDetector.Advance(state, Capture(5, null, 1495m));
        Assert.Empty(state.Events);
        state = DisagreementDetector.Advance(state, Capture(6, 1504m, 1495m));
        Assert.Equal("geckoterminal", Assert.Single(state.Events).Provider);
    }

    [Fact]
    public void CoverageCountsCompletedSlotsUsablePairsAndRetainedIncidentsSeparately()
    {
        var saved = new[] { Capture(0, 1496m), Capture(1, 1496m), Capture(2, 1496m),
            Capture(3, 1496m, 1499m, "Rate limited"), Capture(5, 1496m) };
        var state = saved.Aggregate(InboxState.Empty, DisagreementDetector.Advance);
        var windows = InboxCoverage.Summarize(saved, state.Events, Start.AddMinutes(26));
        Assert.Equal(288, windows.Day.Scheduled);
        Assert.Equal(2016, windows.Week.Scheduled);
        Assert.Equal(4, windows.Day.Saved);
        Assert.Equal(Start.AddMinutes(25), windows.Day.Through);
        var dex = Assert.Single(windows.Day.Providers, row => row.Provider == "dexscreener");
        Assert.Equal(3, dex.UsableCaptures);
        Assert.Equal(1, dex.RetainedIncidents);
        Assert.Equal(1, Assert.Single(windows.Day.Providers, row => row.Provider == "geckoterminal").UsableCaptures);
    }

    [Fact]
    public async Task UnreadableArchiveIsPreservedBeforeRebuilding()
    {
        var directory = Directory.CreateTempSubdirectory();
        try
        {
            var path = Path.Combine(directory.FullName, "inbox.json");
            var archive = new InboxArchive(path);
            const string damaged = "{\"events\":null}";
            await File.WriteAllTextAsync(path, damaged);
            await Assert.ThrowsAsync<System.Text.Json.JsonException>(() => archive.Load(default));
            archive.PreserveUnreadable();
            await archive.Save(InboxState.Empty, default);
            var preserved = Assert.Single(directory.GetFiles("*.unreadable"));
            Assert.Equal(damaged, await File.ReadAllTextAsync(preserved.FullName));
            Assert.Empty((await archive.Load(default)).Events);
        }
        finally
        {
            directory.Delete(recursive: true);
        }
    }

    [Fact]
    public async Task ResumesAStreakAndPreservesTheTriggerAfterReopeningTheArchive()
    {
        var directory = Directory.CreateTempSubdirectory();
        try
        {
            var path = Path.Combine(directory.FullName, "inbox.json");
            var archive = new InboxArchive(path);
            var state = DisagreementDetector.Advance(await archive.Load(CancellationToken.None), Capture(0, 1504m));
            state = DisagreementDetector.Advance(state, Capture(1, 1504m));
            await archive.Save(state, CancellationToken.None);
            archive = new InboxArchive(path);
            var reopened = await archive.Load(CancellationToken.None);
            var trigger = Capture(2, 1503.85m);
            await archive.Save(DisagreementDetector.Advance(reopened, trigger), CancellationToken.None);
            var saved = Assert.Single((await new InboxArchive(path).Load(CancellationToken.None)).Events);
            Assert.Equal(trigger.Capture.CapturedAt, saved.Trigger.CapturedAt);
            Assert.Equal(1503.85m, saved.Trigger.Right!.Readings[0].Price);
            Assert.Equal(3, saved.Timeline!.Qualifying.Length);
            Assert.Equal(Start, saved.Timeline.Peak.CapturedAt);
        }
        finally
        {
            directory.Delete(recursive: true);
        }
    }

    private static CollectedInterval Capture(int index, decimal? dex, decimal? gecko = null, string? error = null)
    {
        var time = Start.AddMinutes(index * GapCaptureStore.IntervalMinutes);
        var left = new Snapshot(GapCollectorWorker.Ethereum, time,
            [new("dexscreener", time.AddMilliseconds(-200.125), 1500m, null, null), new("geckoterminal", time, 1500m, null, null)]);
        var right = new Snapshot(GapCollectorWorker.Base, time,
            [new("dexscreener", time.AddMilliseconds(-100.25), dex, null, null, Error: error), new("geckoterminal", time, gecko, null, null)]);
        return new CollectedInterval(GapCaptureStore.Slot(time), new CollectedCapture(time, left, right));
    }
}
