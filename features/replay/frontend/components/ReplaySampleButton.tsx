import type { OpenExplorerView } from '../../../../core/frontend/explorer-view';
import { replayView } from '../replay-view';
import '../styles/replay.css';

export default function ReplaySampleButton({ openView }: { openView: OpenExplorerView }) {
  return (
    <button className="field-control primary-action explorer-sample-button" type="button"
      onClick={() => openView({ ...replayView, initialContent: 'sample' })}>
      Try a sample comparison
    </button>
  );
}
