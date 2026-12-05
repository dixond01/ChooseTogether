// Sweep-jobs: restarts stuck conversion jobs and removes originals the
// retention setting no longer keeps. Called every 5 minutes by pg_cron
// (invoke_job_sweep() in 20261201150000_job_sweep.sql), not by browsers.
//
// POST with Authorization: Bearer <JOB_SWEEP_SECRET>
// Returns { invoked, failed, originalsDeleted } counts.
//
// Secrets: JOB_SWEEP_SECRET, the same value as the job_sweep_secret Vault
// secret, plus R2_* (see _shared/r2.ts) for removing originals.
import { adminClient, json } from '../_shared/http.ts'
import { startConversion } from '../_shared/converter.ts'
import { deleteObject, r2Configured } from '../_shared/r2.ts'

const SECRET = Deno.env.get('JOB_SWEEP_SECRET')
// Invocations (or R2 deletes) sent at once.
const BATCH = 10

function sameSecret(a: string, b: string) {
  const x = new TextEncoder().encode(a)
  const y = new TextEncoder().encode(b)
  if (x.length !== y.length) return false
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]
  return diff === 0
}

// claim_expired_originals() marks each file's original deleted first (so
// Reprocess is off), then it is removed here. If R2 refuses, the mark is
// undone and the next sweep tries again.
async function deleteExpiredOriginals(): Promise<number> {
  if (!r2Configured) return 0
  const db = adminClient()
  const { data, error } = await db.rpc('claim_expired_originals')
  if (error) {
    console.error('sweep-jobs: claim_expired_originals failed', error.message)
    return 0
  }
  const rows = (data ?? []) as { media_file_id: string; original_key: string }[]
  let deleted = 0
  for (let i = 0; i < rows.length; i += BATCH) {
    await Promise.all(rows.slice(i, i + BATCH).map(async (row) => {
      try {
        await deleteObject(row.original_key)
        deleted++
      } catch (e) {
        console.error('sweep-jobs: could not delete', row.original_key, e)
        const { error: undo } = await db.rpc('restore_original', { p_media_file_id: row.media_file_id })
        if (undo) console.error('sweep-jobs: restore_original failed', row.media_file_id, undo.message)
      }
    }))
  }
  return deleted
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Use POST' })
  if (!SECRET) {
    console.error('sweep-jobs: JOB_SWEEP_SECRET is missing')
    return json(503, { error: 'Not set up' })
  }
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!sameSecret(token, SECRET)) return json(401, { error: 'Unauthorized' })

  const { data: ids, error } = await adminClient().rpc('sweep_jobs')
  if (error) {
    console.error('sweep-jobs: sweep_jobs failed', error.message)
    return json(500, { error: error.message })
  }

  const jobIds = (ids ?? []) as string[]
  let invoked = 0
  for (let i = 0; i < jobIds.length; i += BATCH) {
    const results = await Promise.all(jobIds.slice(i, i + BATCH).map(startConversion))
    invoked += results.filter(Boolean).length
  }
  const failed = jobIds.length - invoked
  if (jobIds.length) console.log(`sweep-jobs: invoked ${invoked}, failed ${failed}`)

  const originalsDeleted = await deleteExpiredOriginals()
  if (originalsDeleted) console.log(`sweep-jobs: deleted ${originalsDeleted} originals`)
  return json(200, { invoked, failed, originalsDeleted })
})
