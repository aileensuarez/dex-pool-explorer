import { useId, useMemo, useRef, useState, type CSSProperties, type ReactNode, type ComponentProps } from 'react';
import { networkGaps, pairedReadings, signedDollars, signedPercent } from '../network-gap-data';
import { Slot } from '../../../generated/slots';
import { downloadComparison } from '../comparison-export';
import { money, networks, providers, timestamp, type ComparisonCapture, type Metric, type Pool } from '../pool-data';
import TimeSeriesChart from './TimeSeriesChart';
import { chartKey, chartPoolKey } from './useChartEntrance';

export default function NetworkGapHistory({ history, reference, right, metric, id, replay = false, collector }: {
  history: ComparisonCapture[];
  reference: Pool;
  right: Pool;
  metric: Metric;
  id?: string;
  replay?: boolean;
  collector?: { controls: ReactNode; range: string; timeRange?: ComponentProps<typeof TimeSeriesChart>['timeRange'] };
}) {
  const headingId = useId();
  const peakDetailsId = useId();
  const [unit, setUnit] = useState<'dollars' | 'relative'>('dollars');
  const [selectedAt, setSelectedAt] = useState<string>();
  const slider = useRef<HTMLInputElement>(null);
  const series = useMemo(() => history.map(sample => {
    const readings = pairedReadings(reference, right, sample.left, sample.right, metric);
    return { capturedAt: sample.capturedAt, readings, gaps: networkGaps(readings) };
  }), [history, reference, right, metric]);
  const points = useMemo(() => series.map(sample => ({
    capturedAt: sample.capturedAt,
    readings: sample.gaps.map(gap => gap[unit]),
  })), [series, unit]);
  let peak: { index: number; providerIndex: number; magnitude: number } | undefined;
  points.forEach((point, index) => {
    point.readings.forEach((value, providerIndex) => {
      if (value === null) return;
      const magnitude = Math.abs(value);
      if (!peak || magnitude > peak.magnitude) peak = { index, providerIndex, magnitude };
    });
  });
  const markedPeak = peak && peak.magnitude > 0 ? peak : undefined;
  const extent = markedPeak ? markedPeak.magnitude * 1.12 : unit === 'dollars' ? 1 : .01;
  const selected = series.findIndex(sample => sample.capturedAt === selectedAt);
  const active = selected === -1 ? series.length - 1 : selected;
  const capture = series[active];
  const selectedCapture = history[active];
  const format = (value: number) => unit === 'dollars' ? signedDollars(value, extent >= 1000) : signedPercent(value);
  const select = (index: number) => setSelectedAt(series[index].capturedAt);
  const peakGap = markedPeak && markedPeak.index === active ? capture.gaps[markedPeak.providerIndex] : undefined;
  const peakReading = markedPeak && markedPeak.index === active ? capture.readings[markedPeak.providerIndex] : undefined;
  const leftName = networks.find(network => network.id === reference.network)?.name ?? reference.network;
  const rightName = networks.find(network => network.id === right.network)?.name ?? right.network;

  return (
    <section id={id} tabIndex={id ? -1 : undefined} className="network-gap gap-history" aria-labelledby={headingId}>
      <div className="gap-history-heading">
        <div>
          <h3 id={headingId}>{collector ? 'Collected gap history' : 'Gap history'}</h3>
          <p>{rightName} minus {leftName}. {replay
            ? 'Illustrative price snapshots taken five minutes apart.'
            : collector ? 'WETH price in USD. Captures are saved by the local server.'
              : 'Records a snapshot every minute while this comparison is visible.'}</p>
        </div>
        <div className="segments" role="group" aria-label="Gap history unit">
          <button type="button" aria-pressed={unit === 'dollars'} onClick={() => setUnit('dollars')}>Dollar gap</button>
          <button type="button" aria-pressed={unit === 'relative'} onClick={() => setUnit('relative')}>Percentage gap</button>
        </div>
      </div>
      {collector?.controls}
      {series.length < 2 ? (
        <p className="network-gap-empty">The chart needs two distinct captures. {!replay && !collector && 'This view collects another reading automatically about once a minute.'}</p>
      ) : !peak ? (
        <p className="network-gap-empty">No comparable readings for this metric and unit yet.</p>
      ) : (
        <>
          <div className="timeline gap-history-plot">
            <TimeSeriesChart animationKey={chartKey('gap-history', replay ? 'replay' : collector?.range ?? 'live',
              chartPoolKey(reference), chartPoolKey(right), metric, unit)} points={points} series={providers} active={active}
              onSelect={select} floor={-extent} ceiling={extent} format={format} zeroLine selectOnClick timeRange={collector?.timeRange}
              highlight={markedPeak ? {
                index: markedPeak.index, seriesIndex: markedPeak.providerIndex,
                label: 'Widest gap on the history chart', detailsId: peakDetailsId,
              } : undefined}
              description={`${unit === 'dollars' ? 'Dollar' : 'Percentage'} gaps over time by provider. Select a point or use the snapshot slider to inspect exact values.`} />
          </div>
          <div className="gap-history-inspector">
            <label className="timeline-control">
              <span>Inspect gap snapshot</span>
              <input ref={slider} type="range" min="0" max={series.length - 1} value={active}
                aria-valuetext={timestamp(capture.capturedAt)}
                onChange={event => select(Number(event.target.value))} />
              <output>{timestamp(capture.capturedAt)}</output>
            </label>
            {active !== series.length - 1 && <button className="refresh-button" type="button" onClick={() => {
              setSelectedAt(undefined);
              slider.current?.focus({ preventScroll: true });
            }}>{replay ? 'Last snapshot' : 'Latest'}</button>}
            {markedPeak && <button className="refresh-button" type="button" aria-controls={peakDetailsId}
              onClick={() => select(markedPeak.index)}>Inspect widest gap</button>}
            {!replay && <button className="refresh-button" type="button" disabled={!selectedCapture.left && !selectedCapture.right}
              onClick={() => downloadComparison(reference, right, metric, selectedCapture)}>Export snapshot CSV</button>}
          </div>
          {markedPeak && <div id={peakDetailsId} role="status">
            {peakGap && peakReading && <div className="gap-history-peak">
              <h4>Widest network gap</h4>
              <p>{timestamp(capture.capturedAt)} · <strong>{peakGap.provider.name}</strong> · <strong>
                {signedDollars(peakGap.dollars)} ({signedPercent(peakGap.relative)})
              </strong></p>
              <p>{leftName} {money(peakReading.firstValue)} · {rightName} {money(peakReading.secondValue)}
                {peakGap.dollars !== null && ` · ${peakGap.dollars < 0 ? leftName : rightName} was higher`}</p>
            </div>}
          </div>}
          <table className="table gap-history-values">
            <caption className="sr-only">Provider gaps at {timestamp(capture.capturedAt)}</caption>
            <thead><tr><th scope="col">Provider</th><th scope="col">Dollar gap</th><th scope="col">Percentage gap</th></tr></thead>
            <tbody>
              {capture.gaps.map(({ provider, dollars, relative }) => (
                <tr key={provider.id} style={{ '--series': provider.color } as CSSProperties}>
                  <th scope="row"><i aria-hidden="true" />{provider.name}</th>
                  <td>{signedDollars(dollars)}</td>
                  <td>{signedPercent(relative)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {!replay && selectedCapture && <Slot name="explorer.gap-inspection" left={reference} right={right} capture={selectedCapture}
        priorCaptures={history.slice(0, active)} metric={metric} />}
      <p className="gap-history-count">{history.length} {replay ? 'sample' : 'saved'} {history.length === 1 ? 'snapshot' : 'snapshots'}{!replay && (collector ? ' · Local server' : ' · This browser')}</p>
    </section>
  );
}
