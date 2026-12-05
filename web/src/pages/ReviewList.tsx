import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { supabase } from '../lib/supabase'
import ProjectTabs from '../components/ProjectTabs'
import {
  formatDuration, loadAccess, loadQueue, one, STATUS_LABELS, STATUSES, VOTE_LABELS,
  type Access, type Status, type VoteChoice,
} from '../lib/review'

type Row = {
  id: string
  title: string
  status: Status
  submittedAt: string
  duration: number | null
  processing: string | null
  tagIds: string[]
  // My assignment on it, if any, and my vote.
  mine: boolean
  myVote: VoteChoice | null
  votes: number
  reviewers: number
}

type SortKey = 'title' | 'duration' | 'status' | 'submitted'
type Voted = 'all' | 'not_voted' | 'voted'

type ListData = {
  projectName: string
  access: Access
  rows: Row[]
  tags: { id: string; name: string }[]
  queue: string[]
}

async function fetchList(projectId: string): Promise<ListData | { error: string }> {
  const [access, p, s, t] = await Promise.all([
    loadAccess(projectId),
    supabase.from('projects').select('name').eq('id', projectId).maybeSingle(),
    supabase
      .from('submissions')
      .select(`id, act_title, status, submitted_at,
               media_files(duration_seconds, processing_status),
               assignments(member_id, votes(choice, discarded_at)),
               submission_tags(tag_id, discarded_at)`)
      .eq('project_id', projectId),
    supabase.from('tags').select('id, name').eq('project_id', projectId).order('name'),
  ])
  if (p.error || !p.data || s.error) {
    return { error: p.error?.message ?? s.error?.message ?? 'Project not found, or you no longer have access.' }
  }
  const rows = s.data.map((x) => {
    const media = one(x.media_files)
    const mineA = x.assignments.find((a) => a.member_id === access.memberId)
    const myVote = mineA ? one(mineA.votes) : null
    return {
      id: x.id,
      title: x.act_title,
      status: x.status,
      submittedAt: x.submitted_at,
      duration: media?.duration_seconds ?? null,
      processing: media?.processing_status ?? null,
      tagIds: [...new Set(x.submission_tags.filter((st) => !st.discarded_at).map((st) => st.tag_id))],
      mine: !!mineA,
      myVote: myVote && !myVote.discarded_at ? myVote.choice : null,
      votes: x.assignments.filter((a) => {
        const v = one(a.votes)
        return v && !v.discarded_at
      }).length,
      reviewers: x.assignments.length,
    }
  })
  const queue = access.memberId ? await loadQueue(access.memberId) : []
  return { projectName: p.data.name, access, rows, tags: t.data ?? [], queue }
}

export default function ReviewList() {
  const { projectId = '' } = useParams()
  const [data, setData] = useState<ListData | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Bumped to reload after assigning.
  const [version, setVersion] = useState(0)

  const [statusFilter, setStatusFilter] = useState<Status[]>([])
  const [tagFilter, setTagFilter] = useState<string[]>([])
  const [voted, setVoted] = useState<Voted>('all')
  const [sort, setSort] = useState<SortState>({ key: 'submitted', asc: true })

  useEffect(() => {
    let live = true
    fetchList(projectId).then((r) => {
      if (!live) return
      if ('error' in r) setError(r.error)
      else setData(r)
    })
    return () => {
      live = false
    }
  }, [projectId, version])

  const access = data?.access
  const rows = data?.rows

  // Reviewers see their assignments; managers and viewers see everything.
  const reviewerView = !!access && !access.isManager && rows?.some((r) => r.mine)
  const hasAssignments = !!rows?.some((r) => r.mine)
  // Viewers can't see votes (RLS), so they get no vote column.
  const showVotes = reviewerView || !!access?.isManager

  const shown = useMemo(() => {
    if (!rows) return []
    const list = rows.filter(
      (r) =>
        (!reviewerView || r.mine) &&
        (statusFilter.length === 0 || statusFilter.includes(r.status)) &&
        tagFilter.every((t) => r.tagIds.includes(t)) &&
        (voted === 'all' || (r.mine && (voted === 'voted') === (r.myVote !== null))),
    )
    const dir = sort.asc ? 1 : -1
    return list.sort((a, b) => {
      switch (sort.key) {
        case 'title': return dir * a.title.localeCompare(b.title)
        case 'duration': return dir * ((a.duration ?? Infinity) - (b.duration ?? Infinity))
        case 'status': return dir * (STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status))
        default: return dir * a.submittedAt.localeCompare(b.submittedAt)
      }
    })
  }, [rows, reviewerView, statusFilter, tagFilter, voted, sort])

  if (error) {
    return (
      <main className="page">
        <Link to="/" className="back">← Projects</Link>
        <p className="error">{error}</p>
      </main>
    )
  }
  if (!data || !rows || !access) return <p className="loading">Loading…</p>
  const { projectName, tags, queue } = data

  const tagName = (id: string) => tags.find((t) => t.id === id)?.name ?? ''
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const presentStatuses = STATUSES.filter((s) => rows.some((r) => r.status === s))

  return (
    <main className="page">
      <Link to="/" className="back">← Projects</Link>
      <h1 className="page-title review-title">{projectName}</h1>
      <ProjectTabs projectId={projectId} current="review" />

      <div className="review-head">
        {hasAssignments && (
          queue.length > 0 ? (
            <Link className="btn" to={`/projects/${projectId}/review/queue`}>
              Review Next ({queue.length} Left)
            </Link>
          ) : (
            <span className="muted">You’ve voted on all your assignments.</span>
          )
        )}
        {access.isManager && <AssignButton projectId={projectId} onDone={() => setVersion((v) => v + 1)} />}
      </div>

      <div className="filters">
        {presentStatuses.length > 1 && (
          <div className="chips" role="group" aria-label="Status">
            {presentStatuses.map((s) => (
              <button
                key={s}
                type="button"
                className="chip"
                aria-pressed={statusFilter.includes(s)}
                onClick={() => setStatusFilter((f) => toggle(f, s))}
              >
                {STATUS_LABELS[s]}
              </button>
            ))}
          </div>
        )}
        {tags.length > 0 && (
          <div className="chips" role="group" aria-label="Tags">
            {tags.map((t) => (
              <button
                key={t.id}
                type="button"
                className="chip"
                aria-pressed={tagFilter.includes(t.id)}
                onClick={() => setTagFilter((f) => toggle(f, t.id))}
              >
                {t.name}
              </button>
            ))}
          </div>
        )}
        {hasAssignments && (
          <div className="chips" role="group" aria-label="My votes">
            {(['not_voted', 'voted'] as const).map((v) => (
              <button
                key={v}
                type="button"
                className="chip"
                aria-pressed={voted === v}
                onClick={() => setVoted((cur) => (cur === v ? 'all' : v))}
              >
                {v === 'voted' ? 'Voted' : 'Not Voted'}
              </button>
            ))}
          </div>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="muted">No submissions yet.</p>
      ) : (
        <>
          <p className="muted count">
            {shown.length} {shown.length === 1 ? 'Submission' : 'Submissions'}
          </p>
          <table className="review-table">
            <thead>
              <tr>
                <SortHead sort={sort} setSort={setSort} k="title" label="Title" />
                <SortHead sort={sort} setSort={setSort} k="duration" label="Length" />
                <SortHead sort={sort} setSort={setSort} k="status" label="Status" />
                <th>Tags</th>
                {showVotes && <th>{reviewerView ? 'My Vote' : 'Votes'}</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link to={`/projects/${projectId}/review/${r.id}`}>{r.title}</Link>
                  </td>
                  <td>
                    {r.processing === 'pending' ? (
                      <span className="muted">Processing…</span>
                    ) : r.processing === 'failed' ? (
                      <span className="error">File Problem</span>
                    ) : (
                      formatDuration(r.duration)
                    )}
                  </td>
                  <td>{STATUS_LABELS[r.status]}</td>
                  <td>
                    <span className="mini-tags">
                      {r.tagIds.map((id) => <span key={id} className="tag small">{tagName(id)}</span>)}
                    </span>
                  </td>
                  {showVotes && (
                    <td>
                      {reviewerView
                        ? r.myVote ? VOTE_LABELS[r.myVote] : <span className="muted">Not Voted</span>
                        : r.reviewers === 0 ? <span className="muted">Unassigned</span> : `${r.votes} / ${r.reviewers}`}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </main>
  )
}

function AssignButton({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  async function assign() {
    setBusy(true)
    setMessage(null)
    const { data, error } = await supabase.rpc('assign_submissions', { p_project_id: projectId })
    setBusy(false)
    if (error) {
      setMessage({ ok: false, text: error.message })
      return
    }
    const { assigned_count: made, short_count: short } = data[0]
    const parts = [made === 0 ? 'Everything is already assigned.' : `Assigned ${made} ${made === 1 ? 'review' : 'reviews'}.`]
    if (short > 0) {
      parts.push(
        `${short} ${short === 1 ? 'submission needs' : 'submissions need'} more reviewers than are available. Add reviewers in Settings, or lower Reviewers per Submission.`,
      )
    }
    setMessage({ ok: short === 0, text: parts.join(' ') })
    onDone()
  }

  return (
    <div className="assign">
      <button type="button" className="textbtn" onClick={assign} disabled={busy}>
        {busy ? 'Assigning…' : 'Assign Current Submissions'}
      </button>
      {message && <p className={message.ok ? 'status-msg' : 'warn'}>{message.text}</p>}
    </div>
  )
}

type SortState = { key: SortKey; asc: boolean }

function SortHead({ k, label, sort, setSort }: { k: SortKey; label: string; sort: SortState; setSort: (s: SortState) => void }) {
  const active = sort.key === k
  return (
    <th aria-sort={active ? (sort.asc ? 'ascending' : 'descending') : undefined}>
      <button type="button" onClick={() => setSort({ key: k, asc: active ? !sort.asc : true })}>
        {label}
        {active && <span aria-hidden="true">{sort.asc ? ' ▴' : ' ▾'}</span>}
      </button>
    </th>
  )
}
