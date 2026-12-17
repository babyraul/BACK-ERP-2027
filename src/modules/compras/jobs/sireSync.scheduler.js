'use strict'

const cron = require('node-cron')
const sireSyncService = require('../services/sireSync.service')

let scheduledTask = null

function getPeriodoActualLima() {
  const now = new Date()
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
  })
  const parts = formatter.formatToParts(now)
  const year = parts.find((p) => p.type === 'year')?.value
  const month = parts.find((p) => p.type === 'month')?.value
  return `${year}${month}`
}

/**
 * Inicia el cron job opcional de sincronización SIRE automática.
 * Se activa solo si SIRE_SYNC_CRON_ENABLED=true en .env.
 */
function startSireSyncScheduler({ branchIds = [], logger } = {}) {
  if (String(process.env.SIRE_SYNC_CRON_ENABLED || '').trim().toLowerCase() !== 'true') {
    return null
  }
  if (scheduledTask) return scheduledTask

  const expr = process.env.SIRE_SYNC_CRON_EXPR || '0 3 * * *'
  if (!cron.validate(expr)) {
    if (logger) logger.warn({ expr }, 'Expresión cron SIRE inválida, scheduler no iniciado')
    return null
  }

  scheduledTask = cron.schedule(
    expr,
    async () => {
      const periodo = getPeriodoActualLima()
      for (const branchId of branchIds) {
        try {
          await sireSyncService.iniciarSincronizacionSunat({ branchId, periodo, logger })
        } catch (err) {
          if (logger) logger.error({ err, branchId, periodo }, 'Error en cron SIRE')
        }
      }
    },
    { timezone: 'America/Lima' }
  )

  return scheduledTask
}

function stopSireSyncScheduler() {
  if (scheduledTask) {
    scheduledTask.stop()
    scheduledTask = null
  }
}

module.exports = {
  startSireSyncScheduler,
  stopSireSyncScheduler,
  getPeriodoActualLima,
}
