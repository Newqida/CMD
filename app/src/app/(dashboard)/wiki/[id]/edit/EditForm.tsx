'use client'

import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Save, Trash2, ArrowLeft, Eye } from 'lucide-react'
import WikiContent from '../WikiContent'
import { ARTICLE_CATEGORIES } from '@/lib/recordForms'

interface Article {
  id: number
  title: string
  category: string
  content: string
  tags: string[]
}


export default function EditForm({ article }: { article: Article }) {
  const tu = useTranslations('ui')
  const router = useRouter()
  const [form, setForm] = useState({
    title:    article.title,
    category: article.category,
    content:  article.content,
    tags:     article.tags.join(', '),
  })
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [preview, setPreview]   = useState(false)
  const [error, setError] = useState<string | null>(null)

  const dirty =
    form.title !== article.title ||
    form.category !== article.category ||
    form.content !== article.content ||
    form.tags !== article.tags.join(', ')

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const r = await fetch(`/api/articles/${article.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title:    form.title,
          category: form.category,
          content:  form.content,
          tags:     form.tags.split(',').map(t => t.trim()).filter(Boolean),
        }),
      })
      if (!r.ok) {
        const j = await r.json().catch(() => ({}))
        throw new Error(j.error ?? `HTTP ${r.status}`)
      }
      router.push(`/wiki/${article.id}`)
      router.refresh()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  async function del() {
    if (!confirm(tu('wiki.confirmDel', { t: article.title }))) return
    setDeleting(true)
    try {
      const r = await fetch(`/api/articles/${article.id}`, { method: 'DELETE' })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      router.push('/wiki')
      router.refresh()
    } catch (err) {
      setError((err as Error).message)
      setDeleting(false)
    }
  }

  return (
    <div className="max-w-4xl space-y-6">
      <div className="flex items-center gap-3">
        <a
          href={`/wiki/${article.id}`}
          className="flex items-center gap-1.5 text-text-muted text-xs hover:text-text-primary transition-colors"
        >
          <ArrowLeft size={14} /> {article.title}
        </a>
        <span className="text-border">/</span>
        <span className="text-text-primary text-body">{tu('wiki.editCrumb')}</span>
      </div>

      <form onSubmit={save} className="space-y-4">
        <div className="bg-surface border border-border rounded-sm p-6 space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <label className="text-text-muted text-xs block mb-1">{tu('form.title')}</label>
              <input
                value={form.title}
                onChange={e => setForm({ ...form, title: e.target.value })}
                required
                className="w-full bg-background border border-border rounded-sm px-3 py-2 text-body text-text-primary focus:outline-hidden focus:border-accent"
              />
            </div>

            <div>
              <label className="text-text-muted text-xs block mb-1">{tu('form.category')}</label>
              <select
                value={form.category}
                onChange={e => setForm({ ...form, category: e.target.value })}
                className="w-full bg-background border border-border rounded-sm px-3 py-2 text-body text-text-primary focus:outline-hidden focus:border-accent"
              >
                {ARTICLE_CATEGORIES.map(c => <option key={c}>{c}</option>)}
              </select>
            </div>

            <div>
              <label className="text-text-muted text-xs block mb-1">{tu('form.tags')}</label>
              <input
                value={form.tags}
                onChange={e => setForm({ ...form, tags: e.target.value })}
                className="w-full bg-background border border-border rounded-sm px-3 py-2 text-body text-text-primary focus:outline-hidden focus:border-accent"
              />
            </div>

            <div className="col-span-2">
              <div className="flex items-center justify-between mb-1">
                <label className="text-text-muted text-xs">{tu('form.content')}</label>
                <button
                  type="button"
                  onClick={() => setPreview(v => !v)}
                  className="text-xs text-text-muted hover:text-accent flex items-center gap-1"
                >
                  <Eye size={12} /> {preview ? tu('form.editor') : tu('form.preview')}
                </button>
              </div>
              {preview ? (
                <div className="bg-background border border-border rounded-sm px-4 py-3 min-h-[400px]">
                  <WikiContent content={form.content} />
                </div>
              ) : (
                <textarea
                  value={form.content}
                  onChange={e => setForm({ ...form, content: e.target.value })}
                  rows={22}
                  required
                  className="w-full bg-background border border-border rounded-sm px-3 py-2 text-body text-text-primary font-mono focus:outline-hidden focus:border-accent resize-none"
                />
              )}
            </div>
          </div>
        </div>

        {error && (
          <div className="bg-red-500/10 border border-red-500/30 text-red-400 text-body rounded-sm px-4 py-2">
            {error}
          </div>
        )}

        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={saving || !dirty}
            className="px-4 py-2 bg-accent/10 border border-accent/30 text-accent text-body rounded-sm hover:bg-accent/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2"
          >
            <Save size={14} /> {saving ? tu('saving') : tu('save')}
          </button>
          <button
            type="button"
            onClick={() => router.back()}
            className="px-4 py-2 border border-border text-text-muted text-xs rounded-sm hover:text-text-primary transition-colors"
          >
            {tu('cancel')}
          </button>
          <div className="flex-1" />
          <button
            type="button"
            onClick={del}
            disabled={deleting}
            className="px-4 py-2 border border-red-500/30 text-red-400 text-body rounded-sm hover:bg-red-500/10 transition-colors disabled:opacity-40 flex items-center gap-2"
          >
            <Trash2 size={14} /> {deleting ? tu('deleting') : tu('delete')}
          </button>
        </div>
      </form>
    </div>
  )
}
