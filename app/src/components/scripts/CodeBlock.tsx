'use client'

import { Highlight, themes, type Language } from 'prism-react-renderer'

// A thin wrapper over prism-react-renderer. VS Dark Plus as the base + our own
// overrides through the token classes below.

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
  maxHeight?: string   // px or a tailwind size (e.g. "12rem"). Default 192px.
}

export default function CodeBlock({ code, language, maxHeight = '12rem' }: Props) {
  const lang = LANG_MAP[language.toLowerCase()] ?? 'bash'
  return (
    <Highlight code={code} language={lang} theme={themes.vsDark}>
      {({ className, style, tokens, getLineProps, getTokenProps }) => (
        <pre
          className={`${className} px-4 py-3 text-body font-mono overflow-auto !bg-background/60 !leading-relaxed`}
          style={{ ...style, maxHeight, background: 'transparent' }}
        >
          {tokens.map((line, i) => {
            const { key: _k, ...lineProps } = getLineProps({ line })
            return (
              <div key={i} {...lineProps}>
                <span className="inline-block w-8 text-right pr-3 text-text-muted/40 select-none text-xs">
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
