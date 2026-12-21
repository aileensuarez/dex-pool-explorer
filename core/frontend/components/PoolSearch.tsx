import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { money, poolLabel, shortAddress, venueLabel, type Network, type Pool, type SearchResult } from '../pool-data';

export default function PoolSearch({ network, onSelect }: { network: Network; onSelect: (pool: Pool) => void }) {
  const inputId = useId();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [issue, setIssue] = useState<'invalid' | 'unavailable'>();
  const request = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => () => request.current?.abort(), []);

  function select(pool: Pool) {
    onSelect(pool);
    setResults([]);
    setMessage(`Comparing ${poolLabel(pool)}.`);
    input.current?.focus();
  }

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = query.trim();
    if (pending || !term) return;
    const controller = new AbortController();
    request.current = controller;
    setResults([]);
    setIssue(undefined);
    setMessage(`Searching ${network.name} pools…`);
    setPending(true);
    try {
      const response = await fetch(`/api/pools/search?${new URLSearchParams({ q: term, network: network.id })}`, {
        signal: controller.signal, cache: 'no-store',
      });
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        setIssue(response.status === 400 ? 'invalid' : 'unavailable');
        setMessage(data.error ?? 'Pool search is temporarily unavailable.');
        return;
      }
      const matches: SearchResult[] = data;
      const address = network.id === 'solana' ? term : term.toLowerCase();
      if (matches.length === 1 && matches[0].pool.address === address) {
        select(matches[0].pool);
      } else {
        setResults(matches);
        setMessage(matches.length === 0 ? `No matching ${network.name} pools found. Try a token symbol, pair, or pool address on ${network.name}.` :
          `${matches.length} ${matches.length === 1 ? 'pool' : 'pools'} found.`);
      }
    } catch {
      if (!controller.signal.aborted) {
        setIssue('unavailable');
        setMessage('Pool search is temporarily unavailable.');
      }
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  function update(value: string) {
    request.current?.abort();
    request.current = null;
    setQuery(value);
    setResults([]);
    setMessage('');
    setIssue(undefined);
    setPending(false);
  }

  return (
    <div className="pool-search" onKeyDown={event => {
      if (event.key !== 'Escape' || results.length === 0) return;
      event.preventDefault();
      setResults([]);
      setMessage('');
      input.current?.focus();
    }}>
      <form className="field" onSubmit={search}>
        <label className="field-label" htmlFor={inputId}>Find a pool on {network.name}</label>
        <div className="pool-search-controls">
          <input className="field-control" ref={input} id={inputId} type="search" value={query} maxLength={80}
            placeholder={`${network.example} or a pool address`} autoComplete="off" spellCheck={false}
            aria-invalid={issue === 'invalid' || undefined}
            aria-describedby={issue === 'invalid' ? `${inputId}-status` : undefined}
            onChange={event => update(event.target.value)} />
          <button className="field-control primary-action" type="submit" disabled={pending || !query.trim()} aria-busy={pending}>Search</button>
        </div>
      </form>
      <p id={`${inputId}-status`} className="pool-search-status" data-issue={issue} role="status">{message}</p>
      {results.length > 0 && (
        <ul className="pool-search-results" aria-label="Matching pools">
          {results.map(({ pool, liquidity }) => (
            <li key={pool.id}>
              <button type="button" onClick={() => select(pool)}>
                <span><strong>{poolLabel(pool)}</strong><small>{venueLabel(pool)} · {shortAddress(pool.address)}</small></span>
                {liquidity != null && <span className="pool-search-liquidity">{money(liquidity, true)}<small>Liquidity</small></span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
