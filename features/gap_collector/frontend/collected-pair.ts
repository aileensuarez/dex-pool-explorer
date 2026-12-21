import { pools, type Pool } from '../../../core/frontend/pool-data';

export const ethereum = pools.find(pool => pool.id === 'weth-usdc-030')!;
export const base = pools.find(pool => pool.id === 'base-weth-usdc-030')!;
export const collectedHistoryId = 'live-gap-history-collected';

export function isCollectedPair(left: Pool, right: Pool): boolean {
  const addresses = new Set([left.address, right.address]);
  return addresses.has(ethereum.address) && addresses.has(base.address);
}
