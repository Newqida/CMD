// Validation of custom firewall rules (Firewall → Custom rules). One place for create (POST) and edit
// (PATCH): the rules end up as iptables arguments on the gateway via cc-firewall-cmd rules-apply,
// so every field is checked strictly here and again by the wrapper.

const PROTOS = ['tcp', 'udp', 'icmp', 'any'] as const
const ACTIONS = ['ACCEPT', 'DROP', 'REJECT'] as const

// letters/digits in any script, space and a few separators; no quotes, $, backslash, ` or control chars
// (built with RegExp: the tsconfig target is too old for the `u` flag in a literal)
const COMMENT_RE = new RegExp('^[\\p{L}\\p{N} .,:;_\\-+/()#@]*$', 'u')

/** IPv4 address or CIDR with every octet 0-255 and prefix 0-32 */
function ipv4OrCidr(v: unknown): boolean {
  if (typeof v !== 'string') return false
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/.exec(v)
  if (!m) return false
  if (m.slice(1, 5).some(o => Number(o) > 255)) return false
  return m[5] === undefined || Number(m[5]) <= 32
}

/** "80" or "1000:2000", ports 1-65535, range in order */
function portOrRange(v: unknown): boolean {
  if (typeof v !== 'string') return false
  const m = /^(\d{1,5})(?::(\d{1,5}))?$/.exec(v)
  if (!m) return false
  const a = Number(m[1]), b = m[2] === undefined ? a : Number(m[2])
  return a >= 1 && b <= 65535 && a <= b
}

type Fields = Record<string, unknown>

/**
 * partial=false — a new rule: missing fields get defaults.
 * partial=true  — an edit: only the fields present in the body are checked and returned.
 */
export function checkRule(body: Fields, partial: boolean): { data: Fields; error?: undefined } | { data?: undefined; error: string } {
  const data: Fields = {}
  const has = (k: string) => k in body && body[k] !== undefined

  for (const k of ['srcIp', 'dstIp'] as const) {
    if (!has(k)) continue
    if (body[k] === null || body[k] === '') { data[k] = null; continue }
    if (!ipv4OrCidr(body[k])) return { error: `${k} must be IPv4 or CIDR` }
    data[k] = body[k]
  }
  if (has('dport')) {
    if (body.dport === null || body.dport === '') data.dport = null
    else if (!portOrRange(body.dport)) return { error: 'dport must be "80" or "1000:2000" (1-65535)' }
    else data.dport = body.dport
  }
  if (has('proto')) {
    if (!PROTOS.includes(body.proto as (typeof PROTOS)[number])) return { error: `proto must be one of ${PROTOS.join(', ')}` }
    data.proto = body.proto
  }
  if (has('action')) {
    if (!ACTIONS.includes(body.action as (typeof ACTIONS)[number])) return { error: `action must be one of ${ACTIONS.join(', ')}` }
    data.action = body.action
  }
  if (has('comment')) {
    if (body.comment === null || body.comment === '') data.comment = null
    else if (typeof body.comment !== 'string' || body.comment.length > 200 || !COMMENT_RE.test(body.comment))
      return { error: 'comment: up to 200 letters, digits, spaces and . , : ; _ - + / ( ) # @' }
    else data.comment = body.comment
  }
  if (has('priority')) {
    if (!Number.isInteger(body.priority) || (body.priority as number) < 0 || (body.priority as number) > 10000)
      return { error: 'priority must be an integer 0-10000' }
    data.priority = body.priority
  }
  if (has('enabled')) data.enabled = body.enabled !== false

  if (!partial) {
    data.srcIp ??= null
    data.dstIp ??= null
    data.dport ??= null
    data.comment ??= null
    data.proto ??= 'any'
    data.action ??= 'ACCEPT'
    data.priority ??= 100
    data.enabled ??= true
  }
  return { data }
}
