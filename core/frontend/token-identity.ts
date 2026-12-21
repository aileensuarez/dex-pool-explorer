import type { Pool } from './pool-data';

type NetworkId = Pool['network'];
type Asset = { symbol: string; addresses: Partial<Record<NetworkId, string>> };
type Token = { network: NetworkId; symbol: string; address?: string | null; asset?: Asset };
type TokenMatch = 'verified' | 'unverified' | 'conflict' | 'different';
type TokenOrder = 'same' | 'reversed';

// Mainnet contracts documented by Circle, Chainlink, Uniswap, Base, and Solana.
const assets: Asset[] = [
  { symbol: 'USDC', addresses: {
    ethereum: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
    base: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
    solana: 'EPjFWdd5AufqSSqeM2N1xzybapC8G4wEGGkZwyTDt1v',
  } },
  { symbol: 'EURC', addresses: {
    ethereum: '0x1abaea1f7c830bd89acc67ec4af516284b1bc33c',
    base: '0x60a3e35cc302bfa44cb288bc5a4f316fdb1adb42',
    solana: 'HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr',
  } },
  { symbol: 'WETH', addresses: {
    ethereum: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
    base: '0x4200000000000000000000000000000000000006',
  } },
  { symbol: 'LINK', addresses: {
    ethereum: '0x514910771af9ca656af840dff83e8264ecf986ca',
    base: '0x88fb150bdc53a65fe94dea0c9ba0a6daf8c6e196',
  } },
  { symbol: 'WSOL', addresses: { solana: 'So11111111111111111111111111111111111111112' } },
];

function sameAddress(network: NetworkId, left?: string | null, right?: string | null) {
  if (!left || !right) return false;
  return network === 'solana' ? left === right : left.toLowerCase() === right.toLowerCase();
}

export function poolTokens(pool: Pool): [Token, Token] {
  const token = (symbol: string, address?: string | null): Token => ({
    network: pool.network, symbol, address,
    asset: assets.find(asset => sameAddress(pool.network, address, asset.addresses[pool.network])),
  });
  return [token(pool.baseSymbol, pool.baseAddress), token(pool.quoteSymbol, pool.quoteAddress)];
}

function matchToken(left: Token, right: Token): TokenMatch {
  if (left.asset && left.asset === right.asset) return 'verified';
  if (left.symbol.toUpperCase() !== right.symbol.toUpperCase()) return 'different';
  if ((left.address && right.asset?.addresses[left.network]) || (right.address && left.asset?.addresses[right.network]))
    return 'conflict';
  return 'unverified';
}

export function comparePoolTokens(left: Pool, right: Pool): { status: TokenMatch; order?: TokenOrder } {
  const [a, b] = poolTokens(left);
  const [c, d] = poolTokens(right);
  const direct = [matchToken(a, c), matchToken(b, d)];
  const reversed = [matchToken(a, d), matchToken(b, c)];
  if (direct.every(match => match === 'verified')) return { status: 'verified', order: 'same' };
  if (reversed.every(match => match === 'verified')) return { status: 'verified', order: 'reversed' };
  const plausible = [direct, reversed].filter(matches => !matches.includes('different'));
  if (plausible.some(matches => matches.includes('conflict'))) return { status: 'conflict' };
  return { status: plausible.length ? 'unverified' : 'different' };
}

export function snapshotTokenOrder(pool: Pool, saved: Pool): TokenOrder | undefined {
  const { network } = pool;
  if (saved.network !== network || !sameAddress(network, pool.address, saved.address)) return;
  const quoteMatches = (address?: string | null) => !saved.quoteAddress || sameAddress(network, address, saved.quoteAddress);
  // Older history only stored the base address. It can still be oriented by the known pool and base.
  if (sameAddress(network, pool.baseAddress, saved.baseAddress) && quoteMatches(pool.quoteAddress)) return 'same';
  if (sameAddress(network, pool.quoteAddress, saved.baseAddress) && quoteMatches(pool.baseAddress)) return 'reversed';
}
