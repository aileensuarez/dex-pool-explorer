import { poolSpread } from '../../../core/frontend/pool-spread.ts';
import type { Snapshot } from '../../../core/frontend/pool-data.ts';

export const rateWindow = 10;

export function disagreementTimeline(history: Snapshot[], providerIds: readonly string[], threshold: number) {
  const observations = history.map(snapshot => {
    const prices = providerIds.map(id => {
      const reading = snapshot.readings.find(item => item.provider === id);
      return reading && !reading.error && reading.price != null && Number.isFinite(reading.price) && reading.price > 0
        ? reading.price : null;
    });
    const usable = prices.filter(price => price !== null);
    const { spreadUsd, spreadRate } = poolSpread(usable.length === providerIds.length ? usable : []);
    return {
      capturedAt: snapshot.capturedAt, prices, spreadUsd, spreadRate,
      breached: spreadRate !== null && spreadRate >= threshold,
    };
  });

  // Missing captures occupy a place in the rolling window but never count as agreement.
  return observations.map((observation, index) => {
    const comparable = observations.slice(Math.max(0, index - rateWindow + 1), index + 1)
      .filter(item => item.spreadRate !== null);
    const breaches = comparable.filter(item => item.breached).length;
    return {
      ...observation, nearbyComparable: comparable.length, nearbyBreaches: breaches,
      frequency: comparable.length ? breaches / comparable.length : null,
    };
  });
}
