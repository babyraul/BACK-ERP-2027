'use strict'

const permisosController = require('./controllers/permisos.controller')

/**
 * Rutas para Gestión del Catálogo de Permisos y Permisos Especiales (R10B)
 * Sub-prefijo: /permisos (montado bajo /api por gestion.routes)
 */
async function permisosRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authorize)

  fastify.get('/', { config: { permission: 'roles.ver' } }, permisosController.listar)
  fastify.get('/:id', { config: { permission: 'roles.ver' } }, permisosController.obtenerPorId)
  fastify.post('/', { config: { permission: 'roles.editar' } }, permisosController.crear)
  fastify.post('/sync-especiales', { config: { permission: 'roles.editar' } }, permisosController.sincronizarEspeciales)
  fastify.put('/:id', { config: { permission: 'roles.editar' } }, permisosController.actualizar)
  fastify.delete('/:id', { config: { permission: ['roles.eliminar', 'roles.editar'] } }, permisosController.eliminar)
}

module.exports = permisosRoutes
