'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, sql, inArray, isNotNull, isNull, asc } = require('drizzle-orm')

function createHttpError(message, statusCode = 400, code = 'FACTURACION_ERROR') {
  const err = new Error(message)
  err.statusCode = statusCode
  err.code = code
  return err
}

const facturacionRepository = {
  async getEmpresaYSucursal(empresaId, branchId) {
    let empresa = null
    let sucursal = null

    if (branchId) {
      const [suc] = await db
        .select()
        .from(schema.sucursales)
        .where(eq(schema.sucursales.id, branchId))
        .limit(1)
      sucursal = suc || null
    }

    const empId = empresaId || sucursal?.empresa_id
    if (empId) {
      const [emp] = await db
        .select()
        .from(schema.empresas)
        .where(eq(schema.empresas.id, empId))
        .limit(1)
      empresa = emp || null
    }

    return { empresa, sucursal }
  },

  async validarAccesoVenta(ventaId, { branchId = null, esSuperAdmin = false } = {}) {
    const [venta] = await db
      .select({
        id: schema.ventas.id,
        branch_id: schema.ventas.branch_id,
        estado: schema.ventas.estado,
        estado_sunat: schema.ventas.estado_sunat,
        tipo_comprobante_id: schema.ventas.tipo_comprobante_id
      })
      .from(schema.ventas)
      .where(eq(schema.ventas.id, ventaId))
      .limit(1)

    if (!venta) {
      throw createHttpError('Comprobante no encontrado.', 404, 'COMPROBANTE_NO_ENCONTRADO')
    }

    if (!esSuperAdmin && branchId && venta.branch_id !== branchId) {
      throw createHttpError('No tiene permisos para operar comprobantes de otra sucursal (R01).', 403, 'FORBIDDEN_BRANCH')
    }

    return venta
  },

  async getResumenSunat({ branchId = null, esSuperAdmin = false, fechaInicio = null, fechaFin = null, tipoComprobante = null } = {}) {
    const conditions = [
      inArray(schema.ventas.tipo_comprobante_id, ['01', '03', '07', '08'])
    ]

    if (!esSuperAdmin && branchId) {
      conditions.push(eq(schema.ventas.branch_id, branchId))
    }
    if (fechaInicio) {
      conditions.push(sql`DATE(${schema.ventas.fecha_emision}) >= ${fechaInicio}`)
    }
    if (fechaFin) {
      conditions.push(sql`DATE(${schema.ventas.fecha_emision}) <= ${fechaFin}`)
    }
    if (tipoComprobante) {
      conditions.push(eq(schema.ventas.tipo_comprobante_id, String(tipoComprobante)))
    }

    const [row] = await db
      .select({
        total: sql`COUNT(*)::int`,
        aceptados: sql`COUNT(*) FILTER (WHERE ${schema.ventas.estado_sunat} = 'ACEPTADO')::int`,
        pendientes: sql`COUNT(*) FILTER (WHERE ${schema.ventas.estado_sunat} = 'PENDIENTE')::int`,
        en_proceso: sql`COUNT(*) FILTER (WHERE ${schema.ventas.estado_sunat} = 'EN_PROCESO')::int`,
        observados: sql`COUNT(*) FILTER (WHERE ${schema.ventas.estado_sunat} = 'OBSERVADO')::int`,
        rechazados: sql`COUNT(*) FILTER (WHERE ${schema.ventas.estado_sunat} = 'RECHAZADO')::int`,
        error: sql`COUNT(*) FILTER (WHERE ${schema.ventas.estado_sunat} = 'ERROR')::int`,
        anulados: sql`COUNT(*) FILTER (WHERE ${schema.ventas.estado_sunat} = 'ANULADO')::int`
      })
      .from(schema.ventas)
      .where(and(...conditions))

    return row || {
      total: 0,
      aceptados: 0,
      pendientes: 0,
      en_proceso: 0,
      observados: 0,
      rechazados: 0,
      error: 0,
      anulados: 0
    }
  },

  async getPendientesEnvio({ branchId = null, esSuperAdmin = false, limit = 50, maxIntentos = 15 } = {}) {
    const conditions = [
      eq(schema.ventas.estado, 'EMITIDO'),
      inArray(schema.ventas.tipo_comprobante_id, ['01', '03', '07', '08']),
      inArray(schema.ventas.estado_sunat, ['PENDIENTE', 'ERROR', 'RECHAZADO']),
      sql`COALESCE(${schema.ventas.intentos_envio}, 0) < ${maxIntentos}`
    ]

    if (!esSuperAdmin && branchId) {
      conditions.push(eq(schema.ventas.branch_id, branchId))
    }

    const rows = await db
      .select({ id: schema.ventas.id })
      .from(schema.ventas)
      .where(and(...conditions))
      .orderBy(asc(schema.ventas.fecha_emision))
      .limit(limit)

    return rows.map((r) => r.id)
  },

  async getBajasPendientesCdr(limit = 30) {
    const rows = await db
      .select({ id: schema.ventas.id })
      .from(schema.ventas)
      .where(and(
        isNotNull(schema.ventas.baja_ticket),
        sql`TRIM(${schema.ventas.baja_ticket}) <> ''`,
        isNull(schema.ventas.baja_cdr_url)
      ))
      .limit(limit)

    return rows.map((r) => r.id)
  }
}

module.exports = facturacionRepository
