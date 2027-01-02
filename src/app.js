'use strict'

require('dotenv').config()
const Fastify = require('fastify')
const { validatorCompiler, serializerCompiler } = require('fastify-type-provider-zod')

const authPlugin = require('./plugins/auth')
const dbPlugin = require('./plugins/db')
const corsPlugin = require('./plugins/cors')
const sensiblePlugin = require('./plugins/sensible')
const swaggerPlugin = require('./plugins/swagger')

const healthRoutes = require('./routes/health.routes')
const authRoutes = require('./modules/auth/auth.routes')
const productosRoutes = require('./modules/productos/productos.routes')
const clientesRoutes = require('./modules/clientes/clientes.routes')
const ventasRoutes = require('./modules/ventas/ventas.routes')
const usuariosRoutes = require('./modules/manager/usuarios.routes')
const syncRoutes = require('./routes/sync.routes')
const gestionRoutes = require('./routes/gestion.routes')
const utilsRoutes = require('./modules/manager/utils.routes')
const tablasFijasRoutes = require('./routes/tablasFijas.routes')
const proveedoresRoutes = require('./modules/proveedores/proveedores.routes')
const preventasRoutes = require('./modules/ventas/preventas.routes')
const stockRoutes = require('./modules/stock/stock.routes')
const movimientosAlmacenRoutes = require('./modules/movimientosAlmacen/movimientosAlmacen.routes')
const combosRoutes = require('./modules/combos/combos.routes')
const notificacionesRoutes = require('./modules/notificaciones/notificaciones.routes')
const cuentasPorPagarRoutes = require('./modules/cuentasPorPagar/cuentasPorPagar.routes')
const cuentasPorCobrarRoutes = require('./modules/cuentasPorCobrar/cuentasPorCobrar.routes')
const cajaChicaRoutes = require('./modules/cajaChica/cajaChica.routes')
const comprasRoutes = require('./modules/compras/compras.routes')
const sireRoutes = require('./modules/compras/sire.routes')
const facturacionRoutes = require('./modules/facturacion/facturacion.routes')
const guiasRoutes = require('./modules/guias/guias.routes')
const reportesRoutes = require('./modules/reportes/reportes.routes')
const emailRoutes = require('./routes/email.routes')
const kardexTributarioRoutes = require('./modules/kardexTributario/kardexTributario.routes')
const productosProveedoresRoutes = require('./modules/productosProveedores/productosProveedores.routes')
const tokensAutorizacionRoutes = require('./modules/manager/tokensAutorizacion.routes')
const promocionesRoutes = require('./modules/promociones/promociones.routes')
const cotizacionesRoutes = require('./modules/cotizaciones/cotizaciones.routes')
const mediaRoutes = require('./routes/media.routes')

async function buildApp(opts = {}) {
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL || 'info',
      transport:
        process.env.NODE_ENV !== 'production'
          ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:HH:MM:ss' } }
          : undefined,
    },
    ...opts,
  })

  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)

  await app.register(sensiblePlugin)
  await app.register(corsPlugin)
  await app.register(dbPlugin)
  await app.register(authPlugin)
  await app.register(swaggerPlugin)

  await app.register(healthRoutes, { prefix: '/api' })
  await app.register(authRoutes, { prefix: '/api/auth' })
  await app.register(productosRoutes, { prefix: '/api/productos' })
  await app.register(clientesRoutes, { prefix: '/api/clientes' })
  await app.register(preventasRoutes, { prefix: '/api/gespreventas' })
  await app.register(preventasRoutes, { prefix: '/api/preventas' })
  await app.register(ventasRoutes, { prefix: '/api/listventas' })
  await app.register(ventasRoutes, { prefix: '/api/vender' })
  await app.register(ventasRoutes, { prefix: '/api/ventas' })
  await app.register(usuariosRoutes, { prefix: '/api/usuarios' })
  await app.register(syncRoutes, { prefix: '/api/sync' })
  await app.register(gestionRoutes, { prefix: '/api' })
  await app.register(utilsRoutes, { prefix: '/api/utils' })
  await app.register(tablasFijasRoutes, { prefix: '/api' })
  await app.register(proveedoresRoutes, { prefix: '/api/proveedores' })
  await app.register(stockRoutes, { prefix: '/api/stock' })
  await app.register(movimientosAlmacenRoutes, { prefix: '/api/movalmacen' })
  await app.register(combosRoutes, { prefix: '/api/combos' })
  await app.register(notificacionesRoutes, { prefix: '/api/notificaciones' })
  await app.register(cuentasPorPagarRoutes, { prefix: '/api/cuepagar' })
  await app.register(cuentasPorPagarRoutes, { prefix: '/api/cuentas-por-pagar' })
  await app.register(cuentasPorCobrarRoutes, { prefix: '/api/cuecobrar' })
  await app.register(cuentasPorCobrarRoutes, { prefix: '/api/cuentas-por-cobrar' })
  await app.register(cajaChicaRoutes, { prefix: '/api/caja-chica' })
  await app.register(comprasRoutes, { prefix: '/api/compras' })
  await app.register(comprasRoutes, { prefix: '/api/listcompras' })
  await app.register(sireRoutes, { prefix: '/api/compras-sire' })
  await app.register(guiasRoutes, { prefix: '/api/guias' })
  await app.register(guiasRoutes, { prefix: '/api/guias-remision' })
  await app.register(facturacionRoutes, { prefix: '/api/facturacion' })
  await app.register(facturacionRoutes, { prefix: '/api/listfacturacion' })
  await app.register(reportesRoutes, { prefix: '/api/reportes' })
  await app.register(emailRoutes, { prefix: '/api/email' })
  await app.register(kardexTributarioRoutes, { prefix: '/api/kardex-tributario' })
  await app.register(productosProveedoresRoutes, { prefix: '/api/productos-proveedores' })
  await app.register(tokensAutorizacionRoutes, { prefix: '/api/tokens-autorizacion' })
  await app.register(promocionesRoutes, { prefix: '/api/promociones' })
  await app.register(cotizacionesRoutes, { prefix: '/api/cotizaciones' })
  await app.register(mediaRoutes, { prefix: '/api/media' })

  return app
}

module.exports = buildApp
