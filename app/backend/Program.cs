using App.Backend;
using Core.Backend;
using System.Net;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.FileProviders;

Env.Load(".env");
if (args.Contains("--migrate"))
{
    await Migrate.Run();
    return;
}

var builder = WebApplication.CreateBuilder(args);
if (builder.Configuration.GetValue<bool>("FORWARDEDHEADERS_ENABLED"))
    throw new InvalidOperationException("Use DEX_TRUST_LOOPBACK_PROXY for the private Caddy origin.");

var trustLoopbackProxy = builder.Configuration.GetValue<bool>("DEX_TRUST_LOOPBACK_PROXY");
if (trustLoopbackProxy)
{
    var listen = Environment.GetEnvironmentVariable("ASPNETCORE_URLS");
    if (!Uri.TryCreate(listen, UriKind.Absolute, out var address) || address.Scheme != "http"
        || address.Host != "127.0.0.1" || listen!.Contains(';'))
        throw new InvalidOperationException("Proxy mode requires a single HTTP listener on 127.0.0.1.");

    builder.Services.Configure<ForwardedHeadersOptions>(options =>
    {
        options.ForwardedHeaders = ForwardedHeaders.XForwardedFor;
        options.KnownIPNetworks.Clear();
        options.KnownProxies.Clear();
        options.KnownProxies.Add(IPAddress.Loopback);
        options.ForwardLimit = 1;
    });
}

if (Environment.GetEnvironmentVariable("ASPNETCORE_URLS") is null)
    builder.WebHost.UseUrls($"http://*:{Environment.GetEnvironmentVariable("PORT") ?? "3000"}");

var modules = Manifests.Active();
builder.Services.AddSingleton<Database>();
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.GlobalLimiter = PartitionedRateLimiter.CreateChained(
        PartitionedRateLimiter.Create<HttpContext, string>(context =>
            context.Request.Path.StartsWithSegments("/api", StringComparison.OrdinalIgnoreCase)
                ? RateLimitPartition.GetFixedWindowLimiter("public-api-total", _ => new()
                {
                    PermitLimit = 120,
                    Window = TimeSpan.FromMinutes(1)
                })
                : RateLimitPartition.GetNoLimiter("pages")),
        PartitionedRateLimiter.Create<HttpContext, string>(context =>
            context.Request.Path.StartsWithSegments("/api", StringComparison.OrdinalIgnoreCase)
                ? RateLimitPartition.GetConcurrencyLimiter("public-api-active", _ => new() { PermitLimit = 12 })
                : RateLimitPartition.GetNoLimiter("pages")));
    options.AddPolicy("public-api", context => RateLimitPartition.GetFixedWindowLimiter(
        context.Connection.RemoteIpAddress?.MapToIPv6().ToString() ?? "unknown", _ => new()
        {
            PermitLimit = 40,
            Window = TimeSpan.FromMinutes(1)
        }));
    options.OnRejected = async (rejection, cancellation) =>
    {
        var retry = rejection.Lease.TryGetMetadata(MetadataName.RetryAfter, out var remaining)
            ? Math.Max(1, (int)Math.Ceiling(remaining.TotalSeconds))
            : 1;
        rejection.HttpContext.Response.Headers.RetryAfter = retry.ToString(System.Globalization.CultureInfo.InvariantCulture);
        rejection.HttpContext.Response.Headers.CacheControl = "no-store";
        await rejection.HttpContext.Response.WriteAsJsonAsync(
            new { error = "The demo is busy. Try again after the retry time." }, cancellation);
    };
});
// Features are not listed here: only the ones that are on get to register services and routes.
foreach (var module in modules)
    foreach (var type in module.Types<IServices>())
        ((IServices)Activator.CreateInstance(type)!).Add(builder.Services);

var app = builder.Build();
var site = new Site();
var pages = new Pages(site, modules);

app.UseErrorPages(pages);
if (trustLoopbackProxy) app.UseForwardedHeaders();
app.UseSameOrigin(site);
var files = Path.GetFullPath(Environment.GetEnvironmentVariable("STATIC_DIR") ?? "dist/client");
if (Directory.Exists(files))
{
    // index.html is only the template for pages.
    app.UseWhen(context => context.Request.Path != "/index.html",
        branch => branch.UseStaticFiles(new StaticFileOptions { FileProvider = new PhysicalFileProvider(files) }));
}
app.UseRouting();
app.UseRateLimiter();

foreach (var module in modules)
{
    foreach (var api in module.List("api"))
    {
        var type = module.Type("Api", api.GetProperty("handler").GetString()!);
        var group = app.MapGroup(Manifests.Route(api.GetProperty("path").GetString()!));
        group.RequireRateLimiting("public-api");
        // Cross-site posts are already refused by UseSameOrigin.
        group.DisableAntiforgery();
        ((IApi)ActivatorUtilities.CreateInstance(app.Services, type)).Map(group);
    }
}
pages.Map(app);

app.Run();
