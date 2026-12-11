'use strict'

const cajasController = require('./controllers/cajas.controller')

/**
 * Rutas especializadas para la Gestión de Cajas, Turnos, Arqueos y Cierres
 * Prefijo: /api/cajas
 * Arquitectura: Vertical Slice / Domain-Driven Design
 * Seguridad:
 *  - Configuración de cajas y series (módulo CAJA): caja.ver, caja.crear, caja.editar, caja.eliminar
 *  - Turnos, movimientos, arqueos y cierres (módulo CAJAS): cajas.ver, cajas.crear, cajas.editar
 */
async function cajasRoutes(fastify) {
  // Verificación de autenticación y autorización RBAC dinámica
  fastify.addHook('preHandler', fastify.authorize)

  // 1. Series y Correlativos de Caja (Configuración -> módulo CAJA)
  fastify.get('/', { config: { permission: ['caja.ver', 'cajas.ver'] } }, cajasController.listar)
  fastify.get('/configuradas', { config: { permission: ['cajas.ver', 'caja.ver'] } }, cajasController.listarConfiguradas)
  fastify.get('/validar-serie', { config: { permission: ['caja.ver', 'caja.crear', 'caja.editar'] } }, cajasController.validarSerie)
  fastify.post('/', { config: { permission: 'caja.crear' } }, cajasController.crear)
  fastify.put('/:id', { config: { permission: 'caja.editar' } }, cajasController.actualizar)
  fastify.patch('/grupo/estado', { config: { permission: ['caja.eliminar', 'caja.editar'] } }, cajasController.cambiarEstadoGrupo)
  fastify.delete('/:id', { config: { permission: 'caja.eliminar' } }, cajasController.eliminar) // Inactivación visual (Soft delete)

  // 2. Gestión de Turnos de Caja (Administración -> módulo CAJAS)
  fastify.get('/turnos', { config: { permission: 'cajas.ver' } }, cajasController.listarTurnos)
  fastify.get('/turnos/activo', { config: { permission: ['cajas.ver', 'vender.ver', 'vender.crear', 'movalmacen.ver', 'movalmacen.procesar'] } }, cajasController.obtenerTurnoActivo)
  fastify.get('/turnos/:id', { config: { permission: 'cajas.ver' } }, cajasController.obtenerTurnoDetalle)
  fastify.post('/turnos/apertura', { config: { permission: 'cajas.crear' } }, cajasController.aperturarTurno)

  // 3. Movimientos Manuales (Ingresos / Egresos) y Arqueos
  fastify.get('/turnos/:id/movimientos', { config: { permission: 'cajas.ver' } }, cajasController.listarMovimientos)
  fastify.post('/turnos/:id/movimientos', { config: { permission: ['cajas.crear', 'cajas.editar'] } }, cajasController.registrarMovimiento)
  fastify.get('/movimientos/:movimientoId/arqueo', { config: { permission: 'cajas.ver' } }, cajasController.obtenerArqueoMovimiento)
  fastify.get('/turnos/:id/arqueos', { config: { permission: 'cajas.ver' } }, cajasController.listarArqueosTurno)

  // 4. Cierre de Turno y Conciliación Final
  fastify.post('/turnos/:id/cierre', { config: { permission: ['cajas.editar', 'cajas.crear'] } }, cajasController.cerrarTurno)
}

module.exports = cajasRoutes
