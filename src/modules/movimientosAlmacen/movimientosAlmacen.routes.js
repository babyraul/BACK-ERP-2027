'use strict'

const controller = require('./controllers/movimientosAlmacen.controller')
const { createIdempotencyHook, registerIdempotencyOnSend } = require('../../core/idempotency.hook')

/**
 * Rutas del Módulo de Movimiento de Almacén
 * Prefijo: /api/movalmacen
 * Arquitectura: Vertical Slice / Domain-Driven Design
 * Seguridad: Protegido por fastify.authorize (RBAC dinámico: movalmacen.ver, movalmacen.crear, movalmacen.editar, movalmacen.eliminar, movalmacen.procesar, movalmacen.aprobar)
 */
async function movimientosAlmacenRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authorize)
  registerIdempotencyOnSend(fastify)
  const idempotency = createIdempotencyHook({ required: false })

  fastify.get('/', controller.list)
  fastify.get('/catalogos', controller.catalogos)
  fastify.get('/:id', controller.getById)
  fastify.get('/:id/auditoria', controller.auditoria)

  fastify.post('/', controller.createCabecera)
  fastify.post('/desde-compra/:compraId', controller.createFromCompra)
  fastify.put('/:id', controller.updateCabecera)
  fastify.patch('/:id', controller.updateCabecera)
  fastify.delete('/:id', controller.anular)

  fastify.post('/:id/detalles', controller.addDetalle)
  fastify.put('/:id/detalles/bulk', controller.bulkUpdateDetalles)
  fastify.delete('/:id/detalles/:detId', controller.deleteDetalle)

  fastify.post('/:id/procesar', { preHandler: [idempotency], config: { permission: 'movalmacen.procesar' } }, controller.procesar)
  fastify.post('/:id/despachar', { preHandler: [idempotency], config: { permission: 'movalmacen.procesar' } }, controller.despachar)
  fastify.post(
    '/:id/recepcionar',
    { preHandler: [idempotency], config: { permission: ['movalmacen.aprobar', 'movalmacen.procesar'] } },
    controller.recepcionar
  )
  fastify.post(
    '/:id/revertir-transito',
    { preHandler: [idempotency], config: { permission: ['movalmacen.aprobar', 'movalmacen.eliminar'] } },
    controller.revertirTransito
  )
}

module.exports = movimientosAlmacenRoutes
