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
  fastify.get('/', { config: { permission: ['caja_chica.ver', 'caja_chica.administrar'] } }, controller.listarCajas)
  fastify.post('/', { config: { permission: 'caja_chica.administrar' } }, controller.crearCaja)
  fastify.put('/:id', { config: { permission: 'caja_chica.administrar' } }, controller.ajustarFondoFijo)

  // Sesiones (apertura, listado, detalle, cierre/arqueo - R89, R93)
  fastify.post('/:id/sesiones/aperturar', { preHandler: [idempotency], config: { permission: 'caja_chica.aperturar' } }, controller.aperturarSesion)
  fastify.get('/sesiones', { config: { permission: 'caja_chica.ver' } }, controller.listarSesiones)
  fastify.get('/sesiones/:sesionId', { config: { permission: 'caja_chica.ver' } }, controller.obtenerDetalleSesion)
  fastify.post('/sesiones/:sesionId/cerrar', { preHandler: [idempotency], config: { permission: 'caja_chica.cerrar' } }, controller.cerrarSesion)

  // Movimientos (egresos, ingresos/reposiciones, anulación lógica - R90, R91, R92, R94)
  fastify.get('/movimientos', { config: { permission: 'caja_chica.ver' } }, controller.listarMovimientos)
  fastify.post('/sesiones/:sesionId/egresos', { preHandler: [idempotency], config: { permission: 'caja_chica.gastar' } }, controller.registrarEgreso)
  fastify.post('/sesiones/:sesionId/ingresos', { preHandler: [idempotency], config: { permission: 'caja_chica.reembolsar' } }, controller.registrarIngreso)
  fastify.post('/movimientos/:movimientoId/anular', { preHandler: [idempotency], config: { permission: 'caja_chica.anular' } }, controller.anularMovimiento)

  // Reportes y auditoría inmutable (R95, R96)
  fastify.get('/reportes/resumen', { config: { permission: 'caja_chica.ver' } }, controller.reporteResumen)
  fastify.get('/reportes/detallado', { config: { permission: 'caja_chica.ver' } }, controller.reporteDetallado)
  fastify.get('/auditoria', { config: { permission: 'caja_chica.ver' } }, controller.listarAuditoria)
}

module.exports = cajaChicaRoutes
