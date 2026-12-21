import { useState } from 'react';
import { providers, timestamp } from '../../../../core/frontend/pool-data';

type CoverageWindow = {
  from: string;
  through: string;
  scheduled: number;
  saved: number;
  providers: { provider: string; usableCaptures: number; retainedIncidents: number }[];
};
export type Coverage = Record<'day' | 'week', CoverageWindow>;

const periods = { day: '24 hours', week: '7 days' } as const;
const count = new Intl.NumberFormat('en-US');

export default function CollectionCoverage({ coverage }: { coverage: Coverage }) {
  const [period, setPeriod] = useState<keyof Coverage>('day');
  const { from, through, scheduled, saved, providers: stats } = coverage[period];
  return <section className="inbox-coverage" aria-labelledby="inbox-coverage">
    <div className="panel-heading">
      <h3 id="inbox-coverage">Collection coverage</h3>
      <div className="inbox-controls" role="group" aria-label="Coverage window">
        {Object.entries(periods).map(([id, label]) => (
          <button type="button" className="refresh-button" key={id} aria-pressed={period === id}
            onClick={() => setPeriod(id === 'day' ? 'day' : 'week')}>{label}</button>
        ))}
      </div>
    </div>
    <p>
      <strong>{count.format(saved)} of {count.format(scheduled)} scheduled captures saved</strong>
      {' · '}{count.format(scheduled - saved)} intervals without a capture
    </p>
    <p><time dateTime={from}>{timestamp(from)}</time> to <time dateTime={through}>{timestamp(through)}</time></p>
    <table className="table inbox-coverage-table">
      <caption className="sr-only">Usable provider readings and retained incidents by provider</caption>
      <thead><tr><th scope="col">Provider</th><th scope="col">Usable pairs</th><th scope="col">Unusable</th><th scope="col">Retained incidents</th></tr></thead>
      <tbody>{stats.map(row => <tr key={row.provider}>
        <th scope="row">{providers.find(item => item.id === row.provider)?.name ?? row.provider}</th>
        <td>{count.format(row.usableCaptures)}</td><td>{count.format(saved - row.usableCaptures)}</td>
        <td>{count.format(row.retainedIncidents)}</td>
      </tr>)}</tbody>
    </table>
    <p>{saved === 0 ? 'There are no saved captures in this window.'
        : 'Usable pairs have successful prices for both pools. Incident totals count retained alerts triggered in this window.'}</p>
  </section>;
}
