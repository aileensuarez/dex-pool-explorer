import type { Pool, Reading, Snapshot } from './pool-data';

export function failedProviderIds(snapshot?: Snapshot | null): string[] {
  return snapshot?.readings.filter(reading => reading.error).map(reading => reading.provider) ?? [];
}

export async function fetchPool(pool: Pick<Pool, 'id' | 'network'>, signal: AbortSignal, skip: string[] = []): Promise<Snapshot> {
  const params = new URLSearchParams({ network: pool.network });
  if (skip.length) params.set('skipProviders', skip.join(','));
  const response = await fetch(`/api/pools/${encodeURIComponent(pool.id)}?${params}`, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error('Pool request failed');
  return response.json();
}

export async function fetchProvider(pool: Pick<Pool, 'id' | 'network'>, provider: string, signal: AbortSignal, manual: boolean): Promise<Reading> {
  const params = new URLSearchParams({ network: pool.network });
  if (manual) params.set('manual', 'true');
  const response = await fetch(`/api/pools/${encodeURIComponent(pool.id)}/providers/${encodeURIComponent(provider)}?${params}`, {
    signal, cache: 'no-store',
  });
  if (response.status === 409) throw new Error('Refresh the comparison before retrying this provider.');
  if (!response.ok) throw new Error('Could not retry this provider.');
  return response.json();
}
