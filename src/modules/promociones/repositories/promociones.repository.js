'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, sql } = require('drizzle-orm')

const CLIENTE_VARIOS_ID = '00000000-0000-0000-0000-000000000000'

/**
 * Repositorio del Módulo Promociones y Descuentos
 * (presentaciones_descuentos, clientes.descuento_porcentaje, empresas.descuento_libre_max_porcentaje, auditoria_ventas_descuentos)
 */
const promocionesRepository = {
  async obtenerEmpresaIdPorBranch(branchId) {
    if (!branchId) return null
    const [row] = await db
      .select({ empresa_id: schema.sucursales.empresa_id })
      .from(schema.sucursales)
      .where(eq(schema.sucursales.id, branchId))
      .limit(1)
    return row?.empresa_id || null
  },

  async validarSucursalEmpresa(branchId, empresaId) {
    if (!branchId) return true
    const [row] = await db
      .select({ id: schema.sucursales.id, empresa_id: schema.sucursales.empresa_id })
      .from(schema.sucursales)
      .where(eq(schema.sucursales.id, branchId))
      .limit(1)
    if (!row) return false
    if (empresaId && row.empresa_id !== empresaId) return false
    return true
  },

  async listarPromociones({
    empresaId = null,
    esSuperAdmin = false,
    q = null,
    estado = 'TODAS',
    tipoCalculo = null,
    branchId = null,
    clienteId = null,
    limit = 200,
    offset = 0
  }) {
    const empresaFilter = !esSuperAdmin && empresaId
      ? sql`AND (pd.empresa_id = ${empresaId} OR (pd.empresa_id IS NULL AND p.empresa_id = ${empresaId}))`
      : sql``
    const branchFilter = branchId
      ? sql`AND (pd.branch_id = ${branchId} OR pd.branch_id IS NULL)`
      : sql``
    const clienteFilter = clienteId
      ? sql`AND pd.cliente_id = ${clienteId}`
      : sql``
    const tipoFilter = tipoCalculo && tipoCalculo !== 'TODOS'
      ? sql`AND UPPER(pd.tipo_calculo) = ${String(tipoCalculo).toUpperCase()}`
      : sql``
    const qPattern = q && String(q).trim() !== '' ? `%${String(q).trim()}%` : null
    const searchFilter = qPattern
      ? sql`AND (
          p.nombre ILIKE ${qPattern}
          OR pr.nombre ILIKE ${qPattern}
          OR COALESCE(pr.cod_barra, '') ILIKE ${qPattern}
          OR COALESCE(pd.motivo, '') ILIKE ${qPattern}
          OR COALESCE(cl.nombre_razon_social, '') ILIKE ${qPattern}
          OR COALESCE(cl.numero_documento, '') ILIKE ${qPattern}
        )`
      : sql``

    const estUpper = String(estado || 'TODAS').toUpperCase()
    let estadoFilter = sql``
    if (estUpper === 'VIGENTES') {
      estadoFilter = sql`AND pd.activo = true AND (pd.fecha_inicio IS NULL OR pd.fecha_inicio <= NOW()) AND (pd.fecha_fin IS NULL OR pd.fecha_fin >= NOW())`
    } else if (estUpper === 'PROGRAMADAS') {
      estadoFilter = sql`AND pd.activo = true AND pd.fecha_inicio IS NOT NULL AND pd.fecha_inicio > NOW()`
    } else if (estUpper === 'VENCIDAS') {
      estadoFilter = sql`AND pd.activo = true AND pd.fecha_fin IS NOT NULL AND pd.fecha_fin < NOW()`
    } else if (estUpper === 'INACTIVAS') {
      estadoFilter = sql`AND pd.activo = false`
    }

    const res = await db.execute(sql`
      SELECT
        pd.id,
        pd.empresa_id,
        pd.branch_id,
        s.sucursal_nombre,
        pd.cliente_id,
        cl.nombre_razon_social AS cliente_nombre,
        cl.numero_documento AS cliente_documento,
        pd.presentacion_id,
        pr.producto_uuid AS producto_id,
        p.nombre AS producto_nombre,
        pr.nombre AS presentacion_nombre,
        pr.cod_barra,
        pr.unidad_medida_id,
        COALESCE(pr.precio_costo, 0)::bigint AS precio_costo_int,
        COALESCE(pr.precio_venta, 0)::bigint AS precio_venta_int,
        COALESCE(pr.margen_minimo_porcentaje, 0) AS margen_minimo_porcentaje,
        pd.tipo_calculo,
        pd.valor,
        COALESCE(pd.cantidad_minima, 1) AS cantidad_minima,
        COALESCE(pd.aplica_en_tarifa_mayor, false) AS aplica_en_tarifa_mayor,
        pd.fecha_inicio,
        pd.fecha_fin,
        pd.motivo,
        pd.activo,
        pd.created_at,
        pd.updated_at,
        CASE
          WHEN pd.activo = false THEN 'INACTIVA'
          WHEN pd.fecha_inicio IS NOT NULL AND pd.fecha_inicio > NOW() THEN 'PROGRAMADA'
          WHEN pd.fecha_fin IS NOT NULL AND pd.fecha_fin < NOW() THEN 'VENCIDA'
          ELSE 'VIGENTE'
        END AS estado_vigencia
      FROM presentaciones_descuentos pd
      INNER JOIN presentaciones pr ON pr.id = pd.presentacion_id
      INNER JOIN productos p ON p.id = pr.producto_uuid
      LEFT JOIN sucursales s ON s.id = pd.branch_id
      LEFT JOIN clientes cl ON cl.id = pd.cliente_id
      WHERE 1 = 1
        ${empresaFilter}
        ${branchFilter}
        ${clienteFilter}
        ${tipoFilter}
        ${searchFilter}
        ${estadoFilter}
      ORDER BY
        CASE
          WHEN pd.activo = true AND (pd.fecha_inicio IS NULL OR pd.fecha_inicio <= NOW()) AND (pd.fecha_fin IS NULL OR pd.fecha_fin >= NOW()) THEN 1
          WHEN pd.activo = true AND pd.fecha_inicio IS NOT NULL AND pd.fecha_inicio > NOW() THEN 2
          WHEN pd.activo = true THEN 3
          ELSE 4
        END ASC,
        pd.updated_at DESC,
        pd.created_at DESC
      LIMIT ${Number(limit)}
      OFFSET ${Number(offset)}
    `)
    return Array.isArray(res) ? res : (res?.rows || [])
  },

  async buscarPresentaciones({ empresaId = null, esSuperAdmin = false, q = null, limit = 30 }) {
    const empresaFilter = !esSuperAdmin && empresaId
      ? sql`AND p.empresa_id = ${empresaId}`
      : sql``
    const qPattern = q && String(q).trim() !== '' ? `%${String(q).trim()}%` : null
    const searchFilter = qPattern
      ? sql`AND (
          p.nombre ILIKE ${qPattern}
          OR pr.nombre ILIKE ${qPattern}
          OR COALESCE(pr.cod_barra, '') ILIKE ${qPattern}
          OR COALESCE(p.codigo_barra, '') ILIKE ${qPattern}
        )`
      : sql``

    const res = await db.execute(sql`
      SELECT
        pr.id AS presentacion_id,
        p.id AS producto_id,
        p.nombre AS producto_nombre,
        pr.nombre AS presentacion_nombre,
        pr.cod_barra,
        pr.unidad_medida_id,
        COALESCE(pr.precio_costo, 0)::bigint AS precio_costo_int,
        COALESCE(pr.precio_venta, 0)::bigint AS precio_venta_int,
        COALESCE(pr.margen_minimo_porcentaje, 0) AS margen_minimo_porcentaje
      FROM presentaciones pr
      INNER JOIN productos p ON p.id = pr.producto_uuid
      WHERE pr.activo = true
        AND p.activo = true
        AND COALESCE(p.es_vendible, true) = true
        ${empresaFilter}
        ${searchFilter}
      ORDER BY p.nombre ASC, pr.multiplica_por ASC
      LIMIT ${Number(limit)}
    `)
    return Array.isArray(res) ? res : (res?.rows || [])
  },

  async obtenerPresentacionConEmpresa(presentacionId) {
    const [row] = await db
      .select({
        id: schema.presentaciones.id,
        producto_uuid: schema.presentaciones.producto_uuid,
        empresa_id: schema.productos.empresa_id,
        precio_venta: schema.presentaciones.precio_venta,
        precio_costo: schema.presentaciones.precio_costo,
        activo: schema.presentaciones.activo
      })
      .from(schema.presentaciones)
      .innerJoin(schema.productos, eq(schema.presentaciones.producto_uuid, schema.productos.id))
      .where(eq(schema.presentaciones.id, presentacionId))
      .limit(1)
    return row || null
  },

  async obtenerPromocionPorId(id) {
    const [row] = await db
      .select({
        pd: schema.presentaciones_descuentos,
        producto_empresa_id: schema.productos.empresa_id
      })
      .from(schema.presentaciones_descuentos)
      .innerJoin(schema.presentaciones, eq(schema.presentaciones_descuentos.presentacion_id, schema.presentaciones.id))
      .innerJoin(schema.productos, eq(schema.presentaciones.producto_uuid, schema.productos.id))
      .where(eq(schema.presentaciones_descuentos.id, id))
      .limit(1)
    if (!row) return null
    return { ...row.pd, producto_empresa_id: row.producto_empresa_id }
  },

  async buscarTraslapeActivo({ presentacionId, empresaId = null, branchId = null, clienteId = null, fechaInicio = null, fechaFin = null, excludeId = null }) {
    const exclFilter = excludeId ? sql`AND id <> ${excludeId}` : sql``
    const empFilter = empresaId
      ? sql`AND (empresa_id = ${empresaId} OR empresa_id IS NULL)`
      : sql``
    const branchCond = branchId
      ? sql`AND branch_id = ${branchId}`
      : sql`AND branch_id IS NULL`
    const clienteCond = clienteId
      ? sql`AND cliente_id = ${clienteId}`
      : sql`AND cliente_id IS NULL`

    const res = await db.execute(sql`
      SELECT id, motivo, fecha_inicio, fecha_fin
      FROM presentaciones_descuentos
      WHERE presentacion_id = ${presentacionId}
        AND activo = true
        ${exclFilter}
        ${empFilter}
        ${branchCond}
        ${clienteCond}
        AND COALESCE(fecha_inicio, '-infinity'::timestamptz) < COALESCE(${fechaFin}::timestamptz, 'infinity'::timestamptz)
        AND COALESCE(fecha_fin, 'infinity'::timestamptz) > COALESCE(${fechaInicio}::timestamptz, '-infinity'::timestamptz)
      LIMIT 1
    `)
    const rows = Array.isArray(res) ? res : (res?.rows || [])
    return rows[0] || null
  },

  async crearPromocion(values) {
    const [created] = await db
      .insert(schema.presentaciones_descuentos)
      .values(values)
      .returning()
    return created
  },

  async actualizarPromocion(id, values) {
    const [updated] = await db
      .update(schema.presentaciones_descuentos)
      .set({
        ...values,
        updated_at: sql`NOW()`
      })
      .where(eq(schema.presentaciones_descuentos.id, id))
      .returning()
    return updated || null
  },

  async listarClientesDescuento({
    empresaId = null,
    esSuperAdmin = false,
    q = null,
    soloConDescuento = false,
    limit = 300,
    offset = 0
  }) {
    const empFilter = !esSuperAdmin && empresaId
      ? sql`AND cl.empresa_id = ${empresaId}`
      : sql``
    const descFilter = soloConDescuento
      ? sql`AND COALESCE(cl.descuento_porcentaje, 0) > 0`
      : sql``
    const qPattern = q && String(q).trim() !== '' ? `%${String(q).trim()}%` : null
    const searchFilter = qPattern
      ? sql`AND (cl.numero_documento ILIKE ${qPattern} OR cl.nombre_razon_social ILIKE ${qPattern})`
      : sql``

    const res = await db.execute(sql`
      SELECT
        cl.id,
        cl.empresa_id,
        cl.tipo_documento_id,
        td.abreviatura AS tipo_documento_abreviatura,
        cl.numero_documento,
        cl.nombre_razon_social,
        COALESCE(cl.descuento_porcentaje, 0) AS descuento_porcentaje,
        UPPER(COALESCE(cl.estado_credito, 'NORMAL')) AS estado_credito,
        cl.activo
      FROM clientes cl
      LEFT JOIN tipo_documento td ON td.id = cl.tipo_documento_id
      WHERE cl.activo = true
        AND cl.id <> ${CLIENTE_VARIOS_ID}
        ${empFilter}
        ${descFilter}
        ${searchFilter}
      ORDER BY
        CASE WHEN COALESCE(cl.descuento_porcentaje, 0) > 0 THEN 0 ELSE 1 END ASC,
        cl.descuento_porcentaje DESC,
        cl.nombre_razon_social ASC
      LIMIT ${Number(limit)}
      OFFSET ${Number(offset)}
    `)
    return Array.isArray(res) ? res : (res?.rows || [])
  },

  async obtenerClienteDescuentoById(clienteId) {
    const [row] = await db
      .select({
        id: schema.clientes.id,
        empresa_id: schema.clientes.empresa_id,
        numero_documento: schema.clientes.numero_documento,
        nombre_razon_social: schema.clientes.nombre_razon_social,
        descuento_porcentaje: schema.clientes.descuento_porcentaje,
        activo: schema.clientes.activo
      })
      .from(schema.clientes)
      .where(eq(schema.clientes.id, clienteId))
      .limit(1)
    return row || null
  },

  async actualizarDescuentoCliente(clienteId, pct) {
    const [updated] = await db
      .update(schema.clientes)
      .set({
        descuento_porcentaje: String(pct),
        updated_at: sql`NOW()`
      })
      .where(eq(schema.clientes.id, clienteId))
      .returning()
    return updated || null
  },

  async obtenerPoliticaEmpresa(empresaId) {
    if (!empresaId) return null
    const [row] = await db
      .select({
        id: schema.empresas.id,
        razon_social: schema.empresas.razon_social,
        ruc: schema.empresas.ruc,
        descuento_libre_max_porcentaje: schema.empresas.descuento_libre_max_porcentaje
      })
      .from(schema.empresas)
      .where(eq(schema.empresas.id, empresaId))
      .limit(1)
    return row || null
  },

  async actualizarPoliticaEmpresa(empresaId, pct) {
    const [updated] = await db
      .update(schema.empresas)
      .set({
        descuento_libre_max_porcentaje: String(pct),
        updated_at: sql`NOW()`
      })
      .where(eq(schema.empresas.id, empresaId))
      .returning({
        id: schema.empresas.id,
        razon_social: schema.empresas.razon_social,
        ruc: schema.empresas.ruc,
        descuento_libre_max_porcentaje: schema.empresas.descuento_libre_max_porcentaje
      })
    return updated || null
  },

  async listarAuditoriaDescuentos({
    empresaId = null,
    branchId = null,
    esSuperAdmin = false,
    desde = null,
    hasta = null,
    origen = null,
    q = null,
    limit = 200,
    offset = 0
  }) {
    const empFilter = !esSuperAdmin && empresaId
      ? sql`AND (avd.empresa_id = ${empresaId} OR s.empresa_id = ${empresaId})`
      : sql``
    const branchFilter = !esSuperAdmin && !empresaId && branchId
      ? sql`AND avd.branch_id = ${branchId}`
      : sql``
    const desdeFilter = desde
      ? sql`AND (avd.created_at AT TIME ZONE 'America/Lima')::date >= ${desde}::date`
      : sql``
    const hastaFilter = hasta
      ? sql`AND (avd.created_at AT TIME ZONE 'America/Lima')::date <= ${hasta}::date`
      : sql``
    const origenFilter = origen && origen !== 'TODOS'
      ? sql`AND UPPER(avd.origen) = ${String(origen).toUpperCase()}`
      : sql``
    const qPattern = q && String(q).trim() !== '' ? `%${String(q).trim()}%` : null
    const searchFilter = qPattern
      ? sql`AND (
          COALESCE(p.nombre, '') ILIKE ${qPattern}
          OR COALESCE(pr.nombre, '') ILIKE ${qPattern}
          OR COALESCE(avd.motivo, '') ILIKE ${qPattern}
          OR COALESCE(uv.nombre, '') ILIKE ${qPattern}
        )`
      : sql``

    const res = await db.execute(sql`
      SELECT
        avd.id,
        avd.branch_id,
        s.sucursal_nombre,
        avd.venta_id,
        v.serie AS venta_serie,
        v.correlativo AS venta_correlativo,
        avd.producto_id,
        p.nombre AS producto_nombre,
        avd.presentacion_id,
        pr.nombre AS presentacion_nombre,
        avd.usuario_id,
        uv.nombre AS vendedor_nombre,
        avd.usuario_autorizador_id,
        ua.nombre AS autorizador_nombre,
        avd.origen,
        avd.tipo_calculo,
        avd.cantidad::bigint AS cantidad_int,
        avd.precio_unitario::bigint AS precio_unitario_int,
        avd.descuento_total::bigint AS descuento_total_int,
        avd.porcentaje_efectivo,
        avd.motivo,
        avd.created_at
      FROM auditoria_ventas_descuentos avd
      LEFT JOIN sucursales s ON s.id = avd.branch_id
      LEFT JOIN ventas v ON v.id = avd.venta_id
      LEFT JOIN productos p ON p.id = avd.producto_id
      LEFT JOIN presentaciones pr ON pr.id = avd.presentacion_id
      LEFT JOIN usuarios uv ON uv.id = avd.usuario_id
      LEFT JOIN usuarios ua ON ua.id = avd.usuario_autorizador_id
      WHERE 1 = 1
        ${empFilter}
        ${branchFilter}
        ${desdeFilter}
        ${hastaFilter}
        ${origenFilter}
        ${searchFilter}
      ORDER BY avd.created_at DESC
      LIMIT ${Number(limit)}
      OFFSET ${Number(offset)}
    `)
    return Array.isArray(res) ? res : (res?.rows || [])
  },

  async listarSucursalesEmpresa(empresaId) {
    if (!empresaId) return []
    return db
      .select({
        id: schema.sucursales.id,
        sucursal_nombre: schema.sucursales.sucursal_nombre
      })
      .from(schema.sucursales)
      .where(and(eq(schema.sucursales.empresa_id, empresaId), eq(schema.sucursales.activo, true)))
  }
}

module.exports = promocionesRepository
