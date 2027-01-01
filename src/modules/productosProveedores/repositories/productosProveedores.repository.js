'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, or, ilike, ne, gte, lte, sql, desc } = require('drizzle-orm')

/**
 * Repositorio para el módulo Catálogo y Análisis Proveedor – Producto (productos_proveedores).
 * Todas las consultas filtran por empresa_id (RLS multi-tenant R01/R02).
 */
const productosProveedoresRepository = {
  /**
   * Lista las relaciones productos_proveedores filtradas por empresa_id y criterios opcionales.
   */
  async listarRelaciones({
    empresaId,
    esSuperAdmin = false,
    proveedorId,
    productoId,
    categoriaId,
    subcategoriaId,
    estado,
    q
  }) {
    const conditions = []

    if (!esSuperAdmin && empresaId) {
      conditions.push(eq(schema.productos.empresa_id, empresaId))
      conditions.push(
        or(
          eq(schema.proveedores.empresa_id, empresaId),
          sql`${schema.proveedores.empresa_id} IS NULL`
        )
      )
    }

    if (proveedorId) {
      conditions.push(eq(schema.productos_proveedores.IdProveedor, proveedorId))
    }

    if (productoId) {
      conditions.push(eq(schema.productos_proveedores.IdProducto, productoId))
    }

    if (categoriaId) {
      conditions.push(eq(schema.productos.categoria, categoriaId))
    }

    if (subcategoriaId) {
      conditions.push(eq(schema.productos.sub_categoria, subcategoriaId))
    }

    if (estado === 'activos') {
      conditions.push(eq(schema.productos.activo, true))
      conditions.push(eq(schema.proveedores.activo, true))
    } else if (estado === 'inactivos') {
      conditions.push(
        or(eq(schema.productos.activo, false), eq(schema.proveedores.activo, false))
      )
    }

    if (q && q.trim() !== '') {
      const search = `%${q.trim()}%`
      conditions.push(
        or(
          ilike(schema.proveedores.ruc, search),
          ilike(schema.proveedores.razon_social, search),
          ilike(schema.proveedores.nombre_comercial, search),
          ilike(schema.productos.nombre, search),
          ilike(schema.productos.codigo, search),
          ilike(schema.productos.codigo_barra, search),
          ilike(schema.productos_proveedores.codigo_sku_proveedor, search),
          ilike(schema.productos_proveedores.descripcion_proveedor, search)
        )
      )
    }

    const query = db
      .select({
        id: schema.productos_proveedores.id,
        producto_id: schema.productos_proveedores.IdProducto,
        proveedor_id: schema.productos_proveedores.IdProveedor,
        presentacion_id: schema.productos_proveedores.presentacion_id,
        codigo_sku_proveedor: schema.productos_proveedores.codigo_sku_proveedor,
        descripcion_proveedor: schema.productos_proveedores.descripcion_proveedor,
        created_at: schema.productos_proveedores.created_at,
        updated_at: schema.productos_proveedores.updated_at,

        proveedor_ruc: schema.proveedores.ruc,
        proveedor_razon_social: schema.proveedores.razon_social,
        proveedor_nombre_comercial: schema.proveedores.nombre_comercial,
        proveedor_telefono: schema.proveedores.telefono,
        proveedor_email: schema.proveedores.email,
        proveedor_activo: schema.proveedores.activo,

        producto_codigo: schema.productos.codigo,
        producto_nombre: schema.productos.nombre,
        producto_codigo_barra: schema.productos.codigo_barra,
        producto_activo: schema.productos.activo,
        producto_es_combo: schema.productos.es_combo,
        producto_stock_minimo: schema.productos.stock_minimo,
        categoria_id: schema.productos.categoria,
        subcategoria_id: schema.productos.sub_categoria,
        categoria_nombre: schema.categorias.nombre,
        subcategoria_nombre: schema.subcategoria.Nombre,

        presentacion_nombre: schema.presentaciones.nombre,
        presentacion_precio_costo: schema.presentaciones.precio_costo,
        presentacion_precio_venta: schema.presentaciones.precio_venta,
        presentacion_margen_minimo: schema.presentaciones.margen_minimo_porcentaje,
        presentacion_multiplica_por: schema.presentaciones.multiplica_por
      })
      .from(schema.productos_proveedores)
      .innerJoin(
        schema.proveedores,
        eq(schema.proveedores.id, schema.productos_proveedores.IdProveedor)
      )
      .innerJoin(
        schema.productos,
        eq(schema.productos.id, schema.productos_proveedores.IdProducto)
      )
      .leftJoin(
        schema.presentaciones,
        eq(schema.presentaciones.id, schema.productos_proveedores.presentacion_id)
      )
      .leftJoin(
        schema.categorias,
        eq(schema.categorias.id, schema.productos.categoria)
      )
      .leftJoin(
        schema.subcategoria,
        eq(schema.subcategoria.id, schema.productos.sub_categoria)
      )

    if (conditions.length > 0) {
      query.where(and(...conditions))
    }

    return query.orderBy(
      schema.proveedores.razon_social,
      schema.productos.nombre,
      desc(schema.productos_proveedores.updated_at)
    )
  },

  /**
   * Obtiene filas de compra_detalle no anuladas para calcular métricas analíticas
   * de costo y volumen por (proveedor_id, producto_id, presentacion_id).
   */
  async listarHistorialCompras({
    empresaId,
    esSuperAdmin = false,
    proveedorId,
    productoId,
    fechaInicio,
    fechaFin
  }) {
    const conditions = [
      ne(schema.compra.estado, 'ANULADO'),
      eq(schema.compra_detalle.es_bonificacion, false)
    ]

    if (!esSuperAdmin && empresaId) {
      conditions.push(eq(schema.sucursales.empresa_id, empresaId))
    }
    if (proveedorId) {
      conditions.push(eq(schema.compra.id_proveedor, proveedorId))
    }
    if (productoId) {
      conditions.push(eq(schema.compra_detalle.producto_id, productoId))
    }
    if (fechaInicio) {
      conditions.push(gte(schema.compra.fecha_emision, fechaInicio))
    }
    if (fechaFin) {
      conditions.push(lte(schema.compra.fecha_emision, fechaFin))
    }

    return db
      .select({
        compra_id: schema.compra.id,
        proveedor_id: schema.compra.id_proveedor,
        producto_id: schema.compra_detalle.producto_id,
        presentacion_id: schema.compra_detalle.presentacion_id,
        id_moneda: schema.compra.id_moneda,
        tipo_cambio: schema.compra.tipo_cambio,
        tipo_comprobante_id: schema.compra.tipo_comprobante_id,
        serie: schema.compra.serie,
        correlativo: schema.compra.correlativo,
        fecha_emision: schema.compra.fecha_emision,
        created_at: schema.compra.created_at,
        precio_unitario: schema.compra_detalle.precio_unitario,
        cantidad: schema.compra_detalle.cantidad,
        total: schema.compra_detalle.total
      })
      .from(schema.compra_detalle)
      .innerJoin(schema.compra, eq(schema.compra.id, schema.compra_detalle.id_compra))
      .innerJoin(schema.sucursales, eq(schema.sucursales.id, schema.compra.branch_id))
      .where(and(...conditions))
      .orderBy(desc(schema.compra.fecha_emision), desc(schema.compra.created_at))
  },

  /**
   * Obtiene saldo físico total por producto en la empresa (sumando sucursales/almacenes).
   */
  async listarStockActualPorEmpresa({ empresaId, esSuperAdmin = false, productoId } = {}) {
    const conditions = []
    if (!esSuperAdmin && empresaId) {
      conditions.push(eq(schema.sucursales.empresa_id, empresaId))
    }
    if (productoId) {
      conditions.push(eq(schema.stock_actual.producto_id, productoId))
    }

    const query = db
      .select({
        producto_id: schema.stock_actual.producto_id,
        saldo_total: sql`COALESCE(SUM(${schema.stock_actual.saldo_actual}), 0)`
      })
      .from(schema.stock_actual)
      .innerJoin(schema.sucursales, eq(schema.sucursales.id, schema.stock_actual.branch_id))

    if (conditions.length > 0) {
      query.where(and(...conditions))
    }

    return query.groupBy(schema.stock_actual.producto_id)
  },

  /**
   * Últimos comprobantes de compra de un vínculo proveedor-producto.
   */
  async listarDetalleCompras({ empresaId, esSuperAdmin = false, proveedorId, productoId, limit = 20 }) {
    const conditions = [
      ne(schema.compra.estado, 'ANULADO'),
      eq(schema.compra_detalle.es_bonificacion, false),
      eq(schema.compra.id_proveedor, proveedorId),
      eq(schema.compra_detalle.producto_id, productoId)
    ]

    if (!esSuperAdmin && empresaId) {
      conditions.push(eq(schema.sucursales.empresa_id, empresaId))
    }

    return db
      .select({
        compra_id: schema.compra.id,
        tipo_comprobante_id: schema.compra.tipo_comprobante_id,
        serie: schema.compra.serie,
        correlativo: schema.compra.correlativo,
        id_moneda: schema.compra.id_moneda,
        tipo_cambio: schema.compra.tipo_cambio,
        fecha_emision: schema.compra.fecha_emision,
        created_at: schema.compra.created_at,
        cantidad: schema.compra_detalle.cantidad,
        precio_unitario: schema.compra_detalle.precio_unitario,
        total: schema.compra_detalle.total,
        presentacion_nombre: schema.presentaciones.nombre
      })
      .from(schema.compra_detalle)
      .innerJoin(schema.compra, eq(schema.compra.id, schema.compra_detalle.id_compra))
      .innerJoin(schema.sucursales, eq(schema.sucursales.id, schema.compra.branch_id))
      .leftJoin(schema.presentaciones, eq(schema.presentaciones.id, schema.compra_detalle.presentacion_id))
      .where(and(...conditions))
      .orderBy(desc(schema.compra.fecha_emision), desc(schema.compra.created_at))
      .limit(limit)
  },

  async findById(id, { empresaId, esSuperAdmin = false } = {}) {
    const conditions = [eq(schema.productos_proveedores.id, id)]
    if (!esSuperAdmin && empresaId) {
      conditions.push(eq(schema.productos.empresa_id, empresaId))
    }

    const [row] = await db
      .select({
        id: schema.productos_proveedores.id,
        producto_id: schema.productos_proveedores.IdProducto,
        proveedor_id: schema.productos_proveedores.IdProveedor,
        presentacion_id: schema.productos_proveedores.presentacion_id,
        codigo_sku_proveedor: schema.productos_proveedores.codigo_sku_proveedor,
        descripcion_proveedor: schema.productos_proveedores.descripcion_proveedor
      })
      .from(schema.productos_proveedores)
      .innerJoin(
        schema.productos,
        eq(schema.productos.id, schema.productos_proveedores.IdProducto)
      )
      .where(and(...conditions))
      .limit(1)

    return row || null
  },

  async findProductoById(productoId, { empresaId, esSuperAdmin = false } = {}) {
    const conditions = [eq(schema.productos.id, productoId)]
    if (!esSuperAdmin && empresaId) {
      conditions.push(eq(schema.productos.empresa_id, empresaId))
    }
    const [row] = await db
      .select({
        id: schema.productos.id,
        nombre: schema.productos.nombre,
        es_combo: schema.productos.es_combo,
        activo: schema.productos.activo
      })
      .from(schema.productos)
      .where(and(...conditions))
      .limit(1)
    return row || null
  },

  async findProveedorById(proveedorId, { empresaId, esSuperAdmin = false } = {}) {
    const conditions = [eq(schema.proveedores.id, proveedorId)]
    if (!esSuperAdmin && empresaId) {
      conditions.push(
        or(
          eq(schema.proveedores.empresa_id, empresaId),
          sql`${schema.proveedores.empresa_id} IS NULL`
        )
      )
    }
    const [row] = await db
      .select({
        id: schema.proveedores.id,
        razon_social: schema.proveedores.razon_social,
        ruc: schema.proveedores.ruc,
        activo: schema.proveedores.activo
      })
      .from(schema.proveedores)
      .where(and(...conditions))
      .limit(1)
    return row || null
  },

  async findPresentacionById(presentacionId, productoId) {
    if (!presentacionId) return null
    const [row] = await db
      .select({
        id: schema.presentaciones.id,
        producto_uuid: schema.presentaciones.producto_uuid,
        nombre: schema.presentaciones.nombre
      })
      .from(schema.presentaciones)
      .where(
        and(
          eq(schema.presentaciones.id, presentacionId),
          eq(schema.presentaciones.producto_uuid, productoId)
        )
      )
      .limit(1)
    return row || null
  },

  async existsDuplicate({ proveedorId, productoId, presentacionId = null, excludeId = null }) {
    const presCondition = presentacionId
      ? eq(schema.productos_proveedores.presentacion_id, presentacionId)
      : sql`${schema.productos_proveedores.presentacion_id} IS NULL`

    const conditions = [
      eq(schema.productos_proveedores.IdProveedor, proveedorId),
      eq(schema.productos_proveedores.IdProducto, productoId),
      presCondition
    ]

    if (excludeId) {
      conditions.push(ne(schema.productos_proveedores.id, excludeId))
    }

    const [row] = await db
      .select({ id: schema.productos_proveedores.id })
      .from(schema.productos_proveedores)
      .where(and(...conditions))
      .limit(1)

    return Boolean(row)
  },

  async create(data) {
    const [inserted] = await db
      .insert(schema.productos_proveedores)
      .values({
        IdProducto: data.producto_id,
        IdProveedor: data.proveedor_id,
        presentacion_id: data.presentacion_id || null,
        codigo_sku_proveedor: data.codigo_sku_proveedor || null,
        descripcion_proveedor: data.descripcion_proveedor || null,
        sincronizado: false
      })
      .returning()
    return inserted
  },

  async update(id, data) {
    const [updated] = await db
      .update(schema.productos_proveedores)
      .set({
        presentacion_id: data.presentacion_id !== undefined ? (data.presentacion_id || null) : undefined,
        codigo_sku_proveedor:
          data.codigo_sku_proveedor !== undefined ? (data.codigo_sku_proveedor || null) : undefined,
        descripcion_proveedor:
          data.descripcion_proveedor !== undefined ? (data.descripcion_proveedor || null) : undefined,
        sincronizado: false,
        updated_at: sql`NOW()`
      })
      .where(eq(schema.productos_proveedores.id, id))
      .returning()
    return updated
  },

  async remove(id) {
    const [deleted] = await db
      .delete(schema.productos_proveedores)
      .where(eq(schema.productos_proveedores.id, id))
      .returning()
    return deleted
  }
}

module.exports = productosProveedoresRepository
