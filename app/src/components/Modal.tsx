'use client'

// One modal frame for every dialog: backdrop, role="dialog" + aria-modal, Escape and backdrop click close
// (when onClose is given — a running action can pass undefined to keep the dialog open), focus moves into
// the dialog, Tab stays inside it, and focus returns to where it was when the dialog closes.
import { useEffect, useRef, type ReactNode } from 'react'

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

interface Props {
  onClose?: () => void
  /** accessible name of the dialog (shown by screen readers) */
  label: string
  /** classes of the dialog panel: size, border, background */
  className: string
  /** backdrop shade, e.g. "bg-black/70" */
  backdrop?: string
  children: ReactNode
}

export default function Modal({ onClose, label, className, backdrop = 'bg-black/60', children }: Props) {
  const panel = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const first = panel.current?.querySelector<HTMLElement>(FOCUSABLE)
    ;(first ?? panel.current)?.focus()

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && close.current) { e.stopPropagation(); close.current(); return }
      if (e.key !== 'Tab' || !panel.current) return
      const items = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE))
      if (items.length === 0) { e.preventDefault(); return }
      const [a, z] = [items[0], items[items.length - 1]]
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus() }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      before?.focus?.()
    }
  }, [])

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center ${backdrop} backdrop-blur-sm p-4`}
      onMouseDown={(e) => { if (e.target === e.currentTarget) close.current?.() }}
    >
      <div ref={panel} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} className={`${className} outline-none`}>
        {children}
      </div>
    </div>
  )
}
