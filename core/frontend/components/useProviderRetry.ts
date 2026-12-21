import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import type { Pool, Reading, Snapshot } from '../pool-data';
import { fetchProvider } from '../pool-request';

type Schedule = { failures: number; dueAt: number | null; error?: string };
const retryDelays = [5_000, 10_000, 20_000, 40_000, 60_000];

export function earliestRetry(reading?: Reading) {
  const retryAt = Date.parse(reading?.retryAt ?? '');
  return Number.isFinite(retryAt) ? retryAt : 0;
}

function automaticRetryPaused(reading: Reading) {
  return reading.errorCode === 'credits_exhausted' || reading.errorCode === 'access_denied';
}

export function providerRetryKey(pool: Pool, provider: string) {
  return `${pool.network}:${pool.address}:${provider}`;
}

export function useProviderRetry(
  first: Snapshot | null | undefined,
  second: Snapshot | null | undefined,
  loading: boolean,
  onResult: (pool: Pool, reading: Reading) => void,
) {
  const targets = useMemo(() => new Map([first, second].flatMap(snapshot =>
    snapshot?.readings.filter(reading => reading.error).map(reading =>
      [providerRetryKey(snapshot.pool, reading.provider), { pool: snapshot.pool, reading }] as const) ?? []
  )), [first, second]);
  const requests = useRef(new Map<string, AbortController>());
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [schedules, setSchedules] = useState<ReadonlyMap<string, Schedule>>(new Map());
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onVisibility = () => setVisible(!document.hidden);
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      for (const request of requests.current.values()) request.abort();
      requests.current.clear();
    };
  }, []);

  useEffect(() => {
    setSchedules(current => {
      let changed = current.size !== targets.size;
      const next = new Map<string, Schedule>();
      for (const [key, { reading }] of targets) {
        const previous = current.get(key);
        const dueAt = automaticRetryPaused(reading) ? null :
          Math.max(previous?.dueAt ?? Date.now() + retryDelays[0], earliestRetry(reading));
        if (previous && previous.dueAt === dueAt) next.set(key, previous);
        else {
          next.set(key, { ...previous, failures: previous?.failures ?? 0, dueAt });
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [targets]);

  async function retry(key: string, manual = true) {
    const target = targets.get(key);
    if (!target || loading || requests.current.has(key) || earliestRetry(target.reading) > Date.now() ||
        (!manual && automaticRetryPaused(target.reading))) return;
    const request = new AbortController();
    requests.current.set(key, request);
    setPending(new Set(requests.current.keys()));

    let error: string | undefined;
    let result: Reading | undefined;
    try {
      result = await fetchProvider(target.pool, target.reading.provider, request.signal, manual);
      if (request.signal.aborted) return;
      onResult(target.pool, result);
    } catch (failure) {
      if (request.signal.aborted) return;
      error = failure instanceof Error ? failure.message : 'Could not retry this provider.';
    } finally {
      if (!request.signal.aborted) {
        requests.current.delete(key);
        setPending(new Set(requests.current.keys()));
      }
    }

    setSchedules(current => {
      const next = new Map(current);
      if (error || result?.error) {
        const failures = (current.get(key)?.failures ?? 0) + 1;
        const delay = retryDelays[Math.min(failures, retryDelays.length - 1)];
        const reading = result ?? target.reading;
        const dueAt = automaticRetryPaused(reading) ? null :
          Math.max(Date.now() + delay, earliestRetry(reading));
        next.set(key, { failures, dueAt, error });
      } else {
        next.delete(key);
      }
      return next;
    });
  }

  const retryIfVisible = useEffectEvent((key: string) => {
    if (!document.hidden) void retry(key, false);
  });

  useEffect(() => {
    if (!visible || loading) return;
    const cleanup: (() => void)[] = [];
    for (const [key, { dueAt }] of schedules) {
      if (dueAt === null || pending.has(key)) continue;
      let timer: number;
      const arm = (deadline: number) => {
        const remaining = Math.max(0, deadline - Date.now());
        timer = window.setTimeout(
          () => Date.now() >= deadline ? retryIfVisible(key) : arm(deadline),
          Math.min(remaining, 2_147_483_647),
        );
      };
      arm(dueAt);
      cleanup.push(() => window.clearTimeout(timer));
    }
    return () => cleanup.forEach(cancel => cancel());
  }, [visible, loading, schedules, pending]);

  return { requests, pending, schedules, visible, retry };
}
