import { networkGap, signedDollars, signedPercent } from '../../../../core/frontend/network-gap-data';
import { money, networks, providers } from '../../../../core/frontend/pool-data';
import type { GapReport, RecordedEvidence } from '../../../gap_inspection/frontend/index';

export type GapObservation = {
  capturedAt: string;
  ethereum: number;
  base: number;
  ethereumFetchedAt?: string | null;
  baseFetchedAt?: string | null;
};
export type Timeline = {
  qualifying: GapObservation[];
  peak: GapObservation;
  latestAbove: GapObservation;
  resolution?: GapObservation | null;
  interruptedAt?: string | null;
};

export const incidentStatuses = ['Ongoing', 'Resolved', 'Outcome unknown'] as const;

export function incidentStatus(timeline: Timeline | null | undefined, current: boolean): (typeof incidentStatuses)[number] {
  if (timeline?.resolution) return 'Resolved';
  return timeline && !timeline.interruptedAt && current ? 'Ongoing' : 'Outcome unknown';
}

const swapPrice = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 8 });
type Swap = NonNullable<RecordedEvidence['onChainSwap']>;

function ExactTime({ value }: { value: string }) {
  const utc = new Date(value).toISOString();
  const fraction = value.match(/\.\d+/)?.[0] ?? '';
  return <time dateTime={value}>{utc.slice(0, 19).replace('T', ' ')}{fraction} UTC</time>;
}

function CaptureRow({ observation, label, provider, historical }: {
  observation: GapObservation; label: string; provider: string; historical: boolean;
}) {
  const { capturedAt, ethereum, base, ethereumFetchedAt, baseFetchedAt } = observation;
  const { dollars, relative } = networkGap(ethereum, base);
  return <li className="incident-capture">
    <div>
      <strong>{label}</strong>
      <small>{provider} · {historical ? 'Five-minute candle close' : 'Paired capture'}</small>
      <ExactTime value={capturedAt} />
    </div>
    <div>
      <strong>{signedDollars(dollars)} ({signedPercent(relative)})</strong><small>Base minus Ethereum</small>
      {([['Ethereum', ethereum, ethereumFetchedAt], ['Base', base, baseFetchedAt]] as const).map(([name, value, fetchedAt]) => (
        <div className="incident-price" key={name}>
          <div>{name} {money(value)} USD per WETH</div>
          {!historical && <small>{fetchedAt ? <>Fetched <ExactTime value={fetchedAt} /></> : 'Fetch time unavailable'}</small>}
        </div>
      ))}
    </div>
  </li>;
}

type EvidenceRow = { network: (typeof networks)[number]; evidence: RecordedEvidence };
type TimelineEntry =
  | { at: string; observation: GapObservation; label: string }
  | { at: string; swap: Swap; network: EvidenceRow['network'] };

function secondsBetween(first: string, second: string) {
  // ASP.NET timestamps can preserve four digits beyond JavaScript's millisecond precision.
  const subMilliseconds = (value: string) => Number((value.match(/\.\d{3}(\d{1,4})/)?.[1] ?? '').padEnd(4, '0'));
  const ticks = (Date.parse(second) - Date.parse(first)) * 10_000 + subMilliseconds(second) - subMilliseconds(first);
  return ticks / 10_000_000;
}

function SwapRow({ swap, network, trigger, historical }: {
  swap: Swap; network: EvidenceRow['network']; trigger: string; historical: boolean;
}) {
  const reference = historical ? 'flagged candle close' : 'triggering capture';
  const difference = secondsBetween(swap.blockTime, trigger);
  const seconds = Math.abs(difference);
  const offset = difference === 0 ? `At the same time as the ${reference}`
    : `${seconds} ${seconds === 1 ? 'second' : 'seconds'} ${difference > 0 ? 'before' : 'after'} the ${reference}`;
  return <li className="incident-capture incident-swap">
    <div><strong>{network.name} on-chain swap</strong><small>Block time</small><ExactTime value={swap.blockTime} /></div>
    <div>
      <strong>{swapPrice.format(swap.priceUsdcPerWeth)} USDC per WETH</strong>
      <small>{offset}</small>
      <a href={`${network.transactionUrl}${encodeURIComponent(swap.transactionHash)}`} target="_blank" rel="noreferrer">
        View on {network.explorer} ↗
      </a>
    </div>
  </li>;
}

function timelineEntries(timeline: Timeline | null | undefined, historical: boolean, fallback?: GapObservation): TimelineEntry[] {
  if (!timeline) return fallback ? [{ at: fallback.capturedAt, observation: fallback, label: 'Flagged' }] : [];
  const noun = historical ? 'close' : 'capture';
  const { qualifying, peak, latestAbove, resolution } = timeline;
  const labels = new Map(qualifying.map((observation, index) => [
    observation.capturedAt, `Qualifying ${noun} ${index + 1}${index === qualifying.length - 1 ? ' · Flagged' : ''}`,
  ]));
  const observations = new Map([...qualifying, peak, latestAbove].map(observation => [observation.capturedAt, observation]));
  const entries: TimelineEntry[] = [...observations.values()].map(observation => {
    const label = labels.get(observation.capturedAt) ?? 'Follow-up';
    return {
      at: observation.capturedAt, observation,
      label: observation.capturedAt === peak.capturedAt ? `${label} · Peak gap` : label,
    };
  });
  if (resolution) entries.push({ at: resolution.capturedAt, observation: resolution, label: 'Resolved · Within threshold' });
  return entries;
}

export default function IncidentTimeline({ timeline, report, providerId, current = false }: {
  timeline?: Timeline | null; report: GapReport; providerId: string; current?: boolean;
}) {
  const historical = report.priceBasis === 'five-minute-candle-close';
  const status = incidentStatus(timeline, current);
  const provider = providers.find(item => item.id === providerId)?.name ?? providerId;
  const row = report.rows.find(item => item.provider === providerId);
  const fallback = row && !row.left.error && !row.right.error && row.left.value != null && row.right.value != null
    ? { capturedAt: report.capturedAt, ethereum: row.left.value, base: row.right.value,
      ethereumFetchedAt: row.left.fetchedAt, baseFetchedAt: row.right.fetchedAt } : undefined;
  const evidence = [report.left, report.right].map((pool, index): EvidenceRow => ({
    network: networks.find(item => item.id === pool.network)!, evidence: report.evidence[index],
  }));
  const entries = timelineEntries(timeline, historical, fallback);
  for (const { network, evidence: { onChainSwap } } of evidence) {
    if (onChainSwap) entries.push({ at: onChainSwap.blockTime, swap: onChainSwap, network });
  }
  entries.sort((a, b) => secondsBetween(b.at, a.at) || Number('swap' in b) - Number('swap' in a));

  const content = <>
    {entries.length > 0 && <ol className="incident-captures" role="list" aria-label="Provider readings and swaps in chronological order">
      {entries.map(entry => 'swap' in entry
        ? <SwapRow key={entry.network.id} swap={entry.swap} network={entry.network} trigger={report.capturedAt} historical={historical} />
        : <CaptureRow key={entry.at} observation={entry.observation} label={entry.label} provider={provider} historical={historical} />)}
    </ol>}
    {evidence.filter(item => !item.evidence.onChainSwap).map(({ network, evidence: result }) => (
      <p className="incident-note" key={network.id}>{network.name} on-chain swap · {result.checkedAt ? result.error : 'Checking for a swap…'}</p>
    ))}
    {!timeline && <p className="incident-note">Earlier qualifying captures are unavailable in the retained archive.</p>}
    {timeline?.interruptedAt && <p className="incident-note">A usable paired capture was missing at{' '}
      <ExactTime value={timeline.interruptedAt} />.</p>}
    {timeline && !timeline.resolution && !timeline.interruptedAt && <p className="incident-note">{current
      ? 'The latest usable capture is still above the threshold.'
      : 'No later usable capture confirms when the gap returned within the threshold.'}</p>}
  </>;

  if (historical) return <div className="incident-timeline">
    <h3>Incident timeline <span>{status}</span></h3>
    {content}
  </div>;

  return <details className="incident-timeline">
    <summary>Incident timeline <span>{status}</span></summary>
    {content}
  </details>;
}
