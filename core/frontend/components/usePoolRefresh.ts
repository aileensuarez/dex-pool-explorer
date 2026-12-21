import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { replaceReading, type ComparisonCapture, type Pool } from '../pool-data';
import { failedProviderIds, fetchPool } from '../pool-request';
import { useProviderRetry } from './useProviderRetry';

const refreshInterval = 60_000;

export function usePoolRefresh(left: Pool, right: Pool | undefined, onCapture: (capture: ComparisonCapture) => void) {
  const [capture, setCapture] = useState<ComparisonCapture>();
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState(false);
  const [request, setRequest] = useState({ scheduled: false });
  const refreshing = useRef(true);
  const providerRetry = useProviderRetry(capture?.left, capture?.right, loading, (pool, reading) => {
    const side = right?.network === pool.network ? 'right' : 'left';
    const capturedAt = new Date().toISOString();
    setCapture(latest => {
      const snapshot = latest?.[side];
      return latest && snapshot ? { ...latest, capturedAt, [side]: replaceReading(snapshot, reading) } : latest;
    });
  });

  function queueRefresh(scheduled: boolean) {
    if (refreshing.current || providerRetry.requests.current.size || (scheduled && document.hidden)) return;
    refreshing.current = true;
    setLoading(true);
    setRequest({ scheduled });
  }

  const refreshOnInterval = useEffectEvent(() => queueRefresh(true));
  useEffect(() => {
    const timer = window.setInterval(() => refreshOnInterval(), refreshInterval);
    return () => window.clearInterval(timer);
  }, [left, right]);

  const load = useEffectEvent(async (signal: AbortSignal, scheduled: boolean) => {
    const [first, second] = await Promise.allSettled([
      fetchPool(left, signal, scheduled ? failedProviderIds(capture?.left) : []),
      right ? fetchPool(right, signal, scheduled ? failedProviderIds(capture?.right) : []) : null,
    ]);
    if (signal.aborted) return;

    const next = {
      capturedAt: new Date().toISOString(),
      left: first.status === 'fulfilled' ? first.value : null,
      right: second.status === 'fulfilled' ? second.value : null,
    };
    setFailure(!next.left && !next.right);
    // Keep the last single-pool snapshot on a request failure. Paired captures record missing sides.
    if (next.left || right) {
      setCapture(next);
      onCapture(next);
    }
  });

  useEffect(() => {
    const abort = new AbortController();
    refreshing.current = true;
    setLoading(true);
    setFailure(false);
    void load(abort.signal, request.scheduled).finally(() => {
      if (abort.signal.aborted) return;
      refreshing.current = false;
      setLoading(false);
    });
    return () => abort.abort();
  }, [left, right, request]);

  return {
    capture, loading, failure, providerRetry,
    refreshDisabled: loading || providerRetry.pending.size > 0,
    refresh: () => queueRefresh(false),
  };
}
