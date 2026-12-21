import { pools, providers, type ComparisonCapture, type Pool, type Reading, type Snapshot } from '../../../core/frontend/pool-data';
import type { ComparisonReplay } from './comparison-replay';
import type { OnChainSwapReading } from '../../../core/frontend/components/OnChainSwapTable';

// Illustrative prices and timestamps for a fixed demo snapshot.
export const replaySample = {
  capturedAt: '2026-12-15T12:00:00Z',
  pair: 'WETH / USDC',
  metric: 'price' as const,
  priceToken: 'WETH',
  left: {
    network: 'ethereum',
    address: '0x8ad599c3a0ff1de082011efddc58f1908eb6e6d8',
    baseToken: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
    quoteToken: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
  },
  right: {
    network: 'base',
    address: '0x6c561b446416e1a00e8e93e221854d6ea4171372',
    baseToken: '0x4200000000000000000000000000000000000006',
    quoteToken: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
  },
  rows: [
    {
      provider: 'DEX Screener',
      left: { amount: '1400.00', fetchedAt: '2026-12-15T11:59:58Z', status: 'Available' },
      right: { amount: '1402.80', fetchedAt: '2026-12-15T11:59:59Z', status: 'Available' },
      dollars: '2.80',
      percent: '0.20',
    },
    {
      provider: 'GeckoTerminal',
      left: { amount: '1420.00', fetchedAt: '2026-12-15T11:59:57Z', status: 'Available' },
      right: { amount: '1418.58', fetchedAt: '2026-12-15T11:59:58Z', status: 'Available' },
      dollars: '-1.42',
      percent: '-0.10',
    },
    {
      provider: 'DexPaprika',
      left: { amount: '1401.20', fetchedAt: '2026-12-15T11:59:59Z', status: 'Available' },
      right: { amount: '1399.50', fetchedAt: '2026-12-15T11:52:00Z', status: 'Last successful (stale) · Out of credits' },
      dollars: '',
      percent: '',
    },
  ],
} satisfies ComparisonReplay;


type Side = 'left' | 'right';
const samplePool = (side: Side) => pools.find(pool =>
  pool.network === replaySample[side].network && pool.address === replaySample[side].address);

// Illustrative USD prices in provider order, paired at each five-minute timestamp.
const earlierPrices = [
  { left: [1391.30, 1388.80, 1390.30], right: [1390.30, 1390.60, 1390.42] },
  { left: [1390.05, 1391.30, 1392.55], right: [1391.54, 1391.64, 1391.40] },
  { left: [1390.61, 1392.41, 1394.10], right: [1392.55, 1393.18, 1392.82] },
  { left: [1387.24, 1393.19, 1390.32], right: [1391.20, 1391.85, 1391.44] },
  { left: [1388.76, 1394.72, 1391.77], right: [1393.40, 1394.10, 1393.63] },
  { left: [1390.80, 1392.30, 1392.23], right: [1393.90, 1396.50, 1394.52] },
  { left: [1394.70, 1393.10, 1393.19], right: [1394.10, 1399.70, 1395.08] },
  { left: [1396.40, 1394.26, 1397.80], right: [1394.25, null, 1395.40] },
  { left: [1397.50, 1415.64, 1394.89], right: [1395.45, 1405.95, 1396.74] },
  { left: [1400.32, 1437.70, 1395.54], right: [1396.65, 1413.70, 1398.50] },
  { left: [1403.17, 1427.92, 1396.11], right: [1397.50, 1413.20, 1398.22] },
  { left: [1398.95, 1416.11, 1400.83], right: [1397.20, 1409.80, 1399.34] },
  { left: [1395.27, 1407.19, 1400.71], right: [1398.50, 1406.52, 1398.71] },
  { left: [1392.20, 1399.65, 1401.42], right: [1399.10, 1402.95, 1399.54] },
  { left: [1392.70, 1396.19, 1403.85], right: [1400.20, 1401.31, 1399.85] },
  { left: [1398.20, 1389.12, 1406.29], right: [1400.17, 1400.78, null] },
  { left: [1401.91, 1390.33, 1402.42], right: [1400.88, 1401.04, 1400.42] },
  { left: [1405.44, 1394.11, 1400.40], right: [1401.12, 1401.86, 1400.91] },
  { left: [1407.78, 1403.16, 1398.82], right: [1400.62, 1401.12, 1400.82] },
  { left: [1408.32, 1405.70, 1395.24], right: [1400.25, 1402.20, 1400.24] },
  { left: [1405.31, 1406.32, 1400.42], right: [1401.36, 1402.42, 1401.54] },
  { left: [1403.16, 1402.29, 1403.37], right: [1401.68, 1402.20, 1401.50] },
  { left: [1401.80, 1405.35, 1404.35], right: [1402.32, 1404.44, 1402.25] },
];

function sampleHistory(pool: Pool, side: Side): Snapshot[] {
  const lastTime = Date.parse(replaySample.capturedAt);
  const snapshots = earlierPrices.map((pricesBySide, index) => {
    const prices = pricesBySide[side];
    const capturedAt = new Date(lastTime - (earlierPrices.length - index) * 5 * 60_000).toISOString();
    return {
      pool, capturedAt,
      readings: providers.map((provider, i): Reading => ({
        provider: provider.id, fetchedAt: capturedAt, price: prices[i], liquidity: null, volume: null,
        error: prices[i] === null ? 'Sample reading unavailable' : undefined,
      })),
    };
  });

  // Use the exact provider readings shown in the sample comparison for the final capture.
  const readings = providers.map((provider): Reading => {
    const saved = replaySample.rows.find(row => row.provider === provider.name)?.[side];
    const available = saved?.status === 'Available';
    return {
      provider: provider.id, fetchedAt: available ? saved.fetchedAt : replaySample.capturedAt,
      price: available ? Number(saved.amount) : null, liquidity: null, volume: null,
      error: available ? undefined : saved?.status ?? 'Sample reading unavailable',
    };
  });
  return [...snapshots, { pool, capturedAt: replaySample.capturedAt, readings }];
}

const reference = samplePool('left');
const right = samplePool('right');
export const replaySampleHistory = right ? sampleHistory(right, 'right') : [];

function sampleGapHistory() {
  if (!reference || !right) return;
  const history: ComparisonCapture[] = sampleHistory(reference, 'left').map((left, index) => ({
    capturedAt: left.capturedAt, left, right: replaySampleHistory[index],
  }));
  return { reference, right, history, metric: replaySample.metric };
}

export const replaySampleGapHistory = sampleGapHistory();

// A real swap from the sample’s Base pool, recorded separately from the illustrative readings.
export const replaySampleSwap = {
  network: 'base',
  reading: {
    priceUsdcPerWeth: 1546.63408773,
    blockNumber: 73015131,
    blockTime: '2026-12-20T19:03:21Z',
    transactionHash: '0xe6130c6a74a05500755b41a2d9ba475d5d230996c4d7743763cdeb3006dc6c75',
  } satisfies OnChainSwapReading,
} as const;
