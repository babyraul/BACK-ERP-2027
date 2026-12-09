'use strict'

const notificacionesService = require('../modules/notificaciones/services/notificaciones.service')

/**
 * Worker de Alertas Inteligentes de Inventario (R119, R143, R144, R146, R147)
 * - Evalúa vencimientos de lotes escalonados por `productos.dias_alerta_vencimiento`
 * - Evalúa productos en stock mínimo / quiebre y auto-resuelve recuperados
 * - Ejecuta purga de notificaciones > 90 días
 * - Usa `pg_try_advisory_lock` para exclusividad en clúster PM2
 */
class InventarioAlertasWorker {
  constructor(logger = console, intervalMs = 60 * 60 * 1000) {
    this.logger = logger
    this.intervalMs = intervalMs
    this.timer = null
    this.isRunning = false
  }

  start() {
    if (this.timer) return
    this.logger.info(`🔔 [InventarioAlertasWorker] Iniciado (cada ${Math.round(this.intervalMs / 60000)} min)`)

    // Primera corrida diferida 15s tras el arranque para no competir con boot inicial
    setTimeout(() => this.runOnce(), 15000)
    this.timer = setInterval(() => this.runOnce(), this.intervalMs)
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
      this.logger.info('🔔 [InventarioAlertasWorker] Detenido')
    }
  }

  async runOnce() {
    if (this.isRunning) return
    this.isRunning = true
    try {
      const resumen = await notificacionesService.ejecutarEvaluacionInventario({ logger: this.logger })
      if (!resumen.skipped) {
        this.logger.info({ resumen }, '🔔 [InventarioAlertasWorker] Evaluación completada')
      }
    } catch (err) {
      this.logger.error({ err }, '🔔 [InventarioAlertasWorker] Error en corrida programada')
    } finally {
      this.isRunning = false
    }
  }
}

module.exports = InventarioAlertasWorker
