'use strict'

const ventasService = require('../services/ventas.service')
const ventasRepository = require('../repositories/ventas.repository')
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
      const branchId = request.user?.active_acceso?.branch_id || request.user?.branch_id || null
      let empresaId = request.user?.active_acceso?.empresa_id || request.user?.empresa_id || null
      if (!empresaId && branchId && typeof ventasRepository.getEmpresaIdByBranch === 'function') {
        empresaId = await ventasRepository.getEmpresaIdByBranch(branchId)
      }

      const rawClienteId = String(request.query?.cliente_id || '').trim()
      const clienteId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawClienteId) &&
        rawClienteId !== '00000000-0000-0000-0000-000000000000'
        ? rawClienteId
        : null

      const result = await db.execute(sql`
        SELECT
          id,
          presentacion_id,
          branch_id,
          cliente_id,
          tipo_calculo,
          valor,
          COALESCE(cantidad_minima, 1) AS cantidad_minima,
          COALESCE(aplica_en_tarifa_mayor, false) AS aplica_en_tarifa_mayor,
          motivo,
          fecha_inicio,
          fecha_fin
        FROM presentaciones_descuentos
        WHERE presentacion_id = ${presentacionId}
          AND activo = true
          AND valor > 0
          AND (fecha_inicio IS NULL OR fecha_inicio <= NOW())
          AND (fecha_fin IS NULL OR fecha_fin >= NOW())
          AND (${empresaId || null}::uuid IS NULL OR empresa_id IS NULL OR empresa_id = ${empresaId || null})
          AND (${branchId || null}::uuid IS NULL OR branch_id IS NULL OR branch_id = ${branchId || null})
          AND (cliente_id IS NULL OR (${clienteId}::uuid IS NOT NULL AND cliente_id = ${clienteId}::uuid))
        ORDER BY
          CASE WHEN ${clienteId}::uuid IS NOT NULL AND cliente_id = ${clienteId}::uuid THEN 0 ELSE 1 END ASC,
          CASE WHEN ${branchId || null}::uuid IS NOT NULL AND branch_id = ${branchId || null} THEN 0 ELSE 1 END ASC,
          updated_at DESC,
          created_at DESC
        LIMIT 1
      `)

      const rows = Array.isArray(result) ? result : (result?.rows || [])
      const row = rows[0]
      if (!row) {
        return reply.code(200).send({ success: true, data: null })
      }
      return reply.code(200).send({
        success: true,
        data: {
          ...row,
          valor: Number(row.valor || 0),
          cantidad_minima: Number(row.cantidad_minima || 1),
          aplica_en_tarifa_mayor: Boolean(row.aplica_en_tarifa_mayor)
        }
      })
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
