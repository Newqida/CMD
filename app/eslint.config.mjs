// ESLint 9 flat config: the Next.js core-web-vitals rules (eslint-config-next 16).
import { defineConfig, globalIgnores } from 'eslint/config'
import nextCoreWebVitals from 'eslint-config-next/core-web-vitals'

export default defineConfig([
  globalIgnores(['.next/**', 'node_modules/**', 'next-env.d.ts']),
  { extends: [...nextCoreWebVitals] },
  {
    // React Compiler readiness rules (react-hooks 6). CMD does not run the compiler, and the flagged patterns
    // (setState in an effect, Date.now() in render, ref reads) behave correctly without it — warnings to fix over time.
    rules: {
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/globals': 'warn',
    },
  },
])
