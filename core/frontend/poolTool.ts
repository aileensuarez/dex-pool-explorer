import { metrics, pools, poolLabel, providers } from './pool-data';
import { fetchPool } from './pool-request';
import { poolSpread } from './pool-spread';

const presets = pools.map(pool => ({ id: pool.network + '/' + pool.id, pair: poolLabel(pool), fee: pool.fee }));

export const poolTool = {
  name: 'compare_dex_providers',
  description: 'List supported pools or compare USD prices, liquidity and 24-hour volume for one preset. Includes provider timestamps and midpoint spreads. No wallet access.',
  fields: { pool: { type: 'string' as const, description: 'Network/preset from the returned list', enum: presets.map(p => p.id) } },
  async execute({ pool }: Record<string, unknown>, signal: AbortSignal) {
    if (!pool) return { presets };
    const selected = pools.find(p => p.network + '/' + p.id === pool);
    if (!selected) throw new TypeError('Choose a listed pool');
    const snapshot = await fetchPool(selected, AbortSignal.any([signal, AbortSignal.timeout(15000)]));
    const readings = providers.map(provider => {
      const row = snapshot.readings.find(r => r.provider === provider.id);
      if (!row || row.error) return { provider: provider.name, available: false };
      return { provider: provider.name, available: true, fetchedAt: row.fetchedAt, cached: Boolean(row.cached),
        price: row.price, liquidity: row.liquidity, volume: row.volume };
    });
    const spreads = metrics.map(({ id }) => {
      const values = readings.map(r => r[id]).filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
      return { metric: id, count: values.length, ...poolSpread(values) };
    });
    return { pool, pair: poolLabel(selected), address: selected.address, capturedAt: snapshot.capturedAt, readings, spreads,
      interpretation: 'Spread rate is the USD gap divided by the midpoint. Different fetch times and aggregation windows can explain differences. Missing values are excluded.' };
  },
};
