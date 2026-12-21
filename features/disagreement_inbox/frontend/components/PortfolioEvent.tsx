import { useEffect, useRef } from 'react';
import { networkGap } from '../../../../core/frontend/network-gap-data';
import { makeComparisonPath } from '../../../../core/frontend/network-share';
import { gapReportLink, type GapReport } from '../../../gap_inspection/frontend/index';
import sample from '../../content/historical-event.json';
import IncidentTimeline from './IncidentTimeline';
import IncidentTakeaway from './IncidentTakeaway';

const { report, closes, followUp, resolution, sources } = sample;
const qualifying = closes.map(({ endedAt, ethereum, base }) => ({ capturedAt: endedAt, ethereum, base }));
const peak = [...qualifying, followUp].reduce((first, second) =>
  Math.abs(networkGap(second.ethereum, second.base).relative ?? 0) > Math.abs(networkGap(first.ethereum, first.base).relative ?? 0)
    ? second : first);

export default function PortfolioEvent() {
  const section = useRef<HTMLElement>(null);
  const archive = report as GapReport;
  const link = gapReportLink(archive);
  useEffect(() => {
    if (location.hash !== '#portfolio-event') return;
    const frame = requestAnimationFrame(() => section.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <section className="comparison-panel gap-report-section" id="portfolio-event" aria-labelledby="portfolio-event-title" ref={section} tabIndex={-1}>
      <div className="panel-heading">
        <h2 id="portfolio-event-title">Portfolio replay</h2>
        <a className="field-control primary-action gap-report-action" href={makeComparisonPath(archive.left, archive.right, archive.metric)}>
          Compare these pools live
        </a>
      </div>
      <p>Replaying the GeckoTerminal candles crossed the 0.1% threshold on the third consecutive five-minute close. This event was reconstructed from historical data. The live collector did not send an alert for it.</p>
      <IncidentTakeaway report={archive} resolved={resolution} />
      <IncidentTimeline report={archive} providerId="geckoterminal" timeline={{ qualifying, peak, latestAbove: followUp, resolution }} />
      <div className="inbox-portfolio-actions">
        {link && <a className="refresh-button gap-report-action" href={link}>Open historical gap report</a>}
        {sources.map((source, index) => <a key={source} href={source} target="_blank" rel="noreferrer">
          {index === 0 ? 'Ethereum' : 'Base'} candle source ↗
        </a>)}
      </div>
      <details className="incident-method">
        <summary>How the explorer keeps the comparison reliable</summary>
        <ul>
          <li><strong>Verify both assets.</strong> The app checks curated WETH and USDC contract addresses before calculating cross-network gaps.</li>
          <li><strong>Account for failures.</strong> Each feed has its own cooldown. The UI labels stale prices and excludes them from gap calculations.</li>
          <li><strong>Keep the original evidence.</strong> Archived readings, exact capture times, and on-chain transaction links stay with the report. The historical replay works even when live feeds are unavailable.</li>
        </ul>
      </details>
    </section>
  );
}
