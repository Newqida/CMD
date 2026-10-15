// lint-staged config for CMD.
// Runs from app/ (package.json and the hooks runtime live there).
//
// We return a function: by default lint-staged appends the names of
// staged files to every command, but then `tsc --noEmit`
// ignores compilerOptions from tsconfig.json. So tsc runs
// without files — it reads tsconfig.json itself and checks the whole project.
// ESLint, on the contrary, is cheaper to run on changed files only.
export default {
  '*.{ts,tsx}': (files) => [
    `eslint --fix ${files.map((f) => `"${f}"`).join(' ')}`,
    'tsc --noEmit',
  ],
}
