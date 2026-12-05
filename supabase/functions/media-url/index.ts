// Media URL: a short-lived link for a team member to play or open a
// submission's converted file. The bucket is private, so this is the only way
// the review pages get at a file.
//
// POST { submission_id }  ->  { url } or { error } with a 4xx/5xx status.
// Access is decided by RLS: the media_files row is read with the caller's
// token, so only members of the submission's project get a link.
import { getCaller, json, readJson } from '../_shared/http.ts'
import { r2Configured, signedGetUrl } from '../_shared/r2.ts'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

Deno.serve(async (req) => {
  const caller = await getCaller(req)
  if (caller instanceof Response) return caller

  const body = await readJson<{ submission_id?: unknown }>(req)
  const submissionId = typeof body?.submission_id === 'string' ? body.submission_id : ''
  if (!UUID_RE.test(submissionId)) return json(400, { error: 'Send a submission_id.' })
  if (!r2Configured) {
    console.error('media-url: R2 secrets are missing')
    return json(503, { error: 'Files can’t be played right now. Please try again later.' })
  }

  const { data: file, error } = await caller.asCaller
    .from('media_files')
    .select('converted_key, processing_status')
    .eq('submission_id', submissionId)
    .maybeSingle()
  if (error) return json(500, { error: error.message })
  if (!file) return json(404, { error: 'This submission has no file, or you don’t have access to it.' })
  if (!file.converted_key) return json(409, { error: 'This file is still processing.' })

  return json(200, { url: await signedGetUrl(file.converted_key) })
})
