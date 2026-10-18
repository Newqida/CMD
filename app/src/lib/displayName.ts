// Display name: shown in the UI only, never used for access decisions.
// Trimmed, 1-64 chars, no control characters. null — reject.
export function cleanDisplayName(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const name = v.trim()
  if (name.length === 0 || name.length > 64 || /[\u0000-\u001f\u007f]/.test(name)) return null
  return name
}
