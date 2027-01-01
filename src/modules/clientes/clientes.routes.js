'use strict'

const clientesController = require('./controllers/clientes.controller')

/**
 * Rutas CRUD para Clientes
 * Prefijo: /api/clientes
 * Arquitectura: Vertical Slice / Domain-Driven Design
 * Seguridad: Protegido por fastify.authorize (RBAC: clientes.ver, clientes.crear, clientes.editar, clientes.eliminar)
 */
async function clientesRoutes(fastify) {
  // Asegura autenticación y autorización RBAC dinámica
  fastify.addHook('preHandler', fastify.authorize)

  // Endpoints REST de Clientes
  fastify.get('/', {
    config: { permission: ['clientes.ver', 'vender.ver', 'ventas.ver', 'facturacion.ver', 'cuecobrar.ver'] }
  }, clientesController.listar)
  fastify.get('/:id', {
    config: { permission: ['clientes.ver', 'vender.ver', 'ventas.ver', 'facturacion.ver', 'cuecobrar.ver'] }
  }, clientesController.obtenerPorId)
  fastify.post('/', clientesController.crear)
  fastify.put('/:id', clientesController.actualizar)
  fastify.patch('/:id/reactivar', {
    config: { permission: ['clientes.editar', 'clientes.eliminar'] }
  }, clientesController.reactivar)
  fastify.delete('/:id', clientesController.eliminar) // Inactivación visual (Soft delete)
}

module.exports = clientesRoutes
