import { Fragment, useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { supabase } from '../lib/supabase'
import { callFunction } from '../lib/functions'
import {
  formatDuration, isFinal, loadAccess, loadQueue, one, STATUS_LABELS, VOTE_CHOICES, VOTE_LABELS,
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
  return (
    <main className="page">
      <Link to={`/projects/${projectId}/review`} className="back">← Back to List</Link>
      <h1 className="page-title">All Caught Up</h1>
      <p className="muted">You’ve voted on every submission assigned to you.</p>
    </main>
  )
}

type DetailData = {
  access: Access
  sub: Submission
  scoreRequired: boolean
  assignments: AssignmentRow[]
  tags: { id: string; name: string }[]
  subTags: SubTag[]
  nextId: string | null
}

async function fetchDetail(
  projectId: string, submissionId: string, inQueue: boolean,
): Promise<DetailData | { error: string }> {
  const [access, s, p, a, t, st] = await Promise.all([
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
    supabase.from('projects').select('score_required').eq('id', projectId).maybeSingle(),
    supabase
      .from('assignments')
      .select('id, member_id, member:project_members!assignments_member_id_fkey(email), votes(choice, score, notes, discarded_at)')
      .eq('submission_id', submissionId),
    supabase.from('tags').select('id, name').eq('project_id', projectId).order('name'),
    supabase.from('submission_tags').select('tag_id, member_id').eq('submission_id', submissionId).is('discarded_at', null),
  ])
  if (s.error || !s.data) return { error: s.error?.message ?? 'Submission not found, or you no longer have access.' }
  const d = s.data
  const queue = access.memberId && inQueue ? await loadQueue(access.memberId) : []
  return {
    access,
    scoreRequired: p.data?.score_required ?? false,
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
    nextId: queue.find((id) => id !== submissionId) ?? null,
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
  const [subTags, setSubTags] = useState<SubTag[]>([])
  const [error, setError] = useState<string | null>(null)
  // Bumped to reload after saving a vote outside the queue.
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let live = true
    fetchDetail(projectId, submissionId, inQueue).then((r) => {
      if (!live) return
      if ('error' in r) {
        setError(r.error)
        return
      }
      setData(r)
      setSubTags(r.subTags)
    })
    return () => {
      live = false
    }
  }, [projectId, submissionId, inQueue, version])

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
  const { access, sub, scoreRequired, assignments, tags, nextId } = data

  const mine = assignments.find((x) => x.member_id === access.memberId) ?? null
  const myVote = mine?.vote && !mine.vote.discarded_at ? mine.vote : null
  // RLS returns other votes only to managers and to reviewers who have voted.
  const otherVotes = assignments.filter((x) => x.id !== mine?.id && x.vote && !x.vote.discarded_at)
  const canTag = !!access.memberId && (access.isManager || !!mine)
  const combinedTagIds = [...new Set(subTags.map((x) => x.tag_id))]
  const nextUrl = nextId ? `/projects/${projectId}/review/${nextId}?queue=1` : null

  return (
    <main className="page">
      <div className="detail-nav">
        <Link to={listUrl} className="back">← Back to List</Link>
        {nextUrl && <Link to={nextUrl} className="back">Skip to Next →</Link>}
      </div>
      <h1 className="page-title detail-title">{sub.title}</h1>
      <p className="detail-facts">
        <span className="pill">{STATUS_LABELS[sub.status]}</span>
        {sub.media?.duration_seconds != null && <span>{formatDuration(sub.media.duration_seconds)}</span>}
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
              <TagPicker
                submissionId={sub.id}
                memberId={access.memberId!}
                tags={tags}
                subTags={subTags}
                setSubTags={setSubTags}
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
          {mine && (
            <VoteForm
              key={mine.id}
              assignmentId={mine.id}
              existing={myVote}
              scoreRequired={scoreRequired}
              locked={isFinal(sub.status)}
              saveLabel={inQueue ? (nextUrl ? 'Save and Next' : 'Save and Finish') : 'Save Vote'}
              onSaved={() => {
                if (inQueue) navigate(nextUrl ?? `/projects/${projectId}/review/queue`)
                else setVersion((v) => v + 1)
              }}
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
        </aside>
      </div>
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

type VoteFormProps = {
  assignmentId: string
  existing: Vote | null
  scoreRequired: boolean
  locked: boolean
  saveLabel: string
  onSaved: () => void
}

function VoteForm({ assignmentId, existing, scoreRequired, locked, saveLabel, onSaved }: VoteFormProps) {
  const [choice, setChoice] = useState<VoteChoice | null>(existing?.choice ?? null)
  const [score, setScore] = useState<number | null>(existing?.score ?? null)
  const [notes, setNotes] = useState(existing?.notes ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const dirty =
    choice !== (existing?.choice ?? null) ||
    score !== (existing?.score ?? null) ||
    notes.trim() !== (existing?.notes ?? '')
  const complete = choice !== null && (!scoreRequired || score !== null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!choice) return
    setSaving(true)
    setError(null)
    const values = { choice, score, notes: notes.trim() || null }
    const { error } = existing
      ? await supabase.from('votes').update(values).eq('assignment_id', assignmentId)
      : await supabase.from('votes').insert({ assignment_id: assignmentId, ...values })
    setSaving(false)
    if (error) {
      setError(error.message)
      return
    }
    onSaved()
  }

  return (
    <form className="vote-form" onSubmit={onSubmit}>
      <fieldset className="field" disabled={locked}>
        <legend className="label">Your Vote</legend>
        <div className="vote-choices">
          {VOTE_CHOICES.map((c) => (
            <label key={c} className="choice">
              <input type="radio" name="choice" value={c} aria-label={VOTE_LABELS[c]} checked={choice === c} onChange={() => setChoice(c)} />
              {VOTE_LABELS[c]}
            </label>
          ))}
        </div>
      </fieldset>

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

      {locked ? (
        <p className="muted">A final status is set, so votes are locked.</p>
      ) : (
        <div className="row">
          <button className="btn" type="submit" disabled={!complete || (!dirty && !!existing) || saving}>
            {saving ? 'Saving…' : saveLabel}
          </button>
          {error && <p className="error">{error}</p>}
        </div>
      )}
    </form>
  )
}

type TagPickerProps = {
  submissionId: string
  memberId: string
  tags: { id: string; name: string }[]
  subTags: SubTag[]
  setSubTags: (f: (cur: SubTag[]) => SubTag[]) => void
}

// Each tag shows whether anyone applied it; clicking adds or removes your own.
function TagPicker({ submissionId, memberId, tags, subTags, setSubTags }: TagPickerProps) {
  const [error, setError] = useState<string | null>(null)
  if (tags.length === 0) return <p className="muted">This project has no tags yet.</p>

  async function toggle(tagId: string) {
    const mineOn = subTags.some((x) => x.tag_id === tagId && x.member_id === memberId)
    setError(null)
    const { error } = mineOn
      ? await supabase.from('submission_tags').delete()
          .eq('submission_id', submissionId).eq('tag_id', tagId).eq('member_id', memberId)
      : await supabase.from('submission_tags').insert({ submission_id: submissionId, tag_id: tagId, member_id: memberId })
    if (error) {
      setError(error.message)
      return
    }
    setSubTags((cur) =>
      mineOn
        ? cur.filter((x) => !(x.tag_id === tagId && x.member_id === memberId))
        : [...cur, { tag_id: tagId, member_id: memberId }],
    )
  }

  return (
    <>
      <div className="chips">
        {tags.map((t) => {
          const mineOn = subTags.some((x) => x.tag_id === t.id && x.member_id === memberId)
          const others = subTags.filter((x) => x.tag_id === t.id && x.member_id !== memberId).length
          return (
            <button
              key={t.id}
              type="button"
              className={others > 0 && !mineOn ? 'chip by-others' : 'chip'}
              aria-pressed={mineOn}
              onClick={() => toggle(t.id)}
            >
              {t.name}
            </button>
          )
        })}
      </div>
      {error && <p className="error">{error}</p>}
    </>
  )
}
