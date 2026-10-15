import pino from 'pino'

// Structured logger — a single instance for the whole app runtime.
// Prod: one JSON line per event to stdout (docker logs → journal → grep-able).
// Dev: pino default (no pretty transport — no dev dependency in the prod bundle).
//
// Usage:
//   import { logger } from '@/lib/logger'
//   logger.info({ user, action: 'shutdown', target: 'host' }, 'shutdown triggered')
//
// Level: LOG_LEVEL env (info by default).

export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: {
    // Metadata attached to every event — makes grep easier.
    service: 'cc-app',
  },
  // Redact — a token/password/secret in the structured fields is replaced with `[REDACTED]`.
  // Extend the list as needed.
  redact: {
    paths: [
      'password',
      'token',
      'authorization',
      'sessionToken',
      '*.password',
      '*.token',
      'headers.authorization',
      'headers.cookie',
    ],
    remove: false,
  },
  timestamp: pino.stdTimeFunctions.isoTime,
})
