using System.Text.Json;
using Core.Backend;
using Features.GapCollector.Backend;

namespace Features.DisagreementInbox.Backend;

public sealed class DisagreementInboxServices : IServices
{
    public void Add(IServiceCollection services)
    {
        services.AddSingleton(provider => new InboxArchive(
            Path.Combine(GapCaptureStore.LocalDirectory(provider.GetRequiredService<IHostEnvironment>(),
                provider.GetRequiredService<IConfiguration>()), "disagreement-inbox-v1.json")));
        services.AddSingleton<InboxSwapEvidence>();
        services.AddSingleton<DisagreementMonitor>();
        services.AddHostedService(provider => provider.GetRequiredService<DisagreementMonitor>());
    }
}

public sealed class InboxArchive(string path)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public async Task<InboxState> Load(CancellationToken cancellation)
    {
        if (!File.Exists(path)) return InboxState.Empty;
        await using var stream = File.OpenRead(path);
        var state = await JsonSerializer.DeserializeAsync<InboxState>(stream, Json, cancellation);
        return state is { Streaks: not null, Events: not null }
            ? state : throw new JsonException("Invalid disagreement inbox archive.");
    }

    public void PreserveUnreadable() => File.Move(path, path + "." + Guid.NewGuid().ToString("N") + ".unreadable");

    public async Task Save(InboxState state, CancellationToken cancellation)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            await File.WriteAllTextAsync(temporary, JsonSerializer.Serialize(state, Json), cancellation);
            File.Move(temporary, path, overwrite: true);
        }
        finally
        {
            File.Delete(temporary);
        }
    }
}

public sealed record InboxView(bool Ready, InboxState State, string? Error = null, InboxCoverage? Coverage = null);

public sealed class DisagreementMonitor(GapCaptureStore captures, InboxArchive archive, InboxSwapEvidence evidence, ILogger<DisagreementMonitor> logger)
    : BackgroundService
{
    public InboxView Current { get; private set; } = new(false, InboxState.Empty);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(30));
        try
        {
            do
            {
                try
                {
                    var before = Current.Ready ? Current.State : await LoadArchive(stoppingToken);
                    var now = DateTimeOffset.UtcNow;
                    var weekStart = DateTimeOffset.FromUnixTimeSeconds(GapCaptureStore.Slot(now)).AddDays(-7);
                    var intervals = await captures.ReadIntervals(weekStart.AddTicks(-1), now, stoppingToken);
                    var restored = Current.Ready ? before : DisagreementDetector.RestoreTimelines(before, intervals);
                    var after = intervals.Aggregate(restored, DisagreementDetector.Advance);
                    if (after != before) await archive.Save(after, stoppingToken);
                    var coverage = InboxCoverage.Summarize(intervals, after.Events, now);
                    Current = new(true, after, Coverage: coverage);

                    var enriched = await evidence.AddNext(after, now, stoppingToken);
                    if (enriched != after)
                    {
                        await archive.Save(enriched, stoppingToken);
                        Current = Current with { State = enriched };
                    }
                }
                catch (Exception error) when (!stoppingToken.IsCancellationRequested &&
                    error is IOException or UnauthorizedAccessException or JsonException)
                {
                    logger.LogWarning(error, "Could not update the local disagreement inbox.");
                    Current = Current with { Error = "The local inbox could not be updated." };
                }
            } while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Normal server shutdown.
        }
    }

    private async Task<InboxState> LoadArchive(CancellationToken cancellation)
    {
        try
        {
            return await archive.Load(cancellation);
        }
        catch (JsonException error)
        {
            cancellation.ThrowIfCancellationRequested();
            archive.PreserveUnreadable();
            logger.LogWarning(error, "Preserved the unreadable local inbox archive. Rebuilding the inbox from retained captures.");
            return InboxState.Empty;
        }
    }
}
