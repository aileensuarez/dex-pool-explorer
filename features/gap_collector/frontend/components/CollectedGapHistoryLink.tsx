import type { Pool } from '../../../../core/frontend/pool-data';
import { collectedHistoryId, isCollectedPair } from '../collected-pair';

export default function CollectedGapHistoryLink({ left, right }: { left: Pool; right: Pool }) {
  return isCollectedPair(left, right) ? <a href={`#${collectedHistoryId}`}>Collected history</a> : null;
}
