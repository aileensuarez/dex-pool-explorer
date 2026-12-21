import { displayedReading, time, timestamp, type Reading } from '../pool-data';
import { earliestRetry, type useProviderRetry } from './useProviderRetry';

export default function ProviderStatus({ reading, loading, target, request, retryKey, showSaved = true }: {
  reading?: Reading;
  loading: boolean;
  target: string;
  request: ReturnType<typeof useProviderRetry>;
  retryKey?: string;
  showSaved?: boolean;
}) {
  const pending = retryKey !== undefined && request.pending.has(retryKey);
  const schedule = retryKey === undefined ? undefined : request.schedules.get(retryKey);
  const shown = displayedReading(reading);
  const failed = Boolean(reading?.error);
  const cacheAge = shown?.cached ? Math.max(0, Math.round((Date.now() - Date.parse(shown.fetchedAt)) / 1000)) : undefined;
  const status = pending ? 'Reconnecting…' : failed ? reading?.error :
    shown ? `Fetched ${time(shown.fetchedAt)} UTC${cacheAge === undefined ? '' : ` · Cached, ${cacheAge}s old`}` : loading ? 'Loading…' : 'Unavailable';
  const nextRetry = schedule?.dueAt == null ? null : new Date(schedule.dueAt).toISOString();
  const retryPaused = schedule?.dueAt === null;
  const coolingDown = earliestRetry(reading) > Date.now();

  return (
    <div className="provider-status" data-failed={failed || undefined}>
      <small role="status">{status}{showSaved && failed && shown && <>
        <br />Last successful <time dateTime={shown.fetchedAt}>{timestamp(shown.fetchedAt)}</time>
      </>}{failed && schedule && !pending && <>
        {schedule.error && <><br />{schedule.error}</>}
        <br />{retryPaused
          ? reading?.errorCode === 'credits_exhausted' ? 'Auto-retry paused. Check again after credits refill.' : 'Auto-retry paused. Check provider access.'
          : loading ? 'Retry after refresh' : !request.visible ? 'Automatic retry paused' : nextRetry &&
            <>Next retry at <time dateTime={nextRetry}>{time(nextRetry)} UTC</time></>}
      </>}</small>
      {failed && retryKey && <button className="refresh-button" type="button" aria-label={`Retry ${target}`}
        aria-disabled={pending || loading || coolingDown || undefined} onClick={() => void request.retry(retryKey)}>
        {retryPaused ? 'Check again' : coolingDown ? 'Retry scheduled' : 'Retry now'}
      </button>}
    </div>
  );
}
