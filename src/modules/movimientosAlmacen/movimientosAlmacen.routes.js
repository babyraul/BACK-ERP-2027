'use strict'

const controller = require('./controllers/movimientosAlmacen.controller')

/**
 * Rutas del Módulo de Movimiento de Almacén
 * Prefijo: /api/movalmacen
 * Arquitectura: Vertical Slice / Domain-Driven Design
 * Seguridad: Protegido por fastify.authorize (RBAC dinámico: movalmacen.ver, movalmacen.crear, movalmacen.editar, movalmacen.eliminar, movalmacen.procesar)
 */
async function movimientosAlmacenRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authorize)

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

  fastify.post('/:id/procesar', { config: { permission: 'movalmacen.procesar' } }, controller.procesar)
}

module.exports = movimientosAlmacenRoutes
