import { Fragment, useEffect, useImperativeHandle, useRef, useState, type FormEvent, type MouseEvent, type Ref } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { supabase } from '../lib/supabase'
import ConfirmDialog from '../components/ConfirmDialog'
import Player, { type Media } from '../components/Player'
import History, { type LogRow } from '../components/History'
import ReviewerDialog from '../components/ReviewerDialog'
import CategoryTags from '../components/CategoryTags'
import {
  formatDuration, isFinal, loadAccess, loadMyAssignments, loadQueue, loadReviewerChanges, one, STATUS_LABELS, VOTE_CHOICES, VOTE_LABELS,
  type Access, type Status, type VoteChoice,
} from '../lib/review'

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
type AssignmentRow = { id: string; member_id: string; email: string; left: boolean; vote: Vote | null }
type SubTag = { tag_id: string; member_id: string | null; category: boolean }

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
  // How many reviewers each act should have.
  wanted: number
  log: LogRow[]
  assignments: AssignmentRow[]
  tags: { id: string; name: string }[]
  subTags: SubTag[]
  // The project's category tags (managers only add or remove these).
  categoryIds: string[]
  // Review groups (empty without groups) and each assignment's groups.
  groups: { id: string; name: string }[]
  assignmentGroups: Record<string, string[]>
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
  const [access, s, p, a, t, st, lg, swaps, cats, grs] = await Promise.all([
    loadAccess(projectId),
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
    supabase.from('projects').select('score_required, reviewers_per_submission').eq('id', projectId).maybeSingle(),
    supabase
      .from('assignments')
      .select('id, member_id, member:project_members!assignments_member_id_fkey(email, revoked_at), votes(choice, score, notes, discarded_at)')
      .eq('submission_id', submissionId),
    supabase.from('tags').select('id, name').eq('project_id', projectId).order('name'),
    supabase.from('submission_tags').select('tag_id, member_id, category').eq('submission_id', submissionId).is('discarded_at', null),
    supabase
      .from('decision_log')
      .select('id, from_status, to_status, reason, created_at, changer:project_members!decision_log_changed_by_fkey(email)')
      .eq('submission_id', submissionId)
      .order('created_at', { ascending: false }),
    loadReviewerChanges(submissionId),
    supabase.rpc('category_tag_ids', { p_project_id: projectId }),
    supabase.from('review_groups').select('id, name, untagged').eq('project_id', projectId),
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
    wanted: p.data?.reviewers_per_submission ?? 0,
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
    assignments: (a.data ?? []).map((x) => ({
      id: x.id,
      member_id: x.member_id,
      email: one(x.member)?.email ?? '',
      left: !!one(x.member)?.revoked_at,
      vote: one(x.votes),
    })),
    tags: t.data ?? [],
    subTags: st.data ?? [],
    categoryIds: (cats.data ?? []) as unknown as string[],
    groups: (grs.data ?? []).sort((x, y) => Number(x.untagged) - Number(y.untagged) || x.name.localeCompare(y.name)),
    assignmentGroups: await loadAssignmentGroups((a.data ?? []).map((x) => x.id)),
    nextId: open.find((x) => x.id !== submissionId)?.id ?? null,
    prevId: at > 0 ? order[at - 1].id : null,
    skipId: at >= 0 && at < order.length - 1 ? order[at + 1].id : null,
    position: at >= 0 ? { index: at + 1, total: order.length } : null,
  }
}

// Which review groups each assignment counts for.
async function loadAssignmentGroups(ids: string[]): Promise<Record<string, string[]>> {
  if (ids.length === 0) return {}
  const { data } = await supabase.from('assignment_groups').select('assignment_id, group_id').in('assignment_id', ids)
  const out: Record<string, string[]> = {}
  for (const r of data ?? []) (out[r.assignment_id] ??= []).push(r.group_id)
  return out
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
  // Managers: the Change Reviewers list is open, and who is being swapped.
  const [changing, setChanging] = useState(false)
  // The Swap/Add dialog: replacing a reviewer, or adding one (replacing null).
  const [dialog, setDialog] = useState<{ replacing: AssignmentRow | null } | null>(null)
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
      setMyTags(r.subTags.filter((x) => !x.category && x.member_id === r.access.memberId).map((x) => x.tag_id))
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
  const { access, sub, scoreRequired, log, assignments, tags, nextId, prevId, skipId, position } = data

  const mine = assignments.find((x) => x.member_id === access.memberId) ?? null
  const myVote = mine?.vote && !mine.vote.discarded_at ? mine.vote : null
  // RLS returns other votes only to managers and to reviewers who have voted.
  // A manager who is also reviewing this act sees them only after voting too.
  const otherVotes = mine && !myVote
    ? []
    : assignments.filter((x) => x.id !== mine?.id && x.vote && !x.vote.discarded_at)
  const canTag = !!access.memberId && (access.isManager || !!mine)
  // Everyone on the act. A reviewer who left the team without voting no
  // longer counts, so the act is short until someone replaces them.
  const voted = (x: AssignmentRow) => !!x.vote && !x.vote.discarded_at
  const reviewers = [...assignments].sort((x, y) => x.email.localeCompare(y.email))
  const counting = reviewers.filter((x) => !x.left || voted(x)).length
  const categoryTagIds = [...new Set(data.subTags.filter((x) => x.category).map((x) => x.tag_id))]
  const reviewTags = data.subTags.filter((x) => !x.category)
  const combinedTagIds = [...new Set(reviewTags.map((x) => x.tag_id))].filter((id) => !categoryTagIds.includes(id))
  const myTagIds = reviewTags.filter((x) => x.member_id === access.memberId).map((x) => x.tag_id)
  const otherTagIds = [...new Set(
    reviewTags.filter((x) => x.member_id !== access.memberId).map((x) => x.tag_id),
  )].filter((id) => !myTagIds.includes(id) && !categoryTagIds.includes(id))
  const groupMode = data.groups.length > 0
  const groupNames = (assignmentId: string) =>
    (data.assignmentGroups[assignmentId] ?? []).map((g) => data.groups.find((x) => x.id === g)?.name).filter(Boolean).join(', ')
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
          {sub.media && <Player projectId={projectId} submissionId={sub.id} media={sub.media} />}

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

          {(data.categoryIds.length > 0 || categoryTagIds.length > 0) && (
            <section className="detail-tags">
              <h2 className="subhead">Categories</h2>
              <CategoryTags
                submissionId={sub.id}
                tags={tags}
                categoryIds={data.categoryIds}
                current={categoryTagIds}
                canEdit={access.isManager}
                onSaved={() => setVersion((v) => v + 1)}
              />
            </section>
          )}

          <section className="detail-tags">
            <h2 className="subhead">Tags</h2>
            {canTag ? (
              <TagEditor
                projectId={projectId}
                tags={tags}
                categoryIds={data.categoryIds}
                myTags={myTags}
                setMyTags={setMyTags}
                otherTagIds={otherTagIds}
                onTagCreated={(t) =>
                  setData((d) => d && { ...d, tags: [...d.tags, t].sort((x, y) => x.name.localeCompare(y.name)) })
                }
              />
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
            <div className="manager-actions">
              <Link className="btn" to={`/projects/${projectId}/decide/${sub.id}`} onClick={guard(`/projects/${projectId}/decide/${sub.id}`)}>
                {isFinal(sub.status) ? 'Change Decision' : 'Decide'}
              </Link>
              {!isFinal(sub.status) && !changing && (
                <button type="button" className="textbtn" onClick={() => setChanging(true)}>Change Reviewers</button>
              )}
            </div>
          )}
          {access.isManager && changing && !isFinal(sub.status) && (
            <section className="change-reviewers">
              <h2 className="subhead">
                Reviewers{' '}
                {groupMode ? (
                  <span className="reviewer-count">{counting}</span>
                ) : (
                  <span className={`reviewer-count${counting < data.wanted ? ' short' : ''}`}>{counting} of {data.wanted}</span>
                )}
              </h2>
              {reviewers.length > 0 && (
                <ul>
                  {reviewers.map((x) => (
                    <li key={x.id}>
                      <span className="vote-who">
                        {x.email}
                        {groupMode && groupNames(x.id) && <span className="muted"> · {groupNames(x.id)}</span>}
                      </span>
                      <span className="muted">{voted(x) ? 'Voted' : x.left ? 'Left the Team' : 'Not Voted'}</span>
                      <button type="button" className="textbtn" onClick={() => setDialog({ replacing: x })}>Swap</button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="row">
                <button type="button" className="textbtn" onClick={() => setDialog({ replacing: null })}>Add Reviewer</button>
                <button type="button" className="textbtn" onClick={() => setChanging(false)}>Done</button>
              </div>
            </section>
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
              onTagsSaved={() => setVersion((v) => v + 1)}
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
      {dialog && (
        <ReviewerDialog
          submissionId={sub.id}
          replacing={dialog.replacing && {
            id: dialog.replacing.id,
            email: dialog.replacing.email,
            voted: voted(dialog.replacing),
          }}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null)
            setVersion((v) => v + 1)
          }}
        />
      )}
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
  // After saving only tags: reload in place.
  onTagsSaved: () => void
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
  scoreRequired, locked, saveLabel, tagName, onSaved, onTagsSaved, onStop, ref,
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
  const tagsDirty = added.length > 0 || removed.length > 0
  const dirty = voteDirty || tagsDirty
  const complete = !assignmentId || (choice !== null && (!scoreRequired || score !== null))
  // Tags can be saved on their own: before voting, or after a final status.
  const tagsOnly = tagsDirty && !voteDirty
  const canSave = voteDirty ? complete : tagsDirty
  const [confirming, setConfirming] = useState(false)

  // A failed save: if a manager took this reviewer off the act meanwhile,
  // say so instead of showing the database error.
  async function fail(message: string): Promise<false> {
    if (assignmentId) {
      const { data } = await supabase.from('assignments').select('id').eq('id', assignmentId).maybeSingle()
      if (!data) message = "You're no longer reviewing this act, so your changes weren't saved."
    }
    setSaving(false)
    setError(message)
    return false
  }

  // Writes the vote and tag changes. Returns false (with the error shown) on failure.
  async function save(): Promise<boolean> {
    setSaving(true)
    setError(null)
    if (voteDirty && choice) {
      const values = { choice, score, notes: notes.trim() || null }
      // An update that matches no row (the assignment is gone) isn't an error,
      // so ask for the row back and check.
      const { data, error } = existing
        ? await supabase.from('votes').update(values).eq('assignment_id', assignmentId!).select('id')
        : await supabase.from('votes').insert({ assignment_id: assignmentId!, ...values }).select('id')
      if (error || !data?.length) return fail(error?.message ?? "Your vote wasn't saved.")
    }
    if (added.length > 0) {
      const { error } = await supabase
        .from('submission_tags')
        .insert(added.map((tag_id) => ({ submission_id: submissionId, tag_id, member_id: memberId })))
      if (error) return fail(error.message)
    }
    if (removed.length > 0) {
      const { error } = await supabase
        .from('submission_tags')
        .delete()
        .eq('submission_id', submissionId)
        .eq('member_id', memberId)
        .in('tag_id', removed)
      if (error) return fail(error.message)
    }
    setSaving(false)
    return true
  }

  useImperativeHandle(ref, () => ({ isDirty: () => dirty, canSave: () => canSave, save }))

  // A tags-only save stays on the act; a vote moves on (in the queue).
  async function saveAndContinue() {
    const only = tagsOnly
    if (await save()) (only ? onTagsSaved : onSaved)()
  }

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
    else await saveAndContinue()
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

      {locked && assignmentId && <p className="muted">A final status is set, so votes are locked.</p>}
      {(!locked || !assignmentId || tagsDirty) && (
        <div className="row">
          <button className="btn" type="submit" disabled={!canSave || saving}>
            {saving ? 'Saving…' : assignmentId && !tagsOnly ? saveLabel : 'Save Tags'}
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
              await saveAndContinue()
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
  projectId: string
  tags: { id: string; name: string }[]
  // Category tags: only managers set these, under Categories.
  categoryIds: string[]
  myTags: string[]
  setMyTags: (f: (cur: string[]) => string[]) => void
  otherTagIds: string[]
  onTagCreated: (tag: { id: string; name: string }) => void
}

// Your tags (a draft, saved with the vote) and other reviewers' tags. New
// tags go into the project's shared pool right away; managers can delete them.
function TagEditor({ projectId, tags, categoryIds, myTags, setMyTags, otherTagIds, onTagCreated }: TagEditorProps) {
  const [newTag, setNewTag] = useState('')
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const tagName = (id: string) => tags.find((t) => t.id === id)?.name ?? ''
  // A tag is on the submission once: tags another reviewer added can't be added again.
  const available = tags.filter((t) => !myTags.includes(t.id) && !otherTagIds.includes(t.id) && !categoryIds.includes(t.id))

  async function create(e: FormEvent) {
    e.preventDefault()
    const name = newTag.trim().replace(/\s+/g, ' ')
    if (!name) return
    setAdding(true)
    setError(null)
    const { data: id, error } = await supabase.rpc('add_tag', { p_project_id: projectId, p_name: name })
    setAdding(false)
    if (error || !id) {
      setError(error?.message ?? 'The tag couldn’t be added.')
      return
    }
    if (categoryIds.includes(id)) {
      setError(`"${name}" is a category, so only managers can set it.`)
      return
    }
    // add_tag returns the existing tag when the name is already in the pool.
    const existing = tags.find((t) => t.id === id)
    if (!existing) onTagCreated({ id, name })
    if (!otherTagIds.includes(id)) setMyTags((cur) => (cur.includes(id) ? cur : [...cur, id]))
    setNewTag('')
  }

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
      <div className="field tag-edit">
        <span className="label">Add Tags</span>
        {available.length > 0 && (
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
        )}
        <form className="addtag" onSubmit={create}>
          <div className="input">
            <input
              placeholder="New Tag"
              aria-label="New tag"
              maxLength={40}
              value={newTag}
              onChange={(e) => {
                setNewTag(e.target.value)
                setError(null)
              }}
            />
          </div>
          <button className="btn secondary" type="submit" disabled={!newTag.trim() || adding}>
            {adding ? 'Adding…' : 'Create Tag'}
          </button>
        </form>
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  )
}
