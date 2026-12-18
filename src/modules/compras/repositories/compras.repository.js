'use strict'

const { eq, and, ne, desc, asc, sql, inArray, or, isNull } = require('drizzle-orm')
const { db } = require('../../../db')
const schema = require('../../../db/schema')

class ComprasRepository {
  async listarCompras({
    branchId,
    proveedorId,
    estado,
    estadoPago,
    estadoRecepcion,
    esFormal,
    tipoOrigen,
    periodo,
    fechaDesde,
    fechaHasta,
    page = 1,
    limit = 30,
  }) {
    const conditions = [eq(schema.compra.branch_id, branchId)]
    if (proveedorId) conditions.push(eq(schema.compra.id_proveedor, proveedorId))
    if (estado) conditions.push(eq(schema.compra.estado, String(estado).toUpperCase()))
    if (estadoPago) conditions.push(eq(schema.compra.estado_pago, String(estadoPago).toUpperCase()))
    if (estadoRecepcion) conditions.push(eq(schema.compra.estado_recepcion, String(estadoRecepcion).toUpperCase()))
    if (typeof esFormal === 'boolean') conditions.push(eq(schema.compra.es_formal, esFormal))
    if (tipoOrigen) conditions.push(eq(schema.compra.tipo_origen, String(tipoOrigen).toUpperCase()))
    if (periodo) conditions.push(eq(schema.compra.periodo, String(periodo)))
    if (fechaDesde) conditions.push(sql`${schema.compra.fecha_registro}::date >= ${fechaDesde}`)
    if (fechaHasta) conditions.push(sql`${schema.compra.fecha_registro}::date <= ${fechaHasta}`)

    const safeLimit = Math.min(100, Math.max(1, Number(limit)))
    const offset = (Math.max(1, Number(page)) - 1) * safeLimit

    return db
      .select({
        id: schema.compra.id,
        branch_id: schema.compra.branch_id,
        id_orden_compra: schema.compra.id_orden_compra,
        id_proveedor: schema.compra.id_proveedor,
        proveedor_razon_social: schema.proveedores.razon_social,
        proveedor_ruc: schema.proveedores.ruc,
        id_usuario: schema.compra.id_usuario,
        usuario_nombre: schema.usuarios.nombre,
        tipo_comprobante_id: schema.compra.tipo_comprobante_id,
        serie: schema.compra.serie,
        correlativo: schema.compra.correlativo,
        id_moneda: schema.compra.id_moneda,
        tipo_cambio: schema.compra.tipo_cambio,
        fecha_emision: schema.compra.fecha_emision,
        fecha_registro: schema.compra.fecha_registro,
        fecha_vencimiento: schema.compra.fecha_vencimiento,
        subtotal: schema.compra.subtotal,
        igv: schema.compra.igv,
        monto_flete: schema.compra.monto_flete,
        ajuste_redondeo: schema.compra.ajuste_redondeo,
        total: schema.compra.total,
        tipo_pago: schema.compra.tipo_pago,
        aplica_detraccion: schema.compra.aplica_detraccion,
        codigo_detraccion: schema.compra.codigo_detraccion,
        monto_detraccion: schema.compra.monto_detraccion,
        compra_referencia_id: schema.compra.compra_referencia_id,
        es_formal: schema.compra.es_formal,
        tipo_origen: schema.compra.tipo_origen,
        estado: schema.compra.estado,
        estado_pago: schema.compra.estado_pago,
        estado_recepcion: schema.compra.estado_recepcion,
        estado_sunat: schema.compra.estado_sunat,
        sire_id: schema.compra.sire_id,
        periodo: schema.compra.periodo,
        observacion: schema.compra.observacion,
        created_at: schema.compra.created_at,
      })
      .from(schema.compra)
      .leftJoin(schema.proveedores, eq(schema.proveedores.id, schema.compra.id_proveedor))
      .leftJoin(schema.usuarios, eq(schema.usuarios.id, schema.compra.id_usuario))
      .where(and(...conditions))
      .orderBy(desc(schema.compra.fecha_registro), desc(schema.compra.created_at))
      .limit(safeLimit)
      .offset(offset)
  }

  async obtenerCompraPorId(dbOrTx, id, branchId) {
    const [row] = await dbOrTx
      .select({
        id: schema.compra.id,
        branch_id: schema.compra.branch_id,
        id_orden_compra: schema.compra.id_orden_compra,
        id_proveedor: schema.compra.id_proveedor,
        proveedor_razon_social: schema.proveedores.razon_social,
        proveedor_ruc: schema.proveedores.ruc,
        id_usuario: schema.compra.id_usuario,
        usuario_nombre: schema.usuarios.nombre,
        tipo_comprobante_id: schema.compra.tipo_comprobante_id,
        serie: schema.compra.serie,
        correlativo: schema.compra.correlativo,
        id_moneda: schema.compra.id_moneda,
        tipo_cambio: schema.compra.tipo_cambio,
        fecha_emision: schema.compra.fecha_emision,
        fecha_registro: schema.compra.fecha_registro,
        fecha_vencimiento: schema.compra.fecha_vencimiento,
        subtotal: schema.compra.subtotal,
        igv: schema.compra.igv,
        monto_flete: schema.compra.monto_flete,
        ajuste_redondeo: schema.compra.ajuste_redondeo,
        total: schema.compra.total,
        tipo_pago: schema.compra.tipo_pago,
        aplica_detraccion: schema.compra.aplica_detraccion,
        codigo_detraccion: schema.compra.codigo_detraccion,
        monto_detraccion: schema.compra.monto_detraccion,
        compra_referencia_id: schema.compra.compra_referencia_id,
        es_formal: schema.compra.es_formal,
        tipo_origen: schema.compra.tipo_origen,
        estado: schema.compra.estado,
        estado_pago: schema.compra.estado_pago,
        estado_recepcion: schema.compra.estado_recepcion,
        estado_sunat: schema.compra.estado_sunat,
        archivo_xml: schema.compra.archivo_xml,
        archivo_cdr: schema.compra.archivo_cdr,
        archivo_pdf: schema.compra.archivo_pdf,
        observacion: schema.compra.observacion,
        sire_id: schema.compra.sire_id,
        periodo: schema.compra.periodo,
        created_at: schema.compra.created_at,
        updated_at: schema.compra.updated_at,
      })
      .from(schema.compra)
      .leftJoin(schema.proveedores, eq(schema.proveedores.id, schema.compra.id_proveedor))
      .leftJoin(schema.usuarios, eq(schema.usuarios.id, schema.compra.id_usuario))
      .where(and(eq(schema.compra.id, id), eq(schema.compra.branch_id, branchId)))
      .limit(1)
    return row || null
  }

  async obtenerCompraForUpdate(tx, id, branchId) {
    const [row] = await tx
      .select()
      .from(schema.compra)
      .where(and(eq(schema.compra.id, id), eq(schema.compra.branch_id, branchId)))
      .for('update')
      .limit(1)
    return row || null
  }

  async obtenerDetallesPorCompra(dbOrTx, compraId) {
    return dbOrTx
      .select({
        id: schema.compra_detalle.id,
        id_compra: schema.compra_detalle.id_compra,
        producto_id: schema.compra_detalle.producto_id,
        producto_nombre: schema.productos.nombre,
        presentacion_id: schema.compra_detalle.presentacion_id,
        presentacion_nombre: schema.presentaciones.nombre,
        presentacion_precio_venta: schema.presentaciones.precio_venta,
        multiplica_por: schema.presentaciones.multiplica_por,
        unidad_medida_id: schema.presentaciones.unidad_medida_id,
        tipo_afectacion_igv_id: schema.compra_detalle.tipo_afectacion_igv_id,
        es_bonificacion: schema.compra_detalle.es_bonificacion,
        cantidad: schema.compra_detalle.cantidad,
        cantidad_recibida: schema.compra_detalle.cantidad_recibida,
        precio_unitario: schema.compra_detalle.precio_unitario,
        precio_venta: schema.compra_detalle.precio_venta,
        subtotal: schema.compra_detalle.subtotal,
        igv: schema.compra_detalle.igv,
        total: schema.compra_detalle.total,
        descripcion_proveedor: schema.compra_detalle.descripcion_proveedor,
        codigo_sku_proveedor: schema.compra_detalle.codigo_sku_proveedor,
      })
      .from(schema.compra_detalle)
      .leftJoin(schema.productos, eq(schema.productos.id, schema.compra_detalle.producto_id))
      .leftJoin(schema.presentaciones, eq(schema.presentaciones.id, schema.compra_detalle.presentacion_id))
      .where(eq(schema.compra_detalle.id_compra, compraId))
      .orderBy(asc(schema.compra_detalle.created_at))
  }

  async verificarComprobanteFormalDuplicadoTx(
    tx,
    { branchId, proveedorId, tipoComprobanteId, serie, correlativo, excluirId = null }
  ) {
    const conditions = [
      eq(schema.compra.branch_id, branchId),
      eq(schema.compra.id_proveedor, proveedorId),
      eq(schema.compra.tipo_comprobante_id, tipoComprobanteId),
      eq(schema.compra.serie, serie),
      eq(schema.compra.correlativo, correlativo),
      eq(schema.compra.es_formal, true),
      ne(schema.compra.estado, 'ANULADO'),
    ]
    if (excluirId) conditions.push(ne(schema.compra.id, excluirId))

    const [row] = await tx
      .select({ id: schema.compra.id, serie: schema.compra.serie, correlativo: schema.compra.correlativo })
      .from(schema.compra)
      .where(and(...conditions))
      .limit(1)
    return row || null
  }

  async obtenerProveedorPorId(dbOrTx, proveedorId) {
    const [row] = await dbOrTx
      .select()
      .from(schema.proveedores)
      .where(eq(schema.proveedores.id, proveedorId))
      .limit(1)
    return row || null
  }

  async obtenerCodigoDetraccion(dbOrTx, codigo) {
    const [row] = await dbOrTx
      .select()
      .from(schema.tipo_codigos_detraccion)
      .where(and(eq(schema.tipo_codigos_detraccion.codigo, codigo), eq(schema.tipo_codigos_detraccion.activo, true)))
      .limit(1)
    return row || null
  }

  async listarCodigosDetraccion() {
    return db
      .select()
      .from(schema.tipo_codigos_detraccion)
      .where(eq(schema.tipo_codigos_detraccion.activo, true))
      .orderBy(asc(schema.tipo_codigos_detraccion.codigo))
  }

  async crearCompraTx(tx, values) {
    const [row] = await tx.insert(schema.compra).values(values).returning()
    return row
  }

  async actualizarCompraTx(tx, id, values) {
    const [row] = await tx
      .update(schema.compra)
      .set({ ...values, updated_at: sql`now()` })
      .where(eq(schema.compra.id, id))
      .returning()
    return row || null
  }

  async insertarDetallesTx(tx, filas) {
    if (!filas || filas.length === 0) return []
    return tx.insert(schema.compra_detalle).values(filas).returning()
  }

  async reemplazarDetallesTx(tx, compraId, filas) {
    await tx.delete(schema.compra_detalle).where(eq(schema.compra_detalle.id_compra, compraId))
    if (!filas || filas.length === 0) return []
    return tx.insert(schema.compra_detalle).values(filas).returning()
  }

  async actualizarCantidadRecibidaDetalleTx(tx, detalleId, nuevaCantidadRecibida) {
    const [row] = await tx
      .update(schema.compra_detalle)
      .set({ cantidad_recibida: nuevaCantidadRecibida, updated_at: sql`now()` })
      .where(eq(schema.compra_detalle.id, detalleId))
      .returning()
    return row || null
  }

  async obtenerCxpPorCompra(dbOrTx, compraId) {
    const [row] = await dbOrTx
      .select()
      .from(schema.cuentas_por_pagar)
      .where(eq(schema.cuentas_por_pagar.compra_id, compraId))
      .limit(1)
    return row || null
  }

  async obtenerProductosPorIds(dbOrTx, ids) {
    if (!Array.isArray(ids) || ids.length === 0) return []
    return dbOrTx
      .select({
        id: schema.productos.id,
        nombre: schema.productos.nombre,
        es_combo: schema.productos.es_combo,
      })
      .from(schema.productos)
      .where(inArray(schema.productos.id, ids))
  }

  async listarCatalogosCompra(branchId) {
    const [almacenes, bancos, detracciones, movimientosSinCompra] = await Promise.all([
      db
        .select({
          id: schema.almacenes.id,
          nombre: schema.almacenes.nombre,
          direccion: schema.almacenes.direccion,
          codigo: schema.almacenes.codigo,
          es_principal: schema.almacenes.es_principal,
        })
        .from(schema.almacenes)
        .where(and(eq(schema.almacenes.branch_id, branchId), eq(schema.almacenes.activo, true)))
        .orderBy(desc(schema.almacenes.es_principal), asc(schema.almacenes.nombre)),
      db
        .select()
        .from(schema.bancos)
        .where(
          and(
            eq(schema.bancos.activo, true),
            or(eq(schema.bancos.branch_id, branchId), isNull(schema.bancos.branch_id))
          )
        )
        .orderBy(asc(schema.bancos.banco)),
      db
        .select()
        .from(schema.tipo_codigos_detraccion)
        .where(eq(schema.tipo_codigos_detraccion.activo, true))
        .orderBy(asc(schema.tipo_codigos_detraccion.codigo)),
      db
        .select({
          id: schema.movimiento_almacen.id,
          id_proveedor: schema.movimiento_almacen.id_proveedor,
          proveedor_razon_social: schema.proveedores.razon_social,
          proveedor_ruc: schema.proveedores.ruc,
          tipo_comprobante_id: schema.movimiento_almacen.tipo_comprobante_id,
          serie: schema.movimiento_almacen.serie,
          correlativo: schema.movimiento_almacen.correlativo,
          nro_documento_sunat: schema.movimiento_almacen.nro_documento_sunat,
          numero: schema.movimiento_almacen.numero,
          fecha_movimiento: schema.movimiento_almacen.fecha_movimiento,
          total: schema.movimiento_almacen.total,
          estado: schema.movimiento_almacen.estado,
        })
        .from(schema.movimiento_almacen)
        .leftJoin(schema.proveedores, eq(schema.proveedores.id, schema.movimiento_almacen.id_proveedor))
        .where(
          and(
            eq(schema.movimiento_almacen.branch_id, branchId),
            eq(schema.movimiento_almacen.tipo_movimiento, 1),
            eq(schema.movimiento_almacen.estado, 'Procesado'),
            isNull(schema.movimiento_almacen.id_compra)
          )
        )
        .orderBy(desc(schema.movimiento_almacen.fecha_movimiento))
        .limit(100),
    ])

    return {
      almacenes,
      bancos,
      detracciones,
      movimientos_sin_compra: movimientosSinCompra,
    }
  }

  async obtenerCxpPorCompraForUpdateTx(tx, compraId) {
    const [row] = await tx
      .select()
      .from(schema.cuentas_por_pagar)
      .where(eq(schema.cuentas_por_pagar.compra_id, compraId))
      .for('update')
      .limit(1)
    return row || null
  }

  async obtenerCxpPorMovimientoForUpdateTx(tx, movimientoAlmacenId) {
    const [row] = await tx
      .select()
      .from(schema.cuentas_por_pagar)
      .where(eq(schema.cuentas_por_pagar.movimiento_almacen_id, movimientoAlmacenId))
      .for('update')
      .limit(1)
    return row || null
  }

  async registrarFlujoCompraTx(tx, { idCompra, idOrdenCompra = null, idMovimientoAlmacen = null, tipoFlujoId = 1, indicadorPasos = 1 }) {
    const [existente] = await tx
      .select()
      .from(schema.compra_flujo)
      .where(eq(schema.compra_flujo.id_compra, idCompra))
      .limit(1)

    if (existente) {
      const [updated] = await tx
        .update(schema.compra_flujo)
        .set({
          id_orden_compra: idOrdenCompra || existente.id_orden_compra,
          id_movimiento_almacen: idMovimientoAlmacen || existente.id_movimiento_almacen,
          indicador_pasos: Math.max(existente.indicador_pasos, indicadorPasos),
          updated_at: sql`now()`,
        })
        .where(eq(schema.compra_flujo.id, existente.id))
        .returning()
      return updated
    }

    const [created] = await tx
      .insert(schema.compra_flujo)
      .values({
        id_compra: idCompra,
        id_orden_compra: idOrdenCompra,
        id_movimiento_almacen: idMovimientoAlmacen,
        tipo_flujo_id: tipoFlujoId,
        indicador_pasos: indicadorPasos,
      })
      .returning()
    return created
  }

  async registrarHomologacionProveedorTx(
    tx,
    { productoId, proveedorId, presentacionId = null, codigoSkuProveedor = null, descripcionProveedor = null }
  ) {
    if (!productoId || !proveedorId) return
    const skuNorm = codigoSkuProveedor ? String(codigoSkuProveedor).trim().slice(0, 100) : null
    const descNorm = descripcionProveedor ? String(descripcionProveedor).trim().slice(0, 255) : null

    const [exists] = await tx
      .select({ id: schema.productos_proveedores.id })
      .from(schema.productos_proveedores)
      .where(
        and(
          eq(schema.productos_proveedores.IdProducto, productoId),
          eq(schema.productos_proveedores.IdProveedor, proveedorId)
        )
      )
      .limit(1)

    if (!exists) {
      await tx.insert(schema.productos_proveedores).values({
        IdProducto: productoId,
        IdProveedor: proveedorId,
        presentacion_id: presentacionId || null,
        codigo_sku_proveedor: skuNorm,
        descripcion_proveedor: descNorm,
      })
    } else if (presentacionId || skuNorm || descNorm) {
      await tx
        .update(schema.productos_proveedores)
        .set({
          ...(presentacionId ? { presentacion_id: presentacionId } : {}),
          ...(skuNorm ? { codigo_sku_proveedor: skuNorm } : {}),
          ...(descNorm ? { descripcion_proveedor: descNorm } : {}),
          updated_at: sql`now()`,
        })
        .where(eq(schema.productos_proveedores.id, exists.id))
    }
  }

  async listarHomologacionPorProveedor(proveedorId, empresaId = null) {
    if (!proveedorId) return []
    const query = db
      .select({
        id: schema.productos_proveedores.id,
        producto_id: schema.productos_proveedores.IdProducto,
        presentacion_id: schema.productos_proveedores.presentacion_id,
        codigo_sku_proveedor: schema.productos_proveedores.codigo_sku_proveedor,
        descripcion_proveedor: schema.productos_proveedores.descripcion_proveedor,
      })
      .from(schema.productos_proveedores)

    if (empresaId) {
      return query
        .innerJoin(schema.proveedores, eq(schema.proveedores.id, schema.productos_proveedores.IdProveedor))
        .where(
          and(
            eq(schema.productos_proveedores.IdProveedor, proveedorId),
            eq(schema.proveedores.empresa_id, empresaId)
          )
        )
    }

    return query.where(eq(schema.productos_proveedores.IdProveedor, proveedorId))
  }

  // SIRE (R41, R69)
  async buscarSirePorComprobanteTx(tx, { branchId, ruc, tipoComprobante, serie, correlativo }) {
    const [row] = await tx
      .select()
      .from(schema.compras_sire)
      .where(
        and(
          eq(schema.compras_sire.branch_id, branchId),
          eq(schema.compras_sire.proveedor_ruc, ruc),
          eq(schema.compras_sire.tipo_comprobante, tipoComprobante),
          eq(schema.compras_sire.serie, serie),
          eq(schema.compras_sire.correlativo, correlativo)
        )
      )
      .for('update')
      .limit(1)
    return row || null
  }

  async obtenerSireForUpdateTx(tx, sireId, branchId) {
    const [row] = await tx
      .select()
      .from(schema.compras_sire)
      .where(and(eq(schema.compras_sire.id, sireId), eq(schema.compras_sire.branch_id, branchId)))
      .for('update')
      .limit(1)
    return row || null
  }

  async listarSire({ branchId, periodo, estadoReconciliacion, ruc, page = 1, limit = 50 }) {
    const conditions = [eq(schema.compras_sire.branch_id, branchId)]
    if (periodo) conditions.push(eq(schema.compras_sire.periodo, String(periodo)))
    if (estadoReconciliacion) {
      conditions.push(eq(schema.compras_sire.estado_reconciliacion, String(estadoReconciliacion).toUpperCase()))
    }
    if (ruc) conditions.push(eq(schema.compras_sire.proveedor_ruc, String(ruc).trim()))

    const safeLimit = Math.min(200, Math.max(1, Number(limit)))
    const offset = (Math.max(1, Number(page)) - 1) * safeLimit

    return db
      .select()
      .from(schema.compras_sire)
      .where(and(...conditions))
      .orderBy(desc(schema.compras_sire.fecha_emision), desc(schema.compras_sire.created_at))
      .limit(safeLimit)
      .offset(offset)
  }

  async insertarSireTx(tx, values) {
    const [row] = await tx.insert(schema.compras_sire).values(values).returning()
    return row
  }

  async actualizarSireTx(tx, sireId, values) {
    const [row] = await tx
      .update(schema.compras_sire)
      .set({ ...values, updated_at: sql`now()` })
      .where(eq(schema.compras_sire.id, sireId))
      .returning()
    return row || null
  }

  async obtenerMovimientoAlmacenForUpdateTx(tx, movimientoId, branchId) {
    const [row] = await tx
      .select()
      .from(schema.movimiento_almacen)
      .where(
        and(
          eq(schema.movimiento_almacen.id, movimientoId),
          eq(schema.movimiento_almacen.branch_id, branchId)
        )
      )
      .for('update')
      .limit(1)
    return row || null
  }

  // R86: Auditoría inmutable de compras (solo inserción y consulta)
  async insertarAuditoriaTx(tx, values) {
    const [row] = await tx.insert(schema.auditoria_compras).values(values).returning()
    return row
  }

  async listarAuditoria({ branchId, compraId, accion, page = 1, limit = 50 }) {
    const conditions = [eq(schema.auditoria_compras.branch_id, branchId)]
    if (compraId) conditions.push(eq(schema.auditoria_compras.compra_id, compraId))
    if (accion) conditions.push(eq(schema.auditoria_compras.accion, String(accion).toUpperCase()))

    const safeLimit = Math.min(200, Math.max(1, Number(limit)))
    const offset = (Math.max(1, Number(page)) - 1) * safeLimit

    return db
      .select({
        id: schema.auditoria_compras.id,
        branch_id: schema.auditoria_compras.branch_id,
        compra_id: schema.auditoria_compras.compra_id,
        usuario_id: schema.auditoria_compras.usuario_id,
        usuario_nombre: schema.usuarios.nombre,
        accion: schema.auditoria_compras.accion,
        estado_anterior: schema.auditoria_compras.estado_anterior,
        estado_nuevo: schema.auditoria_compras.estado_nuevo,
        estado_recepcion_anterior: schema.auditoria_compras.estado_recepcion_anterior,
        estado_recepcion_nuevo: schema.auditoria_compras.estado_recepcion_nuevo,
        datos_anteriores: schema.auditoria_compras.datos_anteriores,
        datos_nuevos: schema.auditoria_compras.datos_nuevos,
        motivo: schema.auditoria_compras.motivo,
        ip_origen: schema.auditoria_compras.ip_origen,
        created_at: schema.auditoria_compras.created_at,
      })
      .from(schema.auditoria_compras)
      .leftJoin(schema.usuarios, eq(schema.usuarios.id, schema.auditoria_compras.usuario_id))
      .where(and(...conditions))
      .orderBy(desc(schema.auditoria_compras.created_at))
      .limit(safeLimit)
      .offset(offset)
  }

  async obtenerMovimientosVinculados(dbOrTx, compraId) {
    return dbOrTx
      .select()
      .from(schema.movimiento_almacen)
      .where(eq(schema.movimiento_almacen.id_compra, compraId))
      .orderBy(desc(schema.movimiento_almacen.created_at))
  }
}

module.exports = new ComprasRepository()
