import type { Enums } from './database.types'
import { supabase } from './supabase'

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
export const VOTE_CHOICES = Object.keys(VOTE_LABELS) as VoteChoice[]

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

// The reviewer's queue: assigned submissions they haven't voted on and that
// don't have a final status yet, oldest submission first. Files that are
// still processing go last so the reviewer can start with playable ones.
export async function loadQueue(memberId: string): Promise<string[]> {
  const { data } = await supabase
    .from('assignments')
    .select('submission_id, votes(id), submissions!inner(status, submitted_at, media_files(processing_status))')
    .eq('member_id', memberId)
  type Sub = { status: Status; submitted_at: string; media_files: { processing_status: string } | null }
  return (data ?? [])
    .map((a) => ({ id: a.submission_id, voted: one(a.votes) !== null, sub: one(a.submissions as unknown as Sub)! }))
    .filter((a) => !a.voted && !isFinal(a.sub.status))
    .sort((a, b) => {
      const pa = one(a.sub.media_files)?.processing_status === 'pending' ? 1 : 0
      const pb = one(b.sub.media_files)?.processing_status === 'pending' ? 1 : 0
      return pa - pb || a.sub.submitted_at.localeCompare(b.sub.submitted_at)
    })
    .map((a) => a.id)
}
