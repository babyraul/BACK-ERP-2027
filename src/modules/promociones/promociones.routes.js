'use strict'

const controller = require('./controllers/promociones.controller')

/**
 * Rutas del Módulo Promociones y Descuentos
 * Prefijo: /api/promociones
 */
async function promocionesRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authorize)

  fastify.get('/', { config: { permission: 'promociones.ver' } }, controller.listar)
  fastify.get('/presentaciones-buscar', { config: { permission: 'promociones.ver' } }, controller.buscarPresentaciones)
  fastify.get('/clientes', { config: { permission: 'promociones.ver' } }, controller.listarClientes)
  fastify.put(
    '/clientes/:clienteId',
    { config: { permission: ['promociones.editar', 'promociones.configurar_politica'] } },
    controller.actualizarDescuentoCliente
  )
  fastify.get('/politica', { config: { permission: ['promociones.ver', 'vender.ver'] } }, controller.obtenerPolitica)
  fastify.put('/politica', { config: { permission: 'promociones.configurar_politica' } }, controller.actualizarPolitica)
  fastify.get('/auditoria', { config: { permission: 'promociones.ver' } }, controller.listarAuditoria)

  fastify.post('/', { config: { permission: 'promociones.crear' } }, controller.crear)
  fastify.put('/:id', { config: { permission: 'promociones.editar' } }, controller.actualizar)
  fastify.patch(
    '/:id/estado',
    { config: { permission: ['promociones.editar', 'promociones.eliminar'] } },
    controller.cambiarEstado
  )
}

module.exports = promocionesRoutes
