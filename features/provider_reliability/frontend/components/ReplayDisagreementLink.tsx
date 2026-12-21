import { replayDisagreementId } from '../replay-disagreement';

export default function ReplayDisagreementLink() {
  return <a href={`#${replayDisagreementId}`}>See provider disagreement over time</a>;
}
