import type { Enums } from './database.types'
import { supabase } from './supabase'
import type { LogRow } from '../components/History'

export type Status = Enums<'submission_status'>
export type VoteChoice = Enums<'vote_choice'>

// Codes are stored; labels live only in the UI.
export const STATUS_LABELS: Record<Status, string> = {
  submitted: 'Submitted',
  in_review: 'In Review',
  pending_decision: 'Pending Decision',
  selected: 'Selected',
  waitlisted: 'Waitlisted',
  not_selected: 'Not Selected',
}
export const STATUSES = Object.keys(STATUS_LABELS) as Status[]

export const VOTE_LABELS: Record<VoteChoice, string> = {
  selected: 'Selected',
  waitlisted: 'Waitlisted',
  not_selected: 'Not Selected',
  maybe: 'Maybe',
}
// Most to least positive, as the vote cards list them.
export const VOTE_CHOICES: VoteChoice[] = ['selected', 'waitlisted', 'maybe', 'not_selected']

export const isFinal = (s: Status) => s === 'selected' || s === 'waitlisted' || s === 'not_selected'

// 192 -> "3:12"
export function formatDuration(seconds: number | null | undefined) {
  if (seconds == null) return ''
  const m = Math.floor(seconds / 60)
  const s = Math.round(seconds % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

// Supabase returns a to-one embed as an object, but its types sometimes say
// array. This accepts either.
export function one<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null
  return v ?? null
}

// The signed-in user's place in a project. RLS is what actually enforces
// access; this only decides what to show.
export type Access = {
  role: Enums<'member_role'> | null
  memberId: string | null
  isManager: boolean
}

export async function loadAccess(projectId: string): Promise<Access> {
  const [role, member] = await Promise.all([
    supabase.rpc('my_role', { p_project_id: projectId }),
    supabase.rpc('my_member_id', { p_project_id: projectId }),
  ])
  const r = role.data ?? null
  return { role: r, memberId: member.data ?? null, isManager: r === 'owner' || r === 'co_manager' }
}

// All of a reviewer's assignments in review order: oldest submission first,
// with files that are still processing last so the reviewer can start with
// playable ones. Previous/Next step through this list.
export type MyAssignment = { id: string; open: boolean }

export async function loadMyAssignments(memberId: string): Promise<MyAssignment[]> {
  const { data } = await supabase
    .from('assignments')
    .select('submission_id, votes(id), submissions!inner(status, submitted_at, media_files(processing_status))')
    .eq('member_id', memberId)
  type Sub = { status: Status; submitted_at: string; media_files: { processing_status: string } | null }
  return (data ?? [])
    .map((a) => ({ id: a.submission_id, voted: one(a.votes) !== null, sub: one(a.submissions as unknown as Sub)! }))
    .sort((a, b) => {
      const pa = one(a.sub.media_files)?.processing_status === 'pending' ? 1 : 0
      const pb = one(b.sub.media_files)?.processing_status === 'pending' ? 1 : 0
      return pa - pb || a.sub.submitted_at.localeCompare(b.sub.submitted_at)
    })
    // open: still needs this reviewer's vote (not voted, no final status yet).
    .map((a) => ({ id: a.id, open: !a.voted && !isFinal(a.sub.status) }))
}

// The reviewer's queue: the assignments that still need their vote.
export async function loadQueue(memberId: string): Promise<string[]> {
  return (await loadMyAssignments(memberId)).filter((a) => a.open).map((a) => a.id)
}

// Reviewer changes on a submission (swaps, additions, people leaving the
// rotation) as History rows. RLS returns them only to managers, so
// reviewers get an empty list.
export async function loadReviewerChanges(submissionId: string): Promise<LogRow[]> {
  const { data } = await supabase
    .from('reviewer_changes')
    .select(`id, kind, reason, vote_choice, vote_score, vote_notes, vote_restored, created_at,
             old:project_members!reviewer_changes_old_member_id_fkey(email),
             new:project_members!reviewer_changes_new_member_id_fkey(email),
             by:project_members!reviewer_changes_changed_by_fkey(email)`)
    .eq('submission_id', submissionId)
  return (data ?? []).map((x) => {
    const oldEmail = one(x.old)?.email ?? 'a reviewer'
    const newEmail = one(x.new)?.email ?? 'a reviewer'
    const parts = [
      x.kind === 'swap' ? `Swapped ${oldEmail} for ${newEmail}`
        : x.kind === 'add' ? `Added ${newEmail}`
        : x.new ? `${oldEmail} stopped reviewing; ${newEmail} took over`
        // Set by review groups (sync_review_groups) when an act changes groups.
        : x.reason === "Not in this act's review groups" ? `${oldEmail} was taken off`
        : `${oldEmail} stopped reviewing; no one was free to take over`,
    ]
    if (x.vote_choice) {
      const score = x.vote_score != null ? `, ${x.vote_score}/5` : ''
      parts.push(`their ${VOTE_LABELS[x.vote_choice]} vote${score} was removed`)
    }
    if (x.vote_restored) parts.push(`${newEmail}'s earlier vote was restored`)
    return {
      id: x.id,
      label: parts.join('; '),
      who: one(x.by)?.email ?? null,
      reason: x.reason,
      extra: x.vote_notes ? `Removed notes: ${x.vote_notes}` : null,
      at: x.created_at,
    }
  })
}
