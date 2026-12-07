import { Fragment, useEffect, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { supabase } from '../lib/supabase'
import { callFunction } from '../lib/functions'
import ConfirmDialog from '../components/ConfirmDialog'
import Player, { type Media } from '../components/Player'
import History, { type LogRow } from '../components/History'
import CategoryTags from '../components/CategoryTags'
import {
  formatDuration, isFinal, loadAccess, loadReviewerChanges, one, STATUS_LABELS, VOTE_LABELS,
  type Status, type VoteChoice,
} from '../lib/review'

// The manager's decision page for one act: the act, how reviewers voted,
// and the decision with what it means for the show.
// Reviewers use ReviewDetail; this page is managers only.
// Design: Documents/mockups/decision.dc.html.

type Final = 'selected' | 'waitlisted' | 'not_selected'
type Answer = { label: string; position: number; value: string }
type Column = {
  id: string
  email: string
  vote: { choice: VoteChoice; score: number | null; notes: string | null } | null
  // Names of the review groups this vote counts for.
  groups: string[]
}
type Act = { id: string; title: string; status: Status; duration: number | null; tags: string[]; categoryIds: string[] }
type DecideData = {
  sub: {
    id: string
    title: string
    description: string
    status: Status
    participants: string[]
    answers: Answer[]
    media: Media | null
  }
  columns: Column[]
  log: LogRow[]
  acts: Act[] // every act in the project, oldest submission first
  targetSeconds: number | null
  resultsSent: boolean
  // People whose last email about this act named a different status.
  followUps: number
  // For the Categories editor.
  tagPool: { id: string; name: string }[]
  categoryIds: string[]
}

const DECISIONS: [Final, string][] = [
  ['selected', 'Select'],
  ['waitlisted', 'Waitlist'],
  ['not_selected', 'Not Selected'],
]

async function fetchDecide(projectId: string, submissionId: string): Promise<DecideData | { error: string }> {
  const [s, p, a, all, lg, swaps, fu, pool, cats, grs] = await Promise.all([
    supabase
      .from('submissions')
      .select(`id, act_title, description, status,
               participants(name, position),
               media_files(kind, processing_status, duration_seconds, original_deleted_at),
               submission_answers(value_text, value_number, value_bool, value_date, value_options,
                                  project_fields(label, position))`)
      .eq('id', submissionId)
      .eq('project_id', projectId)
      .maybeSingle(),
    supabase.from('projects').select('project_type, target_show_seconds, results_sent_at').eq('id', projectId).maybeSingle(),
    supabase
      .from('assignments')
      .select('id, member:project_members!assignments_member_id_fkey(email, revoked_at), votes(choice, score, notes, discarded_at), assignment_groups(group_id)')
      .eq('submission_id', submissionId),
    supabase
      .from('submissions')
      .select('id, act_title, status, media_files(duration_seconds), submission_tags(tag_id, category, discarded_at, tags(name))')
      .eq('project_id', projectId)
      .order('submitted_at'),
    supabase
      .from('decision_log')
      .select('id, from_status, to_status, reason, created_at, changer:project_members!decision_log_changed_by_fkey(email)')
      .eq('submission_id', submissionId)
      .order('created_at', { ascending: false }),
    loadReviewerChanges(submissionId),
    supabase.rpc('follow_ups_needed', { p_project_id: projectId }),
    supabase.from('tags').select('id, name').eq('project_id', projectId).order('name'),
    supabase.rpc('category_tag_ids', { p_project_id: projectId }),
    supabase.from('review_groups').select('id, name').eq('project_id', projectId),
  ])
  if (s.error || !s.data) return { error: s.error?.message ?? 'Submission not found, or you no longer have access.' }
  if (p.error || !p.data || a.error || all.error) {
    return { error: p.error?.message ?? a.error?.message ?? all.error?.message ?? 'Project not found.' }
  }
  const d = s.data

  const columns: Column[] = []
  for (const x of a.data) {
    const member = one(x.member)
    const v = one(x.votes)
    const vote = v && !v.discarded_at ? { choice: v.choice, score: v.score, notes: v.notes } : null
    // A reviewer who left without voting no longer counts.
    if (!member || (member.revoked_at && !vote)) continue
    const groups = x.assignment_groups
      .map((g) => grs.data?.find((r) => r.id === g.group_id)?.name)
      .filter((n): n is string => !!n)
      .sort()
    columns.push({ id: x.id, email: member.email, vote, groups })
  }
  // Grouped by review group, so each group's votes sit together.
  columns.sort((x, y) => (x.groups[0] ?? '￿').localeCompare(y.groups[0] ?? '￿') || x.email.localeCompare(y.email))

  return {
    sub: {
      id: d.id,
      title: d.act_title,
      description: d.description,
      status: d.status,
      participants: [...d.participants].sort((x, y) => x.position - y.position).map((x) => x.name),
      answers: d.submission_answers
        .map((ans) => {
          const f = one(ans.project_fields)
          const value =
            ans.value_text ?? (ans.value_options ? ans.value_options.join(', ')
              : ans.value_number != null ? String(ans.value_number)
              : ans.value_bool != null ? (ans.value_bool ? 'Yes' : 'No')
              : ans.value_date ?? '')
          return { label: f?.label ?? '', position: f?.position ?? 0, value }
        })
        .sort((x, y) => x.position - y.position),
      media: one(d.media_files),
    },
    columns,
    log: [
      ...(lg.data ?? []).map((x): LogRow => ({
        id: x.id,
        from: x.from_status,
        to: x.to_status,
        who: one(x.changer)?.email ?? null,
        reason: x.reason,
        at: x.created_at,
      })),
      ...swaps,
    ].sort((x, y) => y.at.localeCompare(x.at)),
    acts: all.data.map((x) => ({
      id: x.id,
      title: x.act_title,
      status: x.status,
      duration: one(x.media_files)?.duration_seconds ?? null,
      tags: [
        ...new Set(
          (x.submission_tags ?? [])
            .filter((t) => !t.discarded_at)
            .map((t) => one(t.tags)?.name)
            .filter((n): n is string => !!n),
        ),
      ].sort(),
      categoryIds: (x.submission_tags ?? []).filter((t) => !t.discarded_at && t.category).map((t) => t.tag_id),
    })),
    targetSeconds: p.data.project_type === 'show' ? p.data.target_show_seconds : null,
    resultsSent: !!p.data.results_sent_at,
    followUps: (fu.data ?? []).filter((x) => x.submission_id === submissionId).length,
    tagPool: pool.data ?? [],
    categoryIds: (cats.data ?? []) as unknown as string[],
  }
}

const minutes = (seconds: number) => Math.round(seconds / 60)

// Keyed by submission, so moving to the next act starts from a clean page.
export default function DecideRoute() {
  const { submissionId = '' } = useParams()
  return <Decide key={submissionId} />
}

function Decide() {
  const { projectId = '', submissionId = '' } = useParams()
  const navigate = useNavigate()
  const [data, setData] = useState<DecideData | null>(null)
  const [isManager, setIsManager] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [choice, setChoice] = useState<Final | null>(null)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  // Bumped to reload after Save.
  const [version, setVersion] = useState(0)
  const [confirmFollowUp, setConfirmFollowUp] = useState(false)
  const [sendingFollowUp, setSendingFollowUp] = useState(false)
  const [followUpResult, setFollowUpResult] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    let live = true
    Promise.all([loadAccess(projectId), fetchDecide(projectId, submissionId)]).then(([a, r]) => {
      if (!live) return
      setIsManager(a.isManager)
      if ('error' in r) {
        setError(r.error)
        return
      }
      setData(r)
      setChoice(isFinal(r.sub.status) ? (r.sub.status as Final) : null)
      setReason('')
    })
    return () => {
      live = false
    }
  }, [projectId, submissionId, version])

  const base = `/projects/${projectId}`
  if (isManager === false) return <Navigate to={`${base}/review/${submissionId}`} replace />
  if (error) {
    return (
      <main className="page">
        <Link to={`${base}/overview`} className="btn secondary">Back to Overview</Link>
        <p className="error">{error}</p>
      </main>
    )
  }
  if (!data) return <p className="loading">Loading…</p>
  const { sub, columns, log, acts, targetSeconds, resultsSent, followUps } = data

  // Acts waiting on a manager, in the Overview's order.
  const toDecide = acts.filter((x) => x.status === 'pending_decision')
  const at = toDecide.findIndex((x) => x.id === sub.id)
  const prev = at > 0 ? toDecide[at - 1] : null
  const next = at >= 0 ? toDecide[at + 1] ?? null : toDecide[0] ?? null
  const decideUrl = (id: string) => `${base}/decide/${id}`

  const votes = columns.flatMap((c) => (c.vote ? [c.vote.choice] : []))
  const disagree = new Set(votes).size > 1
  const thisAct = acts.find((x) => x.id === sub.id)
  const categoryNames = (thisAct?.categoryIds ?? []).map((id) => data.tagPool.find((t) => t.id === id)?.name)
  // Reviewers' tags; categories show on their own.
  const tags = (thisAct?.tags ?? []).filter((t) => !categoryNames.includes(t))
  const showGroups = columns.some((c) => c.groups.length > 0)
  const changed = choice !== null && choice !== sub.status

  async function save(to: Status, then: 'stay' | 'next') {
    setSaving(true)
    setSaveError(null)
    const { error } = await supabase.rpc('set_submission_status', {
      p_submission_id: sub.id,
      p_status: to,
      p_reason: reason.trim() || undefined,
      p_expected_status: sub.status,
    })
    setSaving(false)
    if (error) {
      setSaveError(error.message)
      return
    }
    if (then === 'next') navigate(next ? decideUrl(next.id) : `${base}/overview`)
    else setVersion((v) => v + 1)
  }

  async function sendFollowUp() {
    setConfirmFollowUp(false)
    setSendingFollowUp(true)
    setFollowUpResult(null)
    const r = await callFunction<{ sent?: number; failed?: number }>(
      'send-results', { projectId, followUp: true, submissionId: sub.id })
    setSendingFollowUp(false)
    const sent = r.sent ?? 0
    const failed = r.failed ?? 0
    const emails = (n: number) => `${n} ${n === 1 ? 'email' : 'emails'}`
    const parts = sent > 0 ? [`Follow-up sent (${emails(sent)}).`] : []
    if (failed > 0) parts.push(`${emails(failed)} couldn't be sent. The Email Log on Results has the details.`)
    else if (r.error) parts.push(r.error)
    setFollowUpResult({ ok: !r.error && failed === 0, text: parts.join(' ') })
    setVersion((v) => v + 1)
  }
  const canFollowUp = followUps > 0 && isFinal(sub.status) && !changed

  return (
    <main className="page decide">
      <div className="decide-top">
        <Link to={`${base}/overview`} className="btn secondary">Back to Overview</Link>
        {at >= 0 ? (
          <nav className="decide-steps" aria-label="Acts to decide">
            {prev ? <Link to={decideUrl(prev.id)} className="btn secondary">Previous</Link> : <span />}
            <span className="muted">{at + 1} of {toDecide.length} to Decide</span>
            {next ? <Link to={decideUrl(next.id)} className="btn secondary">Next</Link> : <span />}
          </nav>
        ) : (
          next && <Link to={decideUrl(next.id)} className="btn secondary">Next Act to Decide</Link>
        )}
      </div>

      <div className="decide-act">
        <div className="decide-media">
          {sub.media ? <Player projectId={projectId} submissionId={sub.id} media={sub.media} /> : <div className="player empty">No File</div>}
        </div>
        <div className="decide-info">
          <h1 className="decide-title">{sub.title}</h1>
          <span className="decide-byline">
            {[sub.participants.join(', '), formatDuration(sub.media?.duration_seconds)].filter(Boolean).join(' · ')}
          </span>
          <span className="pill decide-status">{STATUS_LABELS[sub.status]}</span>
          {sub.description && <p className="decide-desc">{sub.description}</p>}
          {sub.answers.length > 0 && (
            <dl className="decide-answers">
              {sub.answers.map((ans) => (
                <Fragment key={ans.label}>
                  <dt>{ans.label}</dt>
                  <dd>{ans.value}</dd>
                </Fragment>
              ))}
            </dl>
          )}
        </div>
      </div>

      <section className="decide-votes">
        <h2 className="ov-h2">{disagree ? 'Reviewers Disagree' : 'Reviewer Votes'}</h2>
        {columns.length === 0 ? (
          <p className="muted">No reviewers assigned yet.</p>
        ) : (
          <div className="res-table-wrap">
            <table className="votes-table">
              <thead>
                <tr>
                  <th />
                  {columns.map((c) => <th key={c.id} scope="col">{c.email}</th>)}
                </tr>
              </thead>
              <tbody>
                {showGroups && (
                  <tr>
                    <th scope="row">Group</th>
                    {columns.map((c) => <td key={c.id} className="muted">{c.groups.join(', ')}</td>)}
                  </tr>
                )}
                <tr>
                  <th scope="row">Vote</th>
                  {columns.map((c) => (
                    <td key={c.id} className={c.vote ? `vote-${c.vote.choice}` : 'muted'}>
                      {c.vote ? VOTE_LABELS[c.vote.choice] : 'Not Voted'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th scope="row">Score</th>
                  {columns.map((c) => <td key={c.id}>{c.vote?.score != null ? `${c.vote.score} / 5` : ''}</td>)}
                </tr>
                <tr>
                  <th scope="row">Notes</th>
                  {columns.map((c) => <td key={c.id} className="votes-notes">{c.vote?.notes ?? ''}</td>)}
                </tr>
              </tbody>
            </table>
          </div>
        )}
        {(data.categoryIds.length > 0 || (thisAct?.categoryIds.length ?? 0) > 0) && (
          <div className="decide-tags">
            <span className="decide-tags-label">Categories</span>
            <CategoryTags
              submissionId={sub.id}
              tags={data.tagPool}
              categoryIds={data.categoryIds}
              current={thisAct?.categoryIds ?? []}
              canEdit
              onSaved={() => setVersion((v) => v + 1)}
            />
          </div>
        )}
        {tags.length > 0 && (
          <div className="decide-tags">
            <span className="decide-tags-label">Tags</span>
            {tags.map((t) => <span key={t} className="tag small">{t}</span>)}
          </div>
        )}
      </section>

      <section className="decide-panel">
        <div className="decide-panel-main">
          <h2 className="decide-panel-title">Your Decision</h2>
          <div className="decide-big-choices">
            {DECISIONS.map(([code, label]) => (
              <button
                key={code}
                type="button"
                className={`decide-big vote-${code}`}
                aria-pressed={choice === code}
                onClick={() => setChoice(code)}
              >
                {label}
              </button>
            ))}
          </div>
          {changed && (
            <div className="field">
              <label className="label" htmlFor="decide-reason">Reason (Optional)</label>
              <textarea
                id="decide-reason"
                className="decide-reason-box"
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
          )}
          {resultsSent && isFinal(sub.status) && changed && (
            <p className="warn">Results were already emailed, so this will need a follow-up email.</p>
          )}
          <div className="row">
            <button className="btn big" type="button" disabled={!changed || saving} onClick={() => save(choice!, 'next')}>
              {saving ? 'Saving…' : next ? 'Save and Next' : 'Save and Finish'}
            </button>
            <button className="btn secondary big" type="button" disabled={!changed || saving} onClick={() => save(choice!, 'stay')}>
              Save
            </button>
            {isFinal(sub.status) && (
              <button type="button" className="textbtn" disabled={saving} onClick={() => save('pending_decision', 'stay')}>
                Reopen
              </button>
            )}
          </div>
          {saveError && <p className="error">{saveError}</p>}
          {canFollowUp && (
            <div className="decide-follow-up">
              <span className="dot dot-gold" />
              <span>
                {followUps === 1 ? '1 person was' : `${followUps} people were`} emailed a different result.
              </span>
              <button
                type="button"
                className="btn secondary"
                disabled={sendingFollowUp}
                onClick={() => setConfirmFollowUp(true)}
              >
                {sendingFollowUp ? 'Sending…' : 'Send Follow-Up'}
              </button>
            </div>
          )}
          {followUpResult && <p className={followUpResult.ok ? 'status-msg' : 'error'}>{followUpResult.text}</p>}
          <ConfirmDialog
            open={confirmFollowUp}
            title={`Email ${followUps === 1 ? '1 Person' : `${followUps} People`}?`}
            onClose={() => setConfirmFollowUp(false)}
            actions={[
              { label: 'Send Follow-Up', kind: 'primary', onClick: sendFollowUp },
              { label: 'Cancel', kind: 'text', onClick: () => setConfirmFollowUp(false) },
            ]}
          >
            <p>They'll get the {STATUS_LABELS[sub.status]} email, marked as an update.</p>
            <p className="warn">Emails can't be taken back once sent.</p>
          </ConfirmDialog>
        </div>
        <IfSelected act={acts.find((x) => x.id === sub.id)!} acts={acts} targetSeconds={targetSeconds} decideUrl={decideUrl} />
      </section>

      {log.length > 0 && <History log={log} collapsible />}
    </main>
  )
}

type IfSelectedProps = { act: Act; acts: Act[]; targetSeconds: number | null; decideUrl: (id: string) => string }

// What selecting this act would mean: show time against the target (shows
// only) and selected acts that share its tags.
function IfSelected({ act, acts, targetSeconds, decideUrl }: IfSelectedProps) {
  const others = acts.filter((x) => x.status === 'selected' && x.id !== act.id)
  const baseSeconds = others.reduce((sum, x) => sum + (x.duration ?? 0), 0)
  const withThis = baseSeconds + (act.duration ?? 0)
  const similar = others
    .map((x) => ({ ...x, shared: x.tags.filter((t) => act.tags.includes(t)) }))
    .filter((x) => x.shared.length > 0)
    .sort((x, y) => y.shared.length - x.shared.length || x.title.localeCompare(y.title))
    .slice(0, 4)
  const pct = (s: number) => `${Math.min(100, (s / targetSeconds!) * 100)}%`

  return (
    <div className="if-selected">
      <h3 className="if-selected-title">If Selected</h3>
      {targetSeconds != null && (
        <div className="if-selected-goal">
          <div className="ov-meter-value">
            <span className={`if-selected-num${withThis > targetSeconds ? ' over' : ''}`}>{minutes(withThis)}</span>
            <span className="muted">/ {minutes(targetSeconds)} min</span>
          </div>
          <div className="meter stacked">
            <div style={{ width: pct(baseSeconds) }} />
            <div className={`meter-add${withThis > targetSeconds ? ' over' : ''}`} style={{ width: `calc(${pct(withThis)} - ${pct(baseSeconds)})` }} />
          </div>
        </div>
      )}
      <div className="if-selected-similar">
        <span className="label">Similar Selected Acts</span>
        {similar.length === 0 ? (
          <span className="muted">None yet.</span>
        ) : (
          similar.map((x) => (
            <Link key={x.id} to={decideUrl(x.id)} className="similar-act">
              <span className="similar-main">
                <span>{x.title}</span>
                <span className="similar-tags">
                  {x.shared.map((t) => <span key={t} className="tag small">{t}</span>)}
                </span>
              </span>
              <span className="muted">{formatDuration(x.duration)}</span>
              <svg className="chevron" width="10" height="14" viewBox="0 0 10 14" aria-hidden="true">
                <path d="M2 2 L8 7 L2 12" />
              </svg>
            </Link>
          ))
        )}
      </div>
    </div>
  )
}
