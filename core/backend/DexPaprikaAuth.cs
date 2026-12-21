using System.Net.Http.Headers;

namespace Core.Backend;

internal static class DexPaprikaAuth
{
    internal static bool TryApply(HttpRequestMessage request, string? key)
    {
        if (string.IsNullOrEmpty(key)) return true;
        if (request.RequestUri is not { Scheme: "https", Host: "api.dexpaprika.com", IsDefaultPort: true } ||
            !AuthenticationHeaderValue.TryParse(key, out var authorization) || authorization.Parameter is not null)
            return false;

        // DexPaprika expects the raw key as the complete Authorization header.
        request.Headers.Authorization = authorization;
        return true;
    }
}
