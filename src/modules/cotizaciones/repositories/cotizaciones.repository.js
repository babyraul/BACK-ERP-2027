'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, inArray, sql } = require('drizzle-orm')

/**
 * Repositorio del Módulo Cotizaciones Comerciales
 * Tablas: cotizaciones, detalle_cotizaciones
 */
const cotizacionesRepository = {
  async obtenerEmpresaIdPorBranch(branchId) {
    if (!branchId) return null
    const [row] = await db
      .select({ empresa_id: schema.sucursales.empresa_id })
      .from(schema.sucursales)
      .where(eq(schema.sucursales.id, branchId))
      .limit(1)
    return row?.empresa_id || null
  },

  async obtenerSiguienteCorrelativoTx(tx, branchId, serie = 'COT1') {
    const lockKey = `${branchId}:COT:${serie}`
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`)
    const res = await tx.execute(sql`
      SELECT COALESCE(MAX(correlativo), 0)::int + 1 AS next_corr
      FROM cotizaciones
      WHERE branch_id = ${branchId}
        AND serie = ${serie}
    `)
    const rows = Array.isArray(res) ? res : (res?.rows || [])
    return Number(rows[0]?.next_corr || 1)
  },

  async validarProductosYPresentacionesTx(tx, items, empresaId) {
    const prodIds = [...new Set(items.map((it) => it.producto_id).filter(Boolean))]
    if (prodIds.length === 0) return { prodsMap: {}, presMap: {} }

    const prodConds = [inArray(schema.productos.id, prodIds)]
    if (empresaId) prodConds.push(eq(schema.productos.empresa_id, empresaId))
    const prods = await tx
      .select({
        id: schema.productos.id,
        nombre: schema.productos.nombre,
        tipo_tributo: schema.productos.tipo_tributo,
        unidad_medida_id: schema.productos.unidad_medida_id,
        es_facturable: schema.productos.es_facturable,
        es_combo: schema.productos.es_combo,
        activo: schema.productos.activo
      })
      .from(schema.productos)
      .where(and(...prodConds))

    const prodsMap = {}
    for (const p of prods) prodsMap[p.id] = p

    const presIds = [...new Set(items.map((it) => it.presentacion_id).filter(Boolean))]
    const presMap = {}
    if (presIds.length > 0) {
      const presRows = await tx
        .select({
          id: schema.presentaciones.id,
          producto_uuid: schema.presentaciones.producto_uuid,
          nombre: schema.presentaciones.nombre,
          unidad_medida_id: schema.presentaciones.unidad_medida_id,
          multiplica_por: schema.presentaciones.multiplica_por,
          precio_venta: schema.presentaciones.precio_venta,
          precio_costo: schema.presentaciones.precio_costo,
          activo: schema.presentaciones.activo
        })
        .from(schema.presentaciones)
        .where(inArray(schema.presentaciones.id, presIds))
      for (const pr of presRows) presMap[pr.id] = pr
    }

    return { prodsMap, presMap }
  },

  async listar({
    branchId = null,
    esSuperAdmin = false,
    desde = null,
    hasta = null,
    estado = null,
    clienteId = null,
    q = null,
    limit = 200,
    offset = 0
  }) {
    const branchFilter = !esSuperAdmin && branchId
      ? sql`AND c.branch_id = ${branchId}`
      : sql``
    const desdeFilter = desde
      ? sql`AND c.fecha_emision::date >= ${desde}::date`
      : sql``
    const hastaFilter = hasta
      ? sql`AND c.fecha_emision::date <= ${hasta}::date`
      : sql``
    const cliFilter = clienteId
      ? sql`AND c.cliente_id = ${clienteId}`
      : sql``

    const estUpper = estado ? String(estado).trim().toUpperCase() : 'TODAS'
    let estadoFilter = sql``
    if (estUpper && estUpper !== 'TODAS') {
      if (estUpper === 'VENCIDA') {
        estadoFilter = sql`AND UPPER(COALESCE(c.estado, 'PENDIENTE')) = 'PENDIENTE' AND c.fecha_vencimiento < (NOW() AT TIME ZONE 'America/Lima')::date`
      } else if (estUpper === 'PENDIENTE') {
        estadoFilter = sql`AND UPPER(COALESCE(c.estado, 'PENDIENTE')) = 'PENDIENTE' AND c.fecha_vencimiento >= (NOW() AT TIME ZONE 'America/Lima')::date`
      } else {
        estadoFilter = sql`AND UPPER(COALESCE(c.estado, 'PENDIENTE')) = ${estUpper}`
      }
    }

    const qPattern = q && String(q).trim() !== '' ? `%${String(q).trim()}%` : null
    const searchFilter = qPattern
      ? sql`AND (
          CONCAT(COALESCE(c.serie, 'COT1'), '-', LPAD(CAST(COALESCE(c.correlativo, 0) AS text), 8, '0')) ILIKE ${qPattern}
          OR COALESCE(cl.nombre_razon_social, '') ILIKE ${qPattern}
          OR COALESCE(cl.numero_documento, '') ILIKE ${qPattern}
          OR COALESCE(c.atencion, '') ILIKE ${qPattern}
          OR COALESCE(c.observacion, '') ILIKE ${qPattern}
        )`
      : sql``

    const res = await db.execute(sql`
      SELECT
        c.id,
        c.branch_id,
        c.usuario_id,
        u.nombre AS usuario_nombre,
        c.cliente_id,
        cl.tipo_documento_id AS cliente_tipo_documento_id,
        cl.numero_documento AS cliente_documento,
        cl.nombre_razon_social AS cliente_nombre,
        cl.email_1 AS cliente_email,
        cl.telefono_1 AS cliente_telefono,
        c.serie,
        c.correlativo,
        c.fecha_emision,
        c.fecha_vencimiento,
        c.moneda,
        c.tipo_cambio,
        COALESCE(c.gravadas, 0)::bigint AS gravadas_int,
        COALESCE(c.exoneradas, 0)::bigint AS exoneradas_int,
        COALESCE(c.inafectas, 0)::bigint AS inafectas_int,
        COALESCE(c.igv, 0)::bigint AS igv_int,
        COALESCE(c.total, 0)::bigint AS total_int,
        COALESCE(c.descuento, 0)::bigint AS descuento_int,
        UPPER(COALESCE(c.estado, 'PENDIENTE')) AS estado,
        CASE
          WHEN UPPER(COALESCE(c.estado, 'PENDIENTE')) = 'PENDIENTE'
           AND c.fecha_vencimiento < (NOW() AT TIME ZONE 'America/Lima')::date
          THEN 'VENCIDA'
          ELSE UPPER(COALESCE(c.estado, 'PENDIENTE'))
        END AS estado_efectivo,
        (c.fecha_vencimiento >= (NOW() AT TIME ZONE 'America/Lima')::date) AS vigente,
        c.condicion_pago,
        c.dias_validez,
        c.tiempo_entrega,
        c.atencion,
        c.observacion,
        c.terminos,
        c.venta_id,
        v.serie AS venta_serie,
        v.correlativo AS venta_correlativo,
        c.motivo_anulacion,
        c.created_at,
        c.updated_at,
        (SELECT COUNT(*)::int FROM detalle_cotizaciones d WHERE d.cotizacion_id = c.id) AS items_count
      FROM cotizaciones c
      LEFT JOIN clientes cl ON cl.id = c.cliente_id
      LEFT JOIN usuarios u ON u.id = c.usuario_id
      LEFT JOIN ventas v ON v.id = c.venta_id
      WHERE 1 = 1
        ${branchFilter}
        ${desdeFilter}
        ${hastaFilter}
        ${cliFilter}
        ${estadoFilter}
        ${searchFilter}
      ORDER BY c.fecha_emision DESC, c.created_at DESC
      LIMIT ${Number(limit)}
      OFFSET ${Number(offset)}
    `)
    return Array.isArray(res) ? res : (res?.rows || [])
  },

  async obtenerPorId(id) {
    const cabRes = await db.execute(sql`
      SELECT
        c.id,
        c.branch_id,
        s.sucursal_nombre,
        s.direccion AS sucursal_direccion,
        s.razon_social AS sucursal_razon_social,
        s.ruc AS sucursal_ruc,
        COALESCE(s.telefono1, s.telefono2) AS sucursal_telefono,
        s.empresa_id,
        c.usuario_id,
        u.nombre AS usuario_nombre,
        c.cliente_id,
        cl.tipo_documento_id AS cliente_tipo_documento_id,
        cl.numero_documento AS cliente_documento,
        cl.nombre_razon_social AS cliente_nombre,
        cl.direccion_1 AS cliente_direccion,
        cl.email_1 AS cliente_email,
        cl.telefono_1 AS cliente_telefono,
        COALESCE(cl.descuento_porcentaje, 0) AS cliente_descuento_porcentaje,
        COALESCE(cl.limite_credito_int, 0)::bigint AS cliente_limite_credito_int,
        COALESCE(cl.saldo_utilizado_int, 0)::bigint AS cliente_saldo_utilizado_int,
        COALESCE(cl.estado_credito, 'NORMAL') AS cliente_estado_credito,
        COALESCE(cl.dias_credito_pactado, 30)::int AS cliente_dias_credito_pactado,
        COALESCE(cl.dias_credito_max, 0)::int AS cliente_dias_credito_max,
        COALESCE(cl.cantidad_cuotas, 1)::int AS cliente_cantidad_cuotas,
        COALESCE(cl.cuotas_max, 0)::int AS cliente_cuotas_max,
        COALESCE(cl.bloquear_con_vencidos, false) AS cliente_bloquear_con_vencidos,
        COALESCE(cl.dias_gracia_mora, 0)::int AS cliente_dias_gracia_mora,
        c.serie,
        c.correlativo,
        c.fecha_emision,
        c.fecha_vencimiento,
        c.moneda,
        c.tipo_cambio,
        COALESCE(c.gravadas, 0)::bigint AS gravadas_int,
        COALESCE(c.exoneradas, 0)::bigint AS exoneradas_int,
        COALESCE(c.inafectas, 0)::bigint AS inafectas_int,
        COALESCE(c.igv, 0)::bigint AS igv_int,
        COALESCE(c.total, 0)::bigint AS total_int,
        COALESCE(c.descuento, 0)::bigint AS descuento_int,
        UPPER(COALESCE(c.estado, 'PENDIENTE')) AS estado,
        CASE
          WHEN UPPER(COALESCE(c.estado, 'PENDIENTE')) = 'PENDIENTE'
           AND c.fecha_vencimiento < (NOW() AT TIME ZONE 'America/Lima')::date
          THEN 'VENCIDA'
          ELSE UPPER(COALESCE(c.estado, 'PENDIENTE'))
        END AS estado_efectivo,
        (c.fecha_vencimiento >= (NOW() AT TIME ZONE 'America/Lima')::date) AS vigente,
        c.condicion_pago,
        c.dias_validez,
        c.tiempo_entrega,
        c.atencion,
        c.observacion,
        c.terminos,
        c.venta_id,
        v.serie AS venta_serie,
        v.correlativo AS venta_correlativo,
        c.preventa_id,
        c.motivo_anulacion,
        c.created_at,
        c.updated_at
      FROM cotizaciones c
      LEFT JOIN sucursales s ON s.id = c.branch_id
      LEFT JOIN clientes cl ON cl.id = c.cliente_id
      LEFT JOIN usuarios u ON u.id = c.usuario_id
      LEFT JOIN ventas v ON v.id = c.venta_id
      WHERE c.id = ${id}
      LIMIT 1
    `)
    const cabRows = Array.isArray(cabRes) ? cabRes : (cabRes?.rows || [])
    const cab = cabRows[0]
    if (!cab) return null

    const detRes = await db.execute(sql`
      SELECT
        d.id,
        d.cotizacion_id,
        d.producto_id,
        p.nombre AS producto_nombre,
        p.codigo_barra AS producto_codigo_barra,
        COALESCE(p.es_facturable, true) AS es_facturable,
        COALESCE(p.es_combo, false) AS es_combo,
        COALESCE(p.tipo_tributo, '10') AS tipo_tributo_id,
        d.presentacion_id,
        pr.nombre AS presentacion_nombre,
        COALESCE(pr.unidad_medida_id, p.unidad_medida_id, 'NIU') AS unidad_medida_id,
        COALESCE(pr.multiplica_por, 1) AS multiplica_por,
        COALESCE(pr.precio_costo, 0)::bigint AS precio_costo_int,
        COALESCE(pr.precio_venta, 0)::bigint AS precio_venta_actual_int,
        COALESCE(pr.precio_mayor, 0)::bigint AS precio_mayor_int,
        COALESCE(pr.cantidad_minima_mayor, 0) AS cantidad_minima_mayor,
        COALESCE(pr.precio_especial, 0)::bigint AS precio_especial_int,
        COALESCE(pr.cantidad_minima_especial, 0) AS cantidad_minima_especial,
        COALESCE(pr.margen_minimo_porcentaje, 0) AS margen_minimo_porcentaje,
        COALESCE(stk.saldo_base, 0)::bigint AS stock_base_int,
        d.cantidad::bigint AS cantidad_int,
        d.precio_unitario::bigint AS precio_unitario_int,
        d.subtotal::bigint AS subtotal_int,
        d.igv::bigint AS igv_int,
        d.total::bigint AS total_int,
        COALESCE(d.descuento, 0)::bigint AS descuento_int,
        COALESCE(d.tarifa_aplicada, 'MENOR') AS tarifa_aplicada,
        COALESCE(d.descuento_origen, 'MANUAL') AS descuento_origen,
        COALESCE(d.descuento_tipo, 'MONTO') AS descuento_tipo,
        d.descuento_motivo,
        COALESCE(d.tipo_afectacion_igv, 10)::int AS tipo_afectacion_igv,
        COALESCE(d.gratuito, false) AS gratuito,
        d.descripcion_adicional
      FROM detalle_cotizaciones d
      LEFT JOIN productos p ON p.id = d.producto_id
      LEFT JOIN presentaciones pr ON pr.id = d.presentacion_id
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(sa.saldo_actual), 0)::bigint AS saldo_base
        FROM stock_actual sa
        WHERE sa.branch_id = ${cab.branch_id}
          AND sa.producto_id = d.producto_id
      ) stk ON TRUE
      WHERE d.cotizacion_id = ${id}
      ORDER BY d.created_at ASC, d.id ASC
    `)
    const detalles = Array.isArray(detRes) ? detRes : (detRes?.rows || [])
    return { ...cab, items: detalles }
  },

  async insertarCotizacionTx(tx, cabecera, detalles) {
    const [created] = await tx
      .insert(schema.cotizaciones)
      .values(cabecera)
      .returning()

    const rowsDet = detalles.map((d) => ({ ...d, cotizacion_id: created.id }))
    await tx.insert(schema.detalle_cotizaciones).values(rowsDet)
    return created
  },

  async actualizarCotizacionTx(tx, id, cabecera, detalles) {
    const [updated] = await tx
      .update(schema.cotizaciones)
      .set({
        ...cabecera,
        updated_at: sql`NOW()`
      })
      .where(eq(schema.cotizaciones.id, id))
      .returning()

    await tx
      .delete(schema.detalle_cotizaciones)
      .where(eq(schema.detalle_cotizaciones.cotizacion_id, id))

    const rowsDet = detalles.map((d) => ({ ...d, cotizacion_id: id }))
    await tx.insert(schema.detalle_cotizaciones).values(rowsDet)
    return updated
  },

  async actualizarEstado(id, { estado, motivo_anulacion = null }) {
    const [updated] = await db
      .update(schema.cotizaciones)
      .set({
        estado,
        ...(motivo_anulacion !== null ? { motivo_anulacion } : {}),
        updated_at: sql`NOW()`
      })
      .where(eq(schema.cotizaciones.id, id))
      .returning()
    return updated || null
  }
}

module.exports = cotizacionesRepository
