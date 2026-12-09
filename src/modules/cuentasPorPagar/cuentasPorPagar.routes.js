'use strict'

const controller = require('./controllers/cuentasPorPagar.controller')
const { createIdempotencyHook, registerIdempotencyOnSend } = require('../../core/idempotency.hook')

/**
 * Rutas de Cuentas por Pagar Centralizadas (R64, R76 - R86)
 * Prefijo: /api/cuepagar (alias /api/cuentas-por-pagar)
 * Seguridad: RBAC oficial del módulo CUEPAGAR (cuepagar.ver, cuepagar.pagar, cuepagar.reprogramar, cuepagar.extornar, cuepagar.pagar_desde_caja_turno)
 */
async function cuentasPorPagarRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authorize)
  registerIdempotencyOnSend(fastify)
  const idempotency = createIdempotencyHook({ required: false })

  fastify.get('/', { config: { permission: 'cuepagar.ver' } }, controller.listar)
  fastify.get('/antiguedad', { config: { permission: 'cuepagar.ver' } }, controller.antiguedad)
  fastify.get('/reporte-detallado', { config: { permission: 'cuepagar.ver' } }, controller.reporteDetallado)
  fastify.get('/bancos', { config: { permission: 'cuepagar.ver' } }, controller.listarBancos)
  fastify.get('/:id', { config: { permission: 'cuepagar.ver' } }, controller.obtenerPorId)
  fastify.get('/:id/auditoria', { config: { permission: 'cuepagar.ver' } }, controller.listarAuditoria)

  fastify.post(
    '/:id/cuotas/:detalleId/pagar',
    { preHandler: [idempotency], config: { permission: 'cuepagar.pagar' } },
    controller.pagarCuota
  )
  fastify.post(
    '/pago-masivo',
    { preHandler: [idempotency], config: { permission: 'cuepagar.pagar' } },
    controller.pagoMasivo
  )
  fastify.put(
    '/:id/reprogramar',
    { config: { permission: 'cuepagar.reprogramar' } },
    controller.reprogramar
  )
  fastify.post(
    '/:id/cuotas/:detalleId/extornar',
    { preHandler: [idempotency], config: { permission: 'cuepagar.extornar' } },
    controller.extornar
  )
}

module.exports = cuentasPorPagarRoutes
