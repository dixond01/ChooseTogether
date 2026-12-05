import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { supabase } from '../lib/supabase'
import { formatDuration, one, STATUS_LABELS, type Status } from '../lib/review'

type Item = { id: string; title: string; status: Status; duration: number | null }
type ResultsData = { projectName: string; items: Item[]; targetSeconds: number | null }

// Pending first (it needs a manager), then the final statuses.
const GROUPS: Status[] = ['pending_decision', 'selected', 'waitlisted', 'not_selected']

async function fetchResults(projectId: string): Promise<ResultsData | { error: string }> {
  const [p, s] = await Promise.all([
    supabase.from('projects').select('name, show_enabled, target_show_seconds').eq('id', projectId).maybeSingle(),
    supabase
      .from('submissions')
      .select('id, act_title, status, media_files(duration_seconds)')
      .eq('project_id', projectId)
      .order('act_title'),
  ])
  if (p.error || !p.data || s.error) {
    return { error: p.error?.message ?? s.error?.message ?? 'Project not found, or you no longer have access.' }
  }
  return {
    projectName: p.data.name,
    targetSeconds: p.data.show_enabled ? p.data.target_show_seconds : null,
    items: s.data.map((x) => ({
      id: x.id,
      title: x.act_title,
      status: x.status,
      duration: one(x.media_files)?.duration_seconds ?? null,
    })),
  }
}

const minutes = (seconds: number) => Math.round(seconds / 60)

// The team's view of where every submission stands, with the time budget.
export default function Results() {
  const { projectId = '' } = useParams()
  const [data, setData] = useState<ResultsData | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    fetchResults(projectId).then((r) => {
      if (!live) return
      if ('error' in r) setError(r.error)
      else setData(r)
    })
    return () => {
      live = false
    }
  }, [projectId])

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
  const { projectName, items, targetSeconds } = data

  const undecided = items.filter((x) => x.status === 'submitted' || x.status === 'in_review').length
  const selectedSeconds = items
    .filter((x) => x.status === 'selected')
    .reduce((sum, x) => sum + (x.duration ?? 0), 0)

  return (
    <main className="page">
      <Link to={listUrl} className="back">← Back to List</Link>
      <h1 className="page-title review-title">{projectName} Results</h1>
      {undecided > 0 && (
        <p className="muted">{undecided} still in review.</p>
      )}

      {GROUPS.map((status) => {
        const group = items.filter((x) => x.status === status)
        if (group.length === 0 && status !== 'selected') return null
        return (
          <section key={status} className="results-section">
            <div className="results-head">
              <h2 className="subhead">{STATUS_LABELS[status]} ({group.length})</h2>
              {status === 'selected' && (
                <span className={`budget${targetSeconds && selectedSeconds > targetSeconds ? ' over' : ''}`}>
                  {minutes(selectedSeconds)}
                  {targetSeconds ? ` / ${minutes(targetSeconds)} min` : ' min'}
                </span>
              )}
            </div>
            {group.length === 0 ? (
              <p className="muted">None yet.</p>
            ) : (
              <ul className="results-list">
                {group.map((x) => (
                  <li key={x.id}>
                    <Link to={`/projects/${projectId}/review/${x.id}`}>{x.title}</Link>
                    <span className="muted">{formatDuration(x.duration)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )
      })}
    </main>
  )
}
