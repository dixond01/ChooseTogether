import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { supabase } from '../lib/supabase'
import { callFunction } from '../lib/functions'
import VotePill from '../components/VotePill'
import TagFilter from '../components/TagFilter'
import { EMPTY_TAG_FILTER, matchesTags, tagFilterCount, type TagFilterState } from '../lib/tagFilter'
import ConfirmDialog from '../components/ConfirmDialog'
import {
  formatDuration, loadAccess, loadQueue, one, isFinal, STATUS_LABELS, STATUSES,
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
  categoryIds: string[]
  // My assignment on it, if any, and my vote.
  mine: boolean
  myVote: VoteChoice | null
  votes: number
  reviewers: number
  // Results were emailed, so it can't be deleted.
  emailed: boolean
}

type SortKey = 'title' | 'duration' | 'status' | 'submitted'
type Voted = 'all' | 'not_voted' | 'voted'

type ListData = {
  projectName: string
  access: Access
  rows: Row[]
  tags: { id: string; name: string }[]
  projectCategoryIds: string[]
  queue: string[]
}

async function fetchList(projectId: string): Promise<ListData | { error: string }> {
  const [access, p, s, t, cats] = await Promise.all([
    loadAccess(projectId),
    supabase.from('projects').select('name').eq('id', projectId).maybeSingle(),
    supabase
      .from('submissions')
      // email_log is managers-only (RLS), so the count is 0 for everyone
      // else; only managers can delete anyway.
      .select(`id, act_title, status, submitted_at,
               media_files(duration_seconds, processing_status),
               assignments(member_id, votes(choice, discarded_at)),
               submission_tags(tag_id, discarded_at, category),
               email_log(count)`)
      .eq('project_id', projectId),
    supabase.from('tags').select('id, name').eq('project_id', projectId).order('name'),
    supabase.rpc('category_tag_ids', { p_project_id: projectId }),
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
      // Category tags first.
      tagIds: [...new Set(
        x.submission_tags.filter((st) => !st.discarded_at)
          .sort((a, b) => Number(b.category) - Number(a.category))
          .map((st) => st.tag_id),
      )],
      categoryIds: x.submission_tags.filter((st) => !st.discarded_at && st.category).map((st) => st.tag_id),
      mine: !!mineA,
      myVote: myVote && !myVote.discarded_at ? myVote.choice : null,
      votes: x.assignments.filter((a) => {
        const v = one(a.votes)
        return v && !v.discarded_at
      }).length,
      reviewers: x.assignments.length,
      // Any email log row, sent or failed: delete_submission() refuses those too.
      emailed: (one(x.email_log)?.count ?? 0) > 0,
    }
  })
  const queue = access.memberId ? await loadQueue(access.memberId) : []
  return {
    projectName: p.data.name, access, rows, tags: t.data ?? [], queue,
    projectCategoryIds: (cats.data ?? []) as unknown as string[],
  }
}

export default function ReviewList() {
  const { projectId = '' } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  // Set by the queue after the reviewer's last vote.
  const finished = (location.state as { finished?: boolean } | null)?.finished === true
  const [data, setData] = useState<ListData | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Bumped to reload after assigning.
  const [version, setVersion] = useState(0)

  const [statusFilter, setStatusFilter] = useState<Status[]>([])
  const [tagFilter, setTagFilter] = useState<TagFilterState>(EMPTY_TAG_FILTER)
  const [voted, setVoted] = useState<Voted>('all')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [sort, setSort] = useState<SortState>({ key: 'submitted', asc: true })
  const [deleting, setDeleting] = useState<Row | null>(null)
  const [deleted, setDeleted] = useState<string | null>(null)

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
  // A manager who also reviews sees their own acts grouped first, with their vote.
  const grouped = !!access?.isManager && hasAssignments

  const shown = useMemo(() => {
    if (!rows) return []
    const list = rows.filter(
      (r) =>
        (!reviewerView || r.mine) &&
        (statusFilter.length === 0 || statusFilter.includes(r.status)) &&
        matchesTags(tagFilter, r.tagIds, r.categoryIds) &&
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
  const { projectName, tags, queue, projectCategoryIds } = data

  const tagName = (id: string) => tags.find((t) => t.id === id)?.name ?? ''
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const presentStatuses = STATUSES.filter((s) => rows.some((r) => r.status === s))
  const activeFilters = statusFilter.length + tagFilterCount(tagFilter) + (voted === 'all' ? 0 : 1)
  function clearFilters() {
    setStatusFilter([])
    setTagFilter(EMPTY_TAG_FILTER)
    setVoted('all')
  }

  const renderRow = (r: Row) => (
    <tr key={r.id}>
      <td>
        <Link to={`/projects/${projectId}/review/${r.id}`}>{r.title}</Link>
        {r.tagIds.length > 0 && (
          <span className="mini-tags under-title">
            {r.tagIds.map((id) => (
              <span key={id} className={`tag small${r.categoryIds.includes(id) ? ' category' : ''}`}>{tagName(id)}</span>
            ))}
          </span>
        )}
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
      <td className="tags-cell">
        <span className="mini-tags">
          {r.tagIds.map((id) => (
              <span key={id} className={`tag small${r.categoryIds.includes(id) ? ' category' : ''}`}>{tagName(id)}</span>
            ))}
        </span>
      </td>
      {grouped && (
        <td>{r.mine && (r.myVote ? <VotePill choice={r.myVote} /> : <span className="muted">Not Voted</span>)}</td>
      )}
      {showVotes && (
        <td>
          {reviewerView
            ? r.myVote ? <VotePill choice={r.myVote} /> : <span className="muted">Not Voted</span>
            : r.reviewers === 0 ? <span className="muted">Unassigned</span> : `${r.votes} / ${r.reviewers}`}
        </td>
      )}
      {access.isManager && (
        <td className="row-actions">
          <button
            type="button"
            className="delete-btn"
            aria-label={`Delete “${r.title}”`}
            title="Delete"
            onClick={() => {
              setDeleted(null)
              setDeleting(r)
            }}
          >
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
              <path d="M3 5h12M7.5 5V3.5h3V5M4.5 5l.8 10h7.4l.8-10M7.5 8v4.5M10.5 8v4.5" />
            </svg>
          </button>
        </td>
      )}
    </tr>
  )
  // Columns, for the group headings' span.
  const cols = 4 + (grouped ? 1 : 0) + (showVotes ? 1 : 0) + (access.isManager ? 1 : 0)

  return (
    <main className="page">
      <Link to="/" className="back">← Projects</Link>
      <h1 className="page-title review-title">{projectName}</h1>
      <ConfirmDialog
        open={finished}
        title="All Done"
        onClose={() => navigate(location.pathname, { replace: true, state: null })}
        actions={[{
          label: 'OK',
          kind: 'primary',
          onClick: () => navigate(location.pathname, { replace: true, state: null }),
        }]}
      >
        <p>You’ve voted on every submission assigned to you.</p>
      </ConfirmDialog>

      {deleting && (
        <DeleteDialog
          row={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleted(deleting.title)
            setDeleting(null)
            setVersion((v) => v + 1)
          }}
        />
      )}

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
        <Link className="textbtn" to={`/projects/${projectId}/results`}>View Results</Link>
        {access.isManager && <AssignButton projectId={projectId} onDone={() => setVersion((v) => v + 1)} />}
      </div>

      {rows.length === 0 ? (
        <p className="muted">No submissions yet.</p>
      ) : (
        <>
          <div className="list-tools">
            <button
              type="button"
              className="filter-btn"
              aria-expanded={filtersOpen}
              aria-controls="filter-panel"
              onClick={() => setFiltersOpen((o) => !o)}
            >
              Filter{activeFilters > 0 && ` · ${activeFilters}`}
              <span aria-hidden="true" className="caret">{filtersOpen ? '▴' : '▾'}</span>
            </button>
            {activeFilters > 0 && (
              <button type="button" className="textbtn" onClick={clearFilters}>Clear Filters</button>
            )}
            {deleted && <p className="status-msg" role="status">Deleted “{deleted}”.</p>}
            <p className="muted count">
              {shown.length} {shown.length === 1 ? 'Submission' : 'Submissions'}
            </p>
          </div>

          {filtersOpen && (
            <div className="filter-panel" id="filter-panel">
              {hasAssignments && (
                <div className="filter-row">
                  <span className="label">My Votes</span>
                  <div className="segmented" role="radiogroup" aria-label="My votes">
                    {([['all', 'All'], ['not_voted', 'Not Voted'], ['voted', 'Voted']] as const).map(([v, label]) => (
                      <button
                        key={v}
                        type="button"
                        role="radio"
                        aria-checked={voted === v}
                        onClick={() => setVoted(v)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {presentStatuses.length > 0 && (
                <div className="filter-row">
                  <span className="label">Status</span>
                  <div className="chips" role="group" aria-label="Status">
                    {presentStatuses.map((st) => (
                      <button
                        key={st}
                        type="button"
                        className="fchip"
                        aria-pressed={statusFilter.includes(st)}
                        onClick={() => setStatusFilter((f) => toggle(f, st))}
                      >
                        {STATUS_LABELS[st]}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {tags.length > 0 && (
                <TagFilter
                  tags={tags}
                  categoryIds={projectCategoryIds}
                  value={tagFilter}
                  onChange={setTagFilter}
                  showNoCategory={access.isManager && projectCategoryIds.length > 0}
                />
              )}
            </div>
          )}
          <table className="review-table">
            <thead>
              <tr>
                <SortHead sort={sort} setSort={setSort} k="title" label="Title" />
                <SortHead sort={sort} setSort={setSort} k="duration" label="Length" />
                <SortHead sort={sort} setSort={setSort} k="status" label="Status" />
                <th className="tags-cell">Tags</th>
                {grouped && <th>My Vote</th>}
                {showVotes && <th>{reviewerView ? 'My Vote' : 'Votes'}</th>}
                {access.isManager && <th className="row-actions" aria-label="Actions" />}
              </tr>
            </thead>
            {grouped ? (
              <>
                <RowGroup label="Assigned to Me" count={shown.filter((r) => r.mine).length} cols={cols} />
                <tbody className="mine">{shown.filter((r) => r.mine).map(renderRow)}</tbody>
                <RowGroup label="Everyone Else" count={shown.filter((r) => !r.mine).length} cols={cols} />
                <tbody>{shown.filter((r) => !r.mine).map(renderRow)}</tbody>
              </>
            ) : (
              <tbody>{shown.map(renderRow)}</tbody>
            )}
          </table>
        </>
      )}
    </main>
  )
}

// Confirms deleting one submission. What it says depends on how far the act
// has got: reviewers' work, a final status, or results already emailed
// (then it can't be deleted at all).
function DeleteDialog({ row, onClose, onDeleted }: { row: Row; onClose: () => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (row.emailed) {
    return (
      <ConfirmDialog
        open
        title="Can’t Delete This Act"
        onClose={onClose}
        actions={[{ label: 'OK', kind: 'primary', onClick: onClose }]}
      >
        <p>Results were already emailed for “{row.title}”, so it stays in the email log. Change its status instead.</p>
      </ConfirmDialog>
    )
  }

  async function remove() {
    setBusy(true)
    setError(null)
    const r = await callFunction<{ ok: boolean }>('delete-submission', { submission_id: row.id })
    setBusy(false)
    if (r.error) setError(r.error)
    else onDeleted()
  }

  return (
    <ConfirmDialog
      open
      title="Delete Submission?"
      onClose={onClose}
      actions={[
        { label: busy ? 'Deleting…' : 'Delete Submission', kind: 'danger', onClick: remove, disabled: busy },
        { label: 'Cancel', kind: 'text', onClick: onClose, disabled: busy },
      ]}
    >
      <p>“{row.title}” and its file will be permanently deleted.</p>
      {row.votes > 0 ? (
        <p>Its {row.votes} {row.votes === 1 ? 'vote' : 'votes'} and reviewers’ notes will be deleted too.</p>
      ) : row.reviewers > 0 ? (
        <p>It will be taken off {row.reviewers} {row.reviewers === 1 ? 'reviewer’s' : 'reviewers’'} lists.</p>
      ) : null}
      {isFinal(row.status) && <p>It’s already marked {STATUS_LABELS[row.status]}.</p>}
      <p>This can’t be undone.</p>
      {error && <p className="error" role="alert">{error}</p>}
    </ConfirmDialog>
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

// A heading row between a manager's own assignments and everyone else's.
function RowGroup({ label, count, cols }: { label: string; count: number; cols: number }) {
  return (
    <tbody className="row-group">
      <tr>
        <th colSpan={cols} scope="colgroup">
          {label} <span className="muted">{count}</span>
        </th>
      </tr>
    </tbody>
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
