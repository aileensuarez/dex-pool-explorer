import { useEffect, useState } from 'react';
import { metrics, timestamp, withLastSuccessful, type ComparisonCapture, type Metric, type Pool } from '../../../../core/frontend/pool-data';
import { comparePoolTokens } from '../../../../core/frontend/token-identity';
import { gapReportLink, makeGapReport, type Evidence, type GapReport, type RecordedEvidence } from '../gap-report';
import { GapReportEvidence, GapReportReadings } from './GapReportContent';

type Inspection = { capture: ComparisonCapture; metric: Metric };

async function collect(pool: Pool, token: string, at: string, signal: AbortSignal): Promise<RecordedEvidence> {
  const params = new URLSearchParams({ network: pool.network, token, at });
  try {
    const response = await fetch(`/api/gap-evidence/${encodeURIComponent(pool.address)}?${params}`, { signal });
    if (!response.ok) throw new Error('Evidence unavailable.');
    const market = await response.json() as Evidence;
    return { checkedAt: new Date().toISOString(), market };
  } catch {
    return { checkedAt: new Date().toISOString(), error: 'Could not load market evidence for this pool.' };
  }
}

function Investigation({ left, right, capture, metric }: Inspection & { left: Pool; right: Pool }) {
  const rightToken = comparePoolTokens(left, right).order === 'reversed' ? right.quoteAddress : right.baseAddress;
  const [evidence, setEvidence] = useState<GapReport['evidence']>();
  useEffect(() => {
    if (!rightToken) return;
    const controller = new AbortController();
    const at = capture.capturedAt;
    void Promise.all([
      collect(left, left.baseAddress, at, controller.signal),
      collect(right, rightToken, at, controller.signal),
    ]).then(result => {
      if (!controller.signal.aborted) setEvidence(result);
    });
    return () => controller.abort();
  }, [left, right, rightToken, capture.capturedAt]);

  const pending = { checkedAt: capture.capturedAt };
  const report = makeGapReport(left, right, capture, metric, evidence ?? [pending, pending]);
  const link = evidence && gapReportLink(report);
  const label = metric === 'price' ? `${left.baseSymbol} price` : metrics.find(item => item.id === metric)?.name;

  return (
    <section className="gap-inspection-result" aria-label="Gap investigation">
      <h4>Gap investigation</h4>
      <p>{label} in USD · Captured {timestamp(capture.capturedAt)}. Fetch times show when the app received each reading.</p>
      <GapReportReadings report={report} />
      <p>Market evidence for {left.baseSymbol}. Swap availability is limited to GeckoTerminal’s recent trades.</p>
      {!rightToken ? <p>A verified token address is required to collect evidence.</p>
        : evidence ? <GapReportEvidence report={report} /> : <p role="status">Loading evidence for this capture…</p>}
      {link && <a className="refresh-button gap-report-action" href={link}>Open shareable gap report</a>}
      {evidence && !link && <p role="status">This report is too large to share as a link.</p>}
    </section>
  );
}

export default function GapInspection({ left, right, capture, priorCaptures, metric }: {
  left: Pool; right: Pool; capture: ComparisonCapture; priorCaptures: ComparisonCapture[]; metric: Metric;
}) {
  const [inspected, setInspected] = useState<Inspection & { request: number }>();
  return (
    <div className="gap-inspection">
      <button type="button" className="refresh-button" onClick={() =>
        setInspected(previous => ({
          capture: {
            ...capture,
            left: withLastSuccessful(capture.left, priorCaptures.map(item => item.left)),
            right: withLastSuccessful(capture.right, priorCaptures.map(item => item.right)),
          },
          metric,
          request: (previous?.request ?? 0) + 1,
        }))}>Inspect this gap</button>
      {inspected && <Investigation key={inspected.request} left={left} right={right} {...inspected} />}
    </div>
  );
}
