// Delete project: the owner removes a project for good, with its files in R2.
//
// POST { project_id }  ->  { ok: true } or { error } with a 4xx/5xx status.
// delete_project() runs with the caller's token, so it decides access. The
// database rows go first: if removing a file from R2 then fails, the project
// is still gone and the file is only an orphan in the private bucket (logged
// here).
import { getCaller, json, readJson } from '../_shared/http.ts'
import { deleteObject, r2Configured } from '../_shared/r2.ts'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

Deno.serve(async (req) => {
  const caller = await getCaller(req)
  if (caller instanceof Response) return caller

  const body = await readJson<{ project_id?: unknown }>(req)
  const projectId = typeof body?.project_id === 'string' ? body.project_id : ''
  if (!UUID_RE.test(projectId)) return json(400, { error: 'Send a project_id.' })

  const { data, error } = await caller.asCaller.rpc('delete_project', { p_project_id: projectId })
  if (error) {
    const status = error.code === '42501' ? 403 : error.code === '55000' ? 409 : 500
    return json(status, { error: error.message })
  }

  const rows = (data ?? []) as { original_key: string | null; converted_key: string | null }[]
  const keys = [...new Set(rows.flatMap((r) => [r.original_key, r.converted_key]).filter((k): k is string => !!k))]
  if (keys.length > 0 && !r2Configured) {
    console.error('delete-project: R2 secrets are missing; left in R2:', keys)
  } else {
    // A few at a time: a big show can have hundreds of files.
    for (let i = 0; i < keys.length; i += 10) {
      await Promise.all(keys.slice(i, i + 10).map(async (key) => {
        try {
          await deleteObject(key)
        } catch (e) {
          console.error('delete-project: could not delete', key, e)
        }
      }))
    }
  }
  return json(200, { ok: true })
})
