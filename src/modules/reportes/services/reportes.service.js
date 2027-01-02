'use strict'

const { sql } = require('drizzle-orm')
const { db } = require('../../../db')
const { getFactores, toPrecioVisual, toVolumenVisual } = require('../../../utils/factores')

function resolveTenant(user = {}) {
  const empresaId = user.empresa_id || user.active_acceso?.empresa_id || null
  const branchId = user.branch_id || user.active_acceso?.branch_id || null
  const isSuperAdmin = Boolean(user.es_super_admin)
  return { empresaId, branchId, isSuperAdmin }
}

function toRows(result) {
  return Array.isArray(result) ? result : Array.from(result || [])
}

async function getDashboardResumen(user) {
  const { empresaId, branchId, isSuperAdmin } = resolveTenant(user)
  const { factorPrecio, factorVolumen } = await getFactores()

  const branchFilterVentas = isSuperAdmin || !branchId ? sql`TRUE` : sql`v.branch_id = ${branchId}`
  const branchFilterCxc = isSuperAdmin || !branchId ? sql`TRUE` : sql`cxc.branch_id = ${branchId}`
  const branchFilterStock = isSuperAdmin || !branchId ? sql`TRUE` : sql`sa.branch_id = ${branchId}`
  const empresaFilterProd = isSuperAdmin || !empresaId ? sql`TRUE` : sql`p.empresa_id = ${empresaId}`
  const empresaFilterCli = isSuperAdmin || !empresaId ? sql`TRUE` : sql`c.empresa_id = ${empresaId}`

  const [
    kpisVentasRes,
    kpisCxcRes,
    kpisStockRes,
    kpisClientesRes,
    mensualesRes,
    diariasRes,
    ultimasRes,
  ] = await Promise.all([
    db.execute(sql`
      SELECT
        COALESCE(SUM(v.total_venta), 0)::bigint AS total_ventas_mes,
        COUNT(*)::int AS cantidad_comprobantes_mes
      FROM ventas v
      WHERE ${branchFilterVentas}
        AND UPPER(COALESCE(v.estado, '')) <> 'ANULADO'
        AND DATE_TRUNC('month', v.fecha_emision AT TIME ZONE 'America/Lima') = DATE_TRUNC('month', NOW() AT TIME ZONE 'America/Lima')
    `),
    db.execute(sql`
      SELECT COUNT(*)::int AS ventas_pendientes
      FROM cuentas_por_cobrar cxc
      WHERE ${branchFilterCxc}
        AND cxc.estado IN ('PENDIENTE', 'PARCIAL')
    `),
    db.execute(sql`
      SELECT COUNT(*)::int AS productos_stock_bajo
      FROM (
        SELECT
          p.id,
          COALESCE(p.stock_minimo, 10) AS stock_minimo,
          COALESCE(SUM(sa.saldo_actual), 0) AS saldo_total
        FROM productos p
        LEFT JOIN stock_actual sa ON sa.producto_id = p.id AND ${branchFilterStock}
        WHERE ${empresaFilterProd}
          AND p.activo = true
        GROUP BY p.id, p.stock_minimo
      ) sub
      WHERE (sub.saldo_total / ${factorVolumen}::numeric) < GREATEST(sub.stock_minimo, 1)
    `),
    db.execute(sql`
      SELECT
        COUNT(*) FILTER (WHERE COALESCE(c.activo, true) = true)::int AS clientes_activos,
        COUNT(*)::int AS total_clientes
      FROM clientes c
      WHERE ${empresaFilterCli}
    `),
    db.execute(sql`
      SELECT
        TO_CHAR(DATE_TRUNC('month', v.fecha_emision AT TIME ZONE 'America/Lima'), 'Mon') AS mes,
        DATE_TRUNC('month', v.fecha_emision AT TIME ZONE 'America/Lima') AS mes_orden,
        COALESCE(SUM(v.total_venta), 0)::bigint AS ventas
      FROM ventas v
      WHERE ${branchFilterVentas}
        AND UPPER(COALESCE(v.estado, '')) <> 'ANULADO'
        AND v.fecha_emision >= (DATE_TRUNC('month', NOW() AT TIME ZONE 'America/Lima') - INTERVAL '5 months')
      GROUP BY 1, 2
      ORDER BY 2 ASC
    `),
    db.execute(sql`
      SELECT
        TO_CHAR(v.fecha_emision AT TIME ZONE 'America/Lima', 'DD/MM') AS fecha,
        (v.fecha_emision AT TIME ZONE 'America/Lima')::date AS fecha_orden,
        COALESCE(SUM(v.total_venta), 0)::bigint AS total
      FROM ventas v
      WHERE ${branchFilterVentas}
        AND UPPER(COALESCE(v.estado, '')) <> 'ANULADO'
        AND DATE_TRUNC('month', v.fecha_emision AT TIME ZONE 'America/Lima') = DATE_TRUNC('month', NOW() AT TIME ZONE 'America/Lima')
      GROUP BY 1, 2
      ORDER BY 2 ASC
    `),
    db.execute(sql`
      SELECT
        v.id,
        CONCAT(COALESCE(v.serie, ''), '-', LPAD(COALESCE(v.correlativo, 0)::text, 8, '0')) AS numero,
        COALESCE(c.nombre_razon_social, 'CLIENTES VARIOS') AS cliente,
        TO_CHAR(v.fecha_emision AT TIME ZONE 'America/Lima', 'YYYY-MM-DD') AS fecha,
        COALESCE(v.total_venta, 0)::bigint AS total,
        LOWER(COALESCE(v.estado_pago, v.estado, 'emitido')) AS estado
      FROM ventas v
      LEFT JOIN clientes c ON c.id = v.cliente_id
      WHERE ${branchFilterVentas}
      ORDER BY v.fecha_emision DESC, v.created_at DESC
      LIMIT 5
    `),
  ])

  const kv = toRows(kpisVentasRes)[0] || {}
  const kc = toRows(kpisCxcRes)[0] || {}
  const ks = toRows(kpisStockRes)[0] || {}
  const kcl = toRows(kpisClientesRes)[0] || {}

  return {
    kpis: {
      totalVentasMes: toPrecioVisual(kv.total_ventas_mes || 0, factorPrecio),
      cantidadComprobantesMes: Number(kv.cantidad_comprobantes_mes || 0),
      ventasPendientes: Number(kc.ventas_pendientes || 0),
      productosStockBajo: Number(ks.productos_stock_bajo || 0),
      clientesActivos: Number(kcl.clientes_activos || 0),
      totalClientes: Number(kcl.total_clientes || 0),
    },
    ventasMensuales: toRows(mensualesRes).map((r) => ({
      mes: r.mes,
      ventas: toPrecioVisual(r.ventas || 0, factorPrecio),
    })),
    ventasDiarias: toRows(diariasRes).map((r) => ({
      fecha: r.fecha,
      total: toPrecioVisual(r.total || 0, factorPrecio),
    })),
    ultimasVentas: toRows(ultimasRes).map((r) => ({
      id: r.id,
      numero: r.numero,
      cliente: r.cliente,
      fecha: r.fecha,
      total: toPrecioVisual(r.total || 0, factorPrecio),
      estado: r.estado,
    })),
  }
}

async function getReporteVentas(user, { desde, hasta } = {}) {
  const { branchId, isSuperAdmin } = resolveTenant(user)
  const { factorPrecio } = await getFactores()

  const branchFilter = isSuperAdmin || !branchId ? sql`TRUE` : sql`v.branch_id = ${branchId}`
  const desdeFilter = desde ? sql`(v.fecha_emision AT TIME ZONE 'America/Lima')::date >= ${desde}::date` : sql`TRUE`
  const hastaFilter = hasta ? sql`(v.fecha_emision AT TIME ZONE 'America/Lima')::date <= ${hasta}::date` : sql`TRUE`

  const res = await db.execute(sql`
    SELECT
      v.id,
      CONCAT(COALESCE(v.serie, ''), '-', LPAD(COALESCE(v.correlativo, 0)::text, 8, '0')) AS numero,
      TO_CHAR(v.fecha_emision AT TIME ZONE 'America/Lima', 'YYYY-MM-DD') AS fecha,
      COALESCE(c.nombre_razon_social, 'CLIENTES VARIOS') AS cliente,
      COALESCE(v.total_venta, 0)::bigint AS total,
      UPPER(COALESCE(v.estado, 'EMITIDO')) AS estado,
      COALESCE(tc.descripcion, v.tipo_comprobante_id, 'OTRO') AS tipo
    FROM ventas v
    LEFT JOIN clientes c ON c.id = v.cliente_id
    LEFT JOIN tipo_comprobante tc ON tc.id = v.tipo_comprobante_id
    WHERE ${branchFilter}
      AND ${desdeFilter}
      AND ${hastaFilter}
    ORDER BY v.fecha_emision DESC, v.created_at DESC
    LIMIT 2000
  `)

  const registros = toRows(res).map((r) => ({
    id: r.id,
    numero: r.numero,
    fecha: r.fecha,
    cliente: r.cliente,
    total: toPrecioVisual(r.total || 0, factorPrecio),
    estado: r.estado,
    tipo: r.tipo,
  }))

  const totalPeriodo = registros
    .filter((r) => r.estado !== 'ANULADO')
    .reduce((acc, r) => acc + Number(r.total || 0), 0)

  return {
    totalPeriodo: Number(totalPeriodo.toFixed(2)),
    registros,
  }
}

async function getReporteInventario(user) {
  const { empresaId, branchId, isSuperAdmin } = resolveTenant(user)
  const { factorPrecio, factorVolumen } = await getFactores()

  const empresaFilter = isSuperAdmin || !empresaId ? sql`TRUE` : sql`p.empresa_id = ${empresaId}`
  const branchFilterStock = isSuperAdmin || !branchId ? sql`TRUE` : sql`sa.branch_id = ${branchId}`

  const res = await db.execute(sql`
    SELECT
      p.id,
      COALESCE(p.codigo, '-') AS codigo,
      p.nombre,
      COALESCE(cat.nombre, 'Sin categoría') AS categoria,
      COALESCE(p.stock_minimo, 0)::int AS stock_minimo,
      COALESCE(
        (SELECT pr.precio_venta FROM presentaciones pr
         WHERE pr.producto_uuid = p.id AND pr.activo = true
         ORDER BY pr.multiplica_por ASC LIMIT 1),
        0
      )::bigint AS precio_venta,
      COALESCE(SUM(sa.saldo_actual), 0)::bigint AS saldo_actual,
      p.activo
    FROM productos p
    LEFT JOIN categorias cat ON cat.id = p.categoria
    LEFT JOIN stock_actual sa ON sa.producto_id = p.id AND ${branchFilterStock}
    WHERE ${empresaFilter}
      AND p.activo = true
    GROUP BY p.id, p.codigo, p.nombre, cat.nombre, p.stock_minimo, p.activo
    ORDER BY p.nombre ASC
    LIMIT 3000
  `)

  const registros = toRows(res).map((r) => {
    const precio = toPrecioVisual(r.precio_venta || 0, factorPrecio)
    const stock = toVolumenVisual(r.saldo_actual || 0, factorVolumen)
    const valorizacion = Number((precio * stock).toFixed(2))
    return {
      id: r.id,
      codigo: r.codigo,
      nombre: r.nombre,
      categoria: r.categoria,
      precio,
      stock,
      stockMinimo: Number(r.stock_minimo || 0),
      valorizacion,
      estado: r.activo ? 'ACTIVO' : 'INACTIVO',
    }
  })

  const valorizacionInventario = Number(
    registros.reduce((acc, r) => acc + r.valorizacion, 0).toFixed(2)
  )
  const stockBajo = registros.filter((r) => r.stock < Math.max(r.stockMinimo || 10, 1)).length

  return {
    totalProductos: registros.length,
    valorizacionInventario,
    stockBajo,
    registros,
  }
}

async function getReporteClientes(user) {
  const { empresaId, isSuperAdmin } = resolveTenant(user)
  const empresaFilter = isSuperAdmin || !empresaId ? sql`TRUE` : sql`c.empresa_id = ${empresaId}`

  const res = await db.execute(sql`
    SELECT
      c.id,
      c.numero_documento AS documento,
      c.nombre_razon_social AS nombre,
      COALESCE(c.email_1, '') AS email,
      COALESCE(c.telefono_1, '') AS telefono,
      COALESCE(td.abreviatura, c.tipo_documento_id, '') AS tipo,
      COALESCE(c.activo, true) AS activo,
      CASE WHEN COALESCE(c.activo, true) = false THEN 'INACTIVO' ELSE COALESCE(c.estado_credito, 'NORMAL') END AS estado
    FROM clientes c
    LEFT JOIN tipo_documento td ON td.id = c.tipo_documento_id
    WHERE ${empresaFilter}
    ORDER BY c.nombre_razon_social ASC
    LIMIT 3000
  `)

  const registros = toRows(res)
  const clientesActivos = registros.filter((c) => c.activo !== false && String(c.estado).toUpperCase() !== 'INACTIVO').length

  return {
    totalClientes: registros.length,
    clientesActivos,
    registros,
  }
}

module.exports = {
  getDashboardResumen,
  getReporteVentas,
  getReporteInventario,
  getReporteClientes,
}
