using System.Numerics;
using System.Text.RegularExpressions;

namespace Core.Backend;

public sealed partial record PoolNetwork
{
    private const string Base58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

    private PoolNetwork(string id, string name, string geckoId)
    {
        Id = id;
        Name = name;
        GeckoId = geckoId;
    }

    public string Id { get; }
    public string Name { get; }
    public string GeckoId { get; }

    public static PoolNetwork Ethereum { get; } = new("ethereum", "Ethereum", "eth");
    public static PoolNetwork Base { get; } = new("base", "Base", "base");
    public static PoolNetwork Solana { get; } = new("solana", "Solana", "solana");

    public static PoolNetwork? Find(string? id) => id switch
    {
        null or "ethereum" => Ethereum,
        "base" => Base,
        "solana" => Solana,
        _ => null
    };

    private bool UsesBase58 => Id == Solana.Id;

    public StringComparison AddressComparison =>
        UsesBase58 ? StringComparison.Ordinal : StringComparison.OrdinalIgnoreCase;

    public string NormalizeAddress(string address) => UsesBase58 ? address : address.ToLowerInvariant();

    public bool IsAddress(string? value)
    {
        if (value is null) return false;
        if (!UsesBase58) return EvmAddress().IsMatch(value);
        if (!SolanaAddress().IsMatch(value)) return false;

        BigInteger number = 0;
        foreach (var character in value)
            number = number * 58 + Base58.IndexOf(character);

        var leadingZeros = value.TakeWhile(character => character == '1').Count();
        return leadingZeros + (number.IsZero ? 0 : number.GetByteCount(isUnsigned: true)) == 32;
    }

    public string DexPoolUrl(string address) => $"https://api.dexscreener.com/latest/dex/pairs/{Id}/{address}";
    public string GeckoPoolUrl(string address) => $"https://api.geckoterminal.com/api/v2/networks/{GeckoId}/pools/{address}";
    public string PaprikaPoolUrl(string address) => $"https://api.dexpaprika.com/networks/{Id}/pools/{address}";

    [GeneratedRegex(@"\A0[xX][0-9a-fA-F]{40}\z")]
    private static partial Regex EvmAddress();

    [GeneratedRegex(@"\A[1-9A-HJ-NP-Za-km-z]{32,44}\z")]
    private static partial Regex SolanaAddress();
}
