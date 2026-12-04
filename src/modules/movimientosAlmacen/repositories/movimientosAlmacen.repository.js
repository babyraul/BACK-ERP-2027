'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, ne, gte, lte, desc, asc, sql, inArray } = require('drizzle-orm')

const movimientosAlmacenRepository = {
  async getAlmacenesByBranch(branchId, esSuperAdmin = false) {
    const conds = [eq(schema.almacenes.activo, true)]
    if (!esSuperAdmin && branchId) {
      conds.push(eq(schema.almacenes.branch_id, branchId))
    }
    return db
      .select({
        id: schema.almacenes.id,
        branch_id: schema.almacenes.branch_id,
        nombre: schema.almacenes.nombre,
        es_principal: schema.almacenes.es_principal,
        abastecimiento: schema.sucursales.abastecimiento
      })
      .from(schema.almacenes)
      .leftJoin(schema.sucursales, eq(schema.almacenes.branch_id, schema.sucursales.id))
      .where(and(...conds))
      .orderBy(desc(schema.almacenes.es_principal), asc(schema.almacenes.nombre))
  },

  async getSucursalById(branchId) {
    const rows = await db
      .select()
      .from(schema.sucursales)
      .where(eq(schema.sucursales.id, branchId))
      .limit(1)
    return rows[0] || null
  },

  async getEmpresaConfigCodes(empresaId) {
    if (!empresaId) return new Set()
    const rows = await db
      .select({ codigo: schema.configuraciones.codigo })
      .from(schema.empresa_configuraciones)
      .innerJoin(
        schema.configuraciones,
        eq(schema.empresa_configuraciones.configuracion_id, schema.configuraciones.id)
      )
      .where(and(eq(schema.empresa_configuraciones.empresa_id, empresaId), eq(schema.configuraciones.activo, true)))
    return new Set(rows.map((r) => r.codigo))
  },

  async getListado({ branchId, almacenId, desde, hasta, estado, esSuperAdmin }) {
    const conds = []
    if (!esSuperAdmin && branchId) {
      conds.push(eq(schema.movimiento_almacen.branch_id, branchId))
    }
    if (almacenId) {
      conds.push(eq(schema.movimiento_almacen.id_almacen_destino, almacenId))
    }
    if (desde) {
      conds.push(gte(schema.movimiento_almacen.fecha_movimiento, `${desde} 00:00:00`))
    }
    if (hasta) {
      conds.push(lte(schema.movimiento_almacen.fecha_movimiento, `${hasta} 23:59:59`))
    }
    if (estado && estado !== 'Todos') {
      conds.push(eq(schema.movimiento_almacen.estado, estado))
    }

    const rows = await db
      .select({
        id: schema.movimiento_almacen.id,
        branch_id: schema.movimiento_almacen.branch_id,
        id_almacen_destino: schema.movimiento_almacen.id_almacen_destino,
        id_proveedor: schema.movimiento_almacen.id_proveedor,
        proveedor_nombre: schema.proveedores.razon_social,
        proveedor_ruc: schema.proveedores.ruc,
        numero: schema.movimiento_almacen.numero,
        tipo_movimiento: schema.movimiento_almacen.tipo_movimiento,
        tipo_comprobante_id: schema.movimiento_almacen.tipo_comprobante_id,
        tipo_comprobante_desc: schema.tipo_comprobante.descripcion,
        serie: schema.movimiento_almacen.serie,
        correlativo: schema.movimiento_almacen.correlativo,
        nro_documento_sunat: schema.movimiento_almacen.nro_documento_sunat,
        fecha_movimiento: schema.movimiento_almacen.fecha_movimiento,
        id_tipo_pago: schema.movimiento_almacen.id_tipo_pago,
        tipo_pago_desc: schema.tipo_pago.nombre,
        total_gravadas: schema.movimiento_almacen.total_gravadas,
        total_igv: schema.movimiento_almacen.total_igv,
        total_inafectos: schema.movimiento_almacen.total_inafectos,
        total_exoneradas: schema.movimiento_almacen.total_exoneradas,
        total: schema.movimiento_almacen.total,
        observacion: schema.movimiento_almacen.observacion,
        estado: schema.movimiento_almacen.estado,
        created_at: schema.movimiento_almacen.created_at
      })
      .from(schema.movimiento_almacen)
      .leftJoin(schema.proveedores, eq(schema.movimiento_almacen.id_proveedor, schema.proveedores.id))
      .leftJoin(schema.tipo_comprobante, eq(schema.movimiento_almacen.tipo_comprobante_id, schema.tipo_comprobante.id))
      .leftJoin(schema.tipo_pago, eq(schema.movimiento_almacen.id_tipo_pago, schema.tipo_pago.id))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(schema.movimiento_almacen.fecha_movimiento), desc(schema.movimiento_almacen.created_at))

    if (rows.length === 0) return []

    const movIds = rows.map((r) => r.id)
    const detCounts = await db
      .select({
        movimiento_almacen_id: schema.movimiento_almacen_detalle.movimiento_almacen_id,
        cant_movs: sql`count(*)::int`
      })
      .from(schema.movimiento_almacen_detalle)
      .where(
        and(
          inArray(schema.movimiento_almacen_detalle.movimiento_almacen_id, movIds),
          eq(schema.movimiento_almacen_detalle.activo, true)
        )
      )
      .groupBy(schema.movimiento_almacen_detalle.movimiento_almacen_id)

    const countMap = new Map(detCounts.map((c) => [c.movimiento_almacen_id, Number(c.cant_movs || 0)]))
    return rows.map((r) => ({ ...r, cant_movs: countMap.get(r.id) || 0 }))
  },

  async getById(id) {
    const rows = await db
      .select({
        mov: schema.movimiento_almacen,
        proveedor_nombre: schema.proveedores.razon_social,
        proveedor_ruc: schema.proveedores.ruc,
        tipo_comprobante_desc: schema.tipo_comprobante.descripcion,
        almacen_nombre: schema.almacenes.nombre
      })
      .from(schema.movimiento_almacen)
      .leftJoin(schema.proveedores, eq(schema.movimiento_almacen.id_proveedor, schema.proveedores.id))
      .leftJoin(schema.tipo_comprobante, eq(schema.movimiento_almacen.tipo_comprobante_id, schema.tipo_comprobante.id))
      .leftJoin(schema.almacenes, eq(schema.movimiento_almacen.id_almacen_destino, schema.almacenes.id))
      .where(eq(schema.movimiento_almacen.id, id))
      .limit(1)

    if (!rows[0]) return null
    return {
      ...rows[0].mov,
      proveedor_nombre: rows[0].proveedor_nombre,
      proveedor_ruc: rows[0].proveedor_ruc,
      tipo_comprobante_desc: rows[0].tipo_comprobante_desc,
      almacen_nombre: rows[0].almacen_nombre
    }
  },

  async getDetallesByMovimientoId(movimientoId) {
    return db
      .select({
        id: schema.movimiento_almacen_detalle.id,
        movimiento_almacen_id: schema.movimiento_almacen_detalle.movimiento_almacen_id,
        producto_id: schema.movimiento_almacen_detalle.producto_id,
        producto_nombre: schema.productos.nombre,
        producto_tipo_tributo: schema.productos.tipo_tributo,
        presentacion_id: schema.movimiento_almacen_detalle.presentacion_id,
        presentacion_nombre: schema.presentaciones.nombre,
        multiplica_por: schema.presentaciones.multiplica_por,
        presentacion_precio_costo: schema.presentaciones.precio_costo,
        presentacion_precio_venta: schema.presentaciones.precio_venta,
        lote_id: schema.movimiento_almacen_detalle.lote_id,
        id_tipo_transaccion: schema.movimiento_almacen_detalle.id_tipo_transaccion,
        tipo_transaccion_nombre: schema.tipo_transaccion_almacen.nombre,
        afecta_total: schema.tipo_transaccion_almacen.afecta_total,
        cantidad: schema.movimiento_almacen_detalle.cantidad,
        precio_unitario: schema.movimiento_almacen_detalle.precio_unitario,
        precio_costo: schema.movimiento_almacen_detalle.precio_costo,
        precio_venta: schema.movimiento_almacen_detalle.precio_venta,
        porcentaje_flete: schema.movimiento_almacen_detalle.porcentaje_flete,
        monto_flete: schema.movimiento_almacen_detalle.monto_flete,
        tipo_afectacion_igv_id: schema.movimiento_almacen_detalle.tipo_afectacion_igv_id,
        codigo_lote: schema.movimiento_almacen_detalle.codigo_lote,
        fecha_vencimiento: schema.movimiento_almacen_detalle.fecha_vencimiento,
        subtotal: schema.movimiento_almacen_detalle.subtotal,
        igv: schema.movimiento_almacen_detalle.igv,
        total: schema.movimiento_almacen_detalle.total,
        observacion: schema.movimiento_almacen_detalle.observacion
      })
      .from(schema.movimiento_almacen_detalle)
      .leftJoin(schema.productos, eq(schema.movimiento_almacen_detalle.producto_id, schema.productos.id))
      .leftJoin(schema.presentaciones, eq(schema.movimiento_almacen_detalle.presentacion_id, schema.presentaciones.id))
      .leftJoin(
        schema.tipo_transaccion_almacen,
        eq(schema.movimiento_almacen_detalle.id_tipo_transaccion, schema.tipo_transaccion_almacen.codigo)
      )
      .where(
        and(
          eq(schema.movimiento_almacen_detalle.movimiento_almacen_id, movimientoId),
          eq(schema.movimiento_almacen_detalle.activo, true)
        )
      )
      .orderBy(asc(schema.movimiento_almacen_detalle.created_at))
  },

  async findDuplicateComprobante({ almacenId, nroDocumentoSunat, proveedorId, excludeId = null }) {
    const conds = [
      eq(schema.movimiento_almacen.id_almacen_destino, almacenId),
      eq(schema.movimiento_almacen.nro_documento_sunat, nroDocumentoSunat),
      ne(schema.movimiento_almacen.estado, 'Anulado')
    ]
    if (proveedorId) conds.push(eq(schema.movimiento_almacen.id_proveedor, proveedorId))
    if (excludeId) conds.push(ne(schema.movimiento_almacen.id, excludeId))

    const rows = await db
      .select({ id: schema.movimiento_almacen.id })
      .from(schema.movimiento_almacen)
      .where(and(...conds))
      .limit(1)
    return rows[0] || null
  },

  async getTipoTransaccion(codigo) {
    const rows = await db
      .select()
      .from(schema.tipo_transaccion_almacen)
      .where(and(eq(schema.tipo_transaccion_almacen.codigo, codigo), eq(schema.tipo_transaccion_almacen.activo, true)))
      .limit(1)
    return rows[0] || null
  },

  async getCatalogos(branchId, esSuperAdmin) {
    const [almacenes, tiposTransaccion, notasEgreso, ordenesCompra] = await Promise.all([
      this.getAlmacenesByBranch(branchId, esSuperAdmin),
      db.select().from(schema.tipo_transaccion_almacen).where(eq(schema.tipo_transaccion_almacen.activo, true)),
      db
        .select({
          id: schema.movimiento_almacen.id,
          numero: schema.movimiento_almacen.numero,
          nro_documento_sunat: schema.movimiento_almacen.nro_documento_sunat,
          fecha_movimiento: schema.movimiento_almacen.fecha_movimiento
        })
        .from(schema.movimiento_almacen)
        .where(
          and(
            eq(schema.movimiento_almacen.tipo_comprobante_id, '53'),
            eq(schema.movimiento_almacen.estado, 'Procesado'),
            !esSuperAdmin && branchId ? eq(schema.movimiento_almacen.branch_id, branchId) : undefined
          )
        )
        .orderBy(desc(schema.movimiento_almacen.fecha_movimiento))
        .limit(50),
      db
        .select({
          id: schema.compra_orden.id,
          serie: schema.compra_orden.serie,
          correlativo: schema.compra_orden.correlativo,
          id_proveedor: schema.compra_orden.id_proveedor,
          fecha_emision: schema.compra_orden.fecha_emision
        })
        .from(schema.compra_orden)
        .where(
          and(
            eq(schema.compra_orden.estado, 'POR_ATENDER'),
            !esSuperAdmin && branchId ? eq(schema.compra_orden.branch_id, branchId) : undefined
          )
        )
        .limit(50)
    ])

    return { almacenes, tiposTransaccion, notasEgreso, ordenesCompra }
  },

  async getProductosPorProveedor(proveedorId) {
    return db
      .select({
        producto_id: schema.productos.id,
        presentacion_id: schema.presentaciones.id,
        precio_costo: schema.presentaciones.precio_costo,
        precio_venta: schema.presentaciones.precio_venta,
        multiplica_por: schema.presentaciones.multiplica_por,
        tipo_tributo: schema.productos.tipo_tributo
      })
      .from(schema.productos_proveedores)
      .innerJoin(schema.productos, eq(schema.productos_proveedores.IdProducto, schema.productos.id))
      .innerJoin(schema.presentaciones, eq(schema.presentaciones.producto_uuid, schema.productos.id))
      .where(
        and(
          eq(schema.productos_proveedores.IdProveedor, proveedorId),
          eq(schema.productos.activo, true),
          eq(schema.productos.es_combo, false),
          eq(schema.presentaciones.activo, true)
        )
      )
  },

  async getLotesDisponibles({ almacenId, productoIds }) {
    if (!productoIds || productoIds.length === 0) return []
    return db
      .select({
        id: schema.lotes.id,
        producto_id: schema.lotes.producto_id,
        codigo_lote: schema.lotes.codigo_lote,
        fecha_vencimiento: schema.lotes.fecha_vencimiento,
        cantidad_disponible: schema.lotes.cantidad_disponible
      })
      .from(schema.lotes)
      .innerJoin(schema.movimiento_almacen, eq(schema.lotes.movimiento_almacen_id, schema.movimiento_almacen.id))
      .where(
        and(
          eq(schema.lotes.almacen_id, almacenId),
          inArray(schema.lotes.producto_id, productoIds),
          eq(schema.movimiento_almacen.estado, 'Procesado'),
          sql`${schema.lotes.cantidad_disponible} > 0`
        )
      )
      .orderBy(asc(schema.lotes.fecha_vencimiento))
  },

  async getAuditoriaByMovimientoId(movimientoId) {
    return db
      .select({
        id: schema.auditoria_movimiento_stock.id,
        movimiento_detalle_id: schema.auditoria_movimiento_stock.movimiento_detalle_id,
        producto_id: schema.auditoria_movimiento_stock.producto_id,
        producto_nombre: schema.productos.nombre,
        presentacion_id: schema.auditoria_movimiento_stock.presentacion_id,
        presentacion_nombre: schema.presentaciones.nombre,
        lote_id: schema.auditoria_movimiento_stock.lote_id,
        cantidad_anterior: schema.auditoria_movimiento_stock.cantidad_anterior,
        cantidad_modificada: schema.auditoria_movimiento_stock.cantidad_modificada,
        cantidad_actual: schema.auditoria_movimiento_stock.cantidad_actual,
        cantidad_grabada: schema.auditoria_movimiento_stock.cantidad_grabada,
        created_at: schema.auditoria_movimiento_stock.created_at
      })
      .from(schema.auditoria_movimiento_stock)
      .leftJoin(schema.productos, eq(schema.auditoria_movimiento_stock.producto_id, schema.productos.id))
      .leftJoin(schema.presentaciones, eq(schema.auditoria_movimiento_stock.presentacion_id, schema.presentaciones.id))
      .where(eq(schema.auditoria_movimiento_stock.movimiento_almacen_id, movimientoId))
      .orderBy(asc(schema.auditoria_movimiento_stock.created_at))
  }
}

module.exports = movimientosAlmacenRepository
