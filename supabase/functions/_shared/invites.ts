// Sign-in emails for people invited to a new project (Team step of New
// Project). The database already added them to project_members; this sends
// each a normal Supabase magic link, like the invite-member function does.
// claim_memberships() links the row to their account when they first sign in.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

// Emails everyone on the team except the owner. Returns the addresses whose
// email failed (the manager can use Resend on the Team page for those).
export async function sendTeamInvites(
  admin: SupabaseClient,
  projectId: string,
  redirectTo: string,
): Promise<{ sent: number; failed: string[] }> {
  const { data: members, error } = await admin
    .from('project_members')
    .select('email')
    .eq('project_id', projectId)
    .neq('role', 'owner')
    .is('revoked_at', null)
  if (error) {
    console.error('sendTeamInvites: could not load the team:', error.message)
    return { sent: 0, failed: [] }
  }

  let sent = 0
  const failed: string[] = []
  for (const m of members ?? []) {
    const { error: sendError } = await admin.auth.signInWithOtp({
      email: m.email,
      options: { shouldCreateUser: true, emailRedirectTo: redirectTo },
    })
    if (sendError) {
      console.error(`sendTeamInvites: ${m.email}:`, sendError.message)
      failed.push(m.email)
    } else sent++
  }
  return { sent, failed }
}
