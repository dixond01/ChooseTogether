import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { VOTE_LABELS, type VoteChoice } from '../lib/review'
import ConfirmDialog from './ConfirmDialog'

type Option = {
  member_id: string
  email: string
  assignment_count: number
  was_on_act: boolean
  restored_vote: VoteChoice | null
}
type Props = {
  submissionId: string
  // The reviewer being swapped out, or null to add a reviewer.
  replacing: { id: string; email: string; voted: boolean } | null
  onClose: () => void
  onDone: () => void
}

// Swap a reviewer on an act, or add one. The server offers reviewers in the
// rotation who aren't on the act and aren't a participant. Someone swapped
// off earlier can be put back, and gets their vote back.
export default function ReviewerDialog({ submissionId, replacing, onClose, onDone }: Props) {
  const [options, setOptions] = useState<Option[] | null>(null)
  const [pick, setPick] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    supabase.rpc('reviewer_options', { p_submission_id: submissionId }).then(({ data, error }) => {
      if (!live) return
      if (error) setError(error.message)
      setOptions(data ?? [])
    })
    return () => {
      live = false
    }
  }, [submissionId])

  async function submit() {
    if (!pick) return
    setBusy(true)
    setError(null)
    const p_reason = reason.trim() || undefined
    const { error } = replacing
      ? await supabase.rpc('swap_reviewer', { p_assignment_id: replacing.id, p_new_member_id: pick, p_reason })
      : await supabase.rpc('add_reviewer', { p_submission_id: submissionId, p_member_id: pick, p_reason })
    setBusy(false)
    if (error) setError(error.message)
    else onDone()
  }

  const verb = replacing ? 'Swap' : 'Add'
  return (
    <ConfirmDialog
      open
      title={replacing ? `Swap ${replacing.email}` : 'Add a Reviewer'}
      onClose={onClose}
      actions={[
        { label: busy ? 'Saving…' : `${verb} Reviewer`, kind: 'primary', onClick: submit, disabled: !pick || busy },
        { label: 'Cancel', kind: 'text', onClick: onClose },
      ]}
    >
      {options === null ? (
        <p className="muted">Loading…</p>
      ) : options.length === 0 ? (
        <p className="muted">No other reviewer can take this act.</p>
      ) : (
        <div className="swap-options" role="radiogroup" aria-label="Reviewer">
          {options.map((o) => (
            <label key={o.member_id} className="choice">
              <input
                type="radio"
                name="reviewer_pick"
                checked={pick === o.member_id}
                onChange={() => setPick(o.member_id)}
              />
              <span className="swap-who">
                <span className="swap-email">{o.email}</span>
                <span className="muted swap-count">
                  {o.restored_vote
                    ? `Their ${VOTE_LABELS[o.restored_vote]} Vote Comes Back`
                    : o.was_on_act ? 'Was on This Act' : `${o.assignment_count} Assigned`}
                </span>
              </span>
            </label>
          ))}
        </div>
      )}
      {options && options.length > 0 && (
        <div className="field swap-reason">
          <label className="label" htmlFor="swap-reason">Reason (Optional)</label>
          <div className="input">
            <input id="swap-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        </div>
      )}
      {replacing?.voted && <p className="warn">Their vote will no longer count. Swapping them back restores it.</p>}
      {error && <p className="error">{error}</p>}
    </ConfirmDialog>
  )
}
