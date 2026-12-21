import type { SharedComparison } from '../../../../core/frontend/network-share';
import type { ExplorerView } from '../../../../core/frontend/explorer-view';
import { replayView } from '../replay-view';
import ReplayComparison from './ReplayComparison';

export default function ReplayView({ view, openLiveComparison }: { view?: ExplorerView; openLiveComparison: (selection: SharedComparison) => void }) {
  if (view?.id !== replayView.id) return null;
  return <ReplayComparison openWithSample={view.initialContent === 'sample'} openLiveComparison={openLiveComparison} />;
}
