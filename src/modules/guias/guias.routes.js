'use strict'

const controller = require('./controllers/guias.controller')
const { createIdempotencyHook, registerIdempotencyOnSend } = require('../../core/idempotency.hook')

/**
 * Rutas de Guías de Remisión Electrónica (R42, R44, R181-R188)
 * Prefijo: /api/guias (alias /api/guias-remision)
 * Seguridad: Protegido por fastify.authorize (RBAC estricto: guias.*)
 */
async function guiasRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authorize)
  registerIdempotencyOnSend(fastify)
  const idempotency = createIdempotencyHook({ required: false })

  const PERM_VER = ['guias.ver']
  const PERM_CREAR = ['guias.crear']
  const PERM_EDITAR = ['guias.editar']
  const PERM_ELIMINAR = ['guias.eliminar']

  // Listado, catálogos y consultas auxiliares
  fastify.get('/', { config: { permission: PERM_VER } }, controller.listar)
  fastify.get('/catalogos', { config: { permission: PERM_VER } }, controller.obtenerCatalogos)
  fastify.get('/ubigeo', { config: { permission: PERM_VER } }, controller.buscarUbigeo)
  fastify.get('/auditoria', { config: { permission: PERM_VER } }, controller.listarAuditoria)
  fastify.get('/venta/:ventaId', { config: { permission: PERM_VER } }, controller.obtenerVentaParaGuia)

  // Catálogos operativos de transporte
  fastify.get('/conductores', { config: { permission: PERM_VER } }, controller.listarConductores)
  fastify.post('/conductores', { config: { permission: PERM_CREAR } }, controller.crearConductor)
  fastify.get('/vehiculos', { config: { permission: PERM_VER } }, controller.listarVehiculos)
  fastify.post('/vehiculos', { config: { permission: PERM_CREAR } }, controller.crearVehiculo)
  fastify.get('/transportistas', { config: { permission: PERM_VER } }, controller.listarTransportistas)
  fastify.post('/transportistas', { config: { permission: PERM_CREAR } }, controller.crearTransportista)

  // Ciclo de vida GRE
  fastify.post('/', { config: { permission: PERM_CREAR }, preHandler: [idempotency] }, controller.emitir)
  fastify.get('/:id', { config: { permission: PERM_VER } }, controller.obtenerPorId)
  fastify.get('/:id/auditoria', { config: { permission: PERM_VER } }, controller.listarAuditoria)
  fastify.put('/:id/estado', { config: { permission: PERM_EDITAR } }, controller.actualizarEstado)
  fastify.post('/:id/anular', { config: { permission: PERM_ELIMINAR }, preHandler: [idempotency] }, controller.anular)
}

module.exports = guiasRoutes
