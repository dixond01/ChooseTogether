// Reprocess: any project member asks for a file to be converted again, in
// the worker's safe mode (spec/files-and-conversion.md).
//
// POST { submission_id }  ->  { ok: true, queued } or { error } with a 4xx/5xx status.
// request_reprocess() runs with the caller's token, so it decides access and
// allows one open job per file (queued: false means one was already open).
// If the Lambda can't be invoked now, the job stays queued and the sweep
// starts it within a few minutes.
import { getCaller, json, readJson } from '../_shared/http.ts'
import { startConversion } from '../_shared/converter.ts'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

Deno.serve(async (req) => {
  const caller = await getCaller(req)
  if (caller instanceof Response) return caller

  const body = await readJson<{ submission_id?: unknown }>(req)
  const submissionId = typeof body?.submission_id === 'string' ? body.submission_id : ''
  if (!UUID_RE.test(submissionId)) return json(400, { error: 'Send a submission_id.' })

  const { data: jobId, error } = await caller.asCaller.rpc('request_reprocess', { p_submission_id: submissionId })
  if (error) {
    const status = error.code === '42501' ? 403
      : error.code === 'P0002' ? 404
      : error.code === '55000' || error.code === '22023' ? 409
      : 500
    return json(status, { error: error.message })
  }

  if (jobId) await startConversion(jobId as string)
  return json(200, { ok: true, queued: !!jobId })
})
