import { Fragment, useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { supabase } from '../lib/supabase'
import { callFunction } from '../lib/functions'
import { formatShortDate } from '../lib/format'
import { formatDuration, isFinal, one, STATUS_LABELS, type Status } from '../lib/review'
import { useAccess } from '../lib/useAccess'
import ConfirmDialog from '../components/ConfirmDialog'
import TagFilter from '../components/TagFilter'
import { EMPTY_TAG_FILTER, matchesTags, type TagFilterState } from '../lib/tagFilter'

type Final = 'selected' | 'waitlisted' | 'not_selected'
type Act = {
  id: string
  title: string
  status: Status
  duration: number | null
  score: number | null // average of the scores this user can see
  tags: string[]
  tagIds: string[]
  categoryIds: string[]
  // Result emails (managers only; zeros for others): distinct participant
  // emails, how many have a sent email, how many only failed.
  mail: { recipients: number; sent: number; failed: number }
  // People whose last email named a different status (managers only).
  followUps: number
}
type Template = { status: Final; subject: string; body: string }
type ResultsData = {
  acts: Act[]
  targetSeconds: number | null
  sentAt: string | null
  templates: Template[]
  // Set when who-was-emailed couldn't be loaded; sending waits for it.
  mailError: string | null
  tagPool: { id: string; name: string }[]
  projectCategoryIds: string[]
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
  const [p, s, t, pool, cats] = await Promise.all([
    supabase
      .from('projects')
      .select('project_type, target_show_seconds, results_sent_at')
      .eq('id', projectId)
      .maybeSingle(),
    supabase
      .from('submissions')
      .select(
        'id, act_title, status, media_files(duration_seconds), submission_tags(tag_id, category, discarded_at, tags(name)), assignments(votes(score, discarded_at))',
      )
      .eq('project_id', projectId),
    isManager
      ? supabase.from('email_templates').select('status, subject, body').eq('project_id', projectId)
      : Promise.resolve({ data: [], error: null }),
    supabase.from('tags').select('id, name').eq('project_id', projectId).order('name'),
    supabase.rpc('category_tag_ids', { p_project_id: projectId }),
  ])
  if (p.error || !p.data || s.error || t.error) {
    return { error: p.error?.message ?? s.error?.message ?? t.error?.message ?? 'Project not found, or you no longer have access.' }
  }

  // Who has been emailed is manager-only; only ask for managers.
  const mail = new Map<string, Act['mail']>()
  const followUps = new Map<string, number>()
  let mailError: string | null = null
  if (isManager) {
    const [e, f] = await Promise.all([
      supabase.rpc('results_email_status', { p_project_id: projectId }),
      supabase.rpc('follow_ups_needed', { p_project_id: projectId }),
    ])
    mailError = e.error?.message ?? f.error?.message ?? null
    for (const x of e.data ?? []) mail.set(x.submission_id, { recipients: x.recipients, sent: x.sent, failed: x.failed })
    for (const x of f.data ?? []) followUps.set(x.submission_id, (followUps.get(x.submission_id) ?? 0) + 1)
  }

  type Vote = { score: number | null; discarded_at: string | null }
  return {
    targetSeconds: p.data.project_type === 'show' ? p.data.target_show_seconds : null,
    sentAt: p.data.results_sent_at,
    templates: (t.data ?? []) as Template[],
    mailError,
    tagPool: pool.data ?? [],
    projectCategoryIds: (cats.data ?? []) as unknown as string[],
    acts: s.data.map((x) => {
      const scores = (x.assignments ?? [])
        .flatMap((a) => (a.votes ?? []) as Vote[])
        .filter((v) => !v.discarded_at && v.score != null)
        .map((v) => v.score!)
      const tags = [
        ...new Set((x.submission_tags ?? []).filter((st) => !st.discarded_at).map((st) => one(st.tags)?.name).filter((n): n is string => !!n)),
      ].sort()
      const live = (x.submission_tags ?? []).filter((st) => !st.discarded_at)
      return {
        id: x.id,
        title: x.act_title,
        status: x.status,
        duration: one(x.media_files)?.duration_seconds ?? null,
        score: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
        tags,
        tagIds: [...new Set(live.map((st) => st.tag_id))],
        categoryIds: live.filter((st) => st.category).map((st) => st.tag_id),
        mail: mail.get(x.id) ?? { recipients: 0, sent: 0, failed: 0 },
        followUps: followUps.get(x.id) ?? 0,
      }
    }),
  }
}

// The start of an email body, skipping the greeting line, on one line.
const preview = (body: string) => body.replace(/^\s*(hi|hello|dear)\b[^\n]*\n/i, '').replace(/\s+/g, ' ').trim()

const minutes = (seconds: number) => Math.round(seconds / 60)
const people = (n: number) => `${n} ${n === 1 ? 'Person' : 'People'}`

// The Email column for one act.
function mailLabel(a: Act) {
  const m = a.mail
  if (a.followUps > 0 && isFinal(a.status)) return 'Follow-Up Needed'
  if (m.recipients > 0 && m.sent === m.recipients) return 'Sent'
  if (m.sent > 0) return `${m.sent} of ${m.recipients} Sent`
  if (m.failed > 0) return 'Failed'
  return 'Not Sent'
}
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
  const [confirmSend, setConfirmSend] = useState(false)
  const [confirmFollowUps, setConfirmFollowUps] = useState(false)
  const [sending, setSending] = useState(false)
  const [sendResult, setSendResult] = useState<{ ok: boolean; text: string } | null>(null)
  // Bumped to reload after sending.
  const [version, setVersion] = useState(0)
  const [tagFilter, setTagFilter] = useState<TagFilterState>(EMPTY_TAG_FILTER)

  async function send(followUp: boolean) {
    setConfirmSend(false)
    setConfirmFollowUps(false)
    setSending(true)
    setSendResult(null)
    const r = await callFunction<{ sent?: number; failed?: number; remaining?: number; quotaReached?: boolean }>(
      'send-results', followUp ? { projectId, followUp: true } : { projectId })
    setSending(false)
    const emails = (n: number) => `${n} ${n === 1 ? 'email' : 'emails'}`
    const sent = r.sent ?? 0
    const failed = r.failed ?? 0
    const parts = sent > 0 ? [`${emails(sent)} sent.`] : []
    // The limit message is written for people; other send errors are
    // technical, so point to the Email Log, which keeps each one.
    if (r.quotaReached) parts.push(r.error ?? '')
    else if (failed > 0) parts.push(`${emails(failed)} couldn't be sent. The Email Log has the details.`)
    else if (r.error) parts.push(r.error)
    setSendResult({ ok: !r.error, text: parts.join(' ') })
    setVersion((v) => v + 1)
  }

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
  }, [projectId, access, version])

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
  // The tag filter narrows the list and tab counts only; sending still covers every act.
  const filtered = acts.filter((a) => matchesTags(tagFilter, a.tagIds, a.categoryIds))
  const shown = filtered.filter((a) => inTab(tab, a.status))
  const count = (t: Tab) => acts.filter((a) => inTab(t, a.status)).length
  const undecided = count('undecided')
  const selectedSeconds = acts.filter((a) => a.status === 'selected').reduce((sum, a) => sum + (a.duration ?? 0), 0)
  const showEmails = isManager && emailsOpen
  const totals = data.acts.reduce(
    (t, a) => ({ recipients: t.recipients + a.mail.recipients, sent: t.sent + a.mail.sent, failed: t.failed + a.mail.failed }),
    { recipients: 0, sent: 0, failed: 0 },
  )
  const remaining = totals.recipients - totals.sent
  const allSent = !data.mailError && totals.recipients > 0 && remaining === 0
  const sentLabel = allSent ? 'Sent' : totals.sent > 0 ? `${totals.sent} of ${totals.recipients} Sent` : 'Not Sent'
  // Decided acts whose result changed after it was emailed.
  const changedActs = data.acts.filter((a) => a.followUps > 0 && isFinal(a.status))
  const followUpPeople = changedActs.reduce((n, a) => n + a.followUps, 0)
  const followUpsByStatus = FINALS.map((st) => [
    st,
    changedActs.filter((a) => a.status === st).reduce((n, a) => n + a.followUps, 0),
  ] as const).filter(([, n]) => n > 0)
  // Still to send, per final status (for the confirmation).
  const toSend = FINALS.map((st) => [
    st,
    data.acts.filter((a) => a.status === st).reduce((n, a) => n + a.mail.recipients - a.mail.sent, 0),
  ] as const).filter(([, n]) => n > 0)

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

      <TimeByTag acts={data.acts} tagPool={data.tagPool} categoryIds={data.projectCategoryIds} />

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
              {!emailsOpen && (changedActs.length > 0 ? (
                <span className="res-send-wait">
                  <span className="dot dot-gold" />
                  {changedActs.length} {changedActs.length === 1 ? 'Follow-Up' : 'Follow-Ups'} Needed
                </span>
              ) : (
                <span className="muted">{sentLabel}</span>
              ))}
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className={`res-caret${emailsOpen ? ' open' : ''}`}>
                <path d="M3 6 L8 11 L13 6" />
              </svg>
            </button>
          </h2>
          {emailsOpen && (
            <div id="result-emails" className="res-emails-body">
              <div className="res-send">
                {sendResult && <span className={sendResult.ok ? 'status-msg' : 'error'}>{sendResult.text}</span>}
                {allSent ? (
                  <span>Results Sent{data.sentAt && ` · ${formatShortDate(data.sentAt)}`}</span>
                ) : (
                  <>
                    {data.mailError ? (
                      <span className="error">Couldn't check who has been emailed. Reload the page to try again.</span>
                    ) : undecided > 0 ? (
                      <span className="res-send-wait">
                        <span className="dot dot-gold" />
                        {undecided} {undecided === 1 ? 'Act' : 'Acts'} Not Decided
                      </span>
                    ) : totals.sent > 0 && (
                      <span className="muted">
                        {totals.sent} of {totals.recipients} Sent
                        {totals.failed > 0 && <span className="error"> · {totals.failed} Failed</span>}
                      </span>
                    )}
                    <button
                      type="button"
                      className="btn"
                      disabled={!!data.mailError || undecided > 0 || remaining === 0 || sending}
                      onClick={() => setConfirmSend(true)}
                    >
                      {sending ? 'Sending…' : totals.sent > 0 ? `Send Remaining (${remaining})` : 'Send Results'}
                    </button>
                  </>
                )}
              </div>
              {changedActs.length > 0 && (
                <div className="res-send">
                  <span className="res-send-wait">
                    <span className="dot dot-gold" />
                    {changedActs.length} {changedActs.length === 1 ? 'Act' : 'Acts'} Changed Since Emailed
                  </span>
                  <button
                    type="button"
                    className={allSent ? 'btn' : 'btn secondary'}
                    disabled={sending}
                    onClick={() => setConfirmFollowUps(true)}
                  >
                    {sending ? 'Sending…' : `Send Follow-Ups (${followUpPeople})`}
                  </button>
                </div>
              )}
              <div className="res-templates">
                {FINALS.map((st) => {
                  const tpl = data.templates.find((x) => x.status === st)
                  const count = acts.filter((a) => a.status === st).reduce((n, a) => n + a.mail.recipients, 0)
                  return (
                    <div key={st} className={`res-template${tab === st ? ' on' : ''}`}>
                      <div className="res-template-head">
                        <span className={`dot vote-dot-${st}`} />
                        <span className="res-template-name">{STATUS_LABELS[st]}</span>
                        <span className="muted">{people(count)}</span>
                      </div>
                      <span className="res-template-preview">{preview(tpl?.body ?? '')}</span>
                      <Link className="btn secondary small" to={`/projects/${projectId}/settings/emails`}>
                        Edit Template
                      </Link>
                    </div>
                  )
                })}
              </div>
              <EmailLog projectId={projectId} version={version} />
            </div>
          )}
        </section>
      )}

      <ConfirmDialog
        open={confirmSend}
        title={`Email ${people(remaining)}?`}
        onClose={() => setConfirmSend(false)}
        actions={[
          { label: 'Send Emails', kind: 'primary', onClick: () => send(false) },
          { label: 'Cancel', kind: 'text', onClick: () => setConfirmSend(false) },
        ]}
      >
        <dl className="change-list">
          {toSend.map(([st, n]) => (
            <Fragment key={st}>
              <dt>{STATUS_LABELS[st]}</dt>
              <dd>{people(n)}</dd>
            </Fragment>
          ))}
        </dl>
        <p className="warn">Emails can't be taken back once sent.</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmFollowUps}
        title={`Email ${people(followUpPeople)}?`}
        onClose={() => setConfirmFollowUps(false)}
        actions={[
          { label: 'Send Follow-Ups', kind: 'primary', onClick: () => send(true) },
          { label: 'Cancel', kind: 'text', onClick: () => setConfirmFollowUps(false) },
        ]}
      >
        <dl className="change-list">
          {followUpsByStatus.map(([st, n]) => (
            <Fragment key={st}>
              <dt>Now {STATUS_LABELS[st]}</dt>
              <dd>{people(n)}</dd>
            </Fragment>
          ))}
        </dl>
        <p className="warn">Emails can't be taken back once sent.</p>
      </ConfirmDialog>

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
            <span className="res-tab-count">{filtered.filter((a) => inTab(t, a.status)).length}</span>
          </button>
        ))}
      </div>

      {data.tagPool.length > 0 && (
        <div className="res-filter">
          <TagFilter
            tags={data.tagPool}
            categoryIds={data.projectCategoryIds}
            value={tagFilter}
            onChange={setTagFilter}
            showNoCategory={isManager && data.projectCategoryIds.length > 0}
          />
        </div>
      )}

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
                {showEmails && (
                  <td className={a.mail.failed > 0 && a.mail.sent < a.mail.recipients ? 'error' : 'muted'}>
                    {isFinal(a.status) || a.mail.sent > 0 ? mailLabel(a) : ''}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <p className="muted res-empty">No acts here yet.</p>}
      </div>
    </main>
  )
}

// How much of the selected time each tag takes. An act with several tags
// counts under each, so the rows can add up to more than the total. Acts
// without a length yet (still converting, or not video/audio) are counted
// separately.
function TimeByTag({ acts, tagPool, categoryIds }: {
  acts: Act[]
  tagPool: { id: string; name: string }[]
  categoryIds: string[]
}) {
  const selected = acts.filter((a) => a.status === 'selected')
  const total = selected.reduce((sum, a) => sum + (a.duration ?? 0), 0)
  if (selected.length === 0 || total === 0) return null
  const noLength = selected.filter((a) => a.duration == null).length
  const rows = tagPool
    .map((t) => {
      const withTag = selected.filter((a) => a.tagIds.includes(t.id))
      return {
        ...t,
        category: categoryIds.includes(t.id),
        acts: withTag.length,
        seconds: withTag.reduce((sum, a) => sum + (a.duration ?? 0), 0),
      }
    })
    .filter((r) => r.acts > 0)
    .sort((a, b) => Number(b.category) - Number(a.category) || b.seconds - a.seconds || a.name.localeCompare(b.name))
  const untagged = selected.filter((a) => a.categoryIds.length === 0)
  const untaggedSeconds = untagged.reduce((sum, a) => sum + (a.duration ?? 0), 0)
  const pct = (sec: number) => Math.round((sec / total) * 100)

  return (
    <section className="time-by-tag">
      <h2 className="ov-h2">Selected Time by Tag</h2>
      <ul>
        {rows.map((r) => (
          <li key={r.id}>
            <span className={`tag small${r.category ? ' category' : ''}`}>{r.name}</span>
            <div className="meter"><div style={{ width: `${pct(r.seconds)}%` }} /></div>
            <span className="tbt-num">{minutes(r.seconds)} min</span>
            <span className="muted">{pct(r.seconds)}% · {r.acts} {r.acts === 1 ? 'Act' : 'Acts'}</span>
          </li>
        ))}
        {categoryIds.length > 0 && untagged.length > 0 && (
          <li>
            <span className="muted">No Category</span>
            <div className="meter"><div style={{ width: `${pct(untaggedSeconds)}%` }} /></div>
            <span className="tbt-num">{minutes(untaggedSeconds)} min</span>
            <span className="muted">{pct(untaggedSeconds)}% · {untagged.length} {untagged.length === 1 ? 'Act' : 'Acts'}</span>
          </li>
        )}
      </ul>
      {noLength > 0 && (
        <p className="muted">{noLength} selected {noLength === 1 ? 'act has' : 'acts have'} no length yet and {noLength === 1 ? 'isn’t' : 'aren’t'} counted.</p>
      )}
    </section>
  )
}

type LogEntry = {
  id: string
  at: string
  to: string
  act: string
  status: Final
  followUp: boolean
  ok: boolean
  error: string | null
  by: string | null
}

// Every result email attempted, newest first. Collapsed; loads when opened.
function EmailLog({ projectId, version }: { projectId: string; version: number }) {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<LogEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let live = true
    supabase
      .from('email_log')
      .select(`id, sent_at, kind, recipient_email, status_sent, delivery_status, error,
               submissions!inner(project_id, act_title),
               sender:project_members!email_log_sent_by_fkey(email)`)
      .eq('submissions.project_id', projectId)
      .order('sent_at', { ascending: false })
      .then(({ data, error }) => {
        if (!live) return
        if (error) setError(error.message)
        setRows((data ?? []).map((x) => ({
          id: x.id,
          at: x.sent_at,
          to: x.recipient_email,
          act: one(x.submissions)?.act_title ?? '',
          status: x.status_sent as Final,
          followUp: x.kind === 'follow_up',
          ok: x.delivery_status === 'sent',
          error: x.error,
          by: one(x.sender)?.email ?? null,
        })))
      })
    return () => {
      live = false
    }
  }, [open, projectId, version])

  return (
    <div className="email-log">
      <button type="button" className="history-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Email Log
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className={`res-caret${open ? ' open' : ''}`}>
          <path d="M3 6 L8 11 L13 6" />
        </svg>
      </button>
      {open && (
        error ? <p className="error">{error}</p>
        : rows === null ? <p className="muted">Loading…</p>
        : rows.length === 0 ? <p className="muted">No emails sent yet.</p>
        : (
          <div className="res-table-wrap">
            <table className="res-table">
              <thead>
                <tr>
                  <th>Sent</th>
                  <th>To</th>
                  <th>Act</th>
                  <th>Result</th>
                  <th>Outcome</th>
                  <th>By</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{formatShortDate(r.at)}</td>
                    <td>{r.to}</td>
                    <td>{r.act}</td>
                    <td>{STATUS_LABELS[r.status]}{r.followUp && <span className="muted"> · Follow-Up</span>}</td>
                    <td className={r.ok ? '' : 'error'}>
                      {r.ok ? 'Sent' : 'Failed'}
                      {r.error && <span className="email-log-error">{r.error}</span>}
                    </td>
                    <td className="muted">{r.by ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  )
}
