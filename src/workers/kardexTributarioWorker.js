'use strict'

const kardexTributarioService = require('../modules/kardexTributario/services/kardexTributario.service')

/**
 * Worker Asíncrono de Kárdex Tributario Valorizado (R98, R99, R108, R109)
 * - Consume `kardex_tributario_outbox` en micro-lotes con `FOR UPDATE SKIP LOCKED`
 * - Desacopla cálculos PEPS/Promedio Ponderado del hot-path del POS (>30k ops/día)
 */
class KardexTributarioWorker {
  constructor(logger = console, intervalMs = 3000) {
    this.logger = logger
    this.intervalMs = intervalMs
    this.timer = null
    this.isRunning = false
  }

  start() {
    if (this.timer) return
    this.logger.info(`📊 [KardexTributarioWorker] Iniciado (cada ${this.intervalMs}ms, lotes SKIP LOCKED)`)
    this.timer = setInterval(() => this.runOnce(), this.intervalMs)
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
      this.logger.info('📊 [KardexTributarioWorker] Detenido')
    }
  }

  async runOnce() {
    if (this.isRunning) return
    this.isRunning = true
    try {
      const res = await kardexTributarioService.procesarLoteOutbox({ limite: 200, logger: this.logger })
      if (res.procesados > 0 || res.errores > 0) {
        this.logger.info({ res }, '📊 [KardexTributarioWorker] Lote procesado')
      }
    } catch (err) {
      this.logger.error({ err }, '📊 [KardexTributarioWorker] Error procesando outbox')
    } finally {
      this.isRunning = false
    }
  }
}

module.exports = KardexTributarioWorker
