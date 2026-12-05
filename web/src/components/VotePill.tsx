import { VOTE_LABELS, type VoteChoice } from '../lib/review'

// A vote shown as a colored pill (colors in index.css, .vote-<choice>).
export default function VotePill({ choice }: { choice: VoteChoice }) {
  return <span className={`vote-pill vote-${choice}`}>{VOTE_LABELS[choice]}</span>
}
