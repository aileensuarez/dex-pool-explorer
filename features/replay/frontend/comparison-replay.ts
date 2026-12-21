import { snapshotColumns, tokenAddressColumns } from '../../../core/frontend/comparison-csv-fields.ts';

type Column = typeof snapshotColumns[number] | typeof tokenAddressColumns[number];
type Reading = { amount: string; fetchedAt: string; status: string };
type ReplayPool = { network: string; address: string; baseToken: string; quoteToken: string };

export type ComparisonReplay = {
  capturedAt: string;
  pair: string;
  metric: string;
  priceToken: string;
  left: ReplayPool;
  right: ReplayPool;
  rows: { provider: string; left: Reading; right: Reading; dollars: string; percent: string }[];
};

export const maxReplayBytes = 256 * 1024;
const metadataColumns = [
  'capture_utc', 'pair', 'metric', 'price_token',
  'left_network', 'left_pool_address', 'right_network', 'right_pool_address',
  ...tokenAddressColumns,
] as const;

function parseRows(text: string) {
  const content = text.replace(/^\uFEFF/, '') + '\n';
  const cell = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\n|\r)/y;
  const rows: string[][] = [];
  let row: string[] = [];
  while (cell.lastIndex < content.length) {
    const match = cell.exec(content);
    if (!match) throw new Error('This CSV has an invalid quoted field.');
    const [, quoted, plain, separator] = match;
    row.push(quoted === undefined ? plain : quoted.replaceAll('""', '"'));
    if (separator === ',') continue;
    if (row.length > 1 || row[0].trim()) rows.push(row);
    row = [];
  }
  return rows;
}

function validTimestamp(value: string) {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/i.test(value) &&
    Number.isFinite(Date.parse(value));
}

function amount(value: string) {
  if (value && (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) || !Number.isFinite(Number(value))))
    throw new Error('This CSV contains an invalid reading or gap.');
  return value;
}

export function readComparisonReplay(text: string): ComparisonReplay {
  if (text.length > maxReplayBytes) throw new Error('Choose a comparison CSV smaller than 256 KB.');
  const [header, ...records] = parseRows(text);
  const columns = new Map(header?.map((name, index) => [name.trim(), index]));
  if (!header || columns.size !== header.length || snapshotColumns.some(column => !columns.has(column))) {
    throw new Error('Choose a CSV exported by DEX Pool Explorer.');
  }
  if (!records.length || records.some(row => row.length !== header.length))
    throw new Error('This CSV is missing provider rows or contains incomplete rows.');

  const get = (row: string[], column: Column) => row[columns.get(column) ?? -1] ?? '';
  const first = records[0];
  const meta = (column: Column) => get(first, column);
  const pool = (side: 'left' | 'right'): ReplayPool => ({
    network: meta(`${side}_network`), address: meta(`${side}_pool_address`),
    baseToken: meta(`${side}_base_token_address`), quoteToken: meta(`${side}_quote_token_address`),
  });
  const capture = meta('capture_utc');
  const left = pool('left');
  const right = pool('right');
  if (!validTimestamp(capture) || !meta('pair').trim() || !meta('metric').trim() ||
      !left.network.trim() || !left.address.trim() || !right.network.trim() || !right.address.trim())
    throw new Error('This CSV is missing a valid capture time, pair, metric, or pool address.');
  if (records.some(row => metadataColumns.some(column => get(row, column) !== meta(column))))
    throw new Error('This CSV contains more than one capture. Open one exported snapshot at a time.');

  const seen = new Set<string>();
  const readings = records.map(row => {
    const provider = get(row, 'provider');
    const providerKey = provider.trim().toLowerCase();
    if (!providerKey || seen.has(providerKey)) throw new Error('This CSV contains a missing or duplicate provider.');
    seen.add(providerKey);
    function reading(side: 'left' | 'right'): Reading {
      const fetchedAt = get(row, `${side}_fetched_utc`);
      if (fetchedAt && !validTimestamp(fetchedAt)) throw new Error('This CSV contains an invalid provider timestamp.');
      return { amount: amount(get(row, `${side}_reading_usd`)), fetchedAt, status: get(row, `${side}_status`) };
    }
    return {
      provider, left: reading('left'), right: reading('right'),
      dollars: amount(get(row, 'dollar_gap_usd')), percent: amount(get(row, 'percentage_gap')),
    };
  });
  return {
    capturedAt: capture, pair: meta('pair'), metric: meta('metric'), priceToken: meta('price_token'),
    left, right, rows: readings,
  };
}
