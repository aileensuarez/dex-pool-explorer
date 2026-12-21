import { useEffect, useMemo, useState } from 'react';
import { networkGap, pairedReadings } from '../../../../core/frontend/network-gap-data';
import { providers, timestamp, type ComparisonCapture, type Pool } from '../../../../core/frontend/pool-data';
import NetworkGapHistory from '../../../../core/frontend/components/NetworkGapHistory';
import { base, collectedHistoryId, ethereum, isCollectedPair } from '../collected-pair';
import '../styles/collected-history.css';
const ranges = [{ id: '24h', label: '24 hours' }, { id: '7d', label: '7 days' }] as const;
type Range = typeof ranges[number]['id'];
type History = {
  enabled: boolean;
  error?: string | null;
  intervalMinutes: number;
  from: string;
  through: string;
  captures: ComparisonCapture[];
};

function summarize(history: ComparisonCapture[]) {
  const counts = providers.map(provider => ({ provider, paired: 0, overThreshold: 0 }));
  for (const capture of history) {
    pairedReadings(ethereum, base, capture.left, capture.right, 'price').forEach((row, index) => {
      const rate = networkGap(row.firstValue, row.secondValue).relative;
      if (rate === null) return;
      counts[index].paired++;
      if (Math.abs(rate) >= .001) counts[index].overThreshold++;
    });
  }
  return counts;
}

function CollectedHistory() {
  const [range, setRange] = useState<Range>('24h');
  const [result, setResult] = useState<{ range: Range; data?: History; failed?: boolean }>();

  useEffect(() => {
    let request: AbortController | undefined;
    function load() {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      void fetch(`/api/collected-gaps?range=${range}`, { signal: controller.signal }).then(response => {
        if (!response.ok) throw new Error('History unavailable.');
        return response.json() as Promise<History>;
      }).then(data => {
        if (!controller.signal.aborted) setResult({ range, data });
      }).catch(() => {
        if (!controller.signal.aborted) setResult(previous => ({
          range, data: previous?.range === range ? previous.data : undefined, failed: true,
        }));
      });
    }
    load();
    const timer = window.setInterval(() => { if (!document.hidden) load(); }, 60_000);
    return () => { window.clearInterval(timer); request?.abort(); };
  }, [range]);

  const shown = result?.range === range ? result : undefined;
  const data = shown?.data;
  const counts = useMemo(() => summarize(data?.captures ?? []), [data]);
  const first = data?.captures[0];
  const last = data?.captures.at(-1);
  const timeRange = data && {
    from: data.from, through: data.through, maxGapMs: data.intervalMinutes * 90_000,
  };
  const expected = data ? (range === '24h' ? 1 : 7) * 1440 / data.intervalMinutes : 0;
  return <NetworkGapHistory id={collectedHistoryId} reference={ethereum} right={base} history={data?.captures ?? []} metric="price"
    collector={{ range, timeRange, controls: <div className="collected-history-controls">
      <div className="collected-history-range">
        <div className="segments" role="group" aria-label="Collected history range">
          {ranges.map(option => <button key={option.id} type="button" aria-pressed={range === option.id}
            onClick={() => setRange(option.id)}>{option.label}</button>)}
        </div>
        <p role="status">{shown?.failed ? 'Could not refresh the local history.' : !data ? 'Loading local history…' :
          data.error ?? (data.enabled ? `Collector on · Every ${data.intervalMinutes} minutes` : 'Collector off')}</p>
      </div>
      {data && <>
        <p>{data.captures.length} of {expected} scheduled captures saved in this window.
          {first && last && ` ${timestamp(first.capturedAt)}${first === last ? '' : ` to ${timestamp(last.capturedAt)}`}.`}</p>
        <p>Collection runs while the local server is on. The chart leaves breaks where captures or prices are missing.</p>
        {first && <table className="table gap-history-values">
          <caption className="sr-only">Price gap frequency and capture coverage by provider</caption>
          <thead><tr><th scope="col">Provider</th><th scope="col">Usable pairs</th><th scope="col">Gap ≥ 0.1%</th></tr></thead>
          <tbody>{counts.map(({ provider, paired, overThreshold }) => <tr key={provider.id}>
            <th scope="row">{provider.name}</th>
            <td>{paired}/{data.captures.length}</td>
            <td>{paired ? `${overThreshold}/${paired}` : '—'}</td>
          </tr>)}</tbody>
        </table>}
      </>}
    </div> }} />;
}

export default function CollectedGapHistory({ left, right }: { left: Pool; right: Pool }) {
  return isCollectedPair(left, right) ? <CollectedHistory /> : null;
}
