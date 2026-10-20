'use client'
import { useRole } from '@/hooks/useRole'

import { useTranslations } from 'next-intl'
import { useCallback, useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import 'highlight.js/styles/github-dark.css'
import {
  Folder, FolderOpen, FileText, ChevronRight, ChevronDown,
  Pencil, Trash2, Save, X, Plus, FolderPlus, Lock, Loader2, RefreshCw,
} from 'lucide-react'

interface TreeNode {
  name: string
  path: string
  type: 'dir' | 'file'
  writable: boolean
  size?: number
  children?: TreeNode[]
}

interface FileData {
  content?: string
  binary?: boolean
  size: number
  writable: boolean
  path: string
}

function isMarkdown(p: string) {
  return /\.(md|markdown)$/i.test(p)
}

function MarkdownView({ content }: { content: string }) {
  return (
    <div className="prose prose-invert prose-sm max-w-none
      prose-headings:text-text-primary prose-headings:font-medium
      prose-h1:text-lg prose-h2:text-base prose-h3:text-sm
      prose-p:text-text-secondary prose-p:leading-relaxed
      prose-a:text-accent prose-a:no-underline hover:prose-a:underline
      prose-code:text-accent prose-code:bg-hover/5 prose-code:px-1 prose-code:py-0.5 prose-code:rounded prose-code:text-xs prose-code:before:content-none prose-code:after:content-none
      prose-pre:bg-[#0d1117] prose-pre:border prose-pre:border-border prose-pre:rounded prose-pre:text-xs
      prose-blockquote:border-l-accent prose-blockquote:text-text-muted
      prose-strong:text-text-primary prose-li:text-text-secondary prose-hr:border-border
      prose-table:text-sm
      prose-th:text-text-primary prose-th:border prose-th:border-border prose-th:px-3 prose-th:py-2
      prose-td:text-text-secondary prose-td:border prose-td:border-border prose-td:px-3 prose-td:py-2
    ">
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]}>
        {content}
      </ReactMarkdown>
    </div>
  )
}

export default function DocsBrowser() {
  const { canEdit } = useRole()   // files and folders are changed by editors and admins
  const tu = useTranslations('ui')
  const [tree, setTree] = useState<TreeNode[]>([])
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [selected, setSelected] = useState<string | null>(null)
  const [file, setFile] = useState<FileData | null>(null)
  const [loadingTree, setLoadingTree] = useState(true)
  const [loadingFile, setLoadingFile] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const loadTree = useCallback(async () => {
    setLoadingTree(true)
    try {
      const res = await fetch('/api/docs/tree')
      const data = await res.json()
      setTree(data.tree || [])
    } catch {
      setErr(tu('docs.treeFail'))
    } finally {
      setLoadingTree(false)
    }
  }, [tu])

  useEffect(() => { queueMicrotask(() => { void loadTree() }) }, [loadTree])

  const openFile = useCallback(async (p: string) => {
    setSelected(p)
    setEditing(false)
    setLoadingFile(true)
    setErr(null)
    try {
      const res = await fetch(`/api/docs/file?path=${encodeURIComponent(p)}`)
      const data = await res.json()
      setFile(data)
      setDraft(data.content || '')
    } catch {
      setErr(tu('docs.openFail'))
    } finally {
      setLoadingFile(false)
    }
  }, [tu])

  const save = async () => {
    if (!file) return
    setSaving(true)
    setErr(null)
    try {
      const res = await fetch('/api/docs/file', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: file.path, content: draft }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || 'save failed')
      }
      setFile({ ...file, content: draft })
      setEditing(false)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const del = async () => {
    if (!file) return
    if (!confirm(tu('docs.confirmDelFile', { p: file.path }))) return
    try {
      const res = await fetch(`/api/docs/file?path=${encodeURIComponent(file.path)}`, { method: 'DELETE' })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || 'delete failed')
      }
      setFile(null)
      setSelected(null)
      await loadTree()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
  }

  const newFile = async (dir: string) => {
    const name = prompt(tu('docs.newFilePrompt'))
    if (!name) return
    const p = `${dir}/${name}`
    const res = await fetch('/api/docs/file', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: p, content: '' }),
    })
    if (res.ok) { await loadTree(); openFile(p) } else { setErr(tu('docs.createFileFail')) }
  }

  const newFolder = async (dir: string) => {
    const name = prompt(tu('docs.newFolderPrompt'))
    if (!name) return
    const res = await fetch('/api/docs/folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: `${dir}/${name}` }),
    })
    if (res.ok) await loadTree()
    else setErr(tu('docs.createFolderFail'))
  }

  const delFolder = async (dir: string) => {
    if (!confirm(tu('docs.confirmDelFolder', { p: dir }))) return
    const res = await fetch(`/api/docs/folder?path=${encodeURIComponent(dir)}`, { method: 'DELETE' })
    if (res.ok) {
      await loadTree()
      if (selected && selected.startsWith(dir)) { setSelected(null); setFile(null) }
    } else {
      setErr(tu('docs.delFolderFail'))
    }
  }

  const toggle = (p: string) => setExpanded((e) => ({ ...e, [p]: !e[p] }))

  const renderNodes = (nodes: TreeNode[], level: number): React.ReactNode => (
    <ul className={level === 0 ? 'space-y-0.5' : 'ml-3 border-l border-border/40 pl-1 space-y-0.5'}>
      {nodes.map((n) => (
        <li key={n.path}>
          {n.type === 'dir' ? (
            <div className="group flex items-center gap-1">
              <button
                onClick={() => toggle(n.path)}
                className="flex-1 flex items-center gap-1.5 px-1.5 py-1 rounded-sm text-body text-text-secondary hover:text-text-primary hover:bg-hover/5 min-w-0"
              >
                {expanded[n.path] ? <ChevronDown size={14} className="shrink-0" /> : <ChevronRight size={14} className="shrink-0" />}
                {expanded[n.path] ? <FolderOpen size={14} className="text-accent shrink-0" /> : <Folder size={14} className="text-accent shrink-0" />}
                <span className="truncate">{n.name}</span>
                {!n.writable && <Lock size={12} className="text-text-muted shrink-0 text-xs" />}
              </button>
              {n.writable && canEdit && (
                <span className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 pr-1 shrink-0">
                  <button aria-label={tu('docs.newFile')} title={tu('docs.newFile')} onClick={() => newFile(n.path)} className="p-0.5 text-text-muted hover:text-accent"><Plus size={12} /></button>
                  <button aria-label={tu('docs.newFolder')} title={tu('docs.newFolder')} onClick={() => newFolder(n.path)} className="p-0.5 text-text-muted hover:text-accent"><FolderPlus size={12} /></button>
                  <button aria-label={tu('docs.delFolder')} title={tu('docs.delFolder')} onClick={() => delFolder(n.path)} className="p-0.5 text-text-muted hover:text-red-400"><Trash2 size={12} /></button>
                </span>
              )}
            </div>
          ) : (
            <button
              onClick={() => openFile(n.path)}
              className={`w-full flex items-center gap-1.5 pl-6 pr-1.5 py-1 rounded text-body min-w-0 ${
                selected === n.path
                  ? 'bg-page-accent-10 text-page-accent'
                  : 'text-text-muted hover:text-text-primary hover:bg-hover/5'
              }`}
            >
              <FileText size={14} className="shrink-0" />
              <span className="truncate">{n.name}</span>
            </button>
          )}
          {n.type === 'dir' && expanded[n.path] && n.children && renderNodes(n.children, level + 1)}
        </li>
      ))}
    </ul>
  )

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-end mb-2">
        <button onClick={loadTree} className="flex items-center gap-1.5 text-body text-text-muted hover:text-text-primary">
          <RefreshCw size={14} className={loadingTree ? 'animate-spin' : ''} /> {tu('refresh')}
        </button>
      </div>

      {err && (
        <div className="mb-3 px-3 py-2 rounded-sm bg-red-500/10 border border-red-500/30 text-red-400 text-body">{err}</div>
      )}

      <div className="flex gap-4 h-[calc(100vh-13rem)]">
        <aside className="w-64 shrink-0 overflow-y-auto rounded-lg border border-border bg-surface p-2">
          {loadingTree ? (
            <div className="flex items-center gap-2 text-text-muted text-xs p-2"><Loader2 size={14} className="animate-spin" /> {tu('loading')}</div>
          ) : tree.length === 0 ? (
            <div className="text-text-muted text-xs p-2">{tu('emptyShort')}</div>
          ) : (
            renderNodes(tree, 0)
          )}
        </aside>

        <section className="flex-1 min-w-0 overflow-y-auto rounded-lg border border-border bg-surface p-5">
          {!selected ? (
            <div className="text-text-muted text-xs">{tu('docs.pick')}</div>
          ) : loadingFile ? (
            <div className="flex items-center gap-2 text-text-muted text-xs"><Loader2 size={14} className="animate-spin" /> {tu('loading')}</div>
          ) : !file ? null : (
            <>
              <div className="flex items-center justify-between mb-4 gap-2">
                <code className="text-xs text-text-muted truncate">{file.path}</code>
                <div className="flex items-center gap-1 shrink-0">
                  {file.writable && canEdit && !editing && !file.binary && (
                    <button onClick={() => setEditing(true)} className="flex items-center gap-1 px-2 py-1 rounded-sm text-body text-text-secondary hover:text-accent hover:bg-hover/5"><Pencil size={12} /> {tu('docs.editBtn')}</button>
                  )}
                  {file.writable && canEdit && editing && (
                    <>
                      <button onClick={save} disabled={saving} className="flex items-center gap-1 px-2 py-1 rounded-sm text-body bg-accent text-background hover:bg-accent/90 disabled:opacity-60">{saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} {tu('save')}</button>
                      <button onClick={() => { setEditing(false); setDraft(file.content || '') }} className="flex items-center gap-1 px-2 py-1 rounded-sm text-body text-text-muted hover:text-text-primary"><X size={12} /> {tu('cancel')}</button>
                    </>
                  )}
                  {file.writable && canEdit && !editing && (
                    <button onClick={del} className="flex items-center gap-1 px-2 py-1 rounded-sm text-body text-text-muted hover:text-red-400"><Trash2 size={12} /> {tu('delete')}</button>
                  )}
                  {!file.writable && (
                    <span className="flex items-center gap-1 text-xs text-text-muted"><Lock size={12} /> {tu('docs.readOnly')}</span>
                  )}
                </div>
              </div>

              {file.binary ? (
                <div className="text-text-muted text-xs">{tu('docs.binary', { n: file.size })}</div>
              ) : editing ? (
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  spellCheck={false}
                  className="w-full h-[calc(100vh-20rem)] font-mono text-body bg-background border border-border rounded-sm p-3 text-text-secondary focus:outline-hidden focus:border-accent resize-none"
                />
              ) : isMarkdown(file.path) ? (
                <MarkdownView content={file.content || ''} />
              ) : (
                <pre className="text-body text-text-secondary whitespace-pre-wrap wrap-break-word font-mono">{file.content}</pre>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  )
}
