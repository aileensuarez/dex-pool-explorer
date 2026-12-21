import { useEffect, useState } from 'react';
import { makeComparisonPath } from '../../../../core/frontend/network-share';
import { signedDollars, signedPercent } from '../../../../core/frontend/network-gap-data';
import { providers, timestamp, type ComparisonCapture, type Pool } from '../../../../core/frontend/pool-data';
import { gapReportLink, makeGapReport, type RecordedEvidence } from '../../../gap_inspection/frontend/index';
import type { OnChainSwapReading } from '../../../../core/frontend/components/OnChainSwapTable';
import PortfolioEvent from '../components/PortfolioEvent';
import IncidentTimeline, { incidentStatus, incidentStatuses, type Timeline } from '../components/IncidentTimeline';
import CollectionCoverage, { type Coverage } from '../components/CollectionCoverage';
import '../styles/disagreement-inbox.css';

type SwapEvidence = { checkedAt: string; swap: OnChainSwapReading | null; error?: string | null };
type Disagreement = {
  provider: string; startedAt: string; dollars: number; relativeGap: number; trigger: ComparisonCapture;
  ethereumSwap?: SwapEvidence | null; baseSwap?: SwapEvidence | null;
  timeline?: Timeline | null;
};
type Inbox = {
  ready: boolean;
  enabled: boolean;
  error?: string | null;
  collectorError?: string | null;
  coverage?: Coverage | null;
  lastCapturedAt: string | null;
  collectionCurrent: boolean;
  threshold: number;
  minimumCaptures: number;
  left: Pool;
  right: Pool;
  events: Disagreement[];
};

function archivedEvidence(result?: SwapEvidence | null): RecordedEvidence {
  if (!result) return { checkedAt: null, error: 'The background collector has not checked on-chain swaps for this capture yet.' };
  return {
    checkedAt: result.checkedAt,
    onChainSwap: result.swap ?? undefined,
    error: result.swap ? undefined : result.error ?? 'No on-chain swap was found in the five minutes before capture.',
  };
}

function EventList({ inbox, events, collectionCurrent }: { inbox: Inbox; events: Disagreement[]; collectionCurrent: boolean }) {
  return <ul className="inbox-event-list">
    {events.map(event => {
      const provider = providers.find(item => item.id === event.provider);
      const report = makeGapReport(inbox.left, inbox.right, event.trigger, 'price',
        [archivedEvidence(event.ethereumSwap), archivedEvidence(event.baseSwap)]);
      const link = gapReportLink(report);
      return <li key={`${event.provider}-${event.trigger.capturedAt}`}>
        <div>
          <h3>{provider?.name ?? event.provider}</h3>
          <p>First above threshold <time dateTime={event.startedAt}>{timestamp(event.startedAt)}</time></p>
          <p>Flagged <time dateTime={event.trigger.capturedAt}>{timestamp(event.trigger.capturedAt)}</time></p>
        </div>
        <div className="inbox-event-gap">
          <strong>{signedDollars(event.dollars)} ({signedPercent(event.relativeGap)})</strong>
          <small>{event.dollars < 0 ? 'Ethereum' : 'Base'} was higher</small>
        </div>
        {link && <a className="refresh-button gap-report-action" href={link}
          aria-label={`Open exact gap report for ${provider?.name ?? event.provider} at ${timestamp(event.trigger.capturedAt)}`}>Open exact gap report</a>}
        <IncidentTimeline timeline={event.timeline} report={report} providerId={event.provider} current={collectionCurrent} />
      </li>;
    })}
  </ul>;
}

export default function DisagreementInboxPage() {
  const [result, setResult] = useState<{ inbox?: Inbox; failed?: boolean }>();
  const [refresh, setRefresh] = useState(0);
  const [provider, setProvider] = useState('');
  const [outcome, setOutcome] = useState('');
  useEffect(() => {
    let request: AbortController | undefined;
    function load() {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      void fetch('/api/disagreements', { signal: controller.signal }).then(response => {
        if (!response.ok) throw new Error('Inbox unavailable.');
        return response.json() as Promise<Inbox>;
      }).then(inbox => {
        if (!controller.signal.aborted) setResult({ inbox });
      }).catch(() => {
        if (!controller.signal.aborted) setResult(previous => ({ inbox: previous?.inbox, failed: true }));
      });
    }
    load();
    const timer = window.setInterval(() => { if (!document.hidden) load(); }, 30_000);
    return () => { window.clearInterval(timer); request?.abort(); };
  }, [refresh]);
  const inbox = result?.inbox;
  const collectionCurrent = Boolean(inbox?.collectionCurrent && !result?.failed);
  const visibleEvents = inbox?.events.filter(event =>
    (!provider || provider === event.provider) && (!outcome || outcome === incidentStatus(event.timeline, collectionCurrent))) ?? [];

  return <article className="explorer gap-report disagreement-inbox">
    <header className="explorer-hero">
      <div>
        <h1>Disagreement inbox</h1>
        <p>WETH / USDC · Ethereum and Base · Uniswap v3 0.30% pools</p>
      </div>
      {inbox && <a className="field-control primary-action gap-report-action"
        href={makeComparisonPath(inbox.left, inbox.right, 'price')}>Compare collected pools live</a>}
    </header>
    <section className="comparison-panel gap-report-section" aria-labelledby="inbox-events">
      <h2 id="inbox-events">Flagged gaps</h2>
      {inbox && <p>A provider is flagged when the absolute price gap is above {signedPercent(inbox.threshold).replace(/^\+/, '')}
        {' '}for {inbox.minimumCaptures} consecutive usable captures. A missed interval, unusable reading, or gap at or below the threshold resets the streak.</p>}
      <p role="status">{result?.failed ? (inbox ? 'Refresh failed. Showing the last loaded inbox and coverage.' : 'Could not load the local inbox.') : inbox?.error ??
        (!inbox?.ready ? 'Checking collected captures…' : inbox.lastCapturedAt
          ? `Processed through ${timestamp(inbox.lastCapturedAt)}.` : 'Waiting for the first collected capture.')}</p>
      {(result?.failed || inbox?.error) &&
        <button className="refresh-button" type="button" onClick={() => setRefresh(count => count + 1)}>Retry inbox</button>}
      {inbox?.collectorError && <p>{inbox.collectorError}</p>}
      {inbox && !inbox.enabled && <p>The local collector is off. Saved events remain available.</p>}
      {inbox?.enabled && inbox.lastCapturedAt && !collectionCurrent && !inbox.collectorError && !inbox.error && !result?.failed &&
        <p>The collector is behind schedule. Open incident outcomes are shown as unknown until collection catches up.</p>}
      {inbox?.coverage && <CollectionCoverage coverage={inbox.coverage} />}
      {inbox && inbox.events.length > 0 && <>
        <div className="inbox-controls">
          <label>Provider<select className="field-control" value={provider} onChange={event => setProvider(event.target.value)}>
            <option value="">All providers</option>
            {providers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          <label>Outcome<select className="field-control" value={outcome} onChange={event => setOutcome(event.target.value)}>
            <option value="">All outcomes</option>
            {incidentStatuses.map(status => <option key={status}>{status}</option>)}
          </select></label>
        </div>
        {visibleEvents.length > 0 ? <EventList inbox={inbox} events={visibleEvents} collectionCurrent={collectionCurrent} />
          : <p role="status">No incidents match these filters.</p>}
      </>}
      {inbox?.ready && inbox.events.length === 0 &&
        <p>{inbox.lastCapturedAt ? 'No sustained gaps have been flagged.' : 'Live incidents will appear after the collector saves usable readings.'}</p>}
    </section>
    <PortfolioEvent />
  </article>;
}
