using System.Globalization;
using System.Net.Http.Headers;
using System.Text.Json;

namespace Core.Backend;

internal static class ProviderJson
{
    internal static JsonElement Field(JsonElement element, string property) =>
        element.ValueKind == JsonValueKind.Object && element.TryGetProperty(property, out var value) ? value : default;

    internal static bool Matches(JsonElement element, string expected, StringComparison comparison = StringComparison.OrdinalIgnoreCase) =>
        element.ValueKind == JsonValueKind.String &&
        string.Equals(element.GetString(), expected, comparison);

    internal static decimal? Number(JsonElement element, string property)
    {
        var value = Field(element, property);
        if (value.ValueKind == JsonValueKind.Number && value.TryGetDecimal(out var number) && number >= 0)
            return number;
        if (value.ValueKind == JsonValueKind.String &&
            decimal.TryParse(value.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out number) && number >= 0)
            return number;
        return null;
    }
    internal static string? Text(JsonElement element, string property)
    {
        var value = Field(element, property);
        return value.ValueKind == JsonValueKind.String ? value.GetString() : null;
    }

    internal static DateTimeOffset? ObservedAt(HttpResponseMessage response) =>
        response.Headers.TryGetValues(ProviderRequestBudget.ObservedHeader, out var values) &&
        DateTimeOffset.TryParse(values.FirstOrDefault(), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var time)
            ? time : null;

    internal static DateTimeOffset? RetryAfter(RetryConditionHeaderValue? header, DateTimeOffset now)
    {
        if (header?.Date is { } date) return date > now ? date : null;
        if (header?.Delta is not { } delay || delay <= TimeSpan.Zero) return null;
        return delay <= DateTimeOffset.MaxValue - now ? now + delay : DateTimeOffset.MaxValue;
    }
}
