import { useId, useMemo, useState } from 'react';
import { money, networks, poolLabel, providers, timestamp, type Pool, type Snapshot } from '../../../../core/frontend/pool-data';
import TimeSeriesChart from '../../../../core/frontend/components/TimeSeriesChart';
import { chartKey, chartPoolKey } from '../../../../core/frontend/components/useChartEntrance';
import { disagreementTimeline, rateWindow } from '../disagreement';
import '../styles/provider-disagreement.css';

const providerIds = providers.map(provider => provider.id);
const spreadColor = [{ color: '#58dfb5' }];
const frequencyColor = [{ color: '#a998ff' }];
const thresholds = [
  { rate: .0005, label: '0.05%' },
  { rate: .001, label: '0.10%' },
  { rate: .005, label: '0.50%' },
  { rate: .01, label: '1.00%' },
] as const;
const spreadPercent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 4 });
const frequencyPercent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
const formatSpread = (value: number) => spreadPercent.format(value);
const formatFrequency = (value: number) => frequencyPercent.format(value);

export default function ProviderDisagreement({ history, pool, sampleId }: {
  history: Snapshot[]; pool: Pool; sampleId?: string;
}) {
  const heading = useId();
  const peakDetailsId = useId();
  const [threshold, setThreshold] = useState<number>(thresholds[1].rate);
  const [unit, setUnit] = useState<'spreadRate' | 'spreadUsd'>('spreadRate');
  const [selectedAt, setSelectedAt] = useState<string>();
  const samples = useMemo(() => disagreementTimeline(history, providerIds, threshold), [history, threshold]);
  const comparable = samples.filter(sample => sample.spreadRate !== null);
  const breaches = comparable.filter(sample => sample.breached).length;
  const peakIndex = samples.reduce((best, sample, index) => {
    const value = sample[unit];
    return value !== null && (best === -1 || value > (samples[best][unit] ?? 0)) ? index : best;
  }, -1);
  const peak = samples[peakIndex]?.[unit] ?? null;
  const highlightPeak = peak !== null && peak > 0 && samples.length > 1;
  const index = samples.findIndex(sample => sample.capturedAt === selectedAt);
  const active = index < 0 ? samples.length - 1 : index;
  const selected = samples[active];
  const format = unit === 'spreadRate' ? formatSpread : money;
  const select = (i: number) => setSelectedAt(samples[i].capturedAt);
  const peakDetails = highlightPeak && active === peakIndex && selected.spreadUsd !== null && selected.spreadRate !== null
    ? { spreadUsd: selected.spreadUsd, spreadRate: selected.spreadRate }
    : null;
  const prices = peakDetails ? selected.prices.filter(value => value !== null) : [];
  const highest = prices.length ? Math.max(...prices) : null;
  const lowest = prices.length ? Math.min(...prices) : null;
  const namedProviders = (price: number | null) => providers
    .filter((_, providerIndex) => selected.prices[providerIndex] === price)
    .map(provider => provider.name).join(' and ');
  const scope = chartKey(sampleId ?? 'live', chartPoolKey(pool));

  return (
    <section className="comparison-panel disagreement-panel" id={sampleId} tabIndex={sampleId ? -1 : undefined} aria-labelledby={heading}>
      <div className="panel-heading">
        <div>
          <h2 id={heading}>Provider disagreement</h2>
          <p>{poolLabel(pool)} · {networks.find(network => network.id === pool.network)?.name} · {pool.baseSymbol} price{sampleId && ' · Illustrative snapshots'}</p>
        </div>
      </div>
      <div className="disagreement-content">
        <div className="disagreement-controls">
          <label className="field">
            <span className="field-label">Disagreement threshold</span>
            <span className="select-control">
              <select className="field-control" value={threshold} onChange={event => setThreshold(Number(event.target.value))}>
                {thresholds.map(option => <option key={option.rate} value={option.rate}>{option.label}</option>)}
              </select>
            </span>
          </label>
          <div className="segments" role="group" aria-label="Spread unit">
            <button type="button" aria-pressed={unit === 'spreadRate'} onClick={() => setUnit('spreadRate')}>Percent</button>
            <button type="button" aria-pressed={unit === 'spreadUsd'} onClick={() => setUnit('spreadUsd')}>USD</button>
          </div>
        </div>
        <dl className="disagreement-summary">
          <div><dt>At or above threshold</dt><dd>{comparable.length ? `${breaches} of ${comparable.length} · ${formatFrequency(breaches / comparable.length)}` : '—'}</dd></div>
          <div><dt>Captures with all three prices</dt><dd>{comparable.length} of {samples.length}</dd></div>
          <div>
            <dt>Largest spread</dt>
            <dd>{peak === null ? '—' : format(peak)}</dd>
            {highlightPeak && (
              <button type="button" className="disagreement-peak-link" aria-controls={peakDetailsId}
                onClick={() => select(peakIndex)}>Inspect largest disagreement</button>
            )}
          </div>
        </dl>
        <p>Spread is the highest price minus the lowest. Percent uses the midpoint of those prices. Missing or stale readings are excluded.</p>
        {samples.length < 2 || !comparable.length ? <p className="disagreement-empty">
          {samples.length < 2 ? 'The charts appear after two captures. This pool refreshes about once a minute while the view is open.'
            : 'Waiting for a capture with prices from all three providers.'}
        </p> : (
          <div className="timeline disagreement-charts">
            <div className="disagreement-chart-grid">
              <div>
                <h3>Price spread</h3>
                <TimeSeriesChart animationKey={chartKey('provider-spread', scope, unit)}
                  points={samples.map(sample => ({ capturedAt: sample.capturedAt, readings: [sample[unit]] }))}
                  series={spreadColor} active={active} onSelect={select} floor={0} ceiling={peak ? peak * 1.1 : unit === 'spreadRate' ? threshold : 1}
                  format={format} selectOnClick={Boolean(sampleId)}
                  highlight={highlightPeak ? {
                    index: peakIndex, label: 'Largest disagreement on the price spread chart', detailsId: peakDetailsId,
                  } : undefined}
                  description="Highest price minus lowest over time. Missing captures leave gaps. Use Inspect capture for exact values." />
              </div>
              <div>
                <h3>Disagreement rate</h3>
                <TimeSeriesChart animationKey={chartKey('disagreement-rate', scope, threshold)}
                  points={samples.map(sample => ({ capturedAt: sample.capturedAt, readings: [sample.frequency] }))}
                  series={frequencyColor} active={active} onSelect={select} floor={0} ceiling={1}
                  format={formatFrequency} selectOnClick={Boolean(sampleId)} description={`Share of comparable captures at or above the threshold in the last ${rateWindow} snapshots. Use Inspect capture for exact values.`} />
              </div>
            </div>
            <p>Rate uses the last {rateWindow} captures at each point, counting only those with all three prices.</p>
            <label className="timeline-control">
              <span>Inspect capture</span>
              <input type="range" min={0} max={samples.length - 1} value={active} aria-valuetext={timestamp(selected.capturedAt)}
                onChange={event => select(Number(event.target.value))} />
              <output>{timestamp(selected.capturedAt)}</output>
            </label>
            {highlightPeak && <div id={peakDetailsId} role="status">
              {peakDetails && <div className="disagreement-peak-details">
                <h3>Largest disagreement</h3>
                <p>{timestamp(selected.capturedAt)} · <strong>{money(peakDetails.spreadUsd)} ({formatSpread(peakDetails.spreadRate)})</strong></p>
                <p><strong>{namedProviders(highest)}</strong> reported the highest price at {money(highest)}.
                  {' '}<strong>{namedProviders(lowest)}</strong> reported the lowest price at {money(lowest)}.</p>
              </div>}
            </div>}
            <dl className="disagreement-summary">
              {providers.map((provider, i) => <div key={provider.id}><dt>{provider.name}</dt><dd>{money(selected.prices[i])}</dd></div>)}
              <div><dt>Spread at this capture</dt><dd>{selected.spreadUsd === null || selected.spreadRate === null ? 'Incomplete capture' :
                `${money(selected.spreadUsd)} · ${formatSpread(selected.spreadRate)}`}</dd></div>
              <div><dt>Threshold hits in this window</dt><dd>{selected.nearbyComparable ? `${selected.nearbyBreaches} of ${selected.nearbyComparable}` : '—'}</dd></div>
            </dl>
          </div>
        )}
        {samples.length > 0 && <p>{timestamp(samples[0].capturedAt)}
          {samples.length > 1 && ` through ${timestamp(samples.at(-1)!.capturedAt)}`} · {sampleId ? 'Built-in replay sample' : 'Saved in this browser'}</p>}
      </div>
    </section>
  );
}
