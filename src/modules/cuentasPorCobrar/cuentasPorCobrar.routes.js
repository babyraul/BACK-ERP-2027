'use strict'

const controller = require('./controllers/cuentasPorCobrar.controller')
const { createIdempotencyHook, registerIdempotencyOnSend } = require('../../core/idempotency.hook')

/**
 * Rutas de Cuentas por Cobrar (R170 - R173)
 * Prefijo: /api/cuecobrar (alias /api/cuentas-por-cobrar)
 * Seguridad: RBAC oficial del módulo CUECOBRAR (cuecobrar.ver, cuecobrar.cobrar, cuecobrar.reprogramar, cuecobrar.extornar, cuecobrar.cobrar_en_caja_turno)
 */
async function cuentasPorCobrarRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authorize)
  registerIdempotencyOnSend(fastify)
  const idempotency = createIdempotencyHook({ required: false })

  fastify.get('/', { config: { permission: 'cuecobrar.ver' } }, controller.listar)
  fastify.get('/antiguedad', { config: { permission: 'cuecobrar.ver' } }, controller.antiguedad)
  fastify.get('/reporte-detallado', { config: { permission: 'cuecobrar.ver' } }, controller.reporteDetallado)
  fastify.get('/bancos', { config: { permission: 'cuecobrar.ver' } }, controller.listarBancos)
  fastify.get('/lineas-credito', { config: { permission: 'cuecobrar.ver' } }, controller.listarLineasCredito)
  fastify.get('/lineas-credito/:clienteId/auditoria', { config: { permission: 'cuecobrar.ver' } }, controller.listarAuditoriaLineaCredito)
  fastify.put('/lineas-credito/:clienteId', { config: { permission: 'cuecobrar.gestionar_lineas_credito' } }, controller.actualizarLineaCredito)
  fastify.get('/:id', { config: { permission: 'cuecobrar.ver' } }, controller.obtenerPorId)
  fastify.get('/:id/auditoria', { config: { permission: 'cuecobrar.ver' } }, controller.listarAuditoria)

  fastify.post(
    '/:id/cuotas/:detalleId/cobrar',
    { preHandler: [idempotency], config: { permission: 'cuecobrar.cobrar' } },
    controller.cobrarCuota
  )
  fastify.post(
    '/cobro-masivo',
    { preHandler: [idempotency], config: { permission: 'cuecobrar.cobrar' } },
    controller.cobroMasivo
  )
  fastify.put(
    '/:id/reprogramar',
    { config: { permission: 'cuecobrar.reprogramar' } },
    controller.reprogramar
  )
  fastify.post(
    '/:id/cuotas/:detalleId/extornar',
    { preHandler: [idempotency], config: { permission: 'cuecobrar.extornar' } },
    controller.extornar
  )
}

module.exports = cuentasPorCobrarRoutes
