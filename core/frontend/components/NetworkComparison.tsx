import { Slot } from '../../../generated/slots';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { metrics, money, networks, poolLabel, pools, shortAddress, time, venueLabel, withLastSuccessful,
  type ComparisonCapture, type Metric, type Network, type Pool } from '../pool-data';
import { fetchPool } from '../pool-request';
import { downloadComparison } from '../comparison-export';
import type { ComparisonLink, SharedComparison, SharedPool } from '../network-share';
import ComparisonShare from './ComparisonShare';
import { pairedReadings, readComparisonHistory, recordComparison } from '../network-gap-data';
import { comparePoolTokens, poolTokens, snapshotTokenOrder } from '../token-identity';
import NetworkGapHistory from './NetworkGapHistory';
import NetworkGapChart from './NetworkGapChart';
import { NetworkPicker, PresetPicker } from './PoolPickers';
import PoolSearch from './PoolSearch';
import ViewportChart from './ViewportChart';
import { chartKey, chartPoolKey } from './useChartEntrance';
import ProviderStatus from './ProviderStatus';
import { providerRetryKey } from './useProviderRetry';
import { usePoolRefresh } from './usePoolRefresh';

type Selection = { network: Network; pool: Pool };

function startOn(network: Network, match?: Pool): Selection {
  const available = pools.filter(pool => pool.network === network.id);
  const matching = match ? available.filter(pool => comparePoolTokens(match, pool).status === 'verified') : [];
  const pool = matching.find(item => item.fee === match?.fee) ?? matching[0] ?? available[0];
  return { network, pool };
}

function SidePicker({ title, selection, other, onChange }: {
  title: string;
  selection: Selection;
  other: Selection;
  onChange: (selection: Selection) => void;
}) {
  const { network, pool } = selection;
  return (
    <section className="network-picker-card" aria-label={title}>
      <div className="network-pickers">
        <NetworkPicker label={title} network={network} exclude={other.network.id}
          onChange={next => onChange(startOn(next, other.pool))} />
        <PresetPicker pool={pool} network={network} onChange={next => onChange({ network, pool: next })} />
      </div>
      <details className="network-custom-pool">
        <summary>Find another {network.name} pool</summary>
        <PoolSearch key={network.id} network={network} onSelect={next => onChange({ network, pool: next })} />
      </details>
      <div className="network-picker-summary">
        <div><strong>{poolLabel(pool)}</strong><small>{venueLabel(pool)}</small></div>
        <a className="pool-address" href={`${network.addressUrl}${encodeURIComponent(pool.address)}`} target="_blank" rel="noreferrer">
          <span className="sr-only">View pool on {network.explorer} </span>{shortAddress(pool.address)} ↗
        </a>
      </div>
      <details className="pool-contracts">
        <summary>{network.id === 'solana' ? 'Token mints' : 'Token contracts'}</summary>
        <dl className="pool-token-addresses" aria-label={network.id === 'solana' ? 'Token mints' : 'Token contracts'}>
          {poolTokens(pool).map(({ symbol, asset, address }, index) => (
            <div key={index}>
              <dt>{asset?.symbol ?? symbol}<small data-verified={asset ? true : undefined}>
                {asset ? 'Verified' : address ? 'Unverified' : 'Unknown'}
              </small></dt>
              <dd>{address ? <a href={`${network.addressUrl}${encodeURIComponent(address)}`}
                target="_blank" rel="noreferrer" aria-label={`View ${asset?.symbol ?? symbol} on ${network.explorer}: ${address}`}>{address}</a>
                : 'Address unavailable'}</dd>
            </div>
          ))}
        </dl>
      </details>
    </section>
  );
}

function ComparisonReadings({ left, right, metric }: { left: Selection; right: Selection; metric: Metric }) {
  const [history, setHistory] = useState<ComparisonCapture[]>([]);
  const stored = useRef<ComparisonCapture[]>([]);

  useEffect(() => {
    stored.current = readComparisonHistory(left.pool, right.pool);
    setHistory(stored.current);
  }, [left.pool, right.pool]);

  const { capture, loading: busy, providerRetry, refresh, refreshDisabled } =
    usePoolRefresh(left.pool, right.pool, next => {
      const { left: first, right: second } = next;
      if ((!first || snapshotTokenOrder(left.pool, first.pool)) &&
          (!second || snapshotTokenOrder(right.pool, second.pool))) {
        stored.current = recordComparison(left.pool, right.pool, next, stored.current);
        setHistory(stored.current);
      }
    });

  const identitiesMatch = (!capture?.left || snapshotTokenOrder(left.pool, capture.left.pool)) &&
    (!capture?.right || snapshotTokenOrder(right.pool, capture.right.pool));

  const shown = capture && {
    ...capture,
    left: withLastSuccessful(capture.left, history.map(sample => sample.left)),
    right: withLastSuccessful(capture.right, history.map(sample => sample.right)),
  };
  const rows = pairedReadings(left.pool, right.pool, shown?.left ?? null, shown?.right ?? null, metric);
  const missing = rows.some(row => row.firstValue == null || row.secondValue == null);
  const hasReadings = rows.some(row => row.firstDisplay != null || row.secondDisplay != null);
  const pair = chartKey(chartPoolKey(left.pool), chartPoolKey(right.pool), metric);

  return (
    <>
      <div className="panel-footer comparison-live-status">
        <span>{metric === 'price' ? `${left.pool.baseSymbol} price · USD` : 'Pool-level metrics · USD'}
          {capture && (capture.left || capture.right) && ` · Captured ${time(capture.capturedAt)} UTC`}</span>
        <div className="refresh-controls">
          <span role="status" className={busy || missing ? undefined : 'sr-only'}>{busy ? 'Fetching live readings…' : !capture?.left && !capture?.right ? 'Live readings are unavailable' :
            missing ? 'Some readings are unavailable' : 'Readings updated'}</span>
          <button type="button" className="refresh-button" disabled={refreshDisabled} onClick={refresh}>
            <span aria-hidden="true">↻</span> Refresh readings
          </button>
        </div>
        <details className="live-share">
          <summary>Share or export</summary>
          <ComparisonShare key={`share-${metric}`} left={left.pool} right={right.pool} metric={metric}
            onExport={identitiesMatch && shown && (shown.left || shown.right)
              ? () => downloadComparison(left.pool, right.pool, metric, shown, true) : undefined} />
        </details>
      </div>
      {!identitiesMatch ? <p className="chart-empty">The returned token addresses differ from the selected pool. Select the pool again before comparing.</p> : (
        <>
          <nav className="section-links comparison-jumps" aria-label="Comparison sections">
            <a href="#network-gap-heading">Current gap</a>
            <a href="#live-gap-history">Gap history</a>
            <Slot name="explorer.comparison-jumps" left={left.pool} right={right.pool} />
          </nav>
          <div className="comparison-overview">
            <ViewportChart animationKey={hasReadings ? chartKey('network-readings', pair) : undefined} className="network-matrix">
              <h3>Provider readings</h3>
              <table className="table">
                <caption className="sr-only">{metric === 'price' ? `${left.pool.baseSymbol} price` : metrics.find(item => item.id === metric)?.name} on {left.network.name} and {right.network.name}, in USD</caption>
                <thead>
                  <tr><th scope="col">Provider</th><th scope="col">{left.network.name}</th><th scope="col">{right.network.name}</th></tr>
                </thead>
                <tbody>
                  {rows.map(({ provider, first, second, firstDisplay, secondDisplay }, index) => (
                    <tr key={provider.id} style={{ '--series': provider.color, '--series-delay': `${index * 75}ms` } as CSSProperties}>
                      <th scope="row"><i aria-hidden="true" />{provider.name}</th>
                      {([
                        { side: 'left', selection: left, reading: first, value: firstDisplay },
                        { side: 'right', selection: right, reading: second, value: secondDisplay },
                      ] as const).map(({ side, selection, reading, value }) => {
                        const target = `${provider.name} on ${selection.network.name}`;
                        return <td key={side}>
                          <strong data-chart-mark={value != null ? 'value' : undefined}>{money(value)}</strong>
                          <ProviderStatus reading={reading} target={target} loading={busy} request={providerRetry}
                            retryKey={providerRetryKey(selection.pool, provider.id)} />
                        </td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </ViewportChart>
            <NetworkGapChart key={pair} animationKey={chartKey('network-gap', pair)}
              left={left.network.name} right={right.network.name} rows={rows} busy={busy} />
          </div>
          <NetworkGapHistory id="live-gap-history" history={history} reference={left.pool} right={right.pool} metric={metric} />
          <Slot name="explorer.comparison-details" left={left.pool} right={right.pool} capture={shown} />
        </>
      )}

    </>
  );
}

type RestoredSelection = { left: Selection; right: Selection; metric: Metric };

function NetworkComparisonView({ initial, active, focusHeading }: {
  initial?: RestoredSelection; active: boolean; focusHeading?: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusHeading) {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: 'start' });
    }
  }, [focusHeading]);
  const [right, setRight] = useState(() => initial?.right ?? startOn(networks[1]));
  const [left, setLeft] = useState(() => initial?.left ?? startOn(networks[0], right.pool));
  const [metric, setMetric] = useState<Metric>(initial?.metric ?? 'liquidity');
  const { status } = comparePoolTokens(left.pool, right.pool);
  const matches = status === 'verified';
  const matchMessage = {
    verified: `Verified token match · ${poolLabel(left.pool)} on ${left.network.name} and ${right.network.name}.`,
    conflict: 'Ticker collision. A token address differs from the verified contract for that network. Choose a pool with the matching contracts.',
    unverified: 'Matching tickers, unverified contracts. A gap requires verified token addresses on both networks.',
    different: `${left.network.name} has ${poolLabel(left.pool)} selected and ${right.network.name} has ${poolLabel(right.pool)}. Choose the same verified pair on both networks.`,
  }[status];

  return (
    <>
      <section className="comparison-panel" aria-labelledby="networks-comparison-heading">
        <div className={matches ? 'panel-heading' : 'panel-heading comparison-mismatch'}>
          <div>
            <h2 id="networks-comparison-heading" tabIndex={-1} ref={heading}>Cross-network comparison</h2>
            <p role="status">{matchMessage}</p>
          </div>
          {matches && <div className="segments" role="group" aria-label="Network comparison metric">
            {metrics.map(option => (
              <button type="button" key={option.id} aria-pressed={metric === option.id} onClick={() => setMetric(option.id)}>{option.name}</button>
            ))}
          </div>}
        </div>
        <details className="network-setup" open={!focusHeading}>
          <summary>Change pools</summary>
          <div className="network-choices">
            <SidePicker title="Left network" selection={left} other={right} onChange={setLeft} />
            <SidePicker title="Right network" selection={right} other={left} onChange={setRight} />
          </div>
        </details>
        {matches && active && (
          <ComparisonReadings key={`${left.network.id}:${left.pool.id}:${right.network.id}:${right.pool.id}`}
            left={left} right={right} metric={metric} />
        )}
      </section>
      {active && <Slot name="explorer.pool-evidence" left={left} right={right} />}
    </>
  );
}


async function resolveSharedPool({ network, address }: SharedPool, signal: AbortSignal): Promise<Selection> {
  const preset = pools.find(pool => pool.network === network.id && pool.address === address);
  if (preset) return { network, pool: preset };
  const { pool } = await fetchPool({ id: address, network: network.id }, signal);
  if (pool.address !== address || pool.network !== network.id) throw new Error('Pool identity changed');
  return { network, pool };
}

function SharedNetworkComparison({ shared, active, onReset, focusHeading }: {
  shared: SharedComparison; active: boolean; onReset: () => void; focusHeading?: boolean;
}) {
  const [initial, setInitial] = useState<RestoredSelection>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!active || initial) return;
    const abort = new AbortController();
    setFailed(false);
    void Promise.all([
      resolveSharedPool(shared.left, abort.signal),
      resolveSharedPool(shared.right, abort.signal),
    ]).then(([left, right]) => {
      if (!abort.signal.aborted) setInitial({ left, right, metric: shared.metric });
    }).catch(() => {
      if (!abort.signal.aborted) setFailed(true);
    });
    return () => abort.abort();
  }, [shared, retry, active, initial]);

  if (initial) return <NetworkComparisonView initial={initial} active={active} focusHeading={focusHeading} />;
  return (
    <div className="comparison-panel comparison-link-state">
      <p role="status">{failed ? 'Could not load one or both pools in this link.' : 'Opening shared comparison…'}</p>
      {failed && <div>
        <button className="refresh-button" type="button" onClick={() => setRetry(value => value + 1)}>Retry</button>
        <button className="refresh-button" type="button" onClick={onReset}>Open default comparison</button>
      </div>}
    </div>
  );
}

export default function NetworkComparison({ shared, active, onReset, focusHeading }: {
  shared: ComparisonLink;
  active: boolean;
  focusHeading?: boolean;
  onReset: () => void;
}) {
  if (shared === 'invalid') {
    return (
      <div className="comparison-panel comparison-link-state">
        <p role="status">This comparison link is incomplete or invalid.</p>
        <button className="refresh-button" type="button" onClick={onReset}>Open default comparison</button>
      </div>
    );
  }
  return shared ? <SharedNetworkComparison shared={shared} active={active} onReset={onReset} focusHeading={focusHeading} />
    : <NetworkComparisonView active={active} />;
}
