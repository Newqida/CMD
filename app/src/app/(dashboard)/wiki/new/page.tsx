'use client'

import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { useRouter } from 'next/navigation'

export default function NewArticlePage() {
  const tu = useTranslations('ui')
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [form, setForm] = useState({
    title: '',
    category: 'Linux',
    content: '',
    tags: '',
  })

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    await fetch('/api/articles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...form,
        tags: form.tags.split(',').map(t => t.trim()).filter(Boolean),
      }),
    })
    router.push('/wiki')
    router.refresh()
  }

  return (
    <div className="max-w-3xl space-y-6">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="bg-surface border border-border rounded p-6 space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <label className="text-text-muted text-xs block mb-1">{tu('form.title')}</label>
              <input
                value={form.title}
                onChange={e => setForm({...form, title: e.target.value})}
                className="w-full bg-background border border-border rounded px-3 py-2 text-body text-text-primary focus:outline-none focus:border-accent"
                required
              />
            </div>

            <div>
              <label className="text-text-muted text-xs block mb-1">{tu('form.category')}</label>
              <select
                value={form.category}
                onChange={e => setForm({...form, category: e.target.value})}
                className="w-full bg-background border border-border rounded px-3 py-2 text-body text-text-primary focus:outline-none focus:border-accent"
              >
                <option>Linux</option>
                <option>Docker</option>
                <option>Proxmox</option>
                <option>Networking</option>
                <option>Security</option>
                <option>ZFS</option>
              </select>
            </div>

            <div>
              <label className="text-text-muted text-xs block mb-1">{tu('form.tags')}</label>
              <input
                value={form.tags}
                onChange={e => setForm({...form, tags: e.target.value})}
                placeholder="vlan, iptables, firewall"
                className="w-full bg-background border border-border rounded px-3 py-2 text-body text-text-primary focus:outline-none focus:border-accent"
              />
            </div>

            <div className="col-span-2">
              <label className="text-text-muted text-xs block mb-1">{tu('form.content')}</label>
              <textarea
                value={form.content}
                onChange={e => setForm({...form, content: e.target.value})}
                rows={20}
                className="w-full bg-background border border-border rounded px-3 py-2 text-body text-text-primary font-mono focus:outline-none focus:border-accent resize-none"
                placeholder={tu('form.contentPh')}
                required
              />
            </div>
          </div>
        </div>

        <div className="flex gap-3">
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-2 bg-accent/10 border border-accent/30 text-accent text-body rounded hover:bg-accent/20 transition-colors disabled:opacity-50"
          >
            {loading ? tu('saving') : tu('form.saveArticle')}
          </button>
          <button
            type="button"
            onClick={() => router.back()}
            className="px-4 py-2 border border-border text-text-muted text-xs rounded hover:text-text-primary transition-colors"
          >
            {tu('cancel')}
          </button>
        </div>
      </form>
    </div>
  )
}