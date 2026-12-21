import { useState, useSyncExternalStore } from 'react';
import { makeComparisonPath } from '../../../../core/frontend/network-share';
import { metrics, poolLabel, timestamp, venueLabel } from '../../../../core/frontend/pool-data';
import caseStudy from '../../content/ethereum-base-weth-usdc.json';
import { readGapReport, validGapReport, type ReportPool } from '../gap-report';
import { GapReportEvidence, GapReportReadings, reportNetwork } from '../components/GapReportContent';

function watchHash(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

function CopyReportLink() {
  const [status, setStatus] = useState<'copied' | 'manual'>();
  async function copy() {
    try {
      await navigator.clipboard.writeText(location.href);
      setStatus('copied');
    } catch {
      setStatus('manual');
    }
  }

  return <div className="gap-report-copy">
    <button className="refresh-button" type="button" onClick={() => void copy()}>Copy report link</button>
    <p role="status">{status === 'copied' ? 'Report link copied.' : status === 'manual' ? 'Copy the full URL from your address bar.' : ''}</p>
  </div>;
}

function PoolIdentity({ pool }: { pool: ReportPool }) {
  const network = reportNetwork(pool);
  return <div className="network-picker-card">
    <h3>{network.name}</h3>
    <p>{venueLabel(pool)}</p>
    <dl className="pool-token-addresses">
      <div><dt>Pool</dt><dd><a href={`${network.addressUrl}${encodeURIComponent(pool.address)}`}>{pool.address}</a></dd></div>
      <div><dt>{pool.baseSymbol}</dt><dd>{pool.baseAddress}</dd></div>
      <div><dt>{pool.quoteSymbol}</dt><dd>{pool.quoteAddress ?? 'Unavailable'}</dd></div>
    </dl>
  </div>;
}

export default function GapReportPage() {
  const hash = useSyncExternalStore(watchHash, () => location.hash, () => '');
  const isCaseStudy = !hash;
  const report = isCaseStudy ? (validGapReport(caseStudy) ? caseStudy : undefined) : readGapReport(hash);
  if (!report) return <article className="explorer gap-report">
    <h1>Gap report unavailable</h1>
    <p>The archived readings could not be opened. Check that the link includes the full report.</p>
    <a className="refresh-button gap-report-action" href="/gap-report">Open the Ethereum and Base case study</a>
  </article>;

  const historical = report.priceBasis === 'five-minute-candle-close';
  const label = report.metric === 'price' ? `${report.left.baseSymbol} price` : metrics.find(item => item.id === report.metric)?.name;
  return (
    <article className="explorer gap-report">
      <header className="explorer-hero">
        <div>
          <h1>{isCaseStudy ? 'WETH / USDC on Ethereum and Base' : `${poolLabel(report.left)} gap report`}</h1>
          <p>{isCaseStudy ? 'Case study' : historical ? 'Historical candle replay' : 'Shared snapshot'} · {label} in USD · {historical ? 'Candle closed' : 'Captured'}{' '}
            <time dateTime={report.capturedAt}>{timestamp(report.capturedAt)}</time></p>
        </div>
        <div className="hero-actions">
          <a className="field-control primary-action gap-report-action" href={makeComparisonPath(report.left, report.right, report.metric)}>
            Compare these pools live
          </a>
          <CopyReportLink />
        </div>
      </header>
      {isCaseStudy && <section className="comparison-panel gap-report-section" aria-labelledby="case-findings">
        <h2 id="case-findings">What the capture showed</h2>
        <p>DexPaprika reported Base about $1.44 below Ethereum (−0.0929%). DEX Screener reported a $0.97 gap in the same direction. GeckoTerminal reported the same USD price on both networks.</p>
        <p>The recorded swaps also showed a lower USDC-per-WETH price on Base, by about 0.975 USDC. The two swaps occurred 51 seconds apart. The Ethereum transaction appears in both GeckoTerminal and the on-chain evidence, with values quoted in USD and USDC per WETH respectively. The different times and units leave the cause of the provider gaps unresolved.</p>
      </section>}
      <section className="comparison-panel gap-report-section" aria-labelledby="report-readings">
        <h2 id="report-readings">Archived readings</h2>
        <p>{reportNetwork(report.right).name} minus {reportNetwork(report.left).name}. Percentages use {reportNetwork(report.left).name} as the baseline.
          {!historical && ' Fetch times show when the app received each reading.'}</p>
        {historical && <p>These are GeckoTerminal’s archived five-minute WETH candle closes. Fetch times show when the historical data was retrieved.</p>}
        {!isCaseStudy && !historical && <p>This snapshot was supplied in the link. Evidence links open the underlying transactions.</p>}
        <GapReportReadings report={report} />
        <details>
          <summary>Pool and token addresses</summary>
          <div className="network-choices"><PoolIdentity pool={report.left} /><PoolIdentity pool={report.right} /></div>
        </details>
      </section>
      <section className="comparison-panel gap-report-section" aria-labelledby="report-evidence">
        <h2 id="report-evidence">Archived evidence</h2>
        <p>Evidence is saved with the report. Swap prices are in USDC per WETH.</p>
        <GapReportEvidence report={report} />
      </section>
    </article>
  );
}
