// Send Results Edge Function: a manager emails every participant the result
// for their act, using the project's template for its final status.
//
// POST { projectId }                       results to everyone not yet emailed
// POST { projectId, followUp: true, submissionId? }
//                                          follow-ups: the new result to everyone
//                                          whose last email named a different
//                                          status (one act, or all flagged acts)
// Returns { sent, failed, remaining, quotaReached, error? }:
//   sent       emails the service accepted in this run
//   failed     emails it refused in this run (logged with the reason)
//   remaining  recipients still without a sent email (e.g. the daily limit
//              was reached); running again sends only to them
//   quotaReached the email service's daily/monthly limit stopped the run
//
// Rules (spec/results-and-email.md):
//   - Only when a manager clicks Send, and only once every act is decided
//     (begin_results_send checks both, as the caller).
//   - One email per distinct address per act, named for everyone on the act
//     who uses that address. Someone in two acts gets two emails.
//   - Every attempt is a row in email_log.
//   - A follow-up uses the template for the act's new status, with "Update:"
//     on the subject and a line saying it replaces the earlier email.
import { adminClient, getCaller, json, readJson } from '../_shared/http.ts'
import { BATCH_SIZE, escapeHtml, layout, sendEmailBatch } from '../_shared/email.ts'

type Final = 'selected' | 'waitlisted' | 'not_selected'
type Recipient = {
  submissionId: string
  status: Final
  email: string
  names: string[]
  actTitle: string
}

// "Ann", "Ann and Ben", "Ann, Ben and Cal"
function joinNames(names: string[]) {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

// Puts the follow-up line after the greeting ("Hi Ann,"), or first if the
// email has no greeting paragraph.
function addUpdateLine(text: string, line: string) {
  const [first, ...rest] = text.split(/\n{2,}/)
  if (rest.length > 0 && /^\s*(hi|hello|dear)\b/i.test(first) && first.length < 120) {
    return [first, line, ...rest].join('\n\n')
  }
  return `${line}\n\n${text}`
}

function fill(template: string, values: Record<string, string>) {
  return template.replace(/\{(\w+)\}/g, (whole, key) => values[key] ?? whole)
}

// Plain text to simple HTML: blank lines are paragraphs, single newlines are breaks.
function toHtml(text: string) {
  return text
    .split(/\n{2,}/)
    .map((p) => `<p style="margin: 0 0 14px; line-height: 1.5;">${escapeHtml(p).replaceAll('\n', '<br>')}</p>`)
    .join('\n')
}

async function sha256(s: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

Deno.serve(async (req) => {
  const caller = await getCaller(req)
  if (caller instanceof Response) return caller
  const { asCaller } = caller
  const admin = adminClient()

  const body = await readJson<{ projectId?: unknown; followUp?: unknown; submissionId?: unknown }>(req)
  const projectId = typeof body?.projectId === 'string' ? body.projectId : ''
  if (!projectId) return json(400, { error: 'Missing project.' })
  const followUp = body?.followUp === true
  const onlyAct = typeof body?.submissionId === 'string' ? body.submissionId : null
  const kind = followUp ? 'follow_up' : 'results'

  // --- Permission, readiness and the send lock (as the caller) -------------
  const { data: senderId, error: beginError } = await asCaller.rpc(
    followUp ? 'begin_follow_up_send' : 'begin_results_send',
    { p_project_id: projectId },
  )
  if (beginError) {
    const status = beginError.code === '42501' ? 403 : 409
    return json(status, { error: beginError.message })
  }

  let sent = 0
  let failed = 0
  let remaining = 0
  let stopError: string | undefined
  let quotaReached = false
  try {
    // --- Gather the project, templates and recipients ------------------------
    const [proj, owner, tpls, subs, log] = await Promise.all([
      admin.from('projects').select('name').eq('id', projectId).single(),
      admin.from('project_members').select('email').eq('project_id', projectId).eq('role', 'owner').single(),
      admin.from('email_templates').select('status, subject, body').eq('project_id', projectId),
      admin
        .from('submissions')
        .select('id, act_title, status, participants(name, position, participant_emails(email))')
        .eq('project_id', projectId)
        .order('submitted_at'),
      admin
        .from('email_log')
        .select('submission_id, recipient_email, submissions!inner(project_id)')
        .eq('submissions.project_id', projectId)
        .eq('kind', 'results')
        .eq('delivery_status', 'sent'),
    ])
    // Follow-ups: who needs one (as the caller, so is_manager() applies).
    const needed = followUp
      ? await asCaller.rpc('follow_ups_needed', { p_project_id: projectId })
      : { data: [], error: null }
    const firstError = proj.error ?? owner.error ?? tpls.error ?? subs.error ?? log.error ?? needed.error
    if (firstError) throw new Error(firstError.message)
    // "act|email" -> the status their last email named.
    const needsFollowUp = new Map<string, string>(
      (needed.data ?? [])
        .filter((n: { submission_id: string }) => !onlyAct || n.submission_id === onlyAct)
        .map((n: { submission_id: string; recipient_email: string; status_sent: string }) =>
          [`${n.submission_id}|${n.recipient_email}`, n.status_sent] as [string, string]),
    )

    const projectName = proj.data.name
    const organizerEmail = owner.data.email as string
    const templates = new Map(tpls.data.map((t) => [t.status as Final, t]))
    const alreadySent = new Set(log.data.map((l) => `${l.submission_id}|${String(l.recipient_email).toLowerCase()}`))

    const recipients: Recipient[] = []
    for (const s of subs.data) {
      // begin_results_send checked this; a status changed since is skipped.
      if (!['selected', 'waitlisted', 'not_selected'].includes(s.status)) continue
      const byEmail = new Map<string, string[]>()
      const people = [...(s.participants ?? [])].sort((a, b) => a.position - b.position)
      for (const p of people) {
        const pe = Array.isArray(p.participant_emails) ? p.participant_emails[0] : p.participant_emails
        const email = pe?.email ? String(pe.email).trim().toLowerCase() : ''
        if (!email) continue
        byEmail.set(email, [...(byEmail.get(email) ?? []), p.name])
      }
      for (const [email, names] of byEmail) {
        if (followUp ? !needsFollowUp.has(`${s.id}|${email}`) : alreadySent.has(`${s.id}|${email}`)) continue
        recipients.push({ submissionId: s.id, status: s.status as Final, email, names, actTitle: s.act_title })
      }
    }
    remaining = recipients.length

    // --- Send in batches, logging each one before the next --------------------
    // The date is in the key so a batch refused for the daily limit can go
    // through tomorrow, while a retry the same day can't send twice.
    const day = new Date().toISOString().slice(0, 10)
    for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
      const chunk = recipients.slice(i, i + BATCH_SIZE)
      const emails = chunk.map((r) => {
        const t = templates.get(r.status)!
        const values = {
          participant_name: joinNames(r.names),
          act_title: r.actTitle,
          project_name: projectName,
          organizer_email: organizerEmail,
        }
        const subject = (followUp ? 'Update: ' : '') + fill(t.subject, values)
        const body = followUp
          ? addUpdateLine(t.body, 'This replaces our earlier email about "{act_title}".')
          : t.body
        const text = fill(body, values)
        return { to: [r.email], subject, text, html: layout(toHtml(text)), replyTo: organizerEmail }
      })
      // A follow-up's key includes the change, so a later change the same
      // day can still be sent.
      const change = (r: Recipient) => (followUp ? `|${needsFollowUp.get(`${r.submissionId}|${r.email}`)}>${r.status}` : '')
      const key = `${kind}-${projectId}-${day}-${await sha256(chunk.map((r) => `${r.submissionId}|${r.email}${change(r)}`).join(','))}`
      const result = await sendEmailBatch(emails, key)

      const rows = chunk.map((r, j) => ({
        submission_id: r.submissionId,
        kind,
        recipient_email: r.email,
        status_sent: r.status,
        subject: emails[j].subject,
        body: emails[j].text,
        sent_by: senderId,
        provider_message_id: result.ids?.[j] ?? null,
        delivery_status: result.error ? 'failed' : 'sent',
        error: result.error ?? null,
      }))
      const { error: logError } = await admin.from('email_log').insert(rows)
      if (logError) throw new Error(`Emails went out but could not be logged: ${logError.message}`)

      if (result.error) {
        failed += chunk.length
        stopError = result.error
        // Every later batch would fail the same way; leave them for next time.
        if (result.quotaReached) {
          quotaReached = true
          break
        }
      } else {
        sent += chunk.length
        remaining -= chunk.length
      }
    }
  } catch (e) {
    stopError = e instanceof Error ? e.message : String(e)
  } finally {
    await admin.rpc('end_results_send', { p_project_id: projectId, p_any_sent: !followUp && sent > 0 })
  }

  return json(stopError && sent === 0 ? 502 : 200, { sent, failed, remaining, quotaReached, error: stopError })
})
