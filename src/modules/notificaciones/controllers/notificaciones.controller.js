'use strict'

const notificacionesService = require('../services/notificaciones.service')

/**
 * Controlador HTTP para Motor de Notificaciones Enterprise (R142 - R148)
 */
const notificacionesController = {
  // GET /api/notificaciones
  async listar(request, reply) {
    try {
      const { leido, tipo, categoria, severidad, estado, limit, offset, branch_id } = request.query || {}
      const userId = request.user?.id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)
      const branchId = request.user?.active_acceso?.branch_id || request.user?.branch_id || (esSuperAdmin ? (branch_id || null) : null)

      const safeLimit = limit !== undefined ? Math.min(Math.max(1, Number(limit) || 50), 200) : 50
      const safeOffset = offset !== undefined ? Math.max(0, Number(offset) || 0) : 0

      const data = await notificacionesService.listar({
        userId,
        branchId,
        esSuperAdmin,
        leido,
        tipo,
        categoria,
        severidad,
        estado: estado || 'ACTIVA',
        limit: safeLimit,
        offset: safeOffset
      })

      return reply.code(200).send({ success: true, data })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({ success: false, message: error.message })
    }
  },

  // GET /api/notificaciones/resumen
  async resumen(request, reply) {
    try {
      const userId = request.user?.id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)
      const branchId = request.user?.active_acceso?.branch_id || request.user?.branch_id || (esSuperAdmin ? (request.query?.branch_id || null) : null)

      const data = await notificacionesService.obtenerResumen({ userId, branchId, esSuperAdmin })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({ success: false, message: error.message })
    }
  },

  // POST /api/notificaciones/:id/marcar-leida
  async marcarLeida(request, reply) {
    try {
      const { id } = request.params
      const userId = request.user?.id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)
      const branchId = request.user?.active_acceso?.branch_id || request.user?.branch_id || (esSuperAdmin ? (request.query?.branch_id || null) : null)

      const data = await notificacionesService.marcarLeida(id, { userId, branchId, esSuperAdmin })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({ success: false, message: error.message })
    }
  },

  // POST /api/notificaciones/marcar-todas-leidas
  async marcarTodasLeidas(request, reply) {
    try {
      const userId = request.user?.id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)
      const branchId = request.user?.active_acceso?.branch_id || request.user?.branch_id || (esSuperAdmin ? (request.query?.branch_id || null) : null)

      const data = await notificacionesService.marcarTodasLeidas({ userId, branchId, esSuperAdmin })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({ success: false, message: error.message })
    }
  },

  // POST /api/notificaciones/evaluar-inventario (Ejecución manual bajo demanda, R146)
  async evaluarInventario(request, reply) {
    try {
      const branchId = request.user?.es_super_admin
        ? request.body?.branch_id || null
        : request.user?.active_acceso?.branch_id || request.user?.branch_id

      const data = await notificacionesService.ejecutarEvaluacionInventario({
        branchId,
        logger: request.log
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({ success: false, message: error.message })
    }
  }
}

module.exports = notificacionesController
