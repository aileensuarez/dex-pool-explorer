import catalog from '../pools.json';

export const providers = [
  { id: 'dexscreener', name: 'DEX Screener', color: '#58dfb5', mark: 'DS' },
  { id: 'geckoterminal', name: 'GeckoTerminal', color: '#a998ff', mark: 'GT' },
  { id: 'dexpaprika', name: 'DexPaprika', color: '#f5b578', mark: 'DP' },
] as const;

export const networks = [
  { id: 'ethereum', name: 'Ethereum', banner: 'Ethereum Mainnet', example: 'LINK/USDC', explorer: 'Etherscan', addressUrl: 'https://etherscan.io/address/', transactionUrl: 'https://etherscan.io/tx/' },
  { id: 'base', name: 'Base', banner: 'Base Mainnet', example: 'WETH/USDC', explorer: 'BaseScan', addressUrl: 'https://basescan.org/address/', transactionUrl: 'https://basescan.org/tx/' },
  { id: 'solana', name: 'Solana', banner: 'Solana Mainnet', example: 'SOL/USDC', explorer: 'Solana Explorer', addressUrl: 'https://explorer.solana.com/address/', transactionUrl: 'https://explorer.solana.com/tx/' },
] as const;

export type Network = (typeof networks)[number];

export type Pool = {
  id: string;
  address: string;
  fee: string | null;
  baseSymbol: string;
  quoteSymbol: string;
  baseAddress: string;
  quoteAddress?: string | null;
  dex?: string;
  onChainSwapEvidence?: boolean;
  network: Network['id'];
};

export const pools = catalog as Pool[];
export type SearchResult = { pool: Pool; liquidity: number | null };
export const poolLabel = (pool: Pick<Pool, 'baseSymbol' | 'quoteSymbol'>) => `${pool.baseSymbol} / ${pool.quoteSymbol}`;
export const shortAddress = (address: string) => `${address.slice(0, 8)}…${address.slice(-5)}`;
export const venueLabel = (pool: Pick<Pool, 'dex' | 'fee'>) =>
  [pool.dex ?? 'Uniswap v3', pool.fee && `${pool.fee} fee`].filter(Boolean).join(' · ');


export const metrics = [
  { id: 'liquidity', name: 'Liquidity' },
  { id: 'price', name: 'Price' },
  { id: 'volume', name: '24h Volume' },
] as const;

export const tradeWindows = ['5m', '1h', '6h', '24h'] as const;
export type TradeWindow = (typeof tradeWindows)[number];
export type TradeCounts = { buys: number | null; sells: number | null };

export type Metric = (typeof metrics)[number]['id'];
export type Reading = Record<Metric, number | null> & {
  provider: string;
  fetchedAt: string;
  error?: string | null;
  errorCode?: 'rate_limited' | 'credits_exhausted' | 'access_denied' | 'unavailable' | null;
  retryAt?: string | null;
  quotePrice?: number | null;
  trades?: Partial<Record<TradeWindow, TradeCounts>> | null;
  lastSuccessful?: Reading | null;
  cached?: boolean;
};
export type Snapshot = {
  pool: Pool;
  capturedAt: string;
  readings: Reading[];
};
export type ComparisonCapture = { capturedAt: string; left: Snapshot | null; right: Snapshot | null };

export function withLastSuccessful(current: Snapshot | null, samples: (Snapshot | null)[]): Snapshot | null {
  if (!current?.readings.some(reading => reading.error)) return current;
  return {
    ...current,
    readings: current.readings.map(reading => {
      if (!reading.error) return reading;
      let last = reading.lastSuccessful;
      for (const sample of samples) {
        if (sample?.pool.address !== current.pool.address || sample.pool.network !== current.pool.network ||
            sample.pool.baseAddress !== current.pool.baseAddress) continue;
        const saved = sample.readings.find(item => item.provider === reading.provider);
        const good = saved?.error ? saved.lastSuccessful : saved;
        if (good && !good.error && Date.parse(good.fetchedAt) < Date.parse(reading.fetchedAt) &&
            (!last || Date.parse(good.fetchedAt) > Date.parse(last.fetchedAt))) last = good;
      }
      return { ...reading, lastSuccessful: last };
    }),
  };
}

export const displayedReading = (reading?: Reading) => reading?.error ? reading.lastSuccessful : reading;

export function replaceReading(snapshot: Snapshot, reading: Reading): Snapshot {
  return { ...snapshot, readings: snapshot.readings.map(item => item.provider === reading.provider ? reading : item) };
}

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const smallDollars = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits: 6,
});
const tinyDollars = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', notation: 'scientific', maximumSignificantDigits: 5,
});
const compactDollars = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2,
});
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const utcDateTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'medium',
});

export function money(value: number | null | undefined, compact = false) {
  if (value == null) return '—';
  if (compact) return compactDollars.format(value);
  const magnitude = Math.abs(value);
  if (magnitude > 0 && magnitude < 0.00001) return tinyDollars.format(value);
  return (magnitude < 10 ? smallDollars : dollars).format(value);
}
export const time = (iso: string) => clock.format(new Date(iso));
export const timestamp = (iso: string) => `${utcDateTime.format(new Date(iso))} UTC`;
const cacheKey = (pool: string, network: Network['id']) =>
  network === 'ethereum' ? `dex-pool-explorer:v1:${pool}` : `dex-pool-explorer:v1:${network}:${pool}`;

export function readHistory(pool: string, network: Network['id']): Snapshot[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(cacheKey(pool, network)) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved.filter((sample): sample is Snapshot =>
      sample?.pool?.id === pool && (sample.pool.network ?? 'ethereum') === network &&
      Number.isFinite(Date.parse(sample.capturedAt)) &&
      Array.isArray(sample.readings) &&
      sample.readings.every((reading: Reading | null) =>
        reading && typeof reading.provider === 'string' && Number.isFinite(Date.parse(reading.fetchedAt)) &&
        metrics.every(({ id }) => reading[id] === null || Number.isFinite(reading[id]))))
      .sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
  } catch {
    return [];
  }
}

export function storeHistory(pool: string, network: Network['id'], snapshot: Snapshot, inMemory: Snapshot[]): Snapshot[] {
  const saved = readHistory(pool, network);
  const byTime = new Map<number, Snapshot>();
  for (const sample of [...saved, ...inMemory, snapshot]) {
    if (sample.pool.baseAddress && sample.pool.baseAddress !== snapshot.pool.baseAddress) continue;
    const capturedAt = Date.parse(sample.capturedAt);
    if (!byTime.has(capturedAt)) byTime.set(capturedAt, sample);
  }
  const history = [...byTime.entries()].sort(([a], [b]) => a - b).slice(-120).map(([, sample]) => sample);
  try {
    localStorage.setItem(cacheKey(pool, network), JSON.stringify(history));
  } catch {
    // The current chart can still render when browser storage is unavailable.
  }
  return history;
}

export function values(snapshot: Snapshot, metric: Metric): number[] {
  return snapshot.readings.flatMap(reading => reading[metric] == null ? [] : [reading[metric]]);
}

export function plotRange(numbers: number[]) {
  const low = Math.min(...numbers);
  const high = Math.max(...numbers);
  const padding = (high - low) * 0.1 || (high * 0.01 || 1);
  return { floor: Math.max(0, low - padding), ceiling: high + padding };
}
