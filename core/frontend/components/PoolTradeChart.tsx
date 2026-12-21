import type { CSSProperties } from 'react';
import { providers, tradeWindows, type Reading, type TradeWindow } from '../pool-data';
import ViewportChart from './ViewportChart';
import { chartKey } from './useChartEntrance';

const countFormat = new Intl.NumberFormat('en-US');

export default function PoolTradeChart({ poolKey, readings, loading, window, onWindowChange }: {
  poolKey: string;
  readings: Reading[];
  loading: boolean;
  window: TradeWindow;
  onWindowChange: (window: TradeWindow) => void;
}) {
  const rows = providers.map(provider => ({
    provider,
    counts: readings.find(reading => reading.provider === provider.id)?.trades?.[window],
  }));
  const counts = rows.flatMap(({ counts }) => [counts?.sells, counts?.buys]);
  const hasData = counts.some(count => count != null);
  const max = Math.max(0, ...counts.map(count => count ?? 0));
  const width = (count: number | null | undefined) => `${max ? (count ?? 0) / max * 100 : 0}%`;
  const label = (count: number | null | undefined) => count == null ? '—' : countFormat.format(count);

  return (
    <>
      <div className="chart-toolbar">
        <div className="segments" role="group" aria-label="Trade window">
          {tradeWindows.map(option => (
            <button type="button" key={option} aria-pressed={window === option} onClick={() => onWindowChange(option)}>
              {option}
            </button>
          ))}
        </div>
      </div>
        <ViewportChart key={window} animationKey={hasData ? chartKey('trade-counts', poolKey, window) : undefined} className="trade-chart">
          <div className="trade-row trade-legend" aria-hidden="true">
            <span />
            <span className="sell">Sells</span>
            <span className="buy">Buys</span>
          </div>
          {rows.map(({ provider, counts }, index) => (
            <div className="trade-row" key={provider.id}
              style={{ '--series': provider.color, '--series-delay': `${index * 75}ms` } as CSSProperties}>
              <span className="plot-label"><i aria-hidden="true" />{provider.name}</span>
              <div className="trade-side sell">
                <strong data-chart-mark={counts?.sells != null ? 'value' : undefined}><span className="sr-only">Sells: </span>{label(counts?.sells)}</strong>
                <span className="trade-track" aria-hidden="true">
                  <i className="trade-fill" data-chart-mark={counts?.sells ? 'bar' : undefined} style={{ width: width(counts?.sells) }} />
                </span>
              </div>
              <div className="trade-side buy">
                <span className="trade-track" aria-hidden="true">
                  <i className="trade-fill" data-chart-mark={counts?.buys ? 'bar' : undefined} style={{ width: width(counts?.buys) }} />
                </span>
                <strong data-chart-mark={counts?.buys != null ? 'value' : undefined}><span className="sr-only">Buys: </span>{label(counts?.buys)}</strong>
              </div>
            </div>
          ))}
          <div className="trade-scale">
            {hasData ? <>
              <span aria-hidden="true" />
              <span aria-hidden="true">{label(max)}</span><span aria-hidden="true">0</span><span aria-hidden="true">{label(max)}</span>
            </> : <span className="trade-scale-status">{loading ? 'Fetching trade counts…' : 'No provider trade counts for this window.'}</span>}
          </div>
        </ViewportChart>
    </>
  );
}
