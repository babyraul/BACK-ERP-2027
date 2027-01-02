'use strict'

const controller = require('./controllers/cotizaciones.controller')

/**
 * Rutas del Módulo Cotizaciones Comerciales
 * Prefijo: /api/cotizaciones
 */
async function cotizacionesRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authorize)

  fastify.get('/', { config: { permission: 'cotizaciones.ver' } }, controller.listar)
  fastify.get('/:id', { config: { permission: 'cotizaciones.ver' } }, controller.obtenerPorId)
  fastify.post('/', { config: { permission: 'cotizaciones.crear' } }, controller.crear)
  fastify.put('/:id', { config: { permission: 'cotizaciones.editar' } }, controller.actualizar)
  fastify.patch(
    '/:id/estado',
    { config: { permission: ['cotizaciones.editar', 'cotizaciones.eliminar'] } },
    controller.cambiarEstado
  )
  fastify.post('/:id/duplicar', { config: { permission: 'cotizaciones.crear' } }, controller.duplicar)
  fastify.post('/:id/enviar-correo', { config: { permission: 'cotizaciones.ver' } }, controller.enviarCorreo)
  fastify.post('/:id/enviar-whatsapp', { config: { permission: 'cotizaciones.ver' } }, controller.enviarWhatsApp)
}

module.exports = cotizacionesRoutes
