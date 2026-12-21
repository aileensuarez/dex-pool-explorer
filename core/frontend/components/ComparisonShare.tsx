import { useEffect, useRef, useState } from 'react';
import { makeComparisonLink } from '../network-share';
import type { Metric, Pool } from '../pool-data';

export default function ComparisonShare({ left, right, metric, onExport }: {
  left: Pool;
  right: Pool;
  metric: Metric;
  onExport?: () => void;
}) {
  const [link, setLink] = useState('');
  const [status, setStatus] = useState<'copied' | 'manual'>();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (status === 'manual') {
      input.current?.focus();
      input.current?.select();
    }
  }, [status]);

  async function copy() {
    const url = makeComparisonLink(new URL(location.href), left, right, metric);
    try {
      await navigator.clipboard.writeText(url);
      setStatus('copied');
    } catch {
      setLink(url);
      setStatus('manual');
    }
  }

  return (
    <div className="comparison-share">
      {status === 'manual' && <label className="field">
        <span className="field-label">Comparison link</span>
        <input ref={input} className="field-control" type="url" readOnly value={link}
          onFocus={event => event.currentTarget.select()} />
      </label>}
      <div className="comparison-share-buttons">
        <button className="refresh-button" type="button" onClick={() => void copy()}>Copy comparison link</button>
        <button className="refresh-button" type="button" disabled={!onExport} onClick={onExport}>Export current CSV</button>
      </div>
      <span role="status">{status === 'copied' ? 'Link copied.' : status === 'manual' ? 'Copy the selected link.' : ''}</span>
    </div>
  );
}
