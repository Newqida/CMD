'use client'

import { Highlight, themes, type Language } from 'prism-react-renderer'

// Тонкая обёртка над prism-react-renderer. VS Dark Plus как база + свои
// оверрайды через token classes ниже, чтобы совпадало с nghtown палитрой.

const LANG_MAP: Record<string, Language> = {
  bash:   'bash',
  shell:  'bash',
  python: 'python',
  py:     'python',
  yaml:   'yaml',
  yml:    'yaml',
  json:   'json',
  ts:     'typescript',
  tsx:    'tsx',
  js:     'javascript',
  jsx:    'jsx',
}

interface Props {
  code:      string
  language:  string
  maxHeight?: string   // px или tailwind size (e.g. "12rem"). По умолч. 192px как раньше.
}

export default function CodeBlock({ code, language, maxHeight = '12rem' }: Props) {
  const lang = LANG_MAP[language.toLowerCase()] ?? 'bash'
  return (
    <Highlight code={code} language={lang} theme={themes.vsDark}>
      {({ className, style, tokens, getLineProps, getTokenProps }) => (
        <pre
          className={`${className} px-4 py-3 text-xs font-mono overflow-auto !bg-background/60 !leading-relaxed`}
          style={{ ...style, maxHeight, background: 'transparent' }}
        >
          {tokens.map((line, i) => {
            const { key: _k, ...lineProps } = getLineProps({ line })
            return (
              <div key={i} {...lineProps}>
                <span className="inline-block w-8 text-right pr-3 text-text-muted/40 select-none">
                  {i + 1}
                </span>
                {line.map((token, j) => {
                  const { key: _tk, ...tokenProps } = getTokenProps({ token })
                  return <span key={j} {...tokenProps} />
                })}
              </div>
            )
          })}
        </pre>
      )}
    </Highlight>
  )
}
