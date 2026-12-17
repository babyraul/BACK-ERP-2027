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

  const PERM_VER = ['listcompras.ver', 'compras.ver']
  const PERM_CREAR = ['listcompras.crear', 'compras.crear']
  const PERM_EDITAR = ['listcompras.editar', 'compras.editar']
  const PERM_ANULAR = ['listcompras.anular', 'compras.anular']
  const PERM_PAGAR = ['listcompras.pagar', 'compras.pagar']
  const PERM_RECEPCIONAR = ['listcompras.recepcionar', 'compras.recepcionar']
  const PERM_SIRE = ['listcompras.sire_sync', 'compras.sire_sync']

  // Catálogos y consultas
  fastify.get('/', { config: { permission: PERM_VER } }, controller.listar)
  fastify.get('/catalogos', { config: { permission: PERM_VER } }, controller.obtenerCatalogos)
  fastify.get('/detracciones', { config: { permission: PERM_VER } }, controller.listarCodigosDetraccion)
  fastify.get('/homologacion/:proveedorId', { config: { permission: PERM_VER } }, controller.listarHomologacionProveedor)
  fastify.get('/auditoria', { config: { permission: PERM_VER } }, controller.listarAuditoria)

  // SIRE SUNAT (R41, R69)
  fastify.get('/sire', { config: { permission: PERM_VER } }, controller.listarSire)
  fastify.post('/sire/importar', { config: { permission: PERM_SIRE } }, controller.importarSire)
  fastify.post('/sire/:sireId/conciliar', { config: { permission: PERM_SIRE } }, controller.conciliarSire)

  // Ciclo de vida de compra (R66-R75, R86-R88)
  fastify.post(
    '/parsear-pdf',
    { config: { permission: PERM_CREAR }, bodyLimit: 15 * 1024 * 1024 },
    controller.parsearPdf
  )
  fastify.post('/', { config: { permission: PERM_CREAR }, preHandler: [idempotency] }, controller.crear)
  fastify.post(
    '/:id/procesar',
    { config: { permission: PERM_PAGAR }, preHandler: [idempotency] },
    controller.procesar
  )
  fastify.get('/:id', { config: { permission: PERM_VER } }, controller.obtenerPorId)
  fastify.put('/:id', { config: { permission: PERM_EDITAR } }, controller.editar)
  fastify.get('/:id/auditoria', { config: { permission: PERM_VER } }, controller.listarAuditoria)
  fastify.post('/:id/anular', { config: { permission: PERM_ANULAR }, preHandler: [idempotency] }, controller.anular)
  fastify.post('/:id/nota-credito', { config: { permission: PERM_ANULAR }, preHandler: [idempotency] }, controller.registrarNotaCredito)

  // Recepción en almacén y flujo inverso (R67, R73, R75)
  fastify.post('/:id/recepcionar', { config: { permission: PERM_RECEPCIONAR }, preHandler: [idempotency] }, controller.generarRecepcion)
  fastify.post('/:id/vincular-movimiento', { config: { permission: PERM_RECEPCIONAR } }, controller.vincularMovimientoInverso)
}

module.exports = comprasRoutes
