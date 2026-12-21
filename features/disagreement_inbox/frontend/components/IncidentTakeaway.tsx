import { networkGap, signedDollars, signedPercent } from '../../../../core/frontend/network-gap-data';
import { money, time } from '../../../../core/frontend/pool-data';
import type { GapReport } from '../../../gap_inspection/frontend/index';
import type { GapObservation } from './IncidentTimeline';

const usdc = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });

export default function IncidentTakeaway({ report, resolved }: { report: GapReport; resolved: GapObservation }) {
  const gecko = report.rows.find(row => row.provider === 'geckoterminal');
  const thirdClose = networkGap(gecko?.left.value, gecko?.right.value);
  const recovery = networkGap(resolved.ethereum, resolved.base);
  const [ethereum, base] = report.evidence.map(item => item.onChainSwap);

  return <section className="incident-takeaway" aria-labelledby="incident-takeaway">
    <h3 id="incident-takeaway">What the evidence shows</h3>
    <dl>
      <div>
        <dt>Third qualifying close at {time(report.capturedAt)} UTC</dt>
        <dd>{signedDollars(thirdClose.dollars)} ({signedPercent(thirdClose.relative)})</dd>
        <dd>GeckoTerminal put Base below Ethereum.</dd>
      </div>
      {ethereum && base && <div>
        <dt>Trades before the third close</dt>
        <dd>Base {usdc.format(base.priceUsdcPerWeth)} · Ethereum {usdc.format(ethereum.priceUsdcPerWeth)}</dd>
        <dd>USDC per WETH</dd>
      </div>}
      <div>
        <dt>Within threshold at {time(resolved.capturedAt)} UTC</dt>
        <dd>{signedDollars(recovery.dollars)} ({signedPercent(recovery.relative)})</dd>
        <dd>GeckoTerminal put Base {money(recovery.dollars)} above Ethereum.</dd>
      </div>
    </dl>
    {ethereum && base && <p>The trades also put Base lower. They occurred at different times and are quoted in USDC per WETH.
      GeckoTerminal’s closes use USD per WETH, so the exact size and cause of the gap remain uncertain.</p>}
  </section>;
}
