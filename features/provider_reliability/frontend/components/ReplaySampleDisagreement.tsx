import type { Pool, Snapshot } from '../../../../core/frontend/pool-data';
import { replayDisagreementId } from '../replay-disagreement';
import ProviderDisagreement from './ProviderDisagreement';

export default function ReplaySampleDisagreement({ history, pool }: { history: Snapshot[]; pool: Pool }) {
  return <ProviderDisagreement history={history} pool={pool} sampleId={replayDisagreementId} />;
}
