import { money, plotRange, providers, values, type Metric, type Snapshot } from '../pool-data';
import TimeSeriesChart from './TimeSeriesChart';

export default function PoolHistoryChart({ history, metric, active, onSelect, animationKey }: {
  history: Snapshot[];
  metric: Metric;
  active: number;
  onSelect: (index: number) => void;
  animationKey: string;
}) {
  const { floor, ceiling } = plotRange(history.flatMap(sample => values(sample, metric)));
  const points = history.map(sample => ({
    capturedAt: sample.capturedAt,
    readings: providers.map(provider => sample.readings.find(reading => reading.provider === provider.id)?.[metric]),
  }));
  return <TimeSeriesChart animationKey={animationKey} points={points} series={providers} active={active} onSelect={onSelect}
    floor={floor} ceiling={ceiling} format={value => money(value, metric !== 'price')}
    description={`USD ${metric} readings over time. Use the snapshot slider to inspect exact values.`} />;
}
