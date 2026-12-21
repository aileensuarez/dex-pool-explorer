import assert from 'node:assert/strict';
import test from 'node:test';
import { snapshotColumns, tokenAddressColumns } from '../../../core/frontend/comparison-csv-fields.ts';
import { readComparisonReplay } from './comparison-replay.ts';

const row = [
  '2026-12-17T14:04:23.353Z', 'WETH/USDC', 'price', 'WETH', 'DEX Screener',
  'ethereum', '0xleft', '1341.56789123456', '2026-12-17T14:04:23.352987+00:00', 'Available',
  'base', '0xright', '1340.56', '', 'Last successful (stale), "Out of credits"',
  '-1.0000123456789', '-0.07452538937',
];

function csv(rows: string[][], columns: readonly string[] = snapshotColumns) {
  return '\uFEFF' + [columns.join(','), ...rows.map(fields => fields.map(field => '"' + field.replaceAll('"', '""') + '"').join(','))].join('\r\n');
}

test('preserves archived numbers, timestamps, quoted statuses, and optional token addresses', () => {
  const replay = readComparisonReplay(csv([[...row, '0xleftbase', '0xleftquote', '0xrightbase', '0xrightquote']],
    [...snapshotColumns, ...tokenAddressColumns]));
  assert.equal(replay.capturedAt, row[0]);
  assert.equal(replay.left.quoteToken, '0xleftquote');
  assert.equal(replay.right.baseToken, '0xrightbase');
  assert.deepEqual(replay.rows[0], {
    provider: 'DEX Screener',
    left: { amount: row[7], fetchedAt: row[8], status: 'Available' },
    right: { amount: row[12], fetchedAt: '', status: row[14] },
    dollars: row[15], percent: row[16],
  });
});

test('opens older exports and preserves blank gaps and readings', () => {
  const legacy = [...row];
  legacy[12] = legacy[15] = legacy[16] = '';
  legacy[14] = 'Feed unavailable\nPreviously rate limited';
  const result = readComparisonReplay(csv([legacy]).replace(/^\uFEFF/, ''));
  assert.equal(result.left.baseToken, '');
  assert.equal(result.rows[0].right.amount, '');
  assert.equal(result.rows[0].right.status, legacy[14]);
  assert.equal(result.rows[0].dollars, '');
  assert.equal(result.rows[0].percent, '');
});

test('rejects invalid CSV, incompatible files, mixed captures and duplicate providers', () => {
  assert.throws(() => readComparisonReplay('provider,price\nsource,120'), /exported by DEX Pool Explorer/);
  assert.throws(() => readComparisonReplay(csv([row]) + '"'), /invalid quoted field/);
  assert.throws(() => readComparisonReplay(csv([row, row])), /duplicate provider/);
  const different = [...row];
  different[0] = '2026-12-17T16:00:00Z';
  assert.throws(() => readComparisonReplay(csv([row, different])), /more than one capture/);
  const invalid = [...row];
  invalid[7] = 'Infinity';
  assert.throws(() => readComparisonReplay(csv([invalid])), /invalid reading/);
});
