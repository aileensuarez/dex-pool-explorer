import { displayedReading, metrics, money, providers, type ComparisonCapture, type Metric, type Pool, type Reading, type Snapshot } from './pool-data';
import { comparePoolTokens, snapshotTokenOrder } from './token-identity';

export type GapRow = {
  provider: (typeof providers)[number];
  firstValue: number | null | undefined;
  secondValue: number | null | undefined;
};

export function pairedReadings(firstPool: Pool, secondPool: Pool, left: Snapshot | null, right: Snapshot | null, metric: Metric) {
  const pairOrder = comparePoolTokens(firstPool, secondPool).order;
  const leftOrder = left && snapshotTokenOrder(firstPool, left.pool);
  const rightOrder = right && snapshotTokenOrder(secondPool, right.pool);
  function readingValue(reading: Reading | null | undefined, order: typeof leftOrder, flip = false) {
    if (!pairOrder || !order || reading?.error) return null;
    return metric === 'price' && (order === 'reversed') !== flip ? reading?.quotePrice : reading?.[metric];
  }

  return providers.map(provider => {
    const first = left?.readings.find(item => item.provider === provider.id);
    const second = right?.readings.find(item => item.provider === provider.id);
    return {
      provider, first, second,
      firstValue: readingValue(first, leftOrder), secondValue: readingValue(second, rightOrder, pairOrder === 'reversed'),
      firstDisplay: readingValue(displayedReading(first), leftOrder),
      secondDisplay: readingValue(displayedReading(second), rightOrder, pairOrder === 'reversed'),
    };
  });
}

export function networkGap(firstValue: GapRow['firstValue'], secondValue: GapRow['secondValue']) {
  const dollars = firstValue == null || secondValue == null ? null : secondValue - firstValue;
  const relative = dollars == null || firstValue == null || firstValue === 0 ? null : dollars / firstValue;
  return { dollars, relative };
}

export function networkGaps(rows: GapRow[]) {
  return rows.map(({ provider, firstValue, secondValue }) => ({
    provider,
    ...networkGap(firstValue, secondValue),
  }));
}

const percent = new Intl.NumberFormat('en-US', {
  style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 4,
});
export const signedDollars = (value: number | null, compact = false) =>
  value === null ? '—' : `${value > 0 ? '+' : ''}${money(value, compact)}`;
export const signedPercent = (value: number | null) => value === null ? '—' : percent.format(value);

function historyKey(left: Pool, right: Pool) {
  return `dex-network-gaps:v1:${left.network}:${left.address}:${right.network}:${right.address}`;
}

function matchesSnapshot(snapshot: Snapshot | null, pool: Pool): boolean {
  return snapshot === null || (snapshot?.pool && snapshotTokenOrder(pool, snapshot.pool) !== undefined &&
    typeof snapshot.pool.baseSymbol === 'string' && typeof snapshot.pool.quoteSymbol === 'string' &&
    Number.isFinite(Date.parse(snapshot.capturedAt)) && Array.isArray(snapshot.readings) &&
    snapshot.readings.every(reading => reading && typeof reading.provider === 'string' &&
      metrics.every(({ id }) => reading[id] === null || Number.isFinite(reading[id])) &&
      (reading.quotePrice == null || Number.isFinite(reading.quotePrice))));
}

export function readComparisonHistory(left: Pool, right: Pool): ComparisonCapture[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(historyKey(left, right)) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved.filter((sample): sample is ComparisonCapture =>
      sample && Number.isFinite(Date.parse(sample.capturedAt)) &&
      matchesSnapshot(sample.left, left) && matchesSnapshot(sample.right, right))
      .sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
  } catch {
    return [];
  }
}

export function recordComparison(left: Pool, right: Pool, capture: ComparisonCapture, inMemory: ComparisonCapture[]) {
  const saved = readComparisonHistory(left, right);
  const byTime = new Map([...saved, ...inMemory].map(item => [item.capturedAt, item]));
  const prior = [...byTime.values()]
    .sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt)).slice(-120);
  const previous = prior.at(-1);
  if (previous && previous.left?.capturedAt === capture.left?.capturedAt &&
      previous.right?.capturedAt === capture.right?.capturedAt) return prior;

  // Wait for the first real observation before recording missing-data intervals.
  if (!previous && !capture.left && !capture.right) return prior;
  const history = [...prior, capture].slice(-120);
  try {
    localStorage.setItem(historyKey(left, right), JSON.stringify(history));
  } catch {
    // When storage is full or disabled, samples are still available in this tab.
  }
  return history;
}
