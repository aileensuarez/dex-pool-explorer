import { useState } from 'react';
import { networkGap, signedDollars, signedPercent } from '../../../../core/frontend/network-gap-data';
import { money, networks, providers, shortAddress, timestamp, venueLabel } from '../../../../core/frontend/pool-data';
import OnChainSwapTable from '../../../../core/frontend/components/OnChainSwapTable';
import type { GapReport, MarketHour, RecordedEvidence, ReportPool } from '../gap-report';
import '../styles/gap-inspection.css';

export function reportNetwork(pool: ReportPool) {
  return networks.find(network => network.id === pool.network)!;
}

export function elapsedLabel(eventAt: string, capturedAt: string, reference = 'capture') {
  const offset = (Date.parse(eventAt) - Date.parse(capturedAt)) / 1000;
  if (offset === 0) return `Same second as ${reference}`;
  const seconds = Math.round(Math.abs(offset));
  const duration = seconds === 0 ? 'Less than 1 second' : `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
  return `${duration} ${offset < 0 ? 'before' : 'after'} ${reference}`;
}

export function GapReportReadings({ report }: { report: GapReport }) {
  const [exact, setExact] = useState(false);
  return (
    <div className="gap-inspection-table">
      <button className="refresh-button" type="button" aria-pressed={exact} onClick={() => setExact(!exact)}>Show full precision</button>
      <table className="table gap-history-values">
        <caption className="sr-only">Recorded provider readings and fetch times</caption>
        <thead>
          <tr><th scope="col">Provider</th><th scope="col">{reportNetwork(report.left).name}</th>
            <th scope="col">{reportNetwork(report.right).name}</th><th scope="col">Gap</th></tr>
        </thead>
        <tbody>{report.rows.map(row => {
          const gap = networkGap(row.left.error ? null : row.left.value, row.right.error ? null : row.right.value);
          return <tr key={row.provider}>
            <th scope="row">{providers.find(item => item.id === row.provider)?.name}</th>
            {[row.left, row.right].map(({ value, error, fetchedAt }, index) => <td key={index}>
              <strong>{exact && value != null ? `$${value}` : money(value)}</strong>
              {error && <small>{value != null && 'Last successful (stale) · '}{error}</small>}
              {fetchedAt && <small><time dateTime={fetchedAt}>{exact ? fetchedAt : timestamp(fetchedAt)}</time></small>}
            </td>)}
            <td>{exact && gap.dollars !== null ? `${gap.dollars >= 0 ? '+' : '-'}$${Math.abs(gap.dollars)}` : signedDollars(gap.dollars)}
              <small>{exact && gap.relative !== null ? `${gap.relative > 0 ? '+' : ''}${gap.relative * 100}%` : signedPercent(gap.relative)}</small>
            </td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  );
}

function Candles({ hour, previous }: { hour: MarketHour; previous?: boolean }) {
  return <>
    <p>{previous ? 'Previous completed UTC hour' : 'Capture hour'} · <time dateTime={hour.hourStartsAt}>{timestamp(hour.hourStartsAt)}</time></p>
    {hour.hourComplete === false ? <p>The capture hour was still in progress when evidence was collected.</p> :
      <dl className="gap-inspection-candles">
        {([['GeckoTerminal', hour.geckoTerminal], ['DexPaprika', hour.dexPaprika]] as const).map(([name, series]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{series.items[0] ? <>{money(series.items[0].close)} close · {money(series.items[0].volume)} volume, USD</>
              : series.error ?? 'No candle for this hour.'}</dd>
          </div>
        ))}
      </dl>}
  </>;
}

export function GapReportEvidence({ report }: { report: GapReport }) {
  return <div className="network-choices">{([report.left, report.right] as const).map((pool, index) => (
    <PoolEvidence key={pool.network} pool={pool} evidence={report.evidence[index]} capturedAt={report.capturedAt} historic={Boolean(report.priceBasis)} />
  ))}</div>;
}

function PoolEvidence({ pool, evidence, capturedAt, historic }: {
  pool: ReportPool; evidence: RecordedEvidence; capturedAt: string; historic: boolean;
}) {
  const network = reportNetwork(pool);
  const market = evidence.market;
  const swap = market?.nearestSwap;
  const chainSwap = evidence.onChainSwap;
  return (
    <section className="network-picker-card gap-inspection-pool" aria-label={`${network.name} market evidence`}>
      <p className="gap-report-evidence-title"><strong>{network.name} · {shortAddress(pool.address)}</strong></p>
      <p>{venueLabel(pool)}{evidence.checkedAt && <>
        {' · Evidence checked '}<time dateTime={evidence.checkedAt}>{timestamp(evidence.checkedAt)}</time>
      </>}</p>
      {market ? <>
        <Candles hour={market} />
        {swap ? <p>
          GeckoTerminal’s closest available swap · {money(swap.tokenPriceUsd)} token price (USD) ·{' '}
          <time dateTime={swap.occurredAt}>{timestamp(swap.occurredAt)}</time> · {elapsedLabel(swap.occurredAt, capturedAt)} ·{' '}
          <a href={`${network.transactionUrl}${encodeURIComponent(swap.hash)}`} target="_blank" rel="noreferrer">View on {network.explorer} ↗</a>
        </p> : <p>{market.swapNote ?? 'No matching swap was returned.'}</p>}
      </> : (evidence.error || !chainSwap) && <p>{evidence.error ?? 'Market evidence unavailable.'}</p>}
      {evidence.previousHour && <Candles hour={evidence.previousHour} previous />}
      {chainSwap && <div className="gap-report-chain">
        <p>Recorded on-chain swap · {elapsedLabel(chainSwap.blockTime, capturedAt, historic ? 'candle close' : 'capture')}</p>
        <OnChainSwapTable swap={chainSwap} network={network} />
      </div>}
    </section>
  );
}
