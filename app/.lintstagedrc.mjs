// lint-staged config для CMD.
// Запускается из app/ (там package.json и hooks runtime).
//
// Возвращаем функцию: lint-staged по умолчанию подставляет имена
// staged файлов в конец каждой команды-строки, но `tsc --noEmit` так
// игнорирует compilerOptions из tsconfig.json. Поэтому tsc запускается
// без файлов — он сам читает tsconfig.json и проверит весь проект.
// ESLint наоборот выгодно гонять только на изменённых файлах (быстрее).
export default {
  '*.{ts,tsx}': (files) => [
    `eslint --fix ${files.map((f) => `"${f}"`).join(' ')}`,
    'tsc --noEmit',
  ],
}
