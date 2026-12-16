'use strict'

const facturacionRepository = require('../modules/facturacion/repositories/facturacion.repository')
const sunatService = require('../modules/facturacion/services/sunat.service')
const {
  estaEnvioHabilitado,
  esEnvioAutomaticoHabilitado
} = require('../utils/sunatConfig')

/**
 * Worker asíncrono de Facturación Electrónica SUNAT / OSE:
 * 1. Envío automático de comprobantes pendientes (si SUNAT_ENVIO_AUTOMATICO=true).
 * 2. Consulta periódica de tickets de baja sin baja_cdr_url.
 */
class SunatWorker {
  constructor(logger = console) {
    this.logger = logger
    this.intervalId = null
    this.isRunning = false
    this.checkIntervalMs = 5 * 60 * 1000
  }

  start() {
    if (this.intervalId) return
    this.logger.info?.('[SunatWorker] Iniciando worker de transmisión y consulta SUNAT/OSE...')

    this.intervalId = setInterval(() => {
      this.runCycle().catch((err) =>
        this.logger.error?.('[SunatWorker] Error en ciclo periódico:', err)
      )
    }, this.checkIntervalMs)
  }

  stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId)
      this.intervalId = null
      this.logger.info?.('[SunatWorker] Worker SUNAT detenido.')
    }
  }

  async runCycle() {
    if (this.isRunning) return
    this.isRunning = true
    try {
      if (esEnvioAutomaticoHabilitado()) {
        const idsPendientes = await facturacionRepository.getPendientesEnvio({
          esSuperAdmin: true,
          limit: 50
        })
        if (idsPendientes.length > 0) {
          this.logger.info?.(`[SunatWorker] Transmitiendo ${idsPendientes.length} comprobantes pendientes...`)
          await sunatService.procesarTransmisionesSecuenciales(idsPendientes, { delayMs: 300 })
        }
      }

      if (estaEnvioHabilitado()) {
        const bajasPendientes = await facturacionRepository.getBajasPendientesCdr(30)
        for (const id of bajasPendientes) {
          await sunatService.consultarTicketBaja(id).catch((err) =>
            this.logger.warn?.(`[SunatWorker] No se pudo consultar ticket de baja ${id}: ${err.message}`)
          )
        }
      }
    } finally {
      this.isRunning = false
    }
  }
}

module.exports = SunatWorker
