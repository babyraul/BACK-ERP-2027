'use strict'

const controller = require('./controllers/compras.controller')
const { createIdempotencyHook, registerIdempotencyOnSend } = require('../../core/idempotency.hook')

/**
 * Rutas de Compras Enterprise y Conciliación SIRE (R40-R41, R65-R75, R86-R88)
 * Prefijo: /api/compras (alias /api/listcompras)
 * Seguridad: RBAC oficial del módulo LISTCOMPRAS
 *   (listcompras.ver, listcompras.crear, listcompras.editar, listcompras.eliminar,
 *    listcompras.anular, listcompras.sire_sync, listcompras.recepcionar)
 */
async function comprasRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authorize)
  registerIdempotencyOnSend(fastify)
  const idempotency = createIdempotencyHook({ required: false })

  // Catálogos y consultas
  fastify.get('/', { config: { permission: 'listcompras.ver' } }, controller.listar)
  fastify.get('/detracciones', { config: { permission: 'listcompras.ver' } }, controller.listarCodigosDetraccion)
  fastify.get('/auditoria', { config: { permission: 'listcompras.ver' } }, controller.listarAuditoria)

  // SIRE SUNAT (R41, R69)
  fastify.get('/sire', { config: { permission: 'listcompras.ver' } }, controller.listarSire)
  fastify.post('/sire/importar', { config: { permission: 'listcompras.sire_sync' } }, controller.importarSire)
  fastify.post('/sire/:sireId/conciliar', { config: { permission: 'listcompras.sire_sync' } }, controller.conciliarSire)

  // Ciclo de vida de compra (R66-R75, R86-R88)
  fastify.post(
    '/',
    { preHandler: [idempotency], config: { permission: 'listcompras.crear' } },
    controller.crear
  )
  fastify.get('/:id', { config: { permission: 'listcompras.ver' } }, controller.obtenerPorId)
  fastify.get('/:id/auditoria', { config: { permission: 'listcompras.ver' } }, controller.listarAuditoria)
  fastify.post(
    '/:id/anular',
    { preHandler: [idempotency], config: { permission: 'listcompras.anular' } },
    controller.anular
  )
  fastify.post(
    '/:id/nota-credito',
    { preHandler: [idempotency], config: { permission: 'listcompras.anular' } },
    controller.registrarNotaCredito
  )

  // Recepción en almacén y flujo inverso (R67, R73, R75)
  fastify.post(
    '/:id/recepcionar',
    { preHandler: [idempotency], config: { permission: 'listcompras.recepcionar' } },
    controller.generarRecepcion
  )
  fastify.post(
    '/:id/vincular-movimiento',
    { config: { permission: 'listcompras.recepcionar' } },
    controller.vincularMovimientoInverso
  )
}

module.exports = comprasRoutes
