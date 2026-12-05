import { useEffect, useRef, type ReactNode } from 'react'

export type DialogAction = {
  label: string
  // primary: filled plum. danger: filled red, for deleting. secondary: white
  // with a plum border. text: plain link.
  kind: 'primary' | 'danger' | 'secondary' | 'text'
  onClick: () => void
  disabled?: boolean
}

type Props = {
  open: boolean
  title: string
  children?: ReactNode
  actions: DialogAction[]
  onClose: () => void
}

// A modal confirmation (native <dialog>: focus trapping and Esc come built in).
export default function ConfirmDialog({ open, title, children, actions, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  return (
    <dialog ref={ref} className="confirm" onClose={onClose} aria-labelledby="confirm-title">
      <h2 id="confirm-title" className="confirm-title">{title}</h2>
      {children && <div className="confirm-body">{children}</div>}
      <div className="confirm-actions">
        {actions.map((a) => (
          <button
            key={a.label}
            type="button"
            className={{ primary: 'btn', danger: 'btn danger', secondary: 'btn secondary', text: 'textbtn' }[a.kind]}
            onClick={a.onClick}
            disabled={a.disabled}
          >
            {a.label}
          </button>
        ))}
      </div>
    </dialog>
  )
}
