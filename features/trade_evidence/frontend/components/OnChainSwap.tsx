import { useEffect, useState } from 'react';
import type { Network } from '../../../../core/frontend/pool-data';
import OnChainSwapTable, { type OnChainSwapReading } from '../../../../core/frontend/components/OnChainSwapTable';

type Result = { swap: OnChainSwapReading | null; error?: string | null };

export default function OnChainSwap({ address, network }: { address: string; network: Network }) {
  const [result, setResult] = useState<Result>();
  const [request, setRequest] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ network: network.id });
    void fetch(`/api/pools/${encodeURIComponent(address)}/on-chain-swap?${params}`, { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error('RPC evidence request failed.');
        return response.json() as Promise<Result>;
      })
      .then(next => {
        if (!controller.signal.aborted) setResult(next);
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ swap: null, error: 'Could not load on-chain evidence. Try again shortly.' });
      });
    return () => controller.abort();
  }, [address, network.id, request]);

  const swap = result?.swap;
  return (
    <section className="evidence-swaps" aria-label="On-chain swap">
      <div className="evidence-meta">
        <h3>On-chain swap <small>Public RPC</small></h3>
        <button className="refresh-button" type="button" disabled={!result} onClick={() => {
          setResult(undefined);
          setRequest(value => value + 1);
        }}>Refresh on-chain swap</button>
      </div>
      {swap ? <OnChainSwapTable swap={swap} network={network} /> : <p role="status">{!result ? 'Reading the selected pool’s swap logs…' :
        result.error ?? 'No swap found in the last 512 blocks for this pool.'}</p>}
    </section>
  );
}
