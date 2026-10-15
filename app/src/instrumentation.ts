// Next.js instrumentation hook — вызывается один раз при старте сервера.
// Запускает коллекторы метрик (бывший aggregator aggregator) внутри cc-app.
//
// Именно `if (NEXT_RUNTIME === 'nodejs') { await import(...) }`: Next подставляет
// NEXT_RUNTIME на этапе сборки и выкидывает ветку из edge-бандла. С ранним
// `return` ветка не вырезается и edge-сборка падает на fs/v8/cluster (prom-client).

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // правки площадки из базы — до первого опроса сборщиков, чтобы модули и устройства были уже с ними
    const site = await import('./lib/site/store')
    await site.loadSiteOverrides()
    site.startSiteSync()
    const { startCollectors } = await import('./lib/collect')
    startCollectors()
  }
}
