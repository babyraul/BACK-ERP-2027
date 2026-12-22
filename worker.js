'use strict'

require('dotenv').config()

const PreventasExpirationWorker = require('./src/workers/preventasExpirationWorker')
const InventarioAlertasWorker = require('./src/workers/inventarioAlertasWorker')
const KardexTributarioWorker = require('./src/workers/kardexTributarioWorker')
const SunatWorker = require('./src/workers/sunatWorker')
const { startSireSyncScheduler, stopSireSyncScheduler } = require('./src/modules/compras/jobs/sireSync.scheduler')

const logger = {
  info: (...args) => console.log('[WORKER]', ...args),
  warn: (...args) => console.warn('[WORKER]', ...args),
  error: (...args) => console.error('[WORKER]', ...args),
}

function main() {
  logger.info('Iniciando proceso dedicado de workers (pERP-2027)...')

  const expirationWorker = new PreventasExpirationWorker(logger)
  const inventarioAlertasWorker = new InventarioAlertasWorker(logger)
  const kardexTributarioWorker = new KardexTributarioWorker(logger)
  const sunatWorker = new SunatWorker(logger)

  expirationWorker.start()
  inventarioAlertasWorker.start()
  kardexTributarioWorker.start()
  sunatWorker.start()
  startSireSyncScheduler({ logger })

  const shutdown = () => {
    logger.info('Deteniendo workers...')
    expirationWorker.stop()
    inventarioAlertasWorker.stop()
    kardexTributarioWorker.stop()
    sunatWorker.stop()
    stopSireSyncScheduler()
    process.exit(0)
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main()
