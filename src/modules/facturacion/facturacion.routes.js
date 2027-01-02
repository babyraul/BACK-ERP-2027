'use strict'

const facturacionController = require('./controllers/facturacion.controller')

/**
 * Rutas de Facturación Electrónica SUNAT / OSE (MiFacturaPerú)
 * Prefijo: /api/facturacion (alias /api/listfacturacion)
 */
async function facturacionRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authorize)

  const readPerms = ['facturacion.ver', 'listfacturacion.ver', 'ventas.ver', 'listventas.ver']
  const txPerms = ['facturacion.editar', 'facturacion.crear', 'listfacturacion.editar', 'ventas.editar', 'vender.crear']
  const bajaPerms = ['facturacion.eliminar', 'listfacturacion.eliminar', 'ventas.anular']

  fastify.get('/estado-configuracion-sunat', {
    config: { permission: readPerms }
  }, facturacionController.estadoConfiguracion)

  fastify.get('/comprobantes', {
    config: { permission: readPerms }
  }, facturacionController.listarComprobantes)

  fastify.get('/resumen-sunat', {
    config: { permission: readPerms }
  }, facturacionController.resumenSunat)

  fastify.get('/:id/dry-run-sunat', {
    config: { permission: readPerms }
  }, facturacionController.dryRunSunat)

  fastify.post('/enviar-pendientes-sunat', {
    config: { permission: txPerms }
  }, facturacionController.enviarPendientesSunat)

  fastify.post('/:id/transmitir-sunat', {
    config: { permission: txPerms }
  }, facturacionController.transmitirSunat)

  fastify.post('/:id/comunicar-baja', {
    config: { permission: bajaPerms }
  }, facturacionController.comunicarBaja)

  fastify.post('/:id/consultar-baja', {
    config: { permission: readPerms }
  }, facturacionController.consultarBaja)
}

module.exports = facturacionRoutes
