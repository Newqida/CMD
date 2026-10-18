import { defineConfig } from 'vitest/config'
import path from 'path'
import { fileURLToPath } from 'url'

const root = path.dirname(fileURLToPath(import.meta.url))

// Unit tests (npm test): pure logic and route guards with mocked I/O — no database, Proxmox or Prometheus.
export default defineConfig({
  resolve: { alias: { '@': path.resolve(root, 'src') } },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    restoreMocks: true,
    env: { LOG_LEVEL: 'silent' },
  },
})
