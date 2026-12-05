import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { supabase } from '../lib/supabase'
import { formatDuration, isFinal, one, STATUS_LABELS, type Status } from '../lib/review'
import { useAccess } from '../lib/useAccess'

type Final = 'selected' | 'waitlisted' | 'not_selected'
type Act = {
  id: string
  title: string
  status: Status
  duration: number | null
  score: number | null // average of the scores this user can see
  tags: string[]
  emails: number // participants with an email (managers only; 0 for others)
}
type Template = { status: Final; subject: string; body: string }
type ResultsData = {
  acts: Act[]
  targetSeconds: number | null
  sentAt: string | null
  templates: Template[]
}

const FINALS: Final[] = ['selected', 'waitlisted', 'not_selected']
type Tab = 'all' | Final | 'undecided'
const TABS: [Tab, string][] = [
  ['all', 'All'],
  ['selected', 'Selected'],
  ['waitlisted', 'Waitlisted'],
  ['not_selected', 'Not Selected'],
  ['undecided', 'Not Decided'],
]

const inTab = (tab: Tab, s: Status) =>
  tab === 'all' || (tab === 'undecided' ? !isFinal(s) : s === tab)

// The order acts are listed in. Alphabetical by title, then higher score
// first; swap this out when a show lineup order exists.
function orderActs(acts: Act[]) {
  return [...acts].sort(
    (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || (b.score ?? -1) - (a.score ?? -1),
  )
}

async function fetchResults(projectId: string, isManager: boolean): Promise<ResultsData | { error: string }> {
  const [p, s, t] = await Promise.all([
    supabase
      .from('projects')
      .select('show_enabled, target_show_seconds, results_sent_at')
      .eq('id', projectId)
      .maybeSingle(),
    supabase
      .from('submissions')
      .select(
        'id, act_title, status, media_files(duration_seconds), submission_tags(discarded_at, tags(name)), assignments(votes(score, discarded_at))',
      )
      .eq('project_id', projectId),
    isManager
      ? supabase.from('email_templates').select('status, subject, body').eq('project_id', projectId)
      : Promise.resolve({ data: [], error: null }),
  ])
  if (p.error || !p.data || s.error || t.error) {
    return { error: p.error?.message ?? s.error?.message ?? t.error?.message ?? 'Project not found, or you no longer have access.' }
  }

  // Participant emails are manager-only (RLS); only count them for managers.
  const emailCounts = new Map<string, number>()
  if (isManager) {
    const e = await supabase
      .from('participants')
      .select('submission_id, participant_emails(email), submissions!inner(project_id)')
      .eq('submissions.project_id', projectId)
    for (const x of e.data ?? []) {
      if (one(x.participant_emails)) emailCounts.set(x.submission_id, (emailCounts.get(x.submission_id) ?? 0) + 1)
    }
  }

  type Vote = { score: number | null; discarded_at: string | null }
  return {
    targetSeconds: p.data.show_enabled ? p.data.target_show_seconds : null,
    sentAt: p.data.results_sent_at,
    templates: (t.data ?? []) as Template[],
    acts: s.data.map((x) => {
      const scores = (x.assignments ?? [])
        .flatMap((a) => (a.votes ?? []) as Vote[])
        .filter((v) => !v.discarded_at && v.score != null)
        .map((v) => v.score!)
      const tags = [
        ...new Set((x.submission_tags ?? []).filter((st) => !st.discarded_at).map((st) => one(st.tags)?.name).filter((n): n is string => !!n)),
      ].sort()
      return {
        id: x.id,
        title: x.act_title,
        status: x.status,
        duration: one(x.media_files)?.duration_seconds ?? null,
        score: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
        tags,
        emails: emailCounts.get(x.id) ?? 0,
      }
    }),
  }
}

// The start of an email body, skipping the greeting line, on one line.
const preview = (body: string) => body.replace(/^\s*(hi|hello|dear)\b[^\n]*\n/i, '').replace(/\s+/g, ' ').trim()

const minutes = (seconds: number) => Math.round(seconds / 60)
const scoreText = (n: number | null) => (n == null ? '' : n.toFixed(1))

function downloadCsv(acts: Act[]) {
  const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  const rows = [
    ['Title', 'Status', 'Length', 'Avg Score', 'Tags'],
    ...acts.map((a) => [a.title, STATUS_LABELS[a.status], formatDuration(a.duration), scoreText(a.score), a.tags.join('; ')]),
  ]
  const blob = new Blob([rows.map((r) => r.map(cell).join(',')).join('\n')], { type: 'text/csv' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'results.csv'
  a.click()
  URL.revokeObjectURL(url)
}

// Where every act stands. The whole team sees it; managers also get the
// result email templates (collapsed, since emails are optional).
export default function Results() {
  const { projectId = '' } = useParams()
  const access = useAccess(projectId)
  const [params, setParams] = useSearchParams()
  const [data, setData] = useState<ResultsData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [emailsOpen, setEmailsOpen] = useState(false)

  const isManager = access?.isManager ?? false
  useEffect(() => {
    if (!access) return
    let live = true
    fetchResults(projectId, access.isManager).then((r) => {
      if (!live) return
      if ('error' in r) setError(r.error)
      else setData(r)
    })
    return () => {
      live = false
    }
  }, [projectId, access])

  if (error) {
    return (
      <main className="page">
        <p className="error">{error}</p>
      </main>
    )
  }
  if (!data) return <p className="loading">Loading…</p>

  const tabParam = params.get('tab') as Tab | null
  const tab: Tab = TABS.some(([t]) => t === tabParam) ? tabParam! : 'all'
  const acts = orderActs(data.acts)
  const shown = acts.filter((a) => inTab(tab, a.status))
  const count = (t: Tab) => acts.filter((a) => inTab(t, a.status)).length
  const undecided = count('undecided')
  const selectedSeconds = acts.filter((a) => a.status === 'selected').reduce((sum, a) => sum + (a.duration ?? 0), 0)
  const showEmails = isManager && emailsOpen
  const sentLabel = data.sentAt ? 'Sent' : 'Not Sent'

  return (
    <main className="page results">
      <div className="res-head">
        <div className="res-title">
          <h1 className="page-title">Current Results</h1>
          {!isManager && !data.sentAt && <span className="res-not-final">Not Final</span>}
        </div>
        <div className="res-head-side">
          <div className="res-total">
            {data.targetSeconds ? (
              <>
                <span className="res-total-num">{minutes(selectedSeconds)}</span>
                <span className="muted">/ {minutes(data.targetSeconds)} min Selected</span>
              </>
            ) : (
              <>
                <span className="res-total-num">{count('selected')}</span>
                <span className="muted">Selected</span>
              </>
            )}
          </div>
          {isManager && (
            <button type="button" className="btn secondary" onClick={() => downloadCsv(acts)}>
              Download Spreadsheet
            </button>
          )}
        </div>
      </div>

      {isManager && (
        <section className="res-emails">
          <h2>
            <button
              type="button"
              className="res-emails-toggle"
              aria-expanded={emailsOpen}
              aria-controls="result-emails"
              onClick={() => setEmailsOpen((o) => !o)}
            >
              <svg width="18" height="14" viewBox="0 0 16 12" aria-hidden="true" className="res-mail">
                <rect x="0.75" y="0.75" width="14.5" height="10.5" rx="1.5" />
                <path d="M1 1.5 L8 7 L15 1.5" />
              </svg>
              <span className="res-emails-title">Result Email Templates</span>
              {!emailsOpen && <span className="muted">{sentLabel}</span>}
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className={`res-caret${emailsOpen ? ' open' : ''}`}>
                <path d="M3 6 L8 11 L13 6" />
              </svg>
            </button>
          </h2>
          {emailsOpen && (
            <div id="result-emails" className="res-emails-body">
              <div className="res-send">
                {data.sentAt ? (
                  <span>Results Sent</span>
                ) : (
                  <>
                    {undecided > 0 && (
                      <span className="res-send-wait">
                        <span className="dot dot-gold" />
                        {undecided} {undecided === 1 ? 'Act' : 'Acts'} Not Decided
                      </span>
                    )}
                    <button type="button" className="btn" disabled title="Sending isn't available yet">
                      Send Results
                    </button>
                  </>
                )}
              </div>
              <div className="res-templates">
                {FINALS.map((st) => {
                  const tpl = data.templates.find((x) => x.status === st)
                  const people = acts.filter((a) => a.status === st).reduce((n, a) => n + a.emails, 0)
                  return (
                    <div key={st} className={`res-template${tab === st ? ' on' : ''}`}>
                      <div className="res-template-head">
                        <span className={`dot vote-dot-${st}`} />
                        <span className="res-template-name">{STATUS_LABELS[st]}</span>
                        <span className="muted">{people} {people === 1 ? 'Person' : 'People'}</span>
                      </div>
                      <span className="res-template-preview">{preview(tpl?.body ?? '')}</span>
                      <Link className="btn secondary small" to={`/projects/${projectId}/settings/emails`}>
                        Edit Template
                      </Link>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </section>
      )}

      <div role="tablist" aria-label="Status" className="res-tabs">
        {TABS.map(([t, label]) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            className="res-tab"
            onClick={() => setParams(t === 'all' ? {} : { tab: t }, { replace: true })}
          >
            <span className={`dot res-dot-${t}`} />
            {label}
            <span className="res-tab-count">{count(t)}</span>
          </button>
        ))}
      </div>

      <div className="res-table-wrap">
        <table className="res-table">
          <thead>
            <tr>
              <th>Title</th>
              <th>Status</th>
              <th>Length</th>
              <th>Avg Score</th>
              <th>Tags</th>
              {showEmails && <th>Email</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((a) => (
              <tr key={a.id}>
                <td>
                  <Link className="res-act" to={`/projects/${projectId}/${isManager ? 'decide' : 'review'}/${a.id}`}>{a.title}</Link>
                </td>
                <td><span className={`res-status status-${a.status}`}>{STATUS_LABELS[a.status]}</span></td>
                <td>{formatDuration(a.duration)}</td>
                <td>{scoreText(a.score)}</td>
                <td>
                  <span className="res-tags">
                    {a.tags.map((t) => <span key={t} className="tag small">{t}</span>)}
                  </span>
                </td>
                {showEmails && <td className="muted">{isFinal(a.status) ? sentLabel : ''}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <p className="muted res-empty">No acts here yet.</p>}
      </div>
    </main>
  )
}
