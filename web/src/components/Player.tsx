import { useEffect, useState } from 'react'
import { callFunction } from '../lib/functions'

export type Media = { kind: string; processing_status: string; duration_seconds: number | null }

// Plays a submission's file through a short-lived signed URL.
export default function Player({ submissionId, media }: { submissionId: string; media: Media }) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const ready = media.processing_status === 'ready'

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

  if (media.processing_status === 'pending') return <div className="player empty">Processing…</div>
  if (media.processing_status === 'failed') {
    return <div className="player empty error">This file couldn’t be converted.</div>
  }
  if (error) return <div className="player empty error">{error}</div>
  if (!url) return <div className="player empty">Loading…</div>
  const failed = () => setError('This file couldn’t be played.')

  switch (media.kind) {
    case 'video':
      return <video className="player" src={url} controls playsInline preload="metadata" onError={failed} />
    case 'audio':
      return <audio className="player-audio" src={url} controls preload="metadata" onError={failed} />
    case 'image':
      return <img className="player" src={url} alt="" onError={failed} />
    default:
      return (
        <a className="btn" href={url} target="_blank" rel="noreferrer">Open File</a>
      )
  }
}
