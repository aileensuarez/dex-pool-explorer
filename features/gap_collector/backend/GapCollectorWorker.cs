using Core.Backend;

namespace Features.GapCollector.Backend;

public sealed class GapCollectorServices : IServices
{
    public void Add(IServiceCollection services)
    {
        services.AddSingleton(provider => new GapCaptureStore(
            Path.Combine(GapCaptureStore.LocalDirectory(provider.GetRequiredService<IHostEnvironment>(),
                provider.GetRequiredService<IConfiguration>()), "gap-collector"),
            provider.GetRequiredService<ILogger<GapCaptureStore>>()));
        services.AddSingleton<GapCollectorWorker>();
        services.AddHostedService(provider => provider.GetRequiredService<GapCollectorWorker>());
    }
}

public sealed class GapCollectorWorker(PoolComparison comparison, GapCaptureStore store, IConfiguration configuration,
    ILogger<GapCollectorWorker> logger) : BackgroundService
{
    public static readonly Pool Ethereum = PoolDirectory.FindCurated(PoolNetwork.Find("ethereum")!, "weth-usdc-030")!;
    public static readonly Pool Base = PoolDirectory.FindCurated(PoolNetwork.Find("base")!, "base-weth-usdc-030")!;

    public bool Enabled { get; } = bool.TryParse(configuration["DEX_GAP_COLLECTOR_ENABLED"], out var enabled) && enabled;
    public string? Error { get; private set; }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!Enabled) return;
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                var slot = GapCaptureStore.Slot(DateTimeOffset.UtcNow);
                if (!store.Contains(slot))
                {
                    try
                    {
                        var readings = await Task.WhenAll(Read(Ethereum, stoppingToken), Read(Base, stoppingToken));
                        await store.Save(slot, new CollectedCapture(DateTimeOffset.UtcNow, readings[0], readings[1]), stoppingToken);
                        Error = null;
                    }
                    catch (Exception error) when (!stoppingToken.IsCancellationRequested &&
                        error is IOException or UnauthorizedAccessException)
                    {
                        Error = "The collector could not save the latest capture.";
                        logger.LogError(error, "Unable to write the local gap history.");
                    }
                }
                var now = DateTimeOffset.UtcNow;
                await Task.Delay(GapCaptureStore.NextSlot(now) - now, stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Normal server shutdown.
        }
    }

    private async Task<Snapshot?> Read(Pool pool, CancellationToken cancellation)
    {
        try
        {
            var snapshot = await comparison.Get(PoolNetwork.Find(pool.Network)!, pool.Id, cancellation);
            return snapshot is null ? null : snapshot with
            {
                Readings = snapshot.Readings.Select(reading => reading with { Trades = null, LastSuccessful = null }).ToArray()
            };
        }
        catch (Exception error) when (!cancellation.IsCancellationRequested && error is HttpRequestException or TaskCanceledException)
        {
            logger.LogWarning(error, "Unable to collect the {Network} WETH/USDC pool.", pool.Network);
            return null;
        }
    }
}
