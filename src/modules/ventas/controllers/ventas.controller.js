'use strict'

const ventasService = require('../services/ventas.service')
const { db } = require('../../../db')
const { sql } = require('drizzle-orm')

/**
 * Controlador HTTP para Ventas
 */
const ventasController = {
  // GET /api/ventas/descuentos-predefinidos/:presentacionId
  async obtenerDescuentoPredefinido(request, reply) {
    try {
      const { presentacionId } = request.params
      if (!presentacionId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(presentacionId)) {
        return reply.code(200).send({ success: true, data: null })
      }
      const empresaId = request.user?.empresa_id || null
      const branchId = request.user?.branch_id || null

      const result = await db.execute(sql`
        SELECT id, presentacion_id, tipo_calculo, valor, motivo, fecha_inicio, fecha_fin
        FROM presentaciones_descuentos
        WHERE presentacion_id = ${presentacionId}
          AND activo = true
          AND valor > 0
          AND (fecha_inicio IS NULL OR fecha_inicio <= NOW())
          AND (fecha_fin IS NULL OR fecha_fin >= NOW())
          AND (empresa_id IS NULL OR empresa_id = ${empresaId})
          AND (branch_id IS NULL OR branch_id = ${branchId})
        ORDER BY updated_at DESC, created_at DESC
        LIMIT 1
      `)

      const rows = Array.isArray(result) ? result : (result?.rows || [])
      return reply.code(200).send({ success: true, data: rows[0] || null })
    } catch (error) {
      request.log.error(error)
      return reply.code(200).send({ success: true, data: null })
    }
  },

  // GET /api/ventas
  async listar(request, reply) {
    try {
      const { fecha_inicio, fecha_fin, estado, tipo_documento, excluir_vales, q, limit, offset } = request.query
      const branchId = request.user?.branch_id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      // Límite defensivo de seguridad: default 200, máximo 500 por consulta
      const safeLimit = limit !== undefined ? Math.min(Math.max(1, Number(limit) || 200), 500) : 200
      const safeOffset = offset !== undefined ? Math.max(0, Number(offset) || 0) : 0

      const ventas = await ventasService.listarVentas({
        fechaInicio: fecha_inicio,
        fechaFin: fecha_fin,
        estado,
        tipoDocumento: tipo_documento,
        excluirVales: excluir_vales === 'true' || excluir_vales === true,
        q,
        branchId,
        esSuperAdmin,
        limit: safeLimit,
        offset: safeOffset
      })

      return reply.code(200).send({
        success: true,
        data: ventas,
        total: ventas.length,
        limit: safeLimit,
        offset: safeOffset
      })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({ success: false, message: 'Error al listar ventas: ' + error.message })
    }
  },

  // GET /api/ventas/:id
  async obtenerPorId(request, reply) {
    try {
      const { id } = request.params
      const branchId = request.user?.branch_id || null
      const esSuperAdmin = Boolean(request.user?.es_super_admin)
      const data = await ventasService.obtenerVentaPorId(id, { branchId, esSuperAdmin })

      return reply.code(200).send({
        success: true,
        data
      })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({ success: false, message: error.message || 'Error al consultar venta' })
    }
  },

  // POST /api/ventas
  async crear(request, reply) {
    try {
      const branchId = request.user?.branch_id
      const usuarioId = request.user?.id
      const empresaId = request.user?.empresa_id || null
      const ipOrigen = request.ip || null
      const permisos = Array.isArray(request.user?.permisos) ? request.user.permisos : []
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      const ventaRegistrada = await ventasService.registrarVenta(request.body, {
        branchId,
        usuarioId,
        empresaId,
        ipOrigen,
        permisos,
        esSuperAdmin
      })

      return reply.code(201).send({
        success: true,
        message: 'Venta registrada y comprobante emitido exitosamente',
        data: ventaRegistrada
      })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({ success: false, message: error.message || 'Error al procesar venta' })
    }
  },

  // POST /api/ventas/:id/anular
  async anular(request, reply) {
    try {
      const { id } = request.params
      const { motivo } = request.body || {}
      const usuarioId = request.user?.id
      const branchId = request.user?.branch_id || null
      const esSuperAdmin = Boolean(request.user?.es_super_admin)
      const ipOrigen = request.ip || null

      const venta = await ventasService.anularVenta(id, { motivo, usuarioId, branchId, esSuperAdmin, ipOrigen })

      return reply.code(200).send({
        success: true,
        message: `Venta ${venta.serie}-${venta.correlativo} anulada correctamente`
      })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({ success: false, message: error.message || 'Error al anular venta' })
    }
  }
}

module.exports = ventasController
