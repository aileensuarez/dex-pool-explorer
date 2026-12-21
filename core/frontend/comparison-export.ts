import { networkGap, pairedReadings } from './network-gap-data';
import type { ComparisonCapture, Metric, Pool, Reading } from './pool-data';
import { snapshotColumns, tokenAddressColumns } from './comparison-csv-fields';

function csvCell(value: string | number | null | undefined) {
  if (value == null) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  // Feed text may start with a spreadsheet formula character. Numeric gaps stay numeric.
  const text = /^[\s]*[=+\-@]/.test(value) || /^[\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + text.replaceAll('"', '""') + '"';
}

function readingStatus(reading: Reading | undefined, value: number | null | undefined, includeSaved: boolean) {
  if (includeSaved && reading?.error && reading.lastSuccessful) return `Last successful (stale) · ${reading.error}`;
  return reading?.error || (value == null ? 'Unavailable' : 'Available');
}

export function comparisonCsv(left: Pool, right: Pool, metric: Metric, capture: ComparisonCapture, includeSaved = false) {
  const rows = pairedReadings(left, right, capture.left, capture.right, metric).map(
    ({ provider, first, second, firstValue, secondValue, firstDisplay, secondDisplay }) => {
      const { dollars, relative } = networkGap(firstValue, secondValue);
      return [
        capture.capturedAt, `${left.baseSymbol}/${left.quoteSymbol}`, metric,
        metric === 'price' ? left.baseSymbol : null, provider.name,
        left.network, left.address, includeSaved ? firstDisplay : firstValue,
        (includeSaved ? first?.lastSuccessful?.fetchedAt : null) ?? first?.fetchedAt, readingStatus(first, firstValue, includeSaved),
        right.network, right.address, includeSaved ? secondDisplay : secondValue,
        (includeSaved ? second?.lastSuccessful?.fetchedAt : null) ?? second?.fetchedAt, readingStatus(second, secondValue, includeSaved),
        dollars, relative === null ? null : relative * 100,
        left.baseAddress, left.quoteAddress, right.baseAddress, right.quoteAddress,
      ];
    },
  );
  return [[...snapshotColumns, ...tokenAddressColumns].join(','), ...rows.map(row => row.map(csvCell).join(','))].join('\r\n') + '\r\n';
}

export function downloadComparison(left: Pool, right: Pool, metric: Metric, capture: ComparisonCapture, includeSaved = false) {
  const file = new Blob(['\uFEFF', comparisonCsv(left, right, metric, capture, includeSaved)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(file);
  const stamp = new Date(capture.capturedAt).toISOString().replaceAll(/[-:.]/g, '');
  const link = document.createElement('a');
  link.href = url;
  link.download = `dex-comparison-${left.network}-${right.network}-${metric}-${stamp}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
