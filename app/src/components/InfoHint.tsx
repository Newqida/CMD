// Значок «i» с пояснением при наведении (или по фокусу с клавиатуры). Пояснения на страницах не пишем
// обычным текстом — только через этот значок, чтобы экран не был заставлен подсказками.
import { Info } from 'lucide-react'

export default function InfoHint({ text, align = 'left', className = '' }: { text: string; align?: 'left' | 'right'; className?: string }) {
  return (
    <span className={`group relative inline-flex align-middle ${className}`} tabIndex={0} aria-label={text}>
      <Info size={13} className="text-text-muted/60 group-hover:text-accent group-focus:text-accent transition-colors cursor-help" />
      <span role="tooltip"
        className={`pointer-events-none absolute top-5 z-40 hidden w-72 max-w-[80vw] rounded-lg border border-border bg-surface px-3 py-2 text-[0.75rem] font-normal normal-case tracking-normal leading-relaxed text-text-muted shadow-2xl group-hover:block group-focus:block ${align === 'right' ? 'right-0' : 'left-0'}`}>
        {text}
      </span>
    </span>
  )
}
