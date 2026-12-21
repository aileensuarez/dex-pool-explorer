using System.Globalization;
using System.Text.Json;
using Core.Backend;

namespace Features.GapCollector.Backend;

public sealed record CollectedCapture(DateTimeOffset CapturedAt, Snapshot? Left, Snapshot? Right);
public sealed record CollectedInterval(long Slot, CollectedCapture Capture);

public sealed class GapCaptureStore(string directory, ILogger<GapCaptureStore> logger) : IDisposable
{
    public const int IntervalMinutes = 5;
    public const int IntervalSeconds = IntervalMinutes * 60;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly SemaphoreSlim gate = new(1);
    private SortedDictionary<long, CollectedCapture>? captures;

    public static long Slot(DateTimeOffset time) => time.ToUnixTimeSeconds() / IntervalSeconds * IntervalSeconds;
    public static DateTimeOffset NextSlot(DateTimeOffset time) => DateTimeOffset.FromUnixTimeSeconds(Slot(time) + IntervalSeconds);

    public static string LocalDirectory(IHostEnvironment host, IConfiguration configuration) =>
        Path.GetFullPath(configuration["DEX_LOCAL_DATA_DIRECTORY"] is { Length: > 0 } path ? path : ".local", host.ContentRootPath);

    public bool Contains(long slot) => File.Exists(PathFor(slot));

    public async Task<CollectedCapture[]> Read(DateTimeOffset from, DateTimeOffset through, CancellationToken cancellation) =>
        (await ReadIntervals(from, through, cancellation)).Select(interval => interval.Capture).ToArray();

    public async Task<CollectedInterval[]> ReadIntervals(DateTimeOffset from, DateTimeOffset through, CancellationToken cancellation)
    {
        await gate.WaitAsync(cancellation);
        try
        {
            var saved = await Load(cancellation);
            return saved.Where(entry => entry.Value.CapturedAt > from && entry.Value.CapturedAt <= through)
                .Select(entry => new CollectedInterval(entry.Key, entry.Value)).ToArray();
        }
        finally
        {
            gate.Release();
        }
    }

    public async Task Save(long slot, CollectedCapture capture, CancellationToken cancellation)
    {
        await gate.WaitAsync(cancellation);
        try
        {
            var saved = await Load(cancellation);
            Directory.CreateDirectory(directory);
            var file = PathFor(slot);
            if (!File.Exists(file))
            {
                var temporary = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
                try
                {
                    await File.WriteAllTextAsync(temporary, JsonSerializer.Serialize(capture, Json), cancellation);
                    try
                    {
                        File.Move(temporary, file);
                        saved[slot] = capture;
                    }
                    catch (IOException) when (File.Exists(file))
                    {
                        // Another local server already saved this interval. Reload on the next read.
                        captures = null;
                    }
                }
                finally
                {
                    File.Delete(temporary);
                }
            }

            var cutoff = Slot(capture.CapturedAt.AddDays(-7));
            foreach (var old in saved.Keys.TakeWhile(key => key < cutoff).ToArray())
            {
                File.Delete(PathFor(old));
                saved.Remove(old);
            }
        }
        finally
        {
            gate.Release();
        }
    }

    private async Task<SortedDictionary<long, CollectedCapture>> Load(CancellationToken cancellation)
    {
        if (captures is not null) return captures;

        var saved = new SortedDictionary<long, CollectedCapture>();
        if (Directory.Exists(directory))
        {
            foreach (var path in Directory.EnumerateFiles(directory, "*.json"))
            {
                if (!long.TryParse(Path.GetFileNameWithoutExtension(path), NumberStyles.None, CultureInfo.InvariantCulture, out var slot))
                    continue;
                try
                {
                    await using var stream = File.OpenRead(path);
                    if (await JsonSerializer.DeserializeAsync<CollectedCapture>(stream, Json, cancellation) is { } capture)
                        saved[slot] = capture;
                }
                catch (Exception error) when (error is JsonException or FileNotFoundException)
                {
                    logger.LogWarning("Skipping an unreadable gap capture for interval {Slot}.", slot);
                }
            }
        }
        return captures = saved;
    }

    private string PathFor(long slot) => Path.Combine(directory, slot.ToString(CultureInfo.InvariantCulture) + ".json");

    public void Dispose() => gate.Dispose();
}
