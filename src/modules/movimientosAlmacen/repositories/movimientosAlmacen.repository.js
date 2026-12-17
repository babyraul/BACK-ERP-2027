'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, ne, or, gte, lte, desc, asc, sql, inArray } = require('drizzle-orm')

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
        abastecimiento: schema.sucursales.abastecimiento,
        sucursal_nombre: schema.sucursales.sucursal_nombre
      })
      .from(schema.almacenes)
      .leftJoin(schema.sucursales, eq(schema.almacenes.branch_id, schema.sucursales.id))
      .where(and(...conds))
      .orderBy(desc(schema.almacenes.es_principal), asc(schema.almacenes.nombre))
  },

  async getAlmacenesByEmpresa(empresaId) {
    const conds = [eq(schema.almacenes.activo, true)]
    if (empresaId) {
      conds.push(eq(schema.sucursales.empresa_id, empresaId))
    }
    return db
      .select({
        id: schema.almacenes.id,
        branch_id: schema.almacenes.branch_id,
        nombre: schema.almacenes.nombre,
        es_principal: schema.almacenes.es_principal,
        abastecimiento: schema.sucursales.abastecimiento,
        sucursal_nombre: schema.sucursales.sucursal_nombre
      })
      .from(schema.almacenes)
      .leftJoin(schema.sucursales, eq(schema.almacenes.branch_id, schema.sucursales.id))
      .where(and(...conds))
      .orderBy(asc(schema.sucursales.sucursal_nombre), desc(schema.almacenes.es_principal), asc(schema.almacenes.nombre))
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
      conds.push(or(eq(schema.movimiento_almacen.branch_id, branchId), eq(schema.almacenes.branch_id, branchId)))
    }
    if (almacenId) {
      conds.push(
        or(
          eq(schema.movimiento_almacen.id_almacen_destino, almacenId),
          eq(schema.movimiento_almacen.id_almacen_origen, almacenId)
        )
      )
    }
    if (desde) {
      conds.push(sql`${schema.movimiento_almacen.fecha_registro}::date >= ${desde}`)
    }
    if (hasta) {
      conds.push(sql`${schema.movimiento_almacen.fecha_registro}::date <= ${hasta}`)
    }
    if (estado && estado !== 'Todos') {
      conds.push(eq(schema.movimiento_almacen.estado, estado))
    }

    const rows = await db
      .select({
        id: schema.movimiento_almacen.id,
        branch_id: schema.movimiento_almacen.branch_id,
        id_almacen_destino: schema.movimiento_almacen.id_almacen_destino,
        id_almacen_origen: schema.movimiento_almacen.id_almacen_origen,
        id_compra: schema.movimiento_almacen.id_compra,
        id_usuario: schema.movimiento_almacen.id_usuario,
        almacen_destino_nombre: schema.almacenes.nombre,
        almacen_destino_branch_id: schema.almacenes.branch_id,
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
        fecha_registro: schema.movimiento_almacen.fecha_registro,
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
      .leftJoin(schema.almacenes, eq(schema.movimiento_almacen.id_almacen_destino, schema.almacenes.id))
      .leftJoin(schema.proveedores, eq(schema.movimiento_almacen.id_proveedor, schema.proveedores.id))
      .leftJoin(schema.tipo_comprobante, eq(schema.movimiento_almacen.tipo_comprobante_id, schema.tipo_comprobante.id))
      .leftJoin(schema.tipo_pago, eq(schema.movimiento_almacen.id_tipo_pago, schema.tipo_pago.id))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(schema.movimiento_almacen.fecha_registro), desc(schema.movimiento_almacen.created_at))

    if (rows.length === 0) return []

    const movIds = rows.map((r) => r.id)
    const origenIds = [...new Set(rows.map((r) => r.id_almacen_origen).filter(Boolean))]
    const [detCounts, almacenesOrigen] = await Promise.all([
      db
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
        .groupBy(schema.movimiento_almacen_detalle.movimiento_almacen_id),
      origenIds.length > 0
        ? db
            .select({
              id: schema.almacenes.id,
              nombre: schema.almacenes.nombre,
              branch_id: schema.almacenes.branch_id
            })
            .from(schema.almacenes)
            .where(inArray(schema.almacenes.id, origenIds))
        : Promise.resolve([])
    ])

    const countMap = new Map(detCounts.map((c) => [c.movimiento_almacen_id, Number(c.cant_movs || 0)]))
    const origenMap = new Map(almacenesOrigen.map((a) => [a.id, a]))
    return rows.map((r) => {
      const almOrigen = r.id_almacen_origen ? origenMap.get(r.id_almacen_origen) : null
      return {
        ...r,
        almacen_origen_nombre: almOrigen?.nombre || null,
        almacen_origen_branch_id: almOrigen?.branch_id || null,
        cant_movs: countMap.get(r.id) || 0
      }
    })
  },

  async getById(id) {
    const rows = await db
      .select({
        mov: schema.movimiento_almacen,
        proveedor_nombre: schema.proveedores.razon_social,
        proveedor_ruc: schema.proveedores.ruc,
        tipo_comprobante_desc: schema.tipo_comprobante.descripcion,
        almacen_nombre: schema.almacenes.nombre,
        almacen_destino_branch_id: schema.almacenes.branch_id
      })
      .from(schema.movimiento_almacen)
      .leftJoin(schema.proveedores, eq(schema.movimiento_almacen.id_proveedor, schema.proveedores.id))
      .leftJoin(schema.tipo_comprobante, eq(schema.movimiento_almacen.tipo_comprobante_id, schema.tipo_comprobante.id))
      .leftJoin(schema.almacenes, eq(schema.movimiento_almacen.id_almacen_destino, schema.almacenes.id))
      .where(eq(schema.movimiento_almacen.id, id))
      .limit(1)

    if (!rows[0]) return null
    let almOrigen = null
    if (rows[0].mov.id_almacen_origen) {
      const origRows = await db
        .select({
          id: schema.almacenes.id,
          nombre: schema.almacenes.nombre,
          branch_id: schema.almacenes.branch_id
        })
        .from(schema.almacenes)
        .where(eq(schema.almacenes.id, rows[0].mov.id_almacen_origen))
        .limit(1)
      almOrigen = origRows[0] || null
    }
    return {
      ...rows[0].mov,
      proveedor_nombre: rows[0].proveedor_nombre,
      proveedor_ruc: rows[0].proveedor_ruc,
      tipo_comprobante_desc: rows[0].tipo_comprobante_desc,
      almacen_nombre: rows[0].almacen_nombre,
      almacen_destino_nombre: rows[0].almacen_nombre,
      almacen_destino_branch_id: rows[0].almacen_destino_branch_id,
      almacen_origen_nombre: almOrigen?.nombre || null,
      almacen_origen_branch_id: almOrigen?.branch_id || null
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
        producto_maneja_lotes: schema.productos.maneja_lotes,
        producto_maneja_series: schema.productos.maneja_series,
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

  async getCatalogos(branchId, esSuperAdmin, empresaId = null) {
    const [almacenes, almacenesEmpresa, tiposTransaccion, notasEgreso, ordenesCompra] = await Promise.all([
      this.getAlmacenesByBranch(branchId, esSuperAdmin),
      empresaId ? this.getAlmacenesByEmpresa(empresaId) : this.getAlmacenesByBranch(branchId, true),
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
            sql`${schema.movimiento_almacen.created_at} >= now() - interval '15 days'`,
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
            sql`${schema.compra_orden.created_at} >= now() - interval '15 days'`,
            !esSuperAdmin && branchId ? eq(schema.compra_orden.branch_id, branchId) : undefined
          )
        )
        .orderBy(desc(schema.compra_orden.created_at))
        .limit(50)
    ])

    return { almacenes, almacenesEmpresa, tiposTransaccion, notasEgreso, ordenesCompra }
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
        cantidad_disponible: schema.lotes.cantidad_disponible,
        es_serie: schema.lotes.es_serie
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
        almacen_id: schema.auditoria_movimiento_stock.almacen_id,
        almacen_nombre: schema.almacenes.nombre,
        producto_id: schema.auditoria_movimiento_stock.producto_id,
        producto_nombre: schema.productos.nombre,
        producto_codigo: schema.productos.codigo_barra,
        presentacion_id: schema.auditoria_movimiento_stock.presentacion_id,
        presentacion_nombre: schema.presentaciones.nombre,
        multiplica_por: schema.presentaciones.multiplica_por,
        lote_id: schema.auditoria_movimiento_stock.lote_id,
        codigo_lote: sql`COALESCE(${schema.lotes.codigo_lote}, ${schema.movimiento_almacen_detalle.codigo_lote})`,
        fecha_vencimiento: sql`COALESCE(${schema.lotes.fecha_vencimiento}, ${schema.movimiento_almacen_detalle.fecha_vencimiento})`,
        id_tipo_transaccion: schema.movimiento_almacen_detalle.id_tipo_transaccion,
        tipo_transaccion_nombre: schema.tipo_transaccion_almacen.nombre,
        cantidad_movimiento: schema.movimiento_almacen_detalle.cantidad,
        precio_costo: schema.movimiento_almacen_detalle.precio_costo,
        precio_venta: schema.movimiento_almacen_detalle.precio_venta,
        total_linea: schema.movimiento_almacen_detalle.total,
        cantidad_anterior: schema.auditoria_movimiento_stock.cantidad_anterior,
        cantidad_modificada: schema.auditoria_movimiento_stock.cantidad_modificada,
        cantidad_actual: schema.auditoria_movimiento_stock.cantidad_actual,
        cantidad_grabada: schema.auditoria_movimiento_stock.cantidad_grabada,
        created_at: schema.auditoria_movimiento_stock.created_at
      })
      .from(schema.auditoria_movimiento_stock)
      .leftJoin(schema.almacenes, eq(schema.auditoria_movimiento_stock.almacen_id, schema.almacenes.id))
      .leftJoin(schema.productos, eq(schema.auditoria_movimiento_stock.producto_id, schema.productos.id))
      .leftJoin(schema.presentaciones, eq(schema.auditoria_movimiento_stock.presentacion_id, schema.presentaciones.id))
      .leftJoin(
        schema.movimiento_almacen_detalle,
        eq(schema.auditoria_movimiento_stock.movimiento_detalle_id, schema.movimiento_almacen_detalle.id)
      )
      .leftJoin(
        schema.tipo_transaccion_almacen,
        eq(schema.movimiento_almacen_detalle.id_tipo_transaccion, schema.tipo_transaccion_almacen.codigo)
      )
      .leftJoin(schema.lotes, eq(schema.auditoria_movimiento_stock.lote_id, schema.lotes.id))
      .where(eq(schema.auditoria_movimiento_stock.movimiento_almacen_id, movimientoId))
      .orderBy(asc(schema.auditoria_movimiento_stock.created_at))
  },

  async getUsuariosByIds(ids) {
    const cleanIds = [...new Set((ids || []).filter(Boolean))]
    if (cleanIds.length === 0) return []
    return db
      .select({
        id: schema.usuarios.id,
        nombre: schema.usuarios.nombre,
        usuario: schema.usuarios.usuario
      })
      .from(schema.usuarios)
      .where(inArray(schema.usuarios.id, cleanIds))
  },

  async getCompraConDetalles(compraId) {
    const cabRows = await db
      .select()
      .from(schema.compra)
      .where(eq(schema.compra.id, compraId))
      .limit(1)
    if (!cabRows[0]) return null

    const detalles = await db
      .select({
        det: schema.compra_detalle,
        precio_venta: schema.presentaciones.precio_venta,
        tipo_tributo: schema.productos.tipo_tributo
      })
      .from(schema.compra_detalle)
      .leftJoin(schema.presentaciones, eq(schema.compra_detalle.presentacion_id, schema.presentaciones.id))
      .leftJoin(schema.productos, eq(schema.compra_detalle.producto_id, schema.productos.id))
      .where(eq(schema.compra_detalle.id_compra, compraId))

    return { compra: cabRows[0], detalles }
  },

  async getOrdenCompraDetalles(ordenId) {
    return db
      .select({
        det: schema.compra_orden_detalle,
        precio_venta: schema.presentaciones.precio_venta,
        tipo_tributo: schema.productos.tipo_tributo
      })
      .from(schema.compra_orden_detalle)
      .leftJoin(schema.presentaciones, eq(schema.compra_orden_detalle.presentacion_id, schema.presentaciones.id))
      .leftJoin(schema.productos, eq(schema.compra_orden_detalle.producto_id, schema.productos.id))
      .where(eq(schema.compra_orden_detalle.id_orden_compra, ordenId))
  },

  async getStockActualPorAlmacen({ almacenId, productoIds }) {
    if (!almacenId || !productoIds || productoIds.length === 0) return []
    return db
      .select({
        producto_id: schema.stock_actual.producto_id,
        saldo_actual: schema.stock_actual.saldo_actual
      })
      .from(schema.stock_actual)
      .where(
        and(
          eq(schema.stock_actual.almacen_id, almacenId),
          inArray(schema.stock_actual.producto_id, productoIds)
        )
      )
  }
}

module.exports = movimientosAlmacenRepository
