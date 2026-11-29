import { X } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { useGroup } from '../lib/context'

type Props = { title: string; onClose: () => void; children: ReactNode }

export function Drawer({ title, onClose, children }: Props) {
  const { t, error } = useGroup()
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => dialog?.close()
  }, [])

  return (
    <dialog
      ref={ref}
      className="drawer"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="drawer-inner">
        <header className="drawer-head">
          <h2>{title}</h2>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            <X aria-hidden="true" />
            <span>{t('close')}</span>
          </button>
        </header>
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        {children}
      </div>
    </dialog>
  )
}
