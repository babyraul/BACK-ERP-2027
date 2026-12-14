'use strict'

const controller = require('./controllers/cajaChica.controller')
const { createIdempotencyHook, registerIdempotencyOnSend } = require('../../core/idempotency.hook')

/**
 * Rutas de Caja Chica Enterprise (R89 - R96, R189 - R204)
 * Prefijo: /api/caja-chica
 * Arquitectura: Vertical Slice / Domain-Driven Design
 * Seguridad: Protegido por fastify.authorize (RBAC dinámico: caja_chica.*)
 */
async function cajaChicaRoutes(fastify) {
  // Asegura autenticación y autorización RBAC dinámica
  fastify.addHook('preHandler', fastify.authorize)
  registerIdempotencyOnSend(fastify)
  const idempotency = createIdempotencyHook({ required: true })

  // Categorías operativas de gasto (R197, R204)
  fastify.get('/categorias', { config: { permission: ['caja_chica.ver', 'caja_chica.administrar'] } }, controller.listarCategorias)
  fastify.post('/categorias', { config: { permission: 'caja_chica.administrar' } }, controller.crearCategoria)
  fastify.put('/categorias/:id', { config: { permission: 'caja_chica.administrar' } }, controller.actualizarCategoria)
  fastify.delete('/categorias/:id', { config: { permission: 'caja_chica.administrar' } }, controller.inactivarCategoria)

  // Cajas chicas (maestro y administración de fondo fijo - R89, R204)
  fastify.get('/', { config: { permission: ['caja_chica.ver', 'caja_chica.administrar'] } }, controller.listarCajas)
  fastify.post('/', { config: { permission: 'caja_chica.administrar' } }, controller.crearCaja)
  fastify.put('/:id', { config: { permission: 'caja_chica.administrar' } }, controller.ajustarFondoFijo)

  // Sesiones (apertura, listado, detalle, rendición, cierre/arqueo - R89, R93, R203)
  fastify.post('/:id/sesiones/aperturar', { preHandler: [idempotency], config: { permission: 'caja_chica.aperturar' } }, controller.aperturarSesion)
  fastify.get('/sesiones', { config: { permission: 'caja_chica.ver' } }, controller.listarSesiones)
  fastify.get('/sesiones/:sesionId', { config: { permission: 'caja_chica.ver' } }, controller.obtenerDetalleSesion)
  fastify.get('/sesiones/:sesionId/rendicion', { config: { permission: 'caja_chica.ver' } }, controller.obtenerHojaRendicion)
  fastify.post('/sesiones/:sesionId/cerrar', { preHandler: [idempotency], config: { permission: 'caja_chica.cerrar' } }, controller.cerrarSesion)

  // Vales provisionales / entregas a rendir (R200)
  fastify.get('/vales', { config: { permission: 'caja_chica.ver' } }, controller.listarVales)
  fastify.get('/sesiones/:sesionId/vales', { config: { permission: 'caja_chica.ver' } }, controller.listarVales)
  fastify.post('/sesiones/:sesionId/vales', { preHandler: [idempotency], config: { permission: 'caja_chica.gastar' } }, controller.entregarVale)
  fastify.post('/vales/:valeId/rendir', { preHandler: [idempotency], config: { permission: 'caja_chica.gastar' } }, controller.rendirVale)
  fastify.post('/vales/:valeId/anular', { preHandler: [idempotency], config: { permission: 'caja_chica.anular' } }, controller.anularVale)

  // Movimientos (egresos, ingresos/reposiciones, revisión, puente Compras, anulación lógica - R90..R94, R201..R203)
  fastify.get('/movimientos', { config: { permission: 'caja_chica.ver' } }, controller.listarMovimientos)
  fastify.post('/sesiones/:sesionId/egresos', { preHandler: [idempotency], config: { permission: 'caja_chica.gastar' } }, controller.registrarEgreso)
  fastify.post('/sesiones/:sesionId/ingresos', { preHandler: [idempotency], config: { permission: 'caja_chica.reembolsar' } }, controller.registrarIngreso)
  fastify.patch('/movimientos/:movimientoId/revision', { config: { permission: 'caja_chica.administrar' } }, controller.revisarMovimiento)
  fastify.post('/movimientos/:movimientoId/enviar-a-compras', { preHandler: [idempotency], config: { permission: ['listcompras.crear', 'caja_chica.ver'] } }, controller.enviarMovimientoACompras)
  fastify.post('/movimientos/:movimientoId/anular', { preHandler: [idempotency], config: { permission: 'caja_chica.anular' } }, controller.anularMovimiento)

  // Reportes y auditoría inmutable (R95, R96)
  fastify.get('/reportes/resumen', { config: { permission: 'caja_chica.ver' } }, controller.reporteResumen)
  fastify.get('/reportes/detallado', { config: { permission: 'caja_chica.ver' } }, controller.reporteDetallado)
  fastify.get('/auditoria', { config: { permission: 'caja_chica.ver' } }, controller.listarAuditoria)
}

module.exports = cajaChicaRoutes
