using System;
using Core.Backend;

namespace Core.Tests;

public sealed class PoolNetworkTest
{
    private const string EvmPool = "0x6C561B446416E1a00E8E93E221854D6EA4171372";
    private const string SolanaPool = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";

    [Theory]
    [InlineData("ethereum")]
    [InlineData("base")]
    public void EvmNetworksNormalizeHexWithoutAcceptingSolanaAddresses(string networkId)
    {
        var network = PoolNetwork.Find(networkId)!;
        Assert.True(network.IsAddress(EvmPool));
        Assert.False(network.IsAddress(SolanaPool));
        Assert.Equal(EvmPool.ToLowerInvariant(), network.NormalizeAddress(EvmPool));
    }

    [Fact]
    public void SolanaPreservesCaseAndRequiresA32BytePublicKey()
    {
        var network = PoolNetwork.Solana;
        Assert.True(network.IsAddress(SolanaPool));
        Assert.False(network.IsAddress(EvmPool));
        Assert.False(network.IsAddress(new string('z', 44)));
        Assert.Equal(SolanaPool, network.NormalizeAddress(SolanaPool));
        Assert.False(string.Equals(SolanaPool, SolanaPool.ToLowerInvariant(), network.AddressComparison));
    }

    [Fact]
    public void PresetResolutionIsScopedToTheSelectedNetwork()
    {
        Assert.Null(PoolDirectory.FindCurated(PoolNetwork.Ethereum, EvmPool));
        Assert.Equal("base-weth-usdc-030", PoolDirectory.FindCurated(PoolNetwork.Base, EvmPool)?.Id);
        Assert.Null(PoolDirectory.FindCurated(PoolNetwork.Base, SolanaPool));
        Assert.Equal("solana-sol-usdc-orca", PoolDirectory.FindCurated(PoolNetwork.Solana, SolanaPool)?.Id);
    }
}
