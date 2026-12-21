import { networkGap, pairedReadings } from '../../../core/frontend/network-gap-data';
import type { ComparisonCapture, Pool, Reading } from '../../../core/frontend/pool-data';

type Status = { usable: boolean; stale: boolean; rateLimited: boolean; creditsExhausted: boolean };
type ProviderObservation = { provider: string; ethereum: Status; base: Status; relativeGap: number | null };
export type Observation = { capturedAt: string; feeds: ProviderObservation[] };

const storageKey = 'dex-provider-reliability:v1:weth-usdc-030';
const bucketMs = 5 * 60_000;
const weekMs = 7 * 24 * 60 * 60_000;
const maxObservations = weekMs / bucketMs;
const statusKeys = ['usable', 'stale', 'rateLimited', 'creditsExhausted'] as const;

export function isDemoComparison(left: Pool, right: Pool): boolean {
  const ids = new Set([left.id, right.id]);
  return ids.has('weth-usdc-030') && ids.has('base-weth-usdc-030');
}

function status(reading: Reading | undefined, value: number | null | undefined, shown: number | null | undefined): Status {
  return {
    usable: value != null && !reading?.error,
    stale: Boolean(reading?.error && shown != null),
    rateLimited: reading?.errorCode === 'rate_limited',
    creditsExhausted: reading?.errorCode === 'credits_exhausted',
  };
}

function validStatus(value: Status | undefined): boolean {
  return !!value && statusKeys.every(key => typeof value[key] === 'boolean');
}

export function readObservations(): Observation[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved.filter((item): item is Observation => item && Number.isFinite(Date.parse(item.capturedAt)) &&
      Date.parse(item.capturedAt) >= Date.now() - weekMs && Array.isArray(item.feeds) &&
      item.feeds.every((feed: ProviderObservation) => feed && typeof feed.provider === 'string' &&
        validStatus(feed.ethereum) && validStatus(feed.base) &&
        (feed.relativeGap === null || Number.isFinite(feed.relativeGap)))).slice(-maxObservations);
  } catch {
    return [];
  }
}

export function recordObservation(left: Pool, right: Pool, capture: ComparisonCapture, current: Observation[]): Observation[] {
  const flip = left.network === 'base';
  const feeds = pairedReadings(
    flip ? right : left, flip ? left : right, flip ? capture.right : capture.left, flip ? capture.left : capture.right, 'price',
  ).map(row => ({
    provider: row.provider.id,
    ethereum: status(row.first, row.firstValue, row.firstDisplay),
    base: status(row.second, row.secondValue, row.secondDisplay),
    relativeGap: networkGap(row.firstValue, row.secondValue).relative,
  }));

  const bucket = (capturedAt: string) => Math.floor(Date.parse(capturedAt) / bucketMs);
  const merged = [...readObservations(), ...current, { capturedAt: capture.capturedAt, feeds }]
    .filter(sample => Date.parse(sample.capturedAt) >= Date.now() - weekMs)
    .sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
  const history = [...new Map(merged.map(sample => [bucket(sample.capturedAt), sample])).values()].slice(-maxObservations);
  try {
    localStorage.setItem(storageKey, JSON.stringify(history));
  } catch {
    // Keep the observations in memory when browser storage is unavailable.
  }
  return history;
}

export function summarizeObservations(history: Observation[], provider: string) {
  const feeds = history.flatMap(sample => sample.feeds.find(row => row.provider === provider) ?? []);
  const counts = (network: 'ethereum' | 'base') => ({
    total: feeds.length,
    usable: feeds.filter(row => row[network].usable).length,
    stale: feeds.filter(row => row[network].stale).length,
    rateLimited: feeds.filter(row => row[network].rateLimited).length,
    creditsExhausted: feeds.filter(row => row[network].creditsExhausted).length,
  });
  const comparable = feeds.filter(row => row.relativeGap != null);
  return {
    ethereum: counts('ethereum'),
    base: counts('base'),
    comparable: comparable.length,
    thresholdHits: comparable.filter(row => Math.abs(row.relativeGap ?? 0) >= .001).length,
  };
}
