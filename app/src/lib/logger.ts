import pino from 'pino'

// Structured logger — single instance для всего app runtime.
// Prod: JSON line-per-line в stdout (docker logs → journal → grep-able).
// Dev: pino default (без transport'а pretty — не хотим тянуть dev-dep в prod бандл).
//
// Использование:
//   import { logger } from '@/lib/logger'
//   logger.info({ user, action: 'shutdown', target: 'host' }, 'shutdown triggered')
//
// Level: LOG_LEVEL env (info по умолчанию). В prod жмут warn+ через override.

export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: {
    // Метаданные которые лепим ко всем событиям — упрощает grep.
    service: 'cc-app',
  },
  // Redact — если попал в структурные поля токен/пароль/секрет, replaceим `[REDACTED]`.
  // Список расширять по мере надобности.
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
