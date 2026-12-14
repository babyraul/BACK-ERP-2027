'use strict'

const bancosController = require('./controllers/bancos.controller')

/**
 * Rutas para Gestión de Bancos y Cuentas Bancarias
 * Sub-prefijo: /bancos (montado bajo /api por gestion.routes)
 * Seguridad: Protegido por fastify.authorize (RBAC: bancos.ver, bancos.crear, bancos.editar, bancos.eliminar)
 */
async function bancosRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authorize)

  fastify.get('/', bancosController.listar)
  fastify.get('/:id', bancosController.obtenerPorId)
  fastify.post('/', bancosController.crear)
  fastify.put('/:id', bancosController.actualizar)
  fastify.delete('/:id', bancosController.eliminar)
}

module.exports = bancosRoutes
