import { useEffect, useState } from 'react'
import { callFunction } from '../lib/functions'
import { supabase } from '../lib/supabase'

export type Media = {
  kind: string
  processing_status: string
  duration_seconds: number | null
  original_deleted_at: string | null
}

// How often to check a file that is still processing.
const POLL_MS = 15_000

type PlayerProps = { projectId: string; submissionId: string; media: Media }

// Plays a submission's file through a short-lived signed URL, with the
// Reprocess link under videos and audio. Starts fresh for a different
// submission (Save and Next) or when the page reloads a new status.
export default function Player(props: PlayerProps) {
  return <FilePlayer key={`${props.submissionId}:${props.media.processing_status}`} {...props} />
}

function FilePlayer({ projectId, submissionId, media }: PlayerProps) {
  const [status, setStatus] = useState(media.processing_status)
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const ready = status === 'ready'

  useEffect(() => {
    if (!ready) return
    let live = true
    callFunction<{ url: string }>('media-url', { submission_id: submissionId }).then((r) => {
      if (!live) return
      if (r.error) setError(r.error)
      else setUrl(r.url)
    })
    return () => {
      live = false
    }
  }, [submissionId, ready])

  // Picks up the result of a conversion that finishes while the page is open.
  useEffect(() => {
    if (status !== 'pending') return
    const timer = setInterval(async () => {
      const { data } = await supabase
        .from('media_files')
        .select('processing_status')
        .eq('submission_id', submissionId)
        .maybeSingle()
      if (data && data.processing_status !== 'pending') setStatus(data.processing_status)
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [submissionId, status])

  const canReprocess = (media.kind === 'video' || media.kind === 'audio') && status !== 'pending'
  const reprocess = canReprocess && (
    <Reprocess
      projectId={projectId}
      submissionId={submissionId}
      originalDeleted={!!media.original_deleted_at}
      onQueued={() => {
        setUrl(null)
        setError(null)
        setStatus('pending')
      }}
    />
  )

  let view
  if (status === 'pending') view = <div className="player empty">Processing…</div>
  else if (status === 'failed') view = <div className="player empty error">This file couldn’t be converted.</div>
  else if (error) view = <div className="player empty error">{error}</div>
  else if (!url) view = <div className="player empty">Loading…</div>
  else {
    const failed = () => setError('This file couldn’t be played.')
    switch (media.kind) {
      case 'video':
        view = <video className="player" src={url} controls playsInline preload="metadata" onError={failed} />
        break
      case 'audio':
        view = <audio className="player-audio" src={url} controls preload="metadata" onError={failed} />
        break
      case 'image':
        view = <img className="player" src={url} alt="" onError={failed} />
        break
      default:
        view = <a className="btn" href={url} target="_blank" rel="noreferrer">Open File</a>
    }
  }

  if (!reprocess) return view
  return (
    <div className="player-wrap">
      {view}
      {reprocess}
    </div>
  )
}

function Reprocess({ projectId, submissionId, originalDeleted, onQueued }: {
  projectId: string
  submissionId: string
  originalDeleted: boolean
  onQueued: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [organizer, setOrganizer] = useState<string | null>(null)

  useEffect(() => {
    if (!originalDeleted) return
    let live = true
    supabase
      .from('project_members')
      .select('email')
      .eq('project_id', projectId)
      .eq('role', 'owner')
      .maybeSingle()
      .then(({ data }) => live && setOrganizer(data?.email ?? null))
    return () => {
      live = false
    }
  }, [projectId, originalDeleted])

  async function run() {
    setBusy(true)
    setError(null)
    const r = await callFunction<{ ok: boolean; queued: boolean }>('reprocess', { submission_id: submissionId })
    setBusy(false)
    if (r.error) setError(r.error)
    else onQueued()
  }

  return (
    <div className="player-foot">
      <button type="button" className="textbtn" disabled={originalDeleted || busy} onClick={run}>
        Problem with This File? Reprocess
      </button>
      {originalDeleted && (
        <span className="muted">
          Original file was deleted{organizer ? `; contact the organizer at ${organizer}` : ''}.
        </span>
      )}
      {error && <span className="error">{error}</span>}
    </div>
  )
}
