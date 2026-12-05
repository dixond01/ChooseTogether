// Delete submission: a manager removes an act for good, with its file in R2.
//
// POST { submission_id }  ->  { ok: true } or { error } with a 4xx/5xx status.
// delete_submission() runs with the caller's token, so it decides access and
// the rules (e.g. no deleting once results were emailed). The database row
// goes first: if removing a file from R2 then fails, the act is still gone
// and the file is only an orphan in the private bucket (logged here).
//
// A file still uploading or converting can land in R2 after this runs. The
// converter removes its own output when it finds the job gone (worker/).
import { getCaller, json, readJson } from '../_shared/http.ts'
import { deleteObject, r2Configured } from '../_shared/r2.ts'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

Deno.serve(async (req) => {
  const caller = await getCaller(req)
  if (caller instanceof Response) return caller

  const body = await readJson<{ submission_id?: unknown }>(req)
  const submissionId = typeof body?.submission_id === 'string' ? body.submission_id : ''
  if (!UUID_RE.test(submissionId)) return json(400, { error: 'Send a submission_id.' })

  const { data, error } = await caller.asCaller.rpc('delete_submission', { p_submission_id: submissionId })
  if (error) {
    const status = error.code === '42501' ? 403 : error.code === '55000' ? 409 : 500
    return json(status, { error: error.message })
  }

  const rows = (data ?? []) as { original_key: string | null; converted_key: string | null }[]
  const keys = [...new Set(rows.flatMap((r) => [r.original_key, r.converted_key]).filter((k): k is string => !!k))]
  if (keys.length > 0 && !r2Configured) {
    console.error('delete-submission: R2 secrets are missing; left in R2:', keys)
  } else {
    for (const key of keys) {
      try {
        await deleteObject(key)
      } catch (e) {
        console.error('delete-submission: could not delete', key, e)
      }
    }
  }
  return json(200, { ok: true })
})
