import { useEffect, useRef, useState } from 'react';
import { providers, timestamp, type ComparisonCapture, type Pool } from '../../../../core/frontend/pool-data';
import { isDemoComparison, readObservations, recordObservation, summarizeObservations, type Observation } from '../observations';

function PoolCounts({ counts }: { counts: ReturnType<typeof summarizeObservations>['ethereum'] }) {
  return <td>
    <strong>{counts.usable}/{counts.total} usable</strong>
    <br /><small>{counts.stale} stale · {counts.rateLimited} rate limited · {counts.creditsExhausted} out of credits</small>
  </td>;
}

export default function ProviderReliability({ left, right, capture }: {
  left: Pool; right: Pool; capture?: ComparisonCapture;
}) {
  const [history, setHistory] = useState<Observation[]>([]);
  const stored = useRef<Observation[]>([]);
  const demo = isDemoComparison(left, right);

  useEffect(() => {
    if (!demo) return;
    stored.current = capture ? recordObservation(left, right, capture, stored.current) : readObservations();
    setHistory(stored.current);
  }, [demo, capture, left, right]);

  if (!demo) return null;
  const first = history[0];
  const last = history.at(-1);
  return (
    <section className="network-gap" aria-label="Provider reliability">
      <h3>Provider reliability</h3>
      <p>WETH / USDC price readings for the default Ethereum and Base pools. This browser retains the latest observation per five-minute interval for up to seven days while you use the comparison.</p>
      {first && last ? <>
        <p>{history.length} {history.length === 1 ? 'observation' : 'observations'} · {timestamp(first.capturedAt)}
          {first !== last && ` through ${timestamp(last.capturedAt)}`}</p>
        <table className="table gap-history-values">
          <caption className="sr-only">Provider reliability by network</caption>
          <thead><tr><th scope="col">Provider</th><th scope="col">Ethereum</th><th scope="col">Base</th><th scope="col">Price gap ≥ 0.1%</th></tr></thead>
          <tbody>{providers.map(provider => {
            const summary = summarizeObservations(history, provider.id);
            return <tr key={provider.id}>
              <th scope="row">{provider.name}</th>
              <PoolCounts counts={summary.ethereum} />
              <PoolCounts counts={summary.base} />
              <td>{summary.comparable ? `${summary.thresholdHits}/${summary.comparable}` : '—'}</td>
            </tr>;
          })}</tbody>
        </table>
        <p>Only observations with usable prices on both networks count toward the gap. A stale reading can also be rate limited or out of credits.</p>
      </> : <p>Waiting for the first observation.</p>}
    </section>
  );
}
