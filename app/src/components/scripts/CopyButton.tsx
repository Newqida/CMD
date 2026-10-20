'use client'

import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Copy, Check } from 'lucide-react'

export default function CopyButton({ content }: { content: string }) {
  const tu = useTranslations('ui')
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {}
  }

  return (
    <button
      onClick={handleCopy}
      className="absolute top-2 right-2 p-1.5 rounded-sm bg-surface border border-border text-text-muted hover:text-text-primary transition-colors text-xs"
      title={copied ? tu('copied') : tu('copy')}
    >
      {copied ? <Check size={12} className="text-accent" /> : <Copy size={12} />}
    </button>
  )
}
