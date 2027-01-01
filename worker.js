'use strict'

require('dotenv').config()

const { closeDb } = require('./src/db')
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

  let isShuttingDown = false
  const shutdown = async (signal) => {
    if (isShuttingDown) return
    isShuttingDown = true

    logger.info(`Señal ${signal} recibida. Deteniendo workers...`)
    expirationWorker.stop()
    inventarioAlertasWorker.stop()
    kardexTributarioWorker.stop()
    sunatWorker.stop()
    stopSireSyncScheduler()

    const forceTimer = setTimeout(() => {
      logger.error('Tiempo límite de apagado alcanzado (10s). Forzando salida.')
      process.exit(1)
    }, 10000)
    forceTimer.unref()

    try {
      await closeDb()
      clearTimeout(forceTimer)
      logger.info('Workers y pool PostgreSQL cerrados correctamente.')
      process.exit(0)
    } catch (err) {
      logger.error('Error cerrando pool PostgreSQL en worker:', err)
      clearTimeout(forceTimer)
      process.exit(1)
    }
  }

  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
}

main()
