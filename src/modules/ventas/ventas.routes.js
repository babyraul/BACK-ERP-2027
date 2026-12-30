'use strict'

const ventasController = require('./controllers/ventas.controller')
const { createIdempotencyHook, registerIdempotencyOnSend } = require('../../core/idempotency.hook')

/**
 * Rutas Transaccionales para Ventas Finales y Facturación
 * Prefijo: /api/ventas
 * Arquitectura: Vertical Slice / Domain-Driven Design
 * Seguridad: Protegido por fastify.authorize (RBAC integrado y compatibilidad multi-permiso)
 */
async function ventasRoutes(fastify) {
  // PreHandler RBAC global para todo el módulo de ventas
  fastify.addHook('preHandler', fastify.authorize)
  registerIdempotencyOnSend(fastify)
  const idempotency = createIdempotencyHook({ required: false })

  // 1. Listar ventas con filtros y paginación defensiva
  fastify.get('/', ventasController.listar)

  // 1B. Consultar descuento predefinido vigente por presentación (R243)
  fastify.get('/descuentos-predefinidos/:presentacionId', {
    config: { permission: ['vender.ver', 'ventas.ver', 'facturacion.ver', 'listventas.ver'] }
  }, ventasController.obtenerDescuentoPredefinido)

  // 2. Obtener detalle completo de la venta
  fastify.get('/:id', ventasController.obtenerPorId)

  // 3. Transacción final de Venta (Cobro de Preventa + Generación Comprobante)
  fastify.post('/', { preHandler: [idempotency] }, ventasController.crear)

  // 4. Anular venta emitida (Baja lógica / Inactivación y restitución de stock)
  fastify.post('/:id/anular', {
    preHandler: [idempotency],
    config: { permission: ['ventas.anular', 'facturacion.eliminar', 'listventas.eliminar', 'vender.eliminar'] }
  }, ventasController.anular)
}

module.exports = ventasRoutes

