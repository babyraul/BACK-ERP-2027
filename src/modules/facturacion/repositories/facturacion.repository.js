'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, sql, inArray, isNotNull, isNull, asc, desc } = require('drizzle-orm')

function createHttpError(message, statusCode = 400, code = 'FACTURACION_ERROR') {
  const err = new Error(message)
  err.statusCode = statusCode
  err.code = code
  return err
}

function buildFechaEfectivaExpr() {
  return sql`CASE
    WHEN ${schema.ventas.created_at} IS NOT NULL
     AND ${schema.ventas.fecha_emision} > (${schema.ventas.created_at} + INTERVAL '4 hours')
    THEN ${schema.ventas.created_at}
    ELSE COALESCE(${schema.ventas.fecha_emision}, ${schema.ventas.created_at})
  END`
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

  async getResumenSunat({
    branchId = null,
    esSuperAdmin = false,
    fechaInicio = null,
    fechaFin = null,
    estado = null,
    tipoComprobante = null
  } = {}) {
    const fechaEfectivaExpr = buildFechaEfectivaExpr()
    const conditions = [
      inArray(schema.ventas.tipo_comprobante_id, ['01', '03', '07', '08'])
    ]

    if (!esSuperAdmin && branchId) {
      conditions.push(eq(schema.ventas.branch_id, branchId))
    }
    if (fechaInicio) {
      conditions.push(sql`DATE((${fechaEfectivaExpr}) AT TIME ZONE 'America/Lima') >= ${fechaInicio}::date`)
    }
    if (fechaFin) {
      conditions.push(sql`DATE((${fechaEfectivaExpr}) AT TIME ZONE 'America/Lima') <= ${fechaFin}::date`)
    }
    if (estado) {
      conditions.push(sql`UPPER(COALESCE(${schema.ventas.estado}, 'EMITIDO')) = ${String(estado).trim().toUpperCase()}`)
    }
    if (tipoComprobante) {
      conditions.push(eq(schema.ventas.tipo_comprobante_id, String(tipoComprobante).trim()))
    }

    const [row] = await db
      .select({
        total: sql`COUNT(*)::int`,
        aceptados: sql`COUNT(*) FILTER (WHERE ${schema.ventas.estado_sunat} = 'ACEPTADO')::int`,
        pendientes: sql`COUNT(*) FILTER (WHERE ${schema.ventas.estado} = 'EMITIDO' AND ${schema.ventas.estado_sunat} = 'PENDIENTE')::int`,
        en_proceso: sql`COUNT(*) FILTER (WHERE ${schema.ventas.estado} = 'EMITIDO' AND ${schema.ventas.estado_sunat} = 'EN_PROCESO')::int`,
        observados: sql`COUNT(*) FILTER (WHERE ${schema.ventas.estado_sunat} = 'OBSERVADO')::int`,
        rechazados: sql`COUNT(*) FILTER (WHERE ${schema.ventas.estado} = 'EMITIDO' AND ${schema.ventas.estado_sunat} = 'RECHAZADO')::int`,
        error: sql`COUNT(*) FILTER (WHERE ${schema.ventas.estado} = 'EMITIDO' AND ${schema.ventas.estado_sunat} = 'ERROR')::int`,
        anulados: sql`COUNT(*) FILTER (WHERE ${schema.ventas.estado_sunat} = 'ANULADO')::int`,
        no_aplica: sql`COUNT(*) FILTER (WHERE ${schema.ventas.estado_sunat} = 'NO_APLICA')::int`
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
      anulados: 0,
      no_aplica: 0
    }
  },

  async listarComprobantes({
    branchId = null,
    esSuperAdmin = false,
    fechaInicio = null,
    fechaFin = null,
    estado = null,
    estadoSunat = null,
    tipoComprobante = null,
    comprobante = null,
    fecha = null,
    cliente = null,
    total = null,
    metodoPago = null,
    montoPago = null,
    respuesta = null,
    page = 1,
    limit = 20,
    exportMode = false,
    factorPrecio = 100
  } = {}) {
    const fechaEfectivaExpr = buildFechaEfectivaExpr()
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1)
    const maxLimit = exportMode ? 5000 : 100
    const safeLimit = Math.min(Math.max(1, Number.parseInt(limit, 10) || 20), maxLimit)
    const offset = (safePage - 1) * safeLimit
    const safeFactor = Number(factorPrecio) > 0 ? Number(factorPrecio) : 100

    const conditions = [
      inArray(schema.ventas.tipo_comprobante_id, ['01', '03', '07', '08'])
    ]

    if (!esSuperAdmin && branchId) {
      conditions.push(eq(schema.ventas.branch_id, branchId))
    }
    if (fechaInicio) {
      conditions.push(sql`DATE((${fechaEfectivaExpr}) AT TIME ZONE 'America/Lima') >= ${String(fechaInicio).trim()}::date`)
    }
    if (fechaFin) {
      conditions.push(sql`DATE((${fechaEfectivaExpr}) AT TIME ZONE 'America/Lima') <= ${String(fechaFin).trim()}::date`)
    }
    if (estado && String(estado).trim()) {
      conditions.push(sql`UPPER(COALESCE(${schema.ventas.estado}, 'EMITIDO')) = ${String(estado).trim().toUpperCase()}`)
    }
    if (estadoSunat && String(estadoSunat).trim()) {
      const estSunatNorm = String(estadoSunat).trim().toUpperCase()
      if (estSunatNorm === 'RECHAZADO_ERROR') {
        conditions.push(sql`UPPER(COALESCE(${schema.ventas.estado}, 'EMITIDO')) = 'EMITIDO' AND UPPER(COALESCE(${schema.ventas.estado_sunat}, '')) IN ('RECHAZADO', 'ERROR')`)
      } else {
        conditions.push(sql`UPPER(COALESCE(${schema.ventas.estado_sunat}, CASE WHEN ${schema.ventas.facturado} = true THEN 'ACEPTADO' WHEN UPPER(COALESCE(${schema.ventas.estado}, '')) = 'ANULADO' THEN 'NO_APLICA' ELSE 'PENDIENTE' END)) = ${estSunatNorm}`)
      }
    }
    if (tipoComprobante && String(tipoComprobante).trim()) {
      conditions.push(eq(schema.ventas.tipo_comprobante_id, String(tipoComprobante).trim()))
    }
    if (comprobante && String(comprobante).trim()) {
      const term = `%${String(comprobante).trim()}%`
      conditions.push(sql`(
        COALESCE(${schema.ventas.serie}, '') ILIKE ${term}
        OR CAST(COALESCE(${schema.ventas.correlativo}, 0) AS text) ILIKE ${term}
        OR CONCAT(COALESCE(${schema.ventas.serie}, ''), '-', CAST(COALESCE(${schema.ventas.correlativo}, 0) AS text)) ILIKE ${term}
        OR CONCAT(COALESCE(${schema.ventas.serie}, ''), '-', LPAD(CAST(COALESCE(${schema.ventas.correlativo}, 0) AS text), 8, '0')) ILIKE ${term}
      )`)
    }
    if (fecha && String(fecha).trim()) {
      const term = `%${String(fecha).trim()}%`
      conditions.push(sql`(
        TO_CHAR((${fechaEfectivaExpr}) AT TIME ZONE 'America/Lima', 'DD/MM/YYYY HH24:MI') ILIKE ${term}
        OR TO_CHAR((${fechaEfectivaExpr}) AT TIME ZONE 'America/Lima', 'YYYY-MM-DD') ILIKE ${term}
      )`)
    }
    if (cliente && String(cliente).trim()) {
      const term = `%${String(cliente).trim()}%`
      conditions.push(sql`(
        COALESCE(${schema.clientes.nombre_razon_social}, 'CLIENTES VARIOS') ILIKE ${term}
        OR COALESCE(${schema.clientes.numero_documento}, '99999999') ILIKE ${term}
      )`)
    }
    if (total && String(total).trim()) {
      const term = `%${String(total).trim()}%`
      conditions.push(sql`TO_CHAR(ROUND(CAST(COALESCE(${schema.ventas.total_venta}, 0) AS numeric) / ${safeFactor}, 2), 'FM999999990.00') ILIKE ${term}`)
    }
    if (metodoPago && String(metodoPago).trim()) {
      const term = `%${String(metodoPago).trim()}%`
      conditions.push(sql`COALESCE((
        SELECT STRING_AGG(COALESCE(tmp.nombre, 'Efectivo'), ', ' ORDER BY vp.created_at ASC, vp.id ASC)
        FROM ${schema.ventas_pagos} vp
        LEFT JOIN ${schema.tipo_metodo_pago} tmp ON vp.metodo_pago_id = tmp.id
        WHERE vp.venta_id = ${schema.ventas.id} AND vp.estado != 'ANULADO'
      ), CASE WHEN ${schema.ventas.tipo_pago_id} = '2' THEN 'CREDITO' ELSE 'EFECTIVO' END) ILIKE ${term}`)
    }
    if (montoPago && String(montoPago).trim()) {
      const term = `%${String(montoPago).trim()}%`
      conditions.push(sql`COALESCE((
        SELECT STRING_AGG(TO_CHAR(ROUND(CAST(vp.monto AS numeric) / ${safeFactor}, 2), 'FM999999990.00'), ', ' ORDER BY vp.created_at ASC, vp.id ASC)
        FROM ${schema.ventas_pagos} vp
        WHERE vp.venta_id = ${schema.ventas.id} AND vp.estado != 'ANULADO'
      ), TO_CHAR(ROUND(CAST(COALESCE(${schema.ventas.total_venta}, 0) AS numeric) / ${safeFactor}, 2), 'FM999999990.00')) ILIKE ${term}`)
    }
    if (respuesta && String(respuesta).trim()) {
      const term = `%${String(respuesta).trim()}%`
      conditions.push(sql`(
        COALESCE(${schema.ventas.observacion_sunat}, '') ILIKE ${term}
        OR COALESCE(${schema.ventas.codigo_respuesta_sunat}, '') ILIKE ${term}
        OR COALESCE(${schema.ventas.observacion_venta}, '') ILIKE ${term}
        OR COALESCE(${schema.ventas.baja_ticket}, '') ILIKE ${term}
      )`)
    }

    const whereClause = and(...conditions)
    const needsClienteJoinForCount = Boolean(cliente && String(cliente).trim())

    let countQuery = db
      .select({ total: sql`COUNT(*)::int` })
      .from(schema.ventas)
    if (needsClienteJoinForCount) {
      countQuery = countQuery.leftJoin(schema.clientes, eq(schema.ventas.cliente_id, schema.clientes.id))
    }
    const [countRow] = await countQuery.where(whereClause)
    const totalRows = Number(countRow?.total || 0)

    const rows = await db
      .select({
        id: schema.ventas.id,
        numero: sql`CONCAT(COALESCE(${schema.ventas.serie}, 'S/N'), '-', LPAD(CAST(COALESCE(${schema.ventas.correlativo}, 0) AS text), 8, '0'))`,
        serie: schema.ventas.serie,
        correlativo: schema.ventas.correlativo,
        branch_id: schema.ventas.branch_id,
        sucursal_nombre: sql`COALESCE(${schema.sucursales.sucursal_nombre}, ${schema.sucursales.razon_social}, 'Principal')`,
        preventa_id: schema.ventas.preventa_id,
        caja_turno_id: schema.ventas.caja_turno_id,
        usuario_id: schema.ventas.usuario_id,
        cliente_id: schema.ventas.cliente_id,
        cliente_nombre: schema.clientes.nombre_razon_social,
        cliente_numero_documento: schema.clientes.numero_documento,
        cliente_tipo_documento_id: schema.clientes.tipo_documento_id,
        tipo_comprobante_id: schema.ventas.tipo_comprobante_id,
        tipo_documento: sql`CASE
          WHEN ${schema.ventas.tipo_comprobante_id} = '01' THEN 'factura'
          WHEN ${schema.ventas.tipo_comprobante_id} = '03' THEN 'boleta'
          WHEN ${schema.ventas.tipo_comprobante_id} = '07' THEN 'nota_credito'
          WHEN ${schema.ventas.tipo_comprobante_id} = '08' THEN 'nota_debito'
          ELSE 'vale'
        END`,
        placa: schema.ventas.alias,
        moneda: schema.ventas.moneda,
        fecha_emision: fechaEfectivaExpr,
        fecha_vencimiento: schema.ventas.fecha_vencimiento,
        fecha_aceptacion_sunat: schema.ventas.fecha_aceptacion_sunat,
        gravadas: sql`ROUND(CAST(COALESCE(${schema.ventas.gravadas}, 0) AS numeric) / ${safeFactor}, 2)`,
        exoneradas: sql`ROUND(CAST(COALESCE(${schema.ventas.exoneradas}, 0) AS numeric) / ${safeFactor}, 2)`,
        inafectas: sql`ROUND(CAST(COALESCE(${schema.ventas.inafectas}, 0) AS numeric) / ${safeFactor}, 2)`,
        igv: sql`ROUND(CAST(COALESCE(${schema.ventas.igv}, 0) AS numeric) / ${safeFactor}, 2)`,
        descuento: sql`ROUND(CAST(COALESCE(${schema.ventas.descuento}, 0) AS numeric) / ${safeFactor}, 2)`,
        total: sql`ROUND(CAST(COALESCE(${schema.ventas.total_venta}, 0) AS numeric) / ${safeFactor}, 2)`,
        total_venta: sql`ROUND(CAST(COALESCE(${schema.ventas.total_venta}, 0) AS numeric) / ${safeFactor}, 2)`,
        estado: schema.ventas.estado,
        estado_pago: schema.ventas.estado_pago,
        estado_sunat: schema.ventas.estado_sunat,
        codigo_respuesta_sunat: schema.ventas.codigo_respuesta_sunat,
        observacion_sunat: schema.ventas.observacion_sunat,
        observacion_venta: schema.ventas.observacion_venta,
        intentos_envio: schema.ventas.intentos_envio,
        facturado: schema.ventas.facturado,
        xml_url: schema.ventas.xml_url,
        cdr_url: schema.ventas.cdr_url,
        pdf_url: schema.ventas.pdf_url,
        baja_ticket: schema.ventas.baja_ticket,
        baja_xml_url: schema.ventas.baja_xml_url,
        baja_cdr_url: schema.ventas.baja_cdr_url,
        tipo_pago_id: schema.ventas.tipo_pago_id,
        modalidad_pago: sql`CASE WHEN ${schema.ventas.tipo_pago_id} = '2' THEN 'Crédito' ELSE 'Contado' END`,
        monto_cobrado: sql`ROUND(CAST(CASE WHEN ${schema.ventas.tipo_pago_id} = '2' THEN COALESCE(${schema.cuentas_por_cobrar.monto_cobrado}, 0) ELSE COALESCE(${schema.ventas.total_venta}, 0) END AS numeric) / ${safeFactor}, 2)`,
        saldo_pendiente: sql`ROUND(CAST(CASE WHEN ${schema.ventas.tipo_pago_id} = '2' THEN COALESCE(${schema.cuentas_por_cobrar.saldo_pendiente}, 0) ELSE 0 END AS numeric) / ${safeFactor}, 2)`,
        orden_compra: schema.ventas.orden_compra,
        guia_remision: schema.ventas.guia_remision,
        created_at: schema.ventas.created_at,
        tipos_pago: sql`(
          SELECT STRING_AGG(COALESCE(tmp.nombre, 'Efectivo'), ', ' ORDER BY vp.created_at ASC, vp.id ASC)
          FROM ${schema.ventas_pagos} vp
          LEFT JOIN ${schema.tipo_metodo_pago} tmp ON vp.metodo_pago_id = tmp.id
          WHERE vp.venta_id = ${schema.ventas.id} AND vp.estado != 'ANULADO'
        )`,
        montos_pago: sql`(
          SELECT STRING_AGG(TO_CHAR(ROUND(CAST(vp.monto AS numeric) / ${safeFactor}, 2), 'FM999999990.00'), ', ' ORDER BY vp.created_at ASC, vp.id ASC)
          FROM ${schema.ventas_pagos} vp
          WHERE vp.venta_id = ${schema.ventas.id} AND vp.estado != 'ANULADO'
        )`
      })
      .from(schema.ventas)
      .leftJoin(schema.clientes, eq(schema.ventas.cliente_id, schema.clientes.id))
      .leftJoin(schema.sucursales, eq(schema.ventas.branch_id, schema.sucursales.id))
      .leftJoin(schema.cuentas_por_cobrar, eq(schema.cuentas_por_cobrar.venta_id, schema.ventas.id))
      .where(whereClause)
      .orderBy(desc(fechaEfectivaExpr), desc(schema.ventas.id))
      .limit(safeLimit)
      .offset(offset)

    return {
      rows,
      total: totalRows,
      page: safePage,
      limit: safeLimit,
      total_pages: Math.max(1, Math.ceil(totalRows / safeLimit))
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
