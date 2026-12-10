'use strict'

const controller = require('./controllers/cajaChica.controller')
const { createIdempotencyHook, registerIdempotencyOnSend } = require('../../core/idempotency.hook')

/**
 * Rutas de Caja Chica Enterprise (R89 - R96)
 * Prefijo: /api/caja-chica
 * Arquitectura: Vertical Slice / Domain-Driven Design
 * Seguridad: Protegido por fastify.authorize (RBAC dinámico: caja-chica.ver, caja-chica.crear, caja-chica.editar, caja-chica.eliminar)
 */
async function cajaChicaRoutes(fastify) {
  // Asegura autenticación y autorización RBAC dinámica
  fastify.addHook('preHandler', fastify.authorize)
  registerIdempotencyOnSend(fastify)
  const idempotency = createIdempotencyHook({ required: false })

  // Cajas chicas (maestro y administración de fondo fijo - R89)
  fastify.get('/', controller.listarCajas)
  fastify.post('/', controller.crearCaja)
  fastify.put('/:id', controller.ajustarFondoFijo)

  // Sesiones (apertura, listado, detalle, cierre/arqueo - R89, R93)
  fastify.post('/:id/sesiones/aperturar', { preHandler: [idempotency] }, controller.aperturarSesion)
  fastify.get('/sesiones', controller.listarSesiones)
  fastify.get('/sesiones/:sesionId', controller.obtenerDetalleSesion)
  fastify.post('/sesiones/:sesionId/cerrar', { preHandler: [idempotency] }, controller.cerrarSesion)

  // Movimientos (egresos, ingresos/reposiciones, anulación lógica - R90, R91, R92, R94)
  fastify.get('/movimientos', controller.listarMovimientos)
  fastify.post('/sesiones/:sesionId/egresos', { preHandler: [idempotency] }, controller.registrarEgreso)
  fastify.post('/sesiones/:sesionId/ingresos', { preHandler: [idempotency] }, controller.registrarIngreso)
  fastify.post('/movimientos/:movimientoId/anular', { preHandler: [idempotency] }, controller.anularMovimiento)

  // Reportes y auditoría inmutable (R95, R96)
  fastify.get('/reportes/resumen', controller.reporteResumen)
  fastify.get('/reportes/detallado', controller.reporteDetallado)
  fastify.get('/auditoria', controller.listarAuditoria)
}

module.exports = cajaChicaRoutes
