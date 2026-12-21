import { metrics, networks, type Metric, type Network, type Pool } from './pool-data';

export type SharedPool = { network: Network; address: string };
export type SharedComparison = { left: SharedPool; right: SharedPool; metric: Metric };
export type ComparisonLink = SharedComparison | 'invalid' | null;

function readPool(value: string | null): SharedPool | null {
  const [id, address, extra] = value?.split(':') ?? [];
  const network = networks.find(option => option.id === id);
  if (!network || !address || extra !== undefined) return null;
  const format = network.id === 'solana' ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/ : /^0x[0-9a-f]{40}$/i;
  if (!format.test(address)) return null;
  return { network, address: network.id === 'solana' ? address : address.toLowerCase() };
}

export function readComparisonLink(url: URL): ComparisonLink {
  const params = url.searchParams;
  if (params.get('view') !== 'networks') return null;
  const left = readPool(params.get('left'));
  const right = readPool(params.get('right'));
  const metric = metrics.find(option => option.id === params.get('metric'))?.id;
  if (!left || !right || left.network.id === right.network.id || !metric) return 'invalid';
  return { left, right, metric };
}

type ComparisonPool = Pick<Pool, 'network' | 'address'>;

function comparisonParams(left: ComparisonPool, right: ComparisonPool, metric: Metric) {
  return new URLSearchParams({
    view: 'networks',
    left: `${left.network}:${left.address}`,
    right: `${right.network}:${right.address}`,
    metric,
  });
}

export function makeComparisonPath(left: ComparisonPool, right: ComparisonPool, metric: Metric) {
  return `/?${comparisonParams(left, right, metric)}`;
}

export function makeComparisonLink(url: URL, left: ComparisonPool, right: ComparisonPool, metric: Metric) {
  const link = new URL(url);
  link.search = comparisonParams(left, right, metric).toString();
  link.hash = '';
  return link.href;
}
