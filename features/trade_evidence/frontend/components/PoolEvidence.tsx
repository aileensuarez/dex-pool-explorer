import { useEffect, useId, useState } from 'react';
import { money, plotRange, poolLabel, providers, shortAddress, time, timestamp, type Network, type Pool } from '../../../../core/frontend/pool-data';
import TimeSeriesChart from '../../../../core/frontend/components/TimeSeriesChart';
import OnChainSwap from './OnChainSwap';
import { chartKey, chartPoolKey } from '../../../../core/frontend/components/useChartEntrance';
import '../styles/pool-evidence.css';

type Candle = { startsAt: string; close: number; volume: number };
type Swap = { id: string; hash: string; occurredAt: string; side: 'Buy' | 'Sell'; amount: number; volume: number | null };
type Section<T> = { items: T[]; error: string | null; fetchedAt?: string | null };
type Evidence = {
  fetchedAt: string;
  windowEnd: string;
  candles: Section<Candle>;
  dexPaprikaCandles: Section<Candle>;
  swaps: Section<Swap>;
};
type Selection = { network: Network; pool: Pool };

const hour = 3_600_000;
const candleProviders = providers.filter(provider => provider.id !== 'dexscreener')
  .map(provider => ({ ...provider, dashed: provider.id === 'dexpaprika' }));
const compactMoney = (value: number) => money(value, true);
const tokenAmount = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 6 });

function EvidenceCharts({ data, pool }: { data: Evidence; pool: Pool }) {
  const symbol = pool.baseSymbol;
  const [picked, setPicked] = useState<number>();
  const end = Date.parse(data.windowEnd);
  const sources = [data.candles, data.dexPaprikaCandles];
  const byTime = sources.map(source => new Map(source.items.map(candle => [Date.parse(candle.startsAt), candle])));
  const hours = Array.from({ length: 24 }, (_, index) => {
    const starts = end - (24 - index) * hour;
    return { capturedAt: new Date(starts).toISOString(), candles: byTime.map(source => source.get(starts)) };
  });
  const candles = hours.flatMap(point => point.candles).filter(candle => candle !== undefined);
  const last = hours.findLastIndex(point => point.candles.some(candle => candle !== undefined));
  const active = picked ?? last;
  const selected = last < 0 ? undefined : hours[active];
  const { floor, ceiling } = plotRange(candles.map(candle => candle.close));
  const topVolume = Math.max(1, ...candles.map(candle => candle.volume));

  return (
    <div className="timeline evidence-charts">
      <ul className="evidence-legend" aria-label="Candle providers">
        {candleProviders.map((provider, index) => (
          <li key={provider.id}>
            <i aria-hidden="true" style={{ backgroundColor: provider.color }} />
            <strong>{provider.name}</strong>
            <span>{sources[index].error ?? (hours.some(point => point.candles[index])
              ? sources[index].fetchedAt && `Fetched ${time(sources[index].fetchedAt)} UTC` : 'No candles in this window')}</span>
          </li>
        ))}
      </ul>
      {selected && <>
        <div className="evidence-chart-grid">
          <div>
            <h3>{symbol} close price</h3>
            <TimeSeriesChart animationKey={chartKey('evidence-price', chartPoolKey(pool))}
              points={hours.map(point => ({ ...point, readings: point.candles.map(candle => candle?.close) }))}
              series={candleProviders} active={active} onSelect={setPicked} floor={floor} ceiling={ceiling} format={money}
              description={`Hourly ${symbol} close prices in USD from GeckoTerminal and DexPaprika. Use Inspect hour for exact values.`} />
          </div>
          <div>
            <h3>Pool volume</h3>
            <TimeSeriesChart animationKey={chartKey('evidence-volume', chartPoolKey(pool))}
              points={hours.map(point => ({ ...point, readings: point.candles.map(candle => candle?.volume) }))}
              series={candleProviders} active={active} onSelect={setPicked} floor={0} ceiling={topVolume} format={compactMoney}
              description="Hourly pool volume in USD from GeckoTerminal and DexPaprika. Use Inspect hour for exact values." bars />
          </div>
        </div>
        <label className="timeline-control">
          <span>Inspect hour</span>
          <input type="range" min={0} max={23} value={active} aria-valuetext={timestamp(selected.capturedAt)}
            onChange={event => setPicked(Number(event.target.value))} />
          <output>{timestamp(selected.capturedAt)}</output>
        </label>
        <div className="market-data-table evidence-hour">
          <table className="table">
            <caption className="sr-only">Provider candles for the hour starting {timestamp(selected.capturedAt)}</caption>
            <thead>
              <tr><th scope="col">Provider</th><th scope="col">Close (USD)</th><th scope="col">Volume (USD)</th></tr>
            </thead>
            <tbody>
              {candleProviders.map((provider, index) => (
                <tr key={provider.id}>
                  <th scope="row">{provider.name}</th>
                  <td>{money(selected.candles[index]?.close)}</td>
                  <td>{money(selected.candles[index]?.volume)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>}
    </div>
  );
}

function RecentSwaps({ section, selection: { network, pool } }: { section: Section<Swap>; selection: Selection }) {
  return (
    <div className="evidence-swaps">
      <h3>Recent swaps <small>GeckoTerminal</small></h3>
      {section.items.length === 0 ? <p>{section.error ?? 'No recent swaps available for this pool.'}</p> : (
        <div className="market-data-table">
          <table className="table">
            <caption className="sr-only">Up to 20 recent GeckoTerminal swaps for {poolLabel(pool)} on {network.name}</caption>
            <thead>
              <tr><th scope="col">Swap</th><th scope="col">{pool.baseSymbol} amount</th><th scope="col">Value (USD)</th><th scope="col">Transaction</th></tr>
            </thead>
            <tbody>
              {section.items.map(swap => (
                <tr key={swap.id}>
                  <th scope="row">
                    <strong data-side={swap.side}>{swap.side}</strong>
                    <time dateTime={swap.occurredAt}>{timestamp(swap.occurredAt)}</time>
                  </th>
                  <td>{tokenAmount.format(swap.amount)}</td>
                  <td>{money(swap.volume)}</td>
                  <td><a href={`${network.transactionUrl}${encodeURIComponent(swap.hash)}`} target="_blank" rel="noreferrer"
                    aria-label={`View ${shortAddress(swap.hash)} on ${network.explorer} (opens in a new tab)`}>{shortAddress(swap.hash)} ↗</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function LiveEvidence({ selection }: { selection: Selection }) {
  const { pool, network } = selection;
  const [data, setData] = useState<Evidence>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [request, setRequest] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ network: network.id, token: pool.baseAddress });
    void fetch(`/api/pools/${encodeURIComponent(pool.address)}/evidence?${params}`, { signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error('Trade evidence request failed.');
      return response.json() as Promise<Evidence>;
    }).then(evidence => {
      if (!controller.signal.aborted) {
        setData(evidence);
        setLoading(false);
      }
    }).catch(() => {
      if (!controller.signal.aborted) {
        setFailed(true);
        setLoading(false);
      }
    });
    return () => controller.abort();
  }, [network.id, pool.address, pool.baseAddress, request]);

  return (
    <div className="evidence-content">
      <div className="evidence-meta">
        <span role="status">{loading ? 'Loading trade evidence…' :
          failed ? 'Could not refresh trade evidence.' : data && `Fetched ${time(data.fetchedAt)} UTC`}</span>
        <button type="button" className="refresh-button" disabled={loading} onClick={() => {
          setFailed(false);
          setLoading(true);
          setRequest(value => value + 1);
        }}>{failed ? 'Retry evidence' : 'Refresh evidence'}</button>
      </div>
      {pool.onChainSwapEvidence && <OnChainSwap address={pool.address} network={network} />}
      {data && <>
        <EvidenceCharts data={data} pool={pool} />
        <RecentSwaps section={data.swaps} selection={selection} />
      </>}
    </div>
  );
}

export default function PoolEvidence({ left, right }: { left: Selection; right?: Selection }) {
  const heading = useId();
  const content = useId();
  const [expanded, setExpanded] = useState(false);
  const [side, setSide] = useState<'left' | 'right'>('left');
  const selection = side === 'right' && right ? right : left;

  return (
    <section className="comparison-panel evidence-panel" aria-labelledby={heading}>
      <div className="panel-heading">
        <div>
          <h2 id={heading}>Trade evidence</h2>
          <p>Compare hourly price and volume across providers for the last 24 completed UTC hours.</p>
        </div>
        <button type="button" className="refresh-button" aria-expanded={expanded} aria-controls={content}
          onClick={() => setExpanded(value => !value)}>{expanded ? 'Hide trade evidence' : 'View trade evidence'}</button>
      </div>
      <div id={content} hidden={!expanded}>
        {expanded && <>
          <div className="evidence-pool">
            <p>{selection.network.name} · {poolLabel(selection.pool)} · {shortAddress(selection.pool.address)}</p>
            {right && <div className="segments" role="group" aria-label="Evidence pool">
              <button type="button" aria-pressed={side === 'left'} onClick={() => setSide('left')}>{left.network.name}</button>
              <button type="button" aria-pressed={side === 'right'} onClick={() => setSide('right')}>{right.network.name}</button>
            </div>}
          </div>
          <LiveEvidence key={`${selection.network.id}:${selection.pool.address}:${selection.pool.baseAddress}`} selection={selection} />
        </>}
      </div>
    </section>
  );
}
