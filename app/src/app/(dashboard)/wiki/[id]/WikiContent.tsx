'use client'

import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import 'highlight.js/styles/github-dark.css'

export default function WikiContent({ content }: { content: string }) {
  return (
    <div className="prose prose-invert prose-sm max-w-none
      prose-headings:text-text-primary prose-headings:font-medium
      prose-h1:text-lg prose-h2:text-base prose-h3:text-sm
      prose-p:text-text-secondary prose-p:leading-relaxed
      prose-a:text-accent prose-a:no-underline hover:prose-a:underline
      prose-code:text-accent prose-code:bg-hover/5 prose-code:px-1 prose-code:py-0.5 prose-code:rounded prose-code:text-xs prose-code:before:content-none prose-code:after:content-none
      prose-pre:bg-[#0d1117] prose-pre:border prose-pre:border-border prose-pre:rounded prose-pre:text-xs prose-pre:text-text-primary
      [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:rounded-none [&_pre_code]:text-inherit
      prose-blockquote:border-l-accent prose-blockquote:text-text-muted
      prose-strong:text-text-primary
      prose-li:text-text-secondary
      prose-hr:border-border
      prose-table:text-sm
      prose-th:text-text-primary prose-th:border prose-th:border-border prose-th:px-3 prose-th:py-2
      prose-td:text-text-secondary prose-td:border prose-td:border-border prose-td:px-3 prose-td:py-2
    ">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}
