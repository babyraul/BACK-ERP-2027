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

    const runWorkersInApi = String(process.env.RUN_WORKERS_IN_API || 'true').toLowerCase() !== 'false'
    let workers = []

    if (runWorkersInApi) {
      const expirationWorker = new PreventasExpirationWorker(app.log)
      const inventarioAlertasWorker = new InventarioAlertasWorker(app.log)
      const kardexTributarioWorker = new KardexTributarioWorker(app.log)
      const sunatWorker = new SunatWorker(app.log)

      workers = [expirationWorker, inventarioAlertasWorker, kardexTributarioWorker, sunatWorker]
      workers.forEach((w) => w.start())
    } else {
      app.log.info('⚙️ Workers desactivados en proceso HTTP (RUN_WORKERS_IN_API=false)')
    }

    const stopWorkers = () => {
      workers.forEach((w) => w.stop())
      process.exit(0)
    }

    process.on('SIGINT', stopWorkers)
    process.on('SIGTERM', stopWorkers)
  } catch (err) {
    app.log.error(err)
    process.exit(1)
  }
}

main()
