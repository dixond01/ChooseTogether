import { Fragment, useEffect, useImperativeHandle, useRef, useState, type FormEvent, type MouseEvent, type Ref } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { supabase } from '../lib/supabase'
import { callFunction } from '../lib/functions'
import ConfirmDialog from '../components/ConfirmDialog'
import { formatShortDate } from '../lib/format'
import {
  formatDuration, isFinal, loadAccess, loadMyAssignments, loadQueue, one, STATUS_LABELS, VOTE_CHOICES, VOTE_LABELS,
  type Access, type Status, type VoteChoice,
} from '../lib/review'

type Media = { kind: string; processing_status: string; duration_seconds: number | null }
type Answer = { label: string; position: number; value: string }
type Submission = {
  id: string
  title: string
  description: string
  status: Status
  participants: string[]
  answers: Answer[]
  media: Media | null
}
type Vote = { choice: VoteChoice; score: number | null; notes: string | null; discarded_at: string | null }
type AssignmentRow = { id: string; member_id: string; email: string; vote: Vote | null }
type SubTag = { tag_id: string; member_id: string }
type LogRow = { id: string; from: Status; to: Status; who: string | null; reason: string | null; at: string }

// Queue mode: /review/queue sends the reviewer to their next unvoted submission.
export function ReviewQueue() {
  const { projectId = '' } = useParams()
  const [target, setTarget] = useState<string | null | undefined>(undefined)

  useEffect(() => {
    loadAccess(projectId).then(async (a) => {
      const q = a.memberId ? await loadQueue(a.memberId) : []
      setTarget(q[0] ?? null)
    })
  }, [projectId])

  if (target === undefined) return <p className="loading">Loading…</p>
  if (target) return <Navigate to={`/projects/${projectId}/review/${target}?queue=1`} replace />
  return <Navigate to={`/projects/${projectId}/review`} replace state={{ finished: true }} />
}

type DetailData = {
  access: Access
  sub: Submission
  scoreRequired: boolean
  resultsSent: boolean
  log: LogRow[]
  assignments: AssignmentRow[]
  tags: { id: string; name: string }[]
  subTags: SubTag[]
  // Next unvoted assignment (for Save and Next).
  nextId: string | null
  // Neighbors in the reviewer's assignment order, and where this one sits.
  prevId: string | null
  skipId: string | null
  position: { index: number; total: number } | null
}

async function fetchDetail(
  projectId: string, submissionId: string,
): Promise<DetailData | { error: string }> {
  const [access, s, p, a, t, st, lg] = await Promise.all([
    loadAccess(projectId),
    supabase
      .from('submissions')
      .select(`id, act_title, description, status,
               participants(name, position),
               media_files(kind, processing_status, duration_seconds),
               submission_answers(value_text, value_number, value_bool, value_date,
                                  project_fields(label, position))`)
      .eq('id', submissionId)
      .eq('project_id', projectId)
      .maybeSingle(),
    supabase.from('projects').select('score_required, results_sent_at').eq('id', projectId).maybeSingle(),
    supabase
      .from('assignments')
      .select('id, member_id, member:project_members!assignments_member_id_fkey(email), votes(choice, score, notes, discarded_at)')
      .eq('submission_id', submissionId),
    supabase.from('tags').select('id, name').eq('project_id', projectId).order('name'),
    supabase.from('submission_tags').select('tag_id, member_id').eq('submission_id', submissionId).is('discarded_at', null),
    supabase
      .from('decision_log')
      .select('id, from_status, to_status, reason, created_at, changer:project_members!decision_log_changed_by_fkey(email)')
      .eq('submission_id', submissionId)
      .order('created_at', { ascending: false }),
  ])
  if (s.error || !s.data) return { error: s.error?.message ?? 'Submission not found, or you no longer have access.' }
  const d = s.data
  const order = access.memberId ? await loadMyAssignments(access.memberId) : []
  const at = order.findIndex((x) => x.id === submissionId)
  // Save and Next goes to the next one still needing a vote, after this one first.
  const open = [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0))].filter((x) => x.open)
  return {
    access,
    scoreRequired: p.data?.score_required ?? false,
    resultsSent: !!p.data?.results_sent_at,
    log: (lg.data ?? []).map((x) => ({
      id: x.id,
      from: x.from_status,
      to: x.to_status,
      who: one(x.changer)?.email ?? null,
      reason: x.reason,
      at: x.created_at,
    })),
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
            ans.value_text ?? (ans.value_number != null ? String(ans.value_number)
              : ans.value_bool != null ? (ans.value_bool ? 'Yes' : 'No')
              : ans.value_date ?? '')
          return { label: f?.label ?? '', position: f?.position ?? 0, value }
        })
        .sort((x, y) => x.position - y.position),
      media: one(d.media_files),
    },
    assignments: (a.data ?? []).map((x) => ({
      id: x.id,
      member_id: x.member_id,
      email: one(x.member)?.email ?? '',
      vote: one(x.votes),
    })),
    tags: t.data ?? [],
    subTags: st.data ?? [],
    nextId: open.find((x) => x.id !== submissionId)?.id ?? null,
    prevId: at > 0 ? order[at - 1].id : null,
    skipId: at >= 0 && at < order.length - 1 ? order[at + 1].id : null,
    position: at >= 0 ? { index: at + 1, total: order.length } : null,
  }
}

// Keyed by submission, so moving to the next one starts from a clean page.
export default function ReviewDetailRoute() {
  const { submissionId = '' } = useParams()
  const [search] = useSearchParams()
  return <ReviewDetail key={`${submissionId}?${search.toString()}`} />
}

function ReviewDetail() {
  const { projectId = '', submissionId = '' } = useParams()
  const [search] = useSearchParams()
  const inQueue = search.get('queue') === '1'
  const navigate = useNavigate()

  const [data, setData] = useState<DetailData | null>(null)
  // Draft of your tags; saved with the vote.
  const [myTags, setMyTags] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  // Bumped to reload after saving a vote outside the queue.
  const [version, setVersion] = useState(0)
  const formRef = useRef<ReviewFormHandle>(null)
  // Where the reviewer tried to go with unsaved changes (shows the dialog).
  const [leaving, setLeaving] = useState<{ url: string; stop: boolean; canSave: boolean } | null>(null)

  // Closing or reloading the tab with unsaved changes: the browser asks.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (formRef.current?.isDirty()) e.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  useEffect(() => {
    let live = true
    fetchDetail(projectId, submissionId).then((r) => {
      if (!live) return
      if ('error' in r) {
        setError(r.error)
        return
      }
      setData(r)
      setMyTags(r.subTags.filter((x) => x.member_id === r.access.memberId).map((x) => x.tag_id))
    })
    return () => {
      live = false
    }
  }, [projectId, submissionId, version])

  const listUrl = `/projects/${projectId}/review`
  if (error) {
    return (
      <main className="page">
        <Link to={listUrl} className="back">← Back to List</Link>
        <p className="error">{error}</p>
      </main>
    )
  }
  if (!data) return <p className="loading">Loading…</p>
  const { access, sub, scoreRequired, resultsSent, log, assignments, tags, nextId, prevId, skipId, position } = data

  const mine = assignments.find((x) => x.member_id === access.memberId) ?? null
  const myVote = mine?.vote && !mine.vote.discarded_at ? mine.vote : null
  // RLS returns other votes only to managers and to reviewers who have voted.
  const otherVotes = assignments.filter((x) => x.id !== mine?.id && x.vote && !x.vote.discarded_at)
  const canTag = !!access.memberId && (access.isManager || !!mine)
  const combinedTagIds = [...new Set(data.subTags.map((x) => x.tag_id))]
  const myTagIds = data.subTags.filter((x) => x.member_id === access.memberId).map((x) => x.tag_id)
  const otherTagIds = [...new Set(
    data.subTags.filter((x) => x.member_id !== access.memberId).map((x) => x.tag_id),
  )].filter((id) => !myTagIds.includes(id))
  const nextUrl = nextId ? `/projects/${projectId}/review/${nextId}?queue=1` : null
  const stepUrl = (id: string) => `/projects/${projectId}/review/${id}${inQueue ? '?queue=1' : ''}`
  // Link clicks: with unsaved changes, ask before leaving.
  const guard = (url: string, stop = false) => (e?: MouseEvent) => {
    if (formRef.current?.isDirty()) {
      e?.preventDefault()
      setLeaving({ url, stop, canSave: formRef.current.canSave() })
    } else if (!e) navigate(url)
  }

  return (
    <main className="page">
      <Link to={listUrl} className="back" onClick={guard(listUrl)}>← Back to List</Link>
      {position && (
        <nav className="detail-nav" aria-label="Your assignments">
          {prevId ? (
            <Link to={stepUrl(prevId)} className="btn secondary" onClick={guard(stepUrl(prevId))}>← Review Previous</Link>
          ) : <span />}
          <span className="muted">{position.index} of {position.total}</span>
          {skipId ? (
            <Link to={stepUrl(skipId)} className="btn secondary" onClick={guard(stepUrl(skipId))}>Skip to Next →</Link>
          ) : <span />}
        </nav>
      )}
      <h1 className="page-title detail-title">{sub.title}</h1>
      <p className="detail-facts">
        <span className="pill">{STATUS_LABELS[sub.status]}</span>
        {sub.media?.duration_seconds != null && (sub.media.kind === 'video' || sub.media.kind === 'audio') && (
          <span className="fact"><span className="fact-label">Length</span> {formatDuration(sub.media.duration_seconds)}</span>
        )}
      </p>

      <div className="detail">
        <div className="detail-main">
          {sub.media && <Player submissionId={sub.id} media={sub.media} />}

          <dl className="detail-info">
            <dt>Description</dt>
            <dd>{sub.description}</dd>
            <dt>{sub.participants.length === 1 ? 'Participant' : 'Participants'}</dt>
            <dd>{sub.participants.join(', ')}</dd>
            {sub.answers.map((ans) => (
              <Fragment key={ans.label}>
                <dt>{ans.label}</dt>
                <dd>{ans.value}</dd>
              </Fragment>
            ))}
          </dl>

          <section className="detail-tags">
            <h2 className="subhead">Tags</h2>
            {canTag ? (
              <TagEditor tags={tags} myTags={myTags} setMyTags={setMyTags} otherTagIds={otherTagIds} />
            ) : combinedTagIds.length === 0 ? (
              <p className="muted">No tags yet.</p>
            ) : (
              <ul className="tags">
                {combinedTagIds.map((id) => (
                  <li key={id} className="tag">{tags.find((t) => t.id === id)?.name}</li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className="detail-side">
          {access.isManager && (
            <DecisionForm
              key={sub.status}
              submissionId={sub.id}
              status={sub.status}
              resultsSent={resultsSent}
              onSaved={() => setVersion((v) => v + 1)}
            />
          )}
          {canTag && (
            <ReviewForm
              ref={formRef}
              key={mine?.id ?? 'tags'}
              tagName={(id) => tags.find((t) => t.id === id)?.name ?? ''}
              submissionId={sub.id}
              memberId={access.memberId!}
              assignmentId={mine?.id ?? null}
              existing={myVote}
              myTagIds={myTagIds}
              myTags={myTags}
              scoreRequired={scoreRequired}
              locked={isFinal(sub.status)}
              saveLabel={inQueue ? (nextUrl ? 'Save and Next' : 'Save and Finish') : 'Save Vote'}
              onSaved={() => {
                if (inQueue) {
                  if (nextUrl) navigate(nextUrl)
                  else navigate(listUrl, { state: { finished: true } })
                }
                else setVersion((v) => v + 1)
              }}
              onStop={inQueue ? () => guard(listUrl, true)() : undefined}
            />
          )}
          {otherVotes.length > 0 && (
            <section className="other-votes">
              <h2 className="subhead">{mine ? 'Other Votes' : 'Votes'}</h2>
              <ul>
                {otherVotes.map((x) => (
                  <li key={x.id}>
                    <span className="vote-who">{x.email}</span>
                    <span>
                      {VOTE_LABELS[x.vote!.choice]}
                      {x.vote!.score != null && <span className="muted"> · {x.vote!.score}/5</span>}
                    </span>
                    {x.vote!.notes && <p className="vote-notes">{x.vote!.notes}</p>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!mine && otherVotes.length === 0 && access.isManager && (
            <p className="muted">
              {assignments.length === 0 ? 'No reviewers assigned yet.' : 'No votes yet.'}
            </p>
          )}
          {log.length > 0 && <History log={log} />}
        </aside>
      </div>
      <ConfirmDialog
        open={!!leaving}
        title={leaving?.stop ? 'Save Your Changes Before Stopping?' : 'Save Your Changes Before Leaving?'}
        onClose={() => setLeaving(null)}
        actions={[
          ...(leaving?.canSave
            ? [{
                label: leaving?.stop ? 'Save and Stop' : 'Save and Leave',
                kind: 'primary' as const,
                onClick: async () => {
                  const url = leaving!.url
                  setLeaving(null)
                  if (await formRef.current!.save()) navigate(url)
                },
              }]
            : []),
          { label: 'Discard Changes', kind: 'secondary', onClick: () => navigate(leaving!.url) },
          { label: leaving?.stop ? 'Keep Reviewing' : 'Keep Editing', kind: 'text', onClick: () => setLeaving(null) },
        ]}
      />
    </main>
  )
}

function Player({ submissionId, media }: { submissionId: string; media: Media }) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const ready = media.processing_status === 'ready'

  useEffect(() => {
    if (!ready) return
    let live = true
    callFunction<{ url: string }>('media-url', { submission_id: submissionId }).then((r) => {
      if (!live) return
      if (r.error) setError(r.error)
      else setUrl(r.url)
    })
    return () => {
      live = false
    }
  }, [submissionId, ready])

  if (media.processing_status === 'pending') return <div className="player empty">Processing…</div>
  if (media.processing_status === 'failed') {
    return <div className="player empty error">This file couldn’t be converted.</div>
  }
  if (error) return <div className="player empty error">{error}</div>
  if (!url) return <div className="player empty">Loading…</div>
  const failed = () => setError('This file couldn’t be played.')

  switch (media.kind) {
    case 'video':
      return <video className="player" src={url} controls playsInline preload="metadata" onError={failed} />
    case 'audio':
      return <audio className="player-audio" src={url} controls preload="metadata" onError={failed} />
    case 'image':
      return <img className="player" src={url} alt="" onError={failed} />
    default:
      return (
        <a className="btn" href={url} target="_blank" rel="noreferrer">Open File</a>
      )
  }
}

type ReviewFormProps = {
  submissionId: string
  memberId: string
  // null for a manager who isn't assigned: they can tag but not vote.
  assignmentId: string | null
  existing: Vote | null
  // Saved tags and the draft (edited in TagEditor, saved here).
  myTagIds: string[]
  myTags: string[]
  scoreRequired: boolean
  locked: boolean
  saveLabel: string
  tagName: (id: string) => string
  onSaved: () => void
  // Queue mode: leaves the queue for the list (the page asks about unsaved changes).
  onStop?: () => void
  ref?: Ref<ReviewFormHandle>
}

// Lets the page ask about unsaved changes before leaving, and save them.
export type ReviewFormHandle = {
  isDirty: () => boolean
  canSave: () => boolean
  save: () => Promise<boolean>
}

// The reviewer's vote, score, notes and tags. Nothing is saved until the
// save button, so every change can be reviewed first.
function ReviewForm({
  submissionId, memberId, assignmentId, existing, myTagIds, myTags,
  scoreRequired, locked, saveLabel, tagName, onSaved, onStop, ref,
}: ReviewFormProps) {
  const [choice, setChoice] = useState<VoteChoice | null>(existing?.choice ?? null)
  const [score, setScore] = useState<number | null>(existing?.score ?? null)
  const [notes, setNotes] = useState(existing?.notes ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const voteDirty =
    !!assignmentId &&
    (choice !== (existing?.choice ?? null) ||
      score !== (existing?.score ?? null) ||
      notes.trim() !== (existing?.notes ?? ''))
  const added = myTags.filter((t) => !myTagIds.includes(t))
  const removed = myTagIds.filter((t) => !myTags.includes(t))
  const dirty = voteDirty || added.length > 0 || removed.length > 0
  const complete = !assignmentId || (choice !== null && (!scoreRequired || score !== null))
  const [confirming, setConfirming] = useState(false)

  // Writes the vote and tag changes. Returns false (with the error shown) on failure.
  async function save(): Promise<boolean> {
    setSaving(true)
    setError(null)
    if (voteDirty && choice) {
      const values = { choice, score, notes: notes.trim() || null }
      const { error } = existing
        ? await supabase.from('votes').update(values).eq('assignment_id', assignmentId!)
        : await supabase.from('votes').insert({ assignment_id: assignmentId!, ...values })
      if (error) {
        setSaving(false)
        setError(error.message)
        return false
      }
    }
    if (added.length > 0) {
      const { error } = await supabase
        .from('submission_tags')
        .insert(added.map((tag_id) => ({ submission_id: submissionId, tag_id, member_id: memberId })))
      if (error) {
        setSaving(false)
        setError(error.message)
        return false
      }
    }
    if (removed.length > 0) {
      const { error } = await supabase
        .from('submission_tags')
        .delete()
        .eq('submission_id', submissionId)
        .eq('member_id', memberId)
        .in('tag_id', removed)
      if (error) {
        setSaving(false)
        setError(error.message)
        return false
      }
    }
    setSaving(false)
    return true
  }

  useImperativeHandle(ref, () => ({ isDirty: () => dirty, canSave: () => complete, save }))

  // What a save would change, for the confirmation (only for already-saved work).
  const changes: [string, string][] = []
  if (voteDirty && existing) {
    if (score !== existing.score) changes.push(['Score', `${existing.score ?? 'None'} → ${score ?? 'None'}`])
    if (choice && choice !== existing.choice) {
      changes.push(['Vote', `${VOTE_LABELS[existing.choice]} → ${VOTE_LABELS[choice]}`])
    }
    if (notes.trim() !== (existing.notes ?? '')) changes.push(['Notes', 'Edited'])
  }
  if (added.length > 0 || removed.length > 0) {
    changes.push(['Tags', [...added.map((t) => `+ ${tagName(t)}`), ...removed.map((t) => `− ${tagName(t)}`)].join('   ')])
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    // A first vote saves straight away; changing saved work is confirmed first.
    if (existing || !assignmentId) setConfirming(true)
    else if (await save()) onSaved()
  }

  return (
    <form className="vote-form" onSubmit={onSubmit}>
      {assignmentId && (
        <>
          <fieldset className="field" disabled={locked}>
            <legend className="label">{scoreRequired ? 'Score' : 'Score (Optional)'}</legend>
            <div className="score" role="radiogroup">
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n}>
                  <input
                    type="radio"
                    name="score"
                    value={n}
                    aria-label={`Score ${n}`}
                    checked={score === n}
                    onChange={() => setScore(n)}
                    onClick={() => !scoreRequired && score === n && setScore(null)}
                  />
                  <span>{n}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="field" disabled={locked}>
            <legend className="label">Your Vote</legend>
            <div className="vote-choices">
              {VOTE_CHOICES.map((c) => (
                <label key={c} className={`choice vote-card vote-${c}`}>
                  <input type="radio" name="choice" value={c} aria-label={VOTE_LABELS[c]} checked={choice === c} onChange={() => setChoice(c)} />
                  {VOTE_LABELS[c]}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="field">
            <label className="label" htmlFor="vote-notes">Notes</label>
            <div className="input wide">
              <textarea
                id="vote-notes"
                rows={4}
                value={notes}
                disabled={locked}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>
        </>
      )}

      {locked && assignmentId ? (
        <p className="muted">A final status is set, so votes are locked.</p>
      ) : (
        <div className="row">
          <button className="btn" type="submit" disabled={!complete || (!dirty && !!existing) || saving || (!assignmentId && !dirty)}>
            {saving ? 'Saving…' : assignmentId ? saveLabel : 'Save Tags'}
          </button>
          {onStop && (
            <button className="btn secondary" type="button" onClick={onStop} disabled={saving}>
              Stop Reviewing
            </button>
          )}
          {error && <p className="error">{error}</p>}
        </div>
      )}
      <ConfirmDialog
        open={confirming}
        title="Save These Changes?"
        onClose={() => setConfirming(false)}
        actions={[
          {
            label: 'Save Changes',
            kind: 'primary',
            onClick: async () => {
              setConfirming(false)
              if (await save()) onSaved()
            },
          },
          { label: 'Keep Editing', kind: 'text', onClick: () => setConfirming(false) },
        ]}
      >
        <dl className="change-list">
          {changes.map(([k, v]) => (
            <Fragment key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </Fragment>
          ))}
        </dl>
      </ConfirmDialog>
    </form>
  )
}

type TagEditorProps = {
  tags: { id: string; name: string }[]
  myTags: string[]
  setMyTags: (f: (cur: string[]) => string[]) => void
  otherTagIds: string[]
}

// Your tags (a draft, saved with the vote) and other reviewers' tags.
function TagEditor({ tags, myTags, setMyTags, otherTagIds }: TagEditorProps) {
  const tagName = (id: string) => tags.find((t) => t.id === id)?.name ?? ''
  if (tags.length === 0) return <p className="muted">This project has no tags yet.</p>
  // A tag is on the submission once: tags another reviewer added can't be added again.
  const available = tags.filter((t) => !myTags.includes(t.id) && !otherTagIds.includes(t.id))
  return (
    <div className="fields tag-fields">
      <div className="field tag-edit">
        <span className="label">Your Tags</span>
        {myTags.length === 0 ? (
          <p className="muted">None yet.</p>
        ) : (
          <ul className="tags">
            {myTags.map((id) => (
              <li key={id} className="tag mine">
                {tagName(id)}
                <button
                  type="button"
                  aria-label={`Remove ${tagName(id)}`}
                  onClick={() => setMyTags((t) => t.filter((x) => x !== id))}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {otherTagIds.length > 0 && (
        <div className="field">
          <span className="label">Other Reviewers’ Tags</span>
          <ul className="tags">
            {otherTagIds.map((id) => <li key={id} className="tag">{tagName(id)}</li>)}
          </ul>
        </div>
      )}
      {available.length > 0 && (
        <div className="field tag-edit">
          <span className="label">Add Tags</span>
          <div className="chips add-tags">
            {available.map((t) => (
              <button
                key={t.id}
                type="button"
                className="add-tag"
                aria-label={`Add ${t.name}`}
                onClick={() => setMyTags((cur) => [...cur, t.id])}
              >
                <span className="plus" aria-hidden="true">+</span>
                {t.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

const DECISIONS: Status[] = ['selected', 'waitlisted', 'not_selected']

type DecisionFormProps = {
  submissionId: string
  status: Status
  resultsSent: boolean
  onSaved: () => void
}

// Managers set the final status, or move a decided submission back to
// Pending Decision. Keyed by status, so a saved change starts a fresh form.
function DecisionForm({ submissionId, status, resultsSent, onSaved }: DecisionFormProps) {
  const [choice, setChoice] = useState<Status | null>(isFinal(status) ? status : null)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save(to: Status) {
    setSaving(true)
    setError(null)
    const { error } = await supabase.rpc('set_submission_status', {
      p_submission_id: submissionId,
      p_status: to,
      p_reason: reason.trim() || undefined,
      p_expected_status: status,
    })
    setSaving(false)
    if (error) setError(error.message)
    else onSaved()
  }

  const changed = choice !== null && choice !== status
  return (
    <form
      className="vote-form decision-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (changed) save(choice)
      }}
    >
      <fieldset className="field">
        <legend className="label">Decision</legend>
        <div className="vote-choices">
          {DECISIONS.map((c) => (
            <label key={c} className={`choice vote-card vote-${c}`}>
              <input
                type="radio"
                name="decision"
                value={c}
                aria-label={STATUS_LABELS[c]}
                checked={choice === c}
                onChange={() => setChoice(c)}
              />
              {STATUS_LABELS[c]}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="field">
        <label className="label" htmlFor="decision-reason">Reason (Optional)</label>
        <div className="input wide">
          <textarea id="decision-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
      </div>
      {resultsSent && isFinal(status) && changed && (
        <p className="warn">Results were already emailed, so this will need a follow-up email.</p>
      )}
      <div className="row">
        <button className="btn" type="submit" disabled={!changed || saving}>
          {saving ? 'Saving…' : 'Save Decision'}
        </button>
        {isFinal(status) && (
          <button type="button" className="textbtn" disabled={saving} onClick={() => save('pending_decision')}>
            Reopen
          </button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  )
}

// Every status change, newest first.
function History({ log }: { log: LogRow[] }) {
  return (
    <section className="history">
      <h2 className="subhead">History</h2>
      <ol>
        {log.map((x) => (
          <li key={x.id}>
            <span>{STATUS_LABELS[x.from]} → {STATUS_LABELS[x.to]}</span>
            <span className="vote-who">{x.who ?? 'Automatic'} · {formatShortDate(x.at)}</span>
            {x.reason && <p className="vote-notes">{x.reason}</p>}
          </li>
        ))}
      </ol>
    </section>
  )
}
