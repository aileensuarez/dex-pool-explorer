import { pairedReadings } from '../../../core/frontend/network-gap-data';
import { metrics, networks, providers, type ComparisonCapture, type Metric, type Pool, type Reading } from '../../../core/frontend/pool-data';
import type { OnChainSwapReading } from '../../../core/frontend/components/OnChainSwapTable';

type NetworkId = Pool['network'];
export type ReportPool = Pick<Pool, 'network' | 'address' | 'baseSymbol' | 'quoteSymbol' | 'baseAddress' | 'quoteAddress' | 'fee' | 'dex'>;
type RecordedValue = { value: number | null; fetchedAt: string | null; error: string | null };
type ReportRow = { provider: string; left: RecordedValue; right: RecordedValue };
export type Candle = { close: number; volume: number };
export type CandleSeries = { items: Candle[]; error?: string | null; fetchedAt?: string | null };
export type MarketHour = { hourStartsAt: string; hourComplete?: boolean; geckoTerminal: CandleSeries; dexPaprika: CandleSeries };
export type Evidence = MarketHour & {
  nearestSwap: { hash: string; occurredAt: string; tokenPriceUsd: number | null } | null;
  swapNote?: string | null;
};
export type RecordedEvidence = {
  checkedAt: string | null;
  market?: Evidence;
  error?: string;
  previousHour?: MarketHour;
  onChainSwap?: OnChainSwapReading;
};
export type GapReport = {
  version: 1;
  capturedAt: string;
  metric: Metric;
  priceBasis?: 'five-minute-candle-close';
  left: ReportPool;
  right: ReportPool;
  rows: ReportRow[];
  evidence: [RecordedEvidence, RecordedEvidence];
};

function reportPool({ network, address, baseSymbol, quoteSymbol, baseAddress, quoteAddress, dex, fee }: Pool): ReportPool {
  return { network, address, baseSymbol, quoteSymbol, baseAddress, quoteAddress, dex, fee };
}

function recordedValue(value: number | null | undefined, reading: Reading | undefined): RecordedValue {
  return {
    value: value ?? null,
    fetchedAt: (reading?.error ? reading.lastSuccessful?.fetchedAt : reading?.fetchedAt) ?? null,
    error: reading?.error ?? (value == null ? 'Reading unavailable' : null),
  };
}

export function makeGapReport(left: Pool, right: Pool, capture: ComparisonCapture, metric: Metric,
  evidence: GapReport['evidence']): GapReport {
  return {
    version: 1, capturedAt: capture.capturedAt, metric, left: reportPool(left), right: reportPool(right),
    rows: pairedReadings(left, right, capture.left, capture.right, metric).map(row => ({
      provider: row.provider.id,
      left: recordedValue(row.firstDisplay, row.first),
      right: recordedValue(row.secondDisplay, row.second),
    })),
    evidence,
  };
}

const path = '/gap-report';
const fragmentPrefix = '#report=';
const maxEncodedLength = 12_000;

export function gapReportLink(report: GapReport): string | undefined {
  const bytes = new TextEncoder().encode(JSON.stringify(report));
  if (bytes.length > maxEncodedLength * .75) return;
  const encoded = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  return path + fragmentPrefix + encoded;
}

type Fields = Record<string, unknown>;
const fields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const numeric = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const str = (value: unknown, max = 400): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;
const date = (value: unknown): value is string => str(value, 40) &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));
const optional = (value: unknown, valid: (item: unknown) => boolean) => value == null || valid(value);
const address = (value: unknown, network: unknown) => str(value, 44) &&
  (network === 'solana' ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/ : /^0x[0-9a-f]{40}$/i).test(value);
const transaction = (value: unknown, network: NetworkId) => str(value, 88) &&
  (network === 'solana' ? /^[1-9A-HJ-NP-Za-km-z]{64,88}$/ : /^0x[0-9a-f]{64}$/i).test(value);

function validPool(value: unknown): value is ReportPool {
  return fields(value) && networks.some(network => network.id === value.network) &&
    address(value.address, value.network) && address(value.baseAddress, value.network) &&
    optional(value.quoteAddress, token => address(token, value.network)) &&
    str(value.baseSymbol, 32) && str(value.quoteSymbol, 32) &&
    (value.fee === null || str(value.fee, 20)) && optional(value.dex, name => str(name, 70));
}

function validReading(value: unknown): boolean {
  return fields(value) && (value.value === null || numeric(value.value)) &&
    (value.fetchedAt === null || date(value.fetchedAt)) && (value.error === null || str(value.error));
}

function validSeries(value: unknown): boolean {
  return fields(value) && Array.isArray(value.items) && value.items.length <= 1 &&
    value.items.every(item => fields(item) && numeric(item.close) && numeric(item.volume)) &&
    optional(value.error, str) && optional(value.fetchedAt, date);
}

function validHour(value: unknown): value is Fields {
  return fields(value) && date(value.hourStartsAt) &&
    optional(value.hourComplete, complete => typeof complete === 'boolean') &&
    validSeries(value.geckoTerminal) && validSeries(value.dexPaprika);
}

function validEvidence(value: unknown, network: NetworkId): boolean {
  if (!fields(value) || !(value.checkedAt === null || date(value.checkedAt)) || !optional(value.error, str) ||
      !optional(value.previousHour, validHour)) return false;
  const market = value.market;
  if (market != null && (!validHour(market) || !optional(market.swapNote, str) ||
      (market.nearestSwap !== null && (!fields(market.nearestSwap) ||
        !transaction(market.nearestSwap.hash, network) || !date(market.nearestSwap.occurredAt) ||
        !(market.nearestSwap.tokenPriceUsd === null || numeric(market.nearestSwap.tokenPriceUsd)))))) return false;
  const chain = value.onChainSwap;
  return chain == null || (network !== 'solana' && fields(chain) && numeric(chain.priceUsdcPerWeth) &&
    numeric(chain.blockNumber) && Number.isSafeInteger(chain.blockNumber) && chain.blockNumber > 0 &&
    date(chain.blockTime) && transaction(chain.transactionHash, network));
}

export function validGapReport(value: unknown): value is GapReport {
  if (!fields(value) || value.version !== 1 || !optional(value.priceBasis, basis => basis === 'five-minute-candle-close') ||
      !date(value.capturedAt) || !metrics.some(metric => metric.id === value.metric) ||
      !validPool(value.left) || !validPool(value.right) || value.left.network === value.right.network ||
      !Array.isArray(value.rows) || value.rows.length !== providers.length ||
      !Array.isArray(value.evidence) || value.evidence.length !== 2) return false;
  const rows: unknown[] = value.rows;
  return providers.every(({ id }, index) => {
    const row = rows[index];
    return fields(row) && row.provider === id && validReading(row.left) && validReading(row.right);
  }) && validEvidence(value.evidence[0], value.left.network) && validEvidence(value.evidence[1], value.right.network);
}

export function readGapReport(hash: string): GapReport | undefined {
  const text = hash.slice(fragmentPrefix.length);
  if (!hash.startsWith(fragmentPrefix) || text.length > maxEncodedLength || !/^[\w-]+$/.test(text)) return;
  try {
    const bytes = Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), character => character.charCodeAt(0));
    const data: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return validGapReport(data) ? data : undefined;
  } catch {
    return;
  }
}
