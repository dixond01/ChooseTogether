import { useEffect, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router'
import { supabase } from '../lib/supabase'
import { formatDeadline } from '../lib/format'
import {
  formatDuration, isFinal, loadAccess, one, STATUS_LABELS, VOTE_LABELS,
  type Status, type VoteChoice,
} from '../lib/review'

// The manager's project home: what needs doing next, then where the project
// stands. Design: Documents/mockups/overview.dc.html.

type Vote = { email: string; choice: VoteChoice; score: number | null; notes: string | null }
type PendingAct = { id: string; title: string; duration: number | null; votes: Vote[] }
type ReviewerRow = { email: string; done: number; total: number }

type OverviewData = {
  name: string
  closesAt: string
  targetSeconds: number | null
  total: number
  pending: PendingAct[]
  notAssigned: number
  openReviews: number
  counts: Record<'selected' | 'waitlisted' | 'not_selected', number>
  selectedSeconds: number
  reviewers: ReviewerRow[]
}

async function fetchOverview(projectId: string): Promise<OverviewData | { error: string }> {
  const [p, s] = await Promise.all([
    supabase
      .from('projects')
      .select('name, submissions_close_at, project_type, target_show_seconds')
      .eq('id', projectId)
      .maybeSingle(),
    supabase
      .from('submissions')
      .select(`id, act_title, status, submitted_at,
               media_files(duration_seconds),
               assignments(member:project_members!assignments_member_id_fkey(email, revoked_at),
                           votes(choice, score, notes, discarded_at))`)
      .eq('project_id', projectId)
      .order('submitted_at'),
  ])
  if (p.error || !p.data || s.error) {
    return { error: p.error?.message ?? s.error?.message ?? 'Project not found, or you no longer have access.' }
  }

  const counts = { selected: 0, waitlisted: 0, not_selected: 0 }
  const pending: PendingAct[] = []
  const reviewers = new Map<string, ReviewerRow>()
  let notAssigned = 0
  let openReviews = 0
  let selectedSeconds = 0

  for (const sub of s.data) {
    const status = sub.status as Status
    const duration = one(sub.media_files)?.duration_seconds ?? null
    if (status === 'selected' || status === 'waitlisted' || status === 'not_selected') counts[status]++
    if (status === 'selected') selectedSeconds += duration ?? 0
    if (status === 'submitted') notAssigned++

    const votes: Vote[] = []
    for (const a of sub.assignments) {
      const member = one(a.member)
      const vote = one(a.votes)
      const voted = !!vote && !vote.discarded_at
      // A reviewer who left without voting no longer counts.
      if (!member || (member.revoked_at && !voted)) continue
      const row = reviewers.get(member.email) ?? { email: member.email, done: 0, total: 0 }
      row.total++
      if (voted) {
        row.done++
        votes.push({ email: member.email, choice: vote.choice, score: vote.score, notes: vote.notes })
      } else if (!isFinal(status)) {
        openReviews++
      }
      reviewers.set(member.email, row)
    }
    if (status === 'pending_decision') {
      pending.push({ id: sub.id, title: sub.act_title, duration, votes })
    }
  }

  return {
    name: p.data.name,
    closesAt: p.data.submissions_close_at,
    targetSeconds: p.data.project_type === 'show' ? p.data.target_show_seconds : null,
    total: s.data.length,
    pending,
    notAssigned,
    openReviews,
    counts,
    selectedSeconds,
    // Furthest behind first.
    reviewers: [...reviewers.values()].sort((a, b) => a.done / a.total - b.done / b.total || a.email.localeCompare(b.email)),
  }
}

const minutes = (seconds: number) => Math.round(seconds / 60)
const PREVIEW = 3

export default function Overview() {
  const { projectId = '' } = useParams()
  const [data, setData] = useState<OverviewData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isManager, setIsManager] = useState<boolean | null>(null)
  const [showAll, setShowAll] = useState(false)
  // Bumped to reload after a decision or assigning.
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let live = true
    Promise.all([loadAccess(projectId), fetchOverview(projectId)]).then(([a, r]) => {
      if (!live) return
      setIsManager(a.isManager)
      if ('error' in r) setError(r.error)
      else setData(r)
    })
    return () => {
      live = false
    }
  }, [projectId, version])

  if (isManager === false) return <Navigate to={`/projects/${projectId}/review`} replace />
  if (error) {
    return (
      <main className="page">
        <Link to="/" className="back">← Projects</Link>
        <p className="error">{error}</p>
      </main>
    )
  }
  if (!data) return <p className="loading">Loading…</p>

  const base = `/projects/${projectId}`
  const reload = () => setVersion((v) => v + 1)
  const open = new Date(data.closesAt) > new Date()
  const shown = showAll ? data.pending : data.pending.slice(0, PREVIEW)
  const decided = data.counts.selected + data.counts.waitlisted + data.counts.not_selected
  const caughtUp = data.pending.length === 0 && data.notAssigned === 0 && data.openReviews === 0

  return (
    <main className="page overview">
      <div className="ov-head">
        <h1 className="page-title">{data.name}</h1>
        <div className="ov-facts">
          <div className="ov-fact">
            <span className={`dot ${open ? 'dot-open' : 'dot-closed'}`} />
            <div>
              <div className="ov-fact-main">{open ? 'Form Open' : 'Form Closed'}</div>
              <div className="ov-fact-sub">{open ? 'Closes' : 'Closed'} {formatDeadline(data.closesAt)}</div>
            </div>
          </div>
          <div className="ov-fact">
            <span className="ov-big">{data.total}</span>
            <span className="ov-fact-main">{data.total === 1 ? 'Submission' : 'Submissions'}</span>
          </div>
        </div>
      </div>

      <section className="ov-section">
        <h2 className="ov-h2">Up Next</h2>
        {caughtUp && <p className="muted">You’re all caught up.</p>}

        {data.pending.length > 0 && (
          <div className="ov-pending">
            <div className="ov-row">
              <span className="ov-count plum">{data.pending.length}</span>
              <span className="ov-row-label big">
                {data.pending.length === 1 ? 'Act Where Reviewers Disagree' : 'Acts Where Reviewers Disagree'}
              </span>
              <Link className="btn secondary" to={`${base}/decide/${data.pending[0].id}`}>Decide One by One</Link>
            </div>
            {shown.map((act) => (
              <DecideCard key={act.id} act={act} href={`${base}/decide/${act.id}`} onSaved={reload} />
            ))}
            {data.pending.length > PREVIEW && (
              <button type="button" className="ov-more" onClick={() => setShowAll((s) => !s)}>
                {showAll ? 'Show Fewer' : `Show ${data.pending.length - PREVIEW} More`}
              </button>
            )}
          </div>
        )}

        {data.notAssigned > 0 && (
          <AssignRow count={data.notAssigned} projectId={projectId} onDone={reload} />
        )}
        {data.openReviews > 0 && (
          <div className="ov-row ov-line">
            <span className="ov-count">{data.openReviews}</span>
            <span className="ov-row-label">{data.openReviews === 1 ? 'Review Still Open' : 'Reviews Still Open'}</span>
            <a className="btn secondary" href="#reviewers" onClick={(e) => {
              e.preventDefault()
              document.getElementById('reviewers')?.scrollIntoView({ behavior: 'smooth' })
            }}>
              See Reviewer Progress
            </a>
          </div>
        )}
      </section>

      <div className="ov-grid">
        <section className="ov-section">
          {data.targetSeconds ? (
            <>
              <h2 className="ov-h2">Show Time</h2>
              <div className="ov-meter-value">
                <span className="ov-huge">{minutes(data.selectedSeconds)}</span>
                <span className="ov-of">/ {minutes(data.targetSeconds)} min</span>
              </div>
              <div className="meter">
                <div
                  className={data.selectedSeconds > data.targetSeconds ? 'over' : undefined}
                  style={{ width: `${Math.min(100, (data.selectedSeconds / data.targetSeconds) * 100)}%` }}
                />
              </div>
              <div className="ov-meter-labels">
                <span>{data.counts.selected} Selected {data.counts.selected === 1 ? 'Act' : 'Acts'}</span>
                <span>
                  {data.selectedSeconds > data.targetSeconds
                    ? `${minutes(data.selectedSeconds - data.targetSeconds)} min Over`
                    : `${minutes(data.targetSeconds - data.selectedSeconds)} min Open`}
                </span>
              </div>
            </>
          ) : (
            <>
              <h2 className="ov-h2">Selected</h2>
              <div className="ov-meter-value"><span className="ov-huge">{data.counts.selected}</span></div>
            </>
          )}
        </section>

        <section className="ov-section">
          <h2 className="ov-h2">Decisions</h2>
          <div className="ov-decisions">
            {(['selected', 'waitlisted', 'not_selected'] as const).map((st) => (
              <Link key={st} className="ov-decision" to={`${base}/results?tab=${st}`}>
                <span className={`dot vote-dot-${st}`} />
                <span className="ov-decision-label">{STATUS_LABELS[st]}</span>
                <span className="ov-decision-count">{data.counts[st]}</span>
                <Chevron />
              </Link>
            ))}
          </div>
          <Link className="ov-decision undecided" to={`${base}/review`}>
            <span className="ov-decision-label">Not Decided Yet</span>
            <span className="ov-decision-count">{data.total - decided}</span>
            <Chevron />
          </Link>
        </section>
      </div>

      {data.reviewers.length > 0 && (
        <section className="ov-section" id="reviewers">
          <h2 className="ov-h2">Reviewer Progress</h2>
          {data.reviewers.map((r) => (
            <div key={r.email} className="ov-reviewer">
              <span className="ov-reviewer-name">{r.email}</span>
              <div className="meter thin"><div style={{ width: `${(r.done / r.total) * 100}%` }} /></div>
              <span className="muted">{r.done} / {r.total}</span>
            </div>
          ))}
        </section>
      )}
    </main>
  )
}

const DECISIONS: { status: 'selected' | 'waitlisted' | 'not_selected'; label: string }[] = [
  { status: 'selected', label: 'Select' },
  { status: 'waitlisted', label: 'Waitlist' },
  { status: 'not_selected', label: 'Not Selected' },
]

// One act the reviewers disagree on: their votes side by side, then the
// manager's choice. Picking a choice opens the optional reason before saving.
function DecideCard({ act, href, onSaved }: { act: PendingAct; href: string; onSaved: () => void }) {
  const [choice, setChoice] = useState<Status | null>(null)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    if (!choice) return
    setSaving(true)
    setError(null)
    const { error } = await supabase.rpc('set_submission_status', {
      p_submission_id: act.id,
      p_status: choice,
      p_reason: reason.trim() || undefined,
      p_expected_status: 'pending_decision',
    })
    setSaving(false)
    if (error) setError(error.message)
    else onSaved()
  }

  return (
    <article className="decide-card">
      <div className="decide-card-head">
        <span className="decide-card-title">{act.title}</span>
        {act.duration != null && <span className="muted">{formatDuration(act.duration)}</span>}
        <Link className="watch-btn" to={href}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 1 L11 6 L2 11 Z" /></svg>
          Watch and Decide
        </Link>
      </div>
      <div className="decide-votes">
        {act.votes.map((v) => (
          <div key={v.email} className="decide-vote">
            <span className="muted">{v.email}</span>
            <span className={`vote-${v.choice}`}>{VOTE_LABELS[v.choice]}</span>
            <span>{v.score != null ? `${v.score}/5` : ''}</span>
            <span className="muted">{v.notes}</span>
          </div>
        ))}
      </div>
      <div className="decide-choices" role="group" aria-label={`Decision for ${act.title}`}>
        {DECISIONS.map((d) => (
          <button
            key={d.status}
            type="button"
            className={`decide-choice vote-${d.status}`}
            aria-pressed={choice === d.status}
            onClick={() => setChoice(d.status)}
            disabled={saving}
          >
            {d.label}
          </button>
        ))}
      </div>
      {choice && (
        <div className="decide-reason">
          <label className="label" htmlFor={`reason-${act.id}`}>Reason (Optional)</label>
          <div className="input wide">
            <textarea id={`reason-${act.id}`} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <div className="row">
            <button type="button" className="btn" onClick={save} disabled={saving}>
              {saving ? 'Saving…' : 'Save Decision'}
            </button>
            <button type="button" className="textbtn" onClick={() => { setChoice(null); setReason('') }} disabled={saving}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </article>
  )
}

function AssignRow({ count, projectId, onDone }: { count: number; projectId: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [warning, setWarning] = useState<string | null>(null)

  async function assign() {
    setBusy(true)
    setWarning(null)
    const { data, error } = await supabase.rpc('assign_submissions', { p_project_id: projectId })
    setBusy(false)
    if (error) {
      setWarning(error.message)
      return
    }
    const short = data[0]?.short_count ?? 0
    if (short > 0) {
      setWarning(`${short} ${short === 1 ? 'submission needs' : 'submissions need'} more reviewers than are available. Add reviewers in Settings, or lower Reviewers per Submission.`)
    }
    onDone()
  }

  return (
    <div className="ov-line">
      <div className="ov-row">
        <span className="ov-count">{count}</span>
        <span className="ov-row-label">{count === 1 ? 'New Submission Not Assigned' : 'New Submissions Not Assigned'}</span>
        <button type="button" className="btn secondary" onClick={assign} disabled={busy}>
          {busy ? 'Assigning…' : 'Assign Reviewers'}
        </button>
      </div>
      {warning && <p className="warn">{warning}</p>}
    </div>
  )
}

function Chevron() {
  return (
    <svg className="chevron" width="10" height="14" viewBox="0 0 10 14" aria-hidden="true">
      <path d="M2 2 L8 7 L2 12" />
    </svg>
  )
}

