using Features.GapCollector.Backend;
using Microsoft.Extensions.Logging.Abstractions;

public sealed class GapCaptureStoreTest
{
    [Fact]
    public async Task PersistsOneCapturePerIntervalAndKeepsOnlyTheRetentionWindow()
    {
        var directory = Directory.CreateTempSubdirectory();
        try
        {
            var through = new DateTimeOffset(2026, 12, 20, 12, 2, 0, TimeSpan.Zero);
            var expired = through.AddDays(-7).AddMinutes(-5);
            var earlier = through.AddDays(-2);
            var latest = through.AddMinutes(-1);
            using (var store = new GapCaptureStore(directory.FullName, NullLogger<GapCaptureStore>.Instance))
            {
                foreach (var time in new[] { expired, earlier, latest, through })
                    await store.Save(GapCaptureStore.Slot(time), new CollectedCapture(time, null, null), CancellationToken.None);
                Assert.False(store.Contains(GapCaptureStore.Slot(expired)));
            }

            using var reopened = new GapCaptureStore(directory.FullName, NullLogger<GapCaptureStore>.Instance);
            var day = await reopened.Read(through.AddDays(-1), through, CancellationToken.None);
            Assert.Equal(latest, Assert.Single(day).CapturedAt);
            var week = await reopened.Read(through.AddDays(-7), through, CancellationToken.None);
            Assert.Equal(new[] { earlier, latest }, week.Select(capture => capture.CapturedAt));
            Assert.Equal(new DateTimeOffset(2026, 12, 20, 12, 5, 0, TimeSpan.Zero), GapCaptureStore.NextSlot(through));
        }
        finally
        {
            directory.Delete(recursive: true);
        }
    }
}
