import { usePublicTool } from '../publicTool';
import { poolTool } from '../poolTool';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import NetworkComparison from '../components/NetworkComparison';
import { Slot } from '../../../generated/slots';
import type { ExplorerView } from '../explorer-view';
import { NetworkPicker, PresetPicker } from '../components/PoolPickers';
import { readComparisonLink, type ComparisonLink, type SharedComparison } from '../network-share';
import PoolSearch from '../components/PoolSearch';
import PoolTradeChart from '../components/PoolTradeChart';
import PoolHistoryChart from '../components/PoolHistoryChart';
import ProviderStatus from '../components/ProviderStatus';
import { providerRetryKey } from '../components/useProviderRetry';
import { usePoolRefresh } from '../components/usePoolRefresh';
import ViewportChart from '../components/ViewportChart';
import { chartKey, chartPoolKey } from '../components/useChartEntrance';
import { displayedReading, metrics, money, networks, plotRange, pools, providers, readHistory,
  shortAddress, storeHistory, time, timestamp, values, venueLabel, withLastSuccessful,
  type Metric, type Network, type Pool, type Snapshot, type TradeWindow } from '../pool-data';
import { poolSpread } from '../pool-spread';
import '../styles/pool-explorer.css';

type ChartSelection = { metric: Metric; mode: 'snapshot' | 'history' | 'trades'; tradeWindow: TradeWindow };

function Comparison({ network, pool, chart, onChartChange }: {
  network: Network;
  pool: Pool;
  chart: ChartSelection;
  onChartChange: (chart: ChartSelection) => void;
}) {
  const { metric, mode, tradeWindow } = chart;
  const [history, setHistory] = useState<Snapshot[]>([]);
  const stored = useRef<Snapshot[]>([]);
  const [selectedAt, setSelectedAt] = useState<string>();

  useLayoutEffect(() => {
    stored.current = readHistory(pool.id, network.id).filter(item =>
      !item.pool.baseAddress || item.pool.baseAddress === pool.baseAddress);
    setHistory(stored.current);
  }, [network.id, pool.id, pool.baseAddress]);

  const { capture, loading, failure, providerRetry, refresh, refreshDisabled } =
    usePoolRefresh(pool, undefined, ({ left: snapshot }) => {
      if (snapshot) {
        stored.current = storeHistory(pool.id, network.id, snapshot, stored.current);
        setHistory(stored.current);
      }
    });
  const current = capture?.left;

  const selectedIndex = selectedAt
    ? history.findIndex(sample => sample.capturedAt === selectedAt)
    : -1;
  const active = selectedIndex < 0 ? history.length - 1 : selectedIndex;
  const snapshot = mode === 'history' ? history[active] : current ?? history.at(-1);
  const inspectSnapshot = (index: number) => setSelectedAt(history[index]?.capturedAt);
  const readings = snapshot?.readings ?? [];
  const cardReadings = mode !== 'history' && current
    ? withLastSuccessful(current, history)?.readings ?? readings : readings;
  const numbers = snapshot ? values(snapshot, metric) : [];
  const { floor, ceiling } = plotRange(numbers);
  const { spreadUsd: spread, spreadRate } = poolSpread(numbers);
  const percentage = spreadRate === null ? null : (spreadRate * 100).toFixed(2);
  const historyHasData = history.some(sample => values(sample, metric).length);
  const hasCachedSnapshot = !current && Boolean(snapshot);
  const selectedPool = (mode === 'history' ? snapshot?.pool : current?.pool) ?? pool;
  const { address, baseSymbol, quoteSymbol } = selectedPool;
  const chartPool = chartPoolKey(selectedPool);

  return (
    <>
      <section className="comparison-panel" aria-labelledby="comparison-heading">
        <div className="panel-heading">
          <div className="pool-context">
            <div>
              <h2 id="comparison-heading">{baseSymbol} <span>/</span> {quoteSymbol}</h2>
              <p>{network.name} · {venueLabel(selectedPool)}</p>
            </div>
            <a className="pool-address" href={`${network.addressUrl}${encodeURIComponent(address)}`} target="_blank" rel="noreferrer">
              <span className="sr-only">View pool on {network.explorer} </span>{shortAddress(address)} ↗
            </a>
          </div>
          <div className="segments" role="group" aria-label="Chart view">
            <button type="button" aria-pressed={mode === 'snapshot'} onClick={() => onChartChange({ ...chart, mode: 'snapshot' })}>Snapshot</button>
            <button type="button" aria-pressed={mode === 'trades'} onClick={() => onChartChange({ ...chart, mode: 'trades' })}>Buy vs. Sell</button>
            <button type="button" aria-pressed={mode === 'history'} onClick={() => { setSelectedAt(undefined); onChartChange({ ...chart, mode: 'history' }); }}>History</button>
          </div>
        </div>

        {mode !== 'trades' && <div className="chart-toolbar">
          <div className="segments" role="group" aria-label="Comparison metric">
            {metrics.map(option => (
              <button type="button" key={option.id} aria-pressed={metric === option.id}
                onClick={() => onChartChange({ ...chart, metric: option.id })}>{option.name}</button>
            ))}
          </div>
          <div className="spread" title="Highest reading minus lowest. Percentage is relative to their midpoint.">
            <span>Provider spread</span><strong>{money(spread, metric !== 'price')}</strong>
            {percentage !== null && <small>{percentage}%</small>}
          </div>
        </div>}

        {mode === 'trades' && <PoolTradeChart poolKey={chartPool} readings={readings} loading={loading} window={tradeWindow}
          onWindowChange={next => onChartChange({ ...chart, tradeWindow: next })} />}

        {mode === 'snapshot' && (
          <ViewportChart key={metric} animationKey={numbers.length ? chartKey('snapshot', chartPool, metric) : undefined} className="snapshot-chart">
            {providers.map((provider, index) => {
              const value = readings.find(reading => reading.provider === provider.id)?.[metric];
              const position = value == null ? 0 : (value - floor) / (ceiling - floor) * 100;
              return (
                <div className="plot-row" key={provider.id} style={{ '--series': provider.color, '--series-delay': `${index * 75}ms` } as CSSProperties}>
                  <span className="plot-label"><i aria-hidden="true" />{provider.name}</span>
                  <div className="plot-track" aria-hidden="true">
                    {value != null && <span className="plot-fill" data-chart-mark="bar" style={{ width: `${position}%` }}><i /></span>}
                  </div>
                  <strong className="plot-value" data-chart-mark={value != null ? 'value' : undefined}>{money(value, metric !== 'price')}</strong>
                </div>
              );
            })}
            <div className="plot-row axis">
              <span aria-hidden="true" />
              {numbers.length ? <div aria-hidden="true">{Array.from({ length: 5 }, (_, tick) => (
                <span key={tick}>{money(floor + (ceiling - floor) * tick / 4, metric !== 'price')}</span>
              ))}</div> : <div>{loading ? 'Fetching provider readings…' : 'No provider readings for this metric.'}</div>}
            </div>
          </ViewportChart>
        )}

        {mode === 'history' && (
          <div className="timeline single-pool-history">
            {history.length > 1 && historyHasData ? <>
              <PoolHistoryChart animationKey={chartKey('pool-history', chartPool, metric)}
                history={history} metric={metric} active={active} onSelect={inspectSnapshot} />
              <label className="timeline-control">
                <span>Inspect snapshot</span>
                <input type="range" min="0" max={history.length - 1} value={active}
                  aria-valuetext={timestamp(history[active].capturedAt)}
                  onChange={event => inspectSnapshot(Number(event.target.value))} />
                <output>{timestamp(history[active].capturedAt)}</output>
              </label>
            </> : <div className="chart-empty">
              {loading ? 'Checking for saved snapshots…' : history.length < 2
                ? 'The timeline appears after two snapshots. This tab refreshes once a minute while visible.'
                : 'No recorded readings for this metric.'}
            </div>}
          </div>
        )}

        <div className="panel-footer">
          <span>{mode === 'history' ? `${history.length} saved snapshots · This browser` : mode === 'trades' ? 'Rolling windows · Number of swaps' : 'Pool-level metrics · USD'}</span>
          <div className="refresh-controls">
            <span role="status">{failure ? 'Refresh failed' : loading ? 'Refreshing…' :
              snapshot ? `${hasCachedSnapshot ? 'Saved' : 'Captured'} ${time(snapshot.capturedAt)} UTC` : 'Awaiting data'}</span>
            <button type="button" className="refresh-button" disabled={refreshDisabled} onClick={refresh}>
              <span aria-hidden="true">↻</span> Refresh
            </button>
          </div>
        </div>
      </section>

      <section className="readings" aria-labelledby="readings-heading">
        <h2 id="readings-heading">Provider readings</h2>
        <div className="provider-grid">
          {providers.map(provider => {
            const reading = cardReadings.find(item => item.provider === provider.id);
            const shown = mode === 'history' ? reading : displayedReading(reading);
            return (
              <article className="provider-card" key={provider.id} style={{ '--series': provider.color } as CSSProperties}>
                <div className="provider-heading">
                  <span className="provider-mark" aria-hidden="true">{provider.mark}</span>
                  <h3>{provider.name}</h3>
                </div>
                <dl>
                  <div><dt>{baseSymbol} price</dt><dd>{money(shown?.price)}</dd></div>
                  <div><dt>Liquidity</dt><dd>{money(shown?.liquidity)}</dd></div>
                  <div><dt>24h volume</dt><dd>{money(shown?.volume)}</dd></div>
                </dl>
                <ProviderStatus reading={reading} target={provider.name} loading={loading} request={providerRetry} showSaved={mode !== 'history'}
                  retryKey={mode !== 'history' && current ? providerRetryKey(current.pool, provider.id) : undefined} />
              </article>
            );
          })}
        </div>
      </section>
      <Slot name="explorer.pool-history" pool={selectedPool} history={history} />
      <Slot name="explorer.pool-evidence" left={{ network, pool }} />
      <p className="comparison-note">Providers can use different update times and valuation methods. Last successful values stay in the provider cards during an outage. Charts use fresh readings.</p>
    </>
  );
}

export default function PoolExplorer() {
  usePublicTool(poolTool);
  const [network, setNetwork] = useState<Network>(networks[0]);
  const [pool, setPool] = useState<Pool>(pools[0]);
  const [mode, setMode] = useState<'pool' | 'networks' | 'extension'>('pool');
  const [extension, setExtension] = useState<{ view: ExplorerView; revision: number }>();
  const [chart, setChart] = useState<ChartSelection>({ metric: 'liquidity', mode: 'snapshot', tradeWindow: '1h' });
  const [openedNetworks, setOpenedNetworks] = useState(false);
  const [shared, setShared] = useState<ComparisonLink>(null);
  const [liveOpens, setLiveOpens] = useState(0);

  function selectView(next: typeof mode) {
    if (mode !== next && /^(#live-gap-history|#network-gap-heading|#replay-)/.test(location.hash)) {
      const url = new URL(location.href);
      url.hash = '';
      history.replaceState(history.state, '', url);
    }
    setMode(next);
  }

  function openView(view: ExplorerView) {
    setExtension(previous => {
      if (previous?.view.id === view.id && view.initialContent === undefined) return previous;
      return { view, revision: (previous?.revision ?? 0) + 1 };
    });
    selectView('extension');
  }

  function openNetworks() {
    setOpenedNetworks(true);
    selectView('networks');
  }

  function openLiveComparison(selection: SharedComparison) {
    setShared(selection);
    setLiveOpens(count => count + 1);
    openNetworks();
  }

  useEffect(() => {
    const link = readComparisonLink(new URL(location.href));
    if (link) {
      setShared(link);
      openNetworks();
    }
  }, []);

  function resetShared() {
    const url = new URL(location.href);
    for (const param of ['view', 'left', 'right', 'metric']) url.searchParams.delete(param);
    history.replaceState(history.state, '', url);
    setShared(null);
  }

  return (
    <div className="explorer">
      <header className="explorer-hero">
        <div>
          <h1>{mode === 'pool' ? 'DEX Pool Explorer' : mode === 'networks' ? 'Compare networks' : extension?.view.banner}</h1>
          <p>{mode === 'pool' ? 'Compare prices, liquidity, and trading activity from three data providers.' :
            mode === 'networks' ? 'See how each provider reports the same token pair across two networks.' :
              extension?.view.description}</p>
        </div>
        {mode !== 'extension' && <div className="hero-actions"><Slot name="explorer.hero-action" openView={openView} /></div>}
      </header>
      <nav className="explorer-nav" aria-label="Explorer view">
        <button type="button" aria-pressed={mode === 'pool'} onClick={() => selectView('pool')}>Single pool</button>
        <button type="button" aria-pressed={mode === 'networks'} onClick={openNetworks}>Compare networks</button>
        <Slot name="explorer.view-navigation" openView={openView}
          activeView={mode === 'extension' ? extension?.view.id : undefined} />
      </nav>
      {mode === 'pool' ? <>
        <div className="pool-finder">
          <NetworkPicker network={network} onChange={next => {
            const preset = pools.find(option => option.network === next.id);
            if (!preset) return;
            setNetwork(next);
            setPool(preset);
          }} />
          <PresetPicker pool={pool} network={network} onChange={setPool} />
          <PoolSearch key={network.id} network={network} onSelect={setPool} />
        </div>
        <Comparison key={`${network.id}:${pool.id}`} network={network} pool={pool} chart={chart} onChartChange={setChart} />
      </> : null}
      {openedNetworks && <div hidden={mode !== 'networks'}>
        <NetworkComparison key={liveOpens} shared={shared} active={mode === 'networks'}
          focusHeading={liveOpens > 0 && shared !== null} onReset={resetShared} />
      </div>}
      {extension && <div hidden={mode !== 'extension'}>
        <Slot name="explorer.view-content" key={extension.revision} view={extension.view} openLiveComparison={openLiveComparison} />
      </div>}
    </div>
  );
}
