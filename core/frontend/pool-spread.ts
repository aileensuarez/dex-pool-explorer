export function poolSpread(readings: number[]) {
  if (readings.length < 2) return { spreadUsd: null, spreadRate: null };
  const low = Math.min(...readings);
  const spreadUsd = Math.max(...readings) - low;
  const midpoint = low + spreadUsd / 2;
  return { spreadUsd, spreadRate: midpoint > 0 ? spreadUsd / midpoint : null };
}
