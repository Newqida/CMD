// Next.js instrumentation hook — called once when the server starts.
// Starts the metric collectors inside cc-app.
//
// Exactly `if (NEXT_RUNTIME === 'nodejs') { await import(...) }`: Next substitutes
// NEXT_RUNTIME at build time and drops the branch from the edge bundle. With an early
// `return` the branch is not removed and the edge build fails on fs/v8/cluster (prom-client).

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // A forgotten await somewhere must not kill the process (with it every collector): log it with a stack.
    // An uncaught exception leaves the process in an unknown state — log it and exit; Docker restarts the app.
    const { logger } = await import('./lib/logger')
    process.on('unhandledRejection', (reason) => {
      logger.error({ audit: 'process', err: reason instanceof Error ? reason.stack ?? reason.message : String(reason) }, 'unhandled promise rejection')
    })
    process.on('uncaughtException', (err) => {
      // a caller that hung up halfway through its request: Node raises it on the request, nothing here is broken
      if (err.message === 'aborted' && (err as NodeJS.ErrnoException).code === 'ECONNRESET') {
        logger.warn({ audit: 'process' }, 'a request was cut off by its caller')
        return
      }
      logger.fatal({ audit: 'process', err: err.stack ?? err.message }, 'uncaught exception, exiting')
      setTimeout(() => process.exit(1), 200).unref()
    })
    // site edits from the database — before the first collector poll, so modules and devices already include them
    const site = await import('./lib/site/store')
    await site.loadSiteOverrides()
    site.startSiteSync()
    // before the first request: nginx waits for this container and starts with the certificate it finds
    const { startWebTls } = await import('./lib/webTls')
    await startWebTls()
    const { startCollectors } = await import('./lib/collect')
    startCollectors()
  }
}
