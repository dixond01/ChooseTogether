import { useId, useState } from 'react'
import { formatShortDate } from '../lib/format'
import { STATUS_LABELS, type Status } from '../lib/review'

export type LogRow = { id: string; from: Status; to: Status; who: string | null; reason: string | null; at: string }

// Every status change, newest first. Collapsible pages start it closed.
export default function History({ log, collapsible = false }: { log: LogRow[]; collapsible?: boolean }) {
  const [open, setOpen] = useState(!collapsible)
  const listId = useId()
  return (
    <section className="history">
      {collapsible ? (
        <h2 className="subhead">
          <button
            type="button"
            className="history-toggle"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => setOpen((o) => !o)}
          >
            History
            <span className="muted history-count">{log.length}</span>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className={`res-caret${open ? ' open' : ''}`}>
              <path d="M3 6 L8 11 L13 6" />
            </svg>
          </button>
        </h2>
      ) : (
        <h2 className="subhead">History</h2>
      )}
      {open && (
        <ol id={listId}>
          {log.map((x) => (
            <li key={x.id}>
              <span>{STATUS_LABELS[x.from]} → {STATUS_LABELS[x.to]}</span>
              <span className="vote-who">{x.who ?? 'Automatic'} · {formatShortDate(x.at)}</span>
              {x.reason && <p className="vote-notes">{x.reason}</p>}
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
