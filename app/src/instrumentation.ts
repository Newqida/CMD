// Next.js instrumentation hook — called once when the server starts.
// Starts the metric collectors inside cc-app.
//
// Exactly `if (NEXT_RUNTIME === 'nodejs') { await import(...) }`: Next substitutes
// NEXT_RUNTIME at build time and drops the branch from the edge bundle. With an early
// `return` the branch is not removed and the edge build fails on fs/v8/cluster (prom-client).

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // site edits from the database — before the first collector poll, so modules and devices already include them
    const site = await import('./lib/site/store')
    await site.loadSiteOverrides()
    site.startSiteSync()
    const { startCollectors } = await import('./lib/collect')
    startCollectors()
  }
}
