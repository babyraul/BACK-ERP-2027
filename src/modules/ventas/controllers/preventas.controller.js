'use strict'

const preventasService = require('../services/preventas.service')

/**
 * Controlador HTTP para Pre-Ventas
 */
const preventasController = {
  // GET /api/preventas
  async listar(request, reply) {
    try {
      const { fecha_inicio, fecha_fin, estado, q, limit, offset } = request.query
      const branchId = request.user?.branch_id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      // Límite defensivo de seguridad: default 200, máximo 500 por consulta
      const safeLimit = limit !== undefined ? Math.min(Math.max(1, Number(limit) || 200), 500) : 200
      const safeOffset = offset !== undefined ? Math.max(0, Number(offset) || 0) : 0

      const preventas = await preventasService.listarPreventas({
        fechaInicio: fecha_inicio,
        fechaFin: fecha_fin,
        estado,
        q,
        branchId,
        esSuperAdmin,
        limit: safeLimit,
        offset: safeOffset
      })

      return reply.code(200).send({
        success: true,
        data: preventas,
        total: preventas.length,
        limit: safeLimit,
        offset: safeOffset
      })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({ success: false, message: 'Error al consultar preventas: ' + error.message })
    }
  },

  // GET /api/preventas/:id
  async obtenerPorId(request, reply) {
    try {
      const { id } = request.params
      const branchId = request.user?.branch_id || null
      const esSuperAdmin = Boolean(request.user?.es_super_admin)
      const data = await preventasService.obtenerPreventaPorId(id, { branchId, esSuperAdmin })

      return reply.code(200).send({
        success: true,
        data
      })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({ success: false, message: error.message || 'Error al consultar detalle de preventa' })
    }
  },

  // POST /api/preventas
  async crear(request, reply) {
    try {
      const branchId = request.user?.branch_id
      const usuarioId = request.user?.id
      const empresaId = request.user?.empresa_id || null

      const result = await preventasService.crearPreventa(request.body, { branchId, usuarioId, empresaId })

      return reply.code(201).send({
        success: true,
        message: 'Pre-venta registrada exitosamente',
        data: {
          id: result.id,
          codigo: `PRE-${String(result.id).slice(0, 8)}`,
          ...result
        }
      })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({ success: false, message: error.message || 'Error al registrar pre-venta' })
    }
  },

  // PUT /api/preventas/:id
  async actualizar(request, reply) {
    try {
      const { id } = request.params
      const empresaId = request.user?.empresa_id || null
      const branchId = request.user?.branch_id || null
      const esSuperAdmin = Boolean(request.user?.es_super_admin)
      const result = await preventasService.actualizarPreventa(id, request.body, { empresaId, branchId, esSuperAdmin })

      return reply.code(200).send({
        success: true,
        message: 'Pre-venta actualizada correctamente',
        data: result
      })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({
        success: false,
        message: 'Error al actualizar pre-venta: ' + (error.message || 'Error interno del servidor')
      })
    }
  },

  // DELETE /api/preventas/:id (Soft delete / Anulación)
  async anular(request, reply) {
    try {
      const { id } = request.params
      const branchId = request.user?.branch_id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      const result = await preventasService.anularPreventa(id, { branchId, esSuperAdmin })

      return reply.code(200).send({
        success: true,
        message: 'Pre-venta anulada correctamente',
        data: result
      })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({
        success: false,
        message: 'Error al anular la pre-venta: ' + error.message
      })
    }
  }
}

module.exports = preventasController
