export function formatBytes(bytes: number): string {
  if (!(bytes > 0)) return '0 B'
  const sizes = ['B', 'kB', 'MB', 'GB', 'TB', 'PB']
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  return `${(bytes / 1024 ** i).toFixed(i ? 1 : 0)} ${sizes[i]}`
}
