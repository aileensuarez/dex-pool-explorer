import type { CSSProperties } from 'react';
import { networkGaps, signedDollars, signedPercent, type GapRow } from '../network-gap-data';
import ViewportChart from './ViewportChart';

export default function NetworkGapChart({ left, right, rows, busy, animationKey }: {
  left: string;
  right: string;
  rows: GapRow[];
  busy: boolean;
  animationKey: string;
}) {
  const gaps = networkGaps(rows);
  const available = gaps.some(gap => gap.dollars !== null);
  const max = Math.max(...gaps.map(gap => Math.abs(gap.dollars ?? 0)));

  return (
    <section className="network-gap" aria-labelledby="network-gap-heading">
      <h3 id="network-gap-heading" tabIndex={-1}>Network gap by provider</h3>
      <p>{right} minus {left}. Percent changes use {left} as the baseline. Gaps use fresh readings from both networks.</p>
      {available ? (
        <ViewportChart animationKey={animationKey} className="network-gap-chart">
          <div className="network-gap-row network-gap-axis" aria-hidden="true">
            <span />
            <div className="network-gap-scale">
              <span>Higher on {left}{max > 0 && <small>{signedDollars(-max, max >= 1000)}</small>}</span>
              <span>Zero<small>$0</small></span>
              <span>Higher on {right}{max > 0 && <small>{signedDollars(max, max >= 1000)}</small>}</span>
            </div>
            <span />
          </div>
          <ul className="network-gap-rows">
            {gaps.map(({ provider, dollars, relative }, index) => (
              <li className="network-gap-row" key={provider.id}
                style={{ '--series': provider.color, '--series-delay': `${index * 75}ms` } as CSSProperties}>
                <span className="plot-label"><i aria-hidden="true" />{provider.name}</span>
                <span className="network-gap-track" aria-hidden="true">
                  {dollars === 0 && <i className="network-gap-zero" data-chart-mark="dot" />}
                  {dollars != null && dollars !== 0 && (
                    <i className={`network-gap-fill ${dollars < 0 ? 'lower' : 'higher'}`} data-chart-mark="bar"
                      style={{ width: `${Math.abs(dollars) / max * 50}%` }} />
                  )}
                </span>
                <span className="network-gap-values">
                  <strong data-chart-mark={dollars != null ? 'value' : undefined}><span className="sr-only">Dollar gap: </span>{signedDollars(dollars)}</strong>
                  <span><span className="sr-only">Percentage gap: </span>{signedPercent(relative)}</span>
                </span>
              </li>
            ))}
          </ul>
        </ViewportChart>
      ) : <p className="network-gap-empty">{busy ? 'Waiting for both networks…' : 'A gap requires a reading from both networks.'}</p>}
    </section>
  );
}
