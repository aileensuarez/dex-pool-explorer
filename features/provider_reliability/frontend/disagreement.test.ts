import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool, Snapshot } from '../../../core/frontend/pool-data.ts';
import { disagreementTimeline } from './disagreement.ts';

const ids = ['dexscreener', 'geckoterminal', 'dexpaprika'];
const pool: Pool = {
  id: 'test-pool', address: 'test', fee: null, baseSymbol: 'WETH', quoteSymbol: 'USDC',
  baseAddress: 'weth', quoteAddress: 'usdc', network: 'ethereum',
};

function capture(index: number, prices: number[], stale?: number): Snapshot {
  const capturedAt = new Date(Date.UTC(2026, 11, 20, 12, index)).toISOString();
  return {
    pool, capturedAt,
    readings: prices.map((price, i) => ({
      provider: ids[i], price, liquidity: null, volume: null, fetchedAt: capturedAt,
      error: stale === i ? 'Rate limited' : undefined,
    })),
  };
}

test('calculates the highest–lowest spread relative to the midpoint and applies the threshold', () => {
  const [outside, inside] = disagreementTimeline([
    capture(0, [100, 100.2, 100.4]), capture(1, [100, 100.01, 100.02]),
  ], ids, .001);

  assert.ok(Math.abs(outside.spreadUsd! - .4) < 1e-10);
  assert.ok(Math.abs(outside.spreadRate! - .4 / 100.2) < 1e-10);
  assert.equal(outside.breached, true);
  assert.equal(inside.breached, false);
  assert.equal(inside.frequency, .5);
});

test('missing and stale readings are excluded, then expire with the ten-capture window', () => {
  const history = [
    capture(0, [100, 101, 100]),
    capture(1, [100, 200, 101], 1),
    ...Array.from({ length: 8 }, (_, index) => capture(index + 2, [100, 100])),
    capture(10, [100, 100, 100]),
  ];
  const result = disagreementTimeline(history, ids, .001);

  assert.deepEqual(result[1].prices, [100, null, 101]);
  assert.equal(result[1].spreadUsd, null);
  assert.equal(result[9].nearbyComparable, 1);
  assert.equal(result[9].frequency, 1);
  assert.equal(result[10].nearbyComparable, 1);
  assert.equal(result[10].nearbyBreaches, 0);
  assert.equal(result[10].frequency, 0);
});
