'use strict'

const controller = require('./controllers/compras.controller')
const { createIdempotencyHook, registerIdempotencyOnSend } = require('../../core/idempotency.hook')

/**
 * Rutas de Compras Enterprise y Conciliación SIRE (R40-R41, R65-R75, R86-R88)
 * Prefijo: /api/compras (alias /api/listcompras)
 * Arquitectura: Vertical Slice / Domain-Driven Design
 * Seguridad: Protegido por fastify.authorize (RBAC dinámico: compras.* / listcompras.*)
 */
async function comprasRoutes(fastify) {
  // Asegura autenticación y autorización RBAC dinámica
  fastify.addHook('preHandler', fastify.authorize)
  registerIdempotencyOnSend(fastify)
  const idempotency = createIdempotencyHook({ required: false })

  // Catálogos y consultas
  fastify.get('/', controller.listar)
  fastify.get('/detracciones', controller.listarCodigosDetraccion)
  fastify.get('/auditoria', controller.listarAuditoria)

  // SIRE SUNAT (R41, R69)
  fastify.get('/sire', controller.listarSire)
  fastify.post('/sire/importar', controller.importarSire)
  fastify.post('/sire/:sireId/conciliar', controller.conciliarSire)

  // Ciclo de vida de compra (R66-R75, R86-R88)
  fastify.post('/', { preHandler: [idempotency] }, controller.crear)
  fastify.get('/:id', controller.obtenerPorId)
  fastify.get('/:id/auditoria', controller.listarAuditoria)
  fastify.post('/:id/anular', { preHandler: [idempotency] }, controller.anular)
  fastify.post('/:id/nota-credito', { preHandler: [idempotency] }, controller.registrarNotaCredito)

  // Recepción en almacén y flujo inverso (R67, R73, R75)
  fastify.post('/:id/recepcionar', { preHandler: [idempotency] }, controller.generarRecepcion)
  fastify.post('/:id/vincular-movimiento', controller.vincularMovimientoInverso)
}

module.exports = comprasRoutes
