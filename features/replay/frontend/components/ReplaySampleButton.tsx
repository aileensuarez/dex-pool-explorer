import { usePublicTool } from '../../../../core/frontend/publicTool';
import { replaySample } from '../replay-sample';
import type { OpenExplorerView } from '../../../../core/frontend/explorer-view';
import { replayView } from '../replay-view';
import '../styles/replay.css';

const replayTool = {
  name: 'get_dex_replay',
  description: 'Retrieve the fixed illustrative WETH/USDC replay and provider gaps on Ethereum and Base. No visitor history or live quotes.',
  fields: {},
  execute: () => ({ illustrative: true, ...replaySample }),
};

export default function ReplaySampleButton({ openView }: { openView: OpenExplorerView }) {
  usePublicTool(replayTool);
  return (
    <button className="field-control primary-action explorer-sample-button" type="button"
      onClick={() => openView({ ...replayView, initialContent: 'sample' })}>
      Try a sample comparison
    </button>
  );
}
