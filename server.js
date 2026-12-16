'use strict'

require('dotenv').config()

const buildApp = require('./src/app')
const PreventasExpirationWorker = require('./src/workers/preventasExpirationWorker')
const InventarioAlertasWorker = require('./src/workers/inventarioAlertasWorker')
const KardexTributarioWorker = require('./src/workers/kardexTributarioWorker')
const SunatWorker = require('./src/workers/sunatWorker')

const PORT = Number(process.env.PORT) || 5000
const HOST = '0.0.0.0'

async function main() {
  const app = await buildApp()

  try {
    await app.listen({ port: PORT, host: HOST })
    app.log.info(`🚀 SERVER_NUBE corriendo en http://${HOST}:${PORT}`)

    // Iniciar worker de expiración automática de pre-ventas (1h general, 3h mesas/delivery)
    const expirationWorker = new PreventasExpirationWorker(app.log)
    expirationWorker.start()

    // Iniciar worker de alertas de inventario (vencimientos de lotes, stock mínimo y purga, R119/R143-R147)
    const inventarioAlertasWorker = new InventarioAlertasWorker(app.log)
    inventarioAlertasWorker.start()

    // Iniciar worker asíncrono de Kárdex Tributario Valorizado (Outbox PEPS/Promedio, R98-R112)
    const kardexTributarioWorker = new KardexTributarioWorker(app.log)
    kardexTributarioWorker.start()

    // Iniciar worker periódico de Facturación Electrónica SUNAT/OSE
    const sunatWorker = new SunatWorker(app.log)
    sunatWorker.start()

    process.on('SIGINT', () => {
      expirationWorker.stop()
      inventarioAlertasWorker.stop()
      kardexTributarioWorker.stop()
      sunatWorker.stop()
      process.exit(0)
    })
    process.on('SIGTERM', () => {
      expirationWorker.stop()
      inventarioAlertasWorker.stop()
      kardexTributarioWorker.stop()
      sunatWorker.stop()
      process.exit(0)
    })
  } catch (err) {
    app.log.error(err)
    process.exit(1)
  }
}

main()
