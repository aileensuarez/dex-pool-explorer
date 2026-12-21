import { useEffect, useId, useRef, useState, type ChangeEvent, type CSSProperties, type Ref } from 'react';
import { maxReplayBytes, readComparisonReplay, type ComparisonReplay } from '../comparison-replay';
import { Slot } from '../../../../generated/slots';
import type { SharedComparison } from '../../../../core/frontend/network-share';
import { metrics, networks, providers } from '../../../../core/frontend/pool-data';
import { replaySample, replaySampleGapHistory, replaySampleHistory, replaySampleSwap } from '../replay-sample';
import NetworkGapHistory from '../../../../core/frontend/components/NetworkGapHistory';
import OnChainSwapTable from '../../../../core/frontend/components/OnChainSwapTable';

type ImportState =
  | { kind: 'reading' }
  | { kind: 'error'; message: string }
  | { kind: 'loaded'; fileName?: string; snapshot: ComparisonReplay };

const loadedSample = { kind: 'loaded', snapshot: replaySample } as const;

const sampleGapHistoryId = 'replay-gap-history';
const sampleSwapNetwork = networks.find(network => network.id === replaySampleSwap.network);
const networkName = (id: string) => networks.find(network => network.id === id)?.name ?? id;
const readableTime = (iso: string) => iso.replace('T', ' ').replace(/Z$|\+00:00$/i, ' UTC');

function dollars(value: string) {
  if (!value) return '—';
  return /^[+-]/.test(value) ? `${value[0]}$${value.slice(1)}` : `$${value}`;
}

const signed = (value: string) => Number(value) > 0 && !value.startsWith('+') ? '+' + value : value;

function SavedPool({ side, pool }: { side: string; pool: ComparisonReplay['left'] }) {
  return (
    <div className="network-picker-card">
      <h3>{networkName(pool.network)} <small>· {side}</small></h3>
      <dl className="pool-token-addresses">
        <div><dt>Pool address</dt><dd>{pool.address}</dd></div>
        {pool.baseToken && <div><dt>Base token</dt><dd>{pool.baseToken}</dd></div>}
        {pool.quoteToken && <div><dt>Quote token</dt><dd>{pool.quoteToken}</dd></div>}
      </dl>
    </div>
  );
}

function SavedReading({ reading }: { reading: ComparisonReplay['rows'][number]['left'] }) {
  return (
    <td>
      <strong>{dollars(reading.amount)}</strong>
      {reading.status && <small className={reading.status.startsWith('Last successful (stale)') ? 'replay-stale' : undefined}>
        {reading.status}
      </small>}
      {reading.fetchedAt && <small><time dateTime={reading.fetchedAt}>{readableTime(reading.fetchedAt)}</time></small>}
    </td>
  );
}

function ReplaySnapshot({ snapshot, sample, headingRef, onOpenLive, onOpenImport }: {
  snapshot: ComparisonReplay;
  sample: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  onOpenLive?: () => void;
  onOpenImport: () => void;
}) {
  const { pair, metric, left, right, capturedAt, priceToken, rows } = snapshot;
  const metricLabel = metric === 'price' && priceToken ? `${priceToken} price` :
    metrics.find(option => option.id === metric)?.name ?? metric;
  const rowStyle = (name: string) => ({
    '--series': providers.find(provider => provider.name === name)?.color ?? 'var(--text)',
  } as CSSProperties);

  return (
    <section className="comparison-panel replay-snapshot" aria-labelledby="replay-snapshot-heading">
      <header className="panel-heading">
        <div>
          <h2 id="replay-snapshot-heading" tabIndex={-1} ref={headingRef}>{pair}</h2>
          <p>{sample ? `${networkName(left.network)} and ${networkName(right.network)} · ${metricLabel} in USD` :
            <>{metricLabel} · Captured <time dateTime={capturedAt}>{readableTime(capturedAt)}</time></>}</p>
          {sample && <p className="sample-label">Illustrative sample</p>}
        </div>
        {onOpenLive && <button className="field-control primary-action" type="button" onClick={onOpenLive}>
          Compare these pools live
        </button>}
      </header>
      {sample && <nav className="section-links comparison-jumps" aria-label="Sample sections">
        {replaySampleGapHistory && <a href={`#${sampleGapHistoryId}`}>See cross-network gap history</a>}
        {replaySampleHistory.length > 0 && <Slot name="explorer.replay-sample-action" />}
        <a href="#replay-import" onClick={onOpenImport}>Open a CSV</a>
      </nav>}
      <details className="replay-pools">
        <summary>Pool and token addresses</summary>
        <div className="network-choices">
          <SavedPool side="Left" pool={left} />
          <SavedPool side="Right" pool={right} />
        </div>
      </details>
      <div className="comparison-overview">
        <div className="network-matrix">
          <h3>Saved readings</h3>
          {sample && <p className="replay-capture">Snapshot <time dateTime={capturedAt}>{readableTime(capturedAt)}</time></p>}
          <table className="table">
            <caption className="sr-only">Saved {metricLabel} readings in USD</caption>
            <thead><tr><th scope="col">Provider</th><th scope="col">{networkName(left.network)}</th>
              <th scope="col">{networkName(right.network)}</th></tr></thead>
            <tbody>{rows.map(row => (
              <tr key={row.provider} style={rowStyle(row.provider)}>
                <th scope="row"><i aria-hidden="true" />{row.provider}</th>
                <SavedReading reading={row.left} /><SavedReading reading={row.right} />
              </tr>
            ))}</tbody>
          </table>
        </div>
        <section className="network-gap" aria-labelledby="replay-gaps-heading">
          <h3 id="replay-gaps-heading">Saved gaps</h3>
          <p>{networkName(right.network)} minus {networkName(left.network)}. Percentages use the left pool as the baseline.</p>
          {sample && <p>DexPaprika’s gap is blank because its Base reading is stale.</p>}
          <table className="table gap-history-values">
            <caption className="sr-only">Saved dollar and percentage gaps</caption>
            <thead><tr><th scope="col">Provider</th><th scope="col">Dollar gap</th><th scope="col">Percentage gap</th></tr></thead>
            <tbody>{rows.map(row => (
              <tr key={row.provider} style={rowStyle(row.provider)}>
                <th scope="row"><i aria-hidden="true" />{row.provider}</th>
                <td>{dollars(signed(row.dollars))}</td><td>{row.percent ? `${signed(row.percent)}%` : '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        </section>
      </div>
      {sample && replaySampleGapHistory && <>
        <NetworkGapHistory {...replaySampleGapHistory} id={sampleGapHistoryId} replay />
        {onOpenLive && <div className="replay-next">
          <button type="button" className="field-control primary-action" onClick={onOpenLive}>Open live comparison</button>
        </div>}
      </>}
      {sample && sampleSwapNetwork && (
        <section className="network-gap" aria-labelledby="replay-swap-heading">
          <h3 id="replay-swap-heading">Recorded on-chain swap</h3>
          <p>Base WETH / USDC. This real transaction was recorded separately from the illustrative provider readings.</p>
          <div className="replay-swap-table"><OnChainSwapTable swap={replaySampleSwap.reading} network={sampleSwapNetwork} /></div>
        </section>
      )}
    </section>
  );
}

export default function ReplayComparison({ openWithSample, openLiveComparison }: {
  openWithSample: boolean;
  openLiveComparison: (selection: SharedComparison) => void;
}) {
  const inputId = useId();
  const latest = useRef(0);
  const sampleHeading = useRef<HTMLHeadingElement>(null);
  const [importOpen, setImportOpen] = useState(!openWithSample);
  const [state, setState] = useState<ImportState | undefined>(() => openWithSample ? loadedSample : undefined);

  useEffect(() => {
    if (state?.kind === 'loaded' && sampleHeading.current) {
      sampleHeading.current.focus({ preventScroll: true });
      sampleHeading.current.scrollIntoView({ block: 'start' });
    }
  }, [state]);

  function loadSample() {
    latest.current++;
    setState({ ...loadedSample });
    setImportOpen(false);
  }

  function openLive() {
    const { left, right } = replaySample;
    const leftNetwork = networks.find(network => network.id === left.network);
    const rightNetwork = networks.find(network => network.id === right.network);
    if (!leftNetwork || !rightNetwork) return;
    openLiveComparison({
      left: { network: leftNetwork, address: left.address },
      right: { network: rightNetwork, address: right.address },
      metric: replaySample.metric,
    });
  }

  async function openFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    event.currentTarget.value = '';
    const request = ++latest.current;
    if (file.size > maxReplayBytes) {
      setState({ kind: 'error', message: 'Choose a comparison CSV smaller than 256 KB.' });
      return;
    }

    setState({ kind: 'reading' });
    try {
      const text = await file.text();
      if (request === latest.current) {
        setState({ kind: 'loaded', fileName: file.name, snapshot: readComparisonReplay(text) });
        setImportOpen(false);
      }
    } catch (error) {
      if (request === latest.current) {
        setState({ kind: 'error', message: error instanceof Error ? error.message : 'Could not open this CSV.' });
      }
    }
  }

  const showSample = state?.kind === 'loaded' && state.fileName === undefined;
  const importPanel = (
    <details id="replay-import" className="comparison-panel replay-import" open={importOpen}
      onToggle={event => setImportOpen(event.currentTarget.open)}>
      <summary>Open a CSV or load the sample</summary>
      <div className="replay-import-content">
        <div className="field">
          <label className="field-label" htmlFor={inputId}>Comparison CSV</label>
          <input id={inputId} type="file" accept=".csv,text/csv" className="field-control replay-file"
            aria-describedby={`${inputId}-help`} onChange={event => void openFile(event)} />
          <p id={`${inputId}-help`}>Choose an export from Compare Networks or Gap History. The file stays in this browser.</p>
        </div>
        <button type="button" className="refresh-button" onClick={loadSample}>Load a sample comparison</button>
        {state?.kind === 'error'
          ? <p className="replay-file-message" role="alert">{state.message}</p>
          : <p className="replay-file-message" role="status">{state?.kind === 'reading' ? 'Reading CSV…' : ''}</p>}
      </div>
    </details>
  );

  return (
    <div className="replay">
      {!showSample && importPanel}
      {state?.kind === 'loaded' && <>
        <ReplaySnapshot snapshot={state.snapshot} sample={state.fileName === undefined}
          headingRef={sampleHeading} onOpenLive={showSample ? openLive : undefined}
          onOpenImport={() => setImportOpen(true)} />
        {state.fileName === undefined && replaySampleHistory.length > 0 && (
          <Slot name="explorer.replay-sample-history" history={replaySampleHistory} pool={replaySampleHistory[0].pool} />
        )}
      </>}
      {showSample && importPanel}
    </div>
  );
}
