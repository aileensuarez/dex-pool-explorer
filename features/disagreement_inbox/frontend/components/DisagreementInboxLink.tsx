import type { Pool } from '../../../../core/frontend/pool-data';
import { isCollectedPair } from '../../../gap_collector/frontend/index';

export default function DisagreementInboxLink({ left, right }: { left: Pool; right: Pool }) {
  return isCollectedPair(left, right) ? <a href="/disagreements">Disagreement inbox</a> : null;
}
