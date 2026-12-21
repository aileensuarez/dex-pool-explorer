import type { OpenExplorerView } from '../../../../core/frontend/explorer-view';
import { replayView } from '../replay-view';

export default function ReplayViewButton({ activeView, openView }: { activeView?: string; openView: OpenExplorerView }) {
  return <button type="button" aria-pressed={activeView === replayView.id} onClick={() => openView(replayView)}>Replay</button>;
}
