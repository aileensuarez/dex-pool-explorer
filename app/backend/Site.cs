namespace App.Backend;

/// <summary>core/site.json, with SITE_URL overriding the url.</summary>
class Site
{
    public sealed record PreviewImage(string Path, int Width, int Height, string Alt);

    public string Name { get; }
    public string Description { get; }
    public string Url { get; }
    public bool IsPrivate { get; }
    public PreviewImage? SocialImage { get; }

    public Site()
    {
        var site = Manifests.Json("core/site.json");
        Name = site.GetProperty("name").GetString()!;
        Description = site.GetProperty("description").GetString()!;
        Url = (Environment.GetEnvironmentVariable("SITE_URL") ?? site.GetProperty("url").GetString()!).TrimEnd('/');
        IsPrivate = site.TryGetProperty("mode", out var mode) && mode.GetString() == "private";
        if (site.TryGetProperty("socialImage", out var image))
            SocialImage = new PreviewImage(image.GetProperty("path").GetString()!,
                image.GetProperty("width").GetInt32(), image.GetProperty("height").GetInt32(),
                image.GetProperty("alt").GetString()!);
    }
}
