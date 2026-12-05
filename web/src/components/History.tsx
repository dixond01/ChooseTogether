import { formatShortDate } from '../lib/format'
import { STATUS_LABELS, type Status } from '../lib/review'

export type LogRow = { id: string; from: Status; to: Status; who: string | null; reason: string | null; at: string }

// Every status change, newest first.
export default function History({ log }: { log: LogRow[] }) {
  return (
    <section className="history">
      <h2 className="subhead">History</h2>
      <ol>
        {log.map((x) => (
          <li key={x.id}>
            <span>{STATUS_LABELS[x.from]} → {STATUS_LABELS[x.to]}</span>
            <span className="vote-who">{x.who ?? 'Automatic'} · {formatShortDate(x.at)}</span>
            {x.reason && <p className="vote-notes">{x.reason}</p>}
          </li>
        ))}
      </ol>
    </section>
  )
}
