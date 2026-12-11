'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, sql } = require('drizzle-orm')
const repo = require('../repositories/movimientosAlmacen.repository')
const {
  getFactores,
  toPrecioInt,
  toPrecioVisual,
  toVolumenInt,
  toVolumenVisual,
  calcularStockPresentacion
} = require('../../../utils/factores')

function createHttpError(message, statusCode = 400) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

function getTodayIsoDate() {
  return new Date().toISOString().slice(0, 10)
}

function mapDetalleVisual(det, factorPrecio, factorVolumen) {
  return {
    ...det,
    cantidad: toVolumenVisual(det.cantidad, factorVolumen),
    precio_unitario: toPrecioVisual(det.precio_unitario, factorPrecio),
    precio_costo: toPrecioVisual(det.precio_costo, factorPrecio),
    precio_venta: toPrecioVisual(det.precio_venta, factorPrecio),
    porcentaje_flete: toPrecioVisual(det.porcentaje_flete, factorPrecio),
    monto_flete: toPrecioVisual(det.monto_flete, factorPrecio),
    subtotal: toPrecioVisual(det.subtotal, factorPrecio),
    igv: toPrecioVisual(det.igv, factorPrecio),
    total: toPrecioVisual(det.total, factorPrecio)
  }
}

const movimientosAlmacenService = {
  async getListado({ desde, hasta, almacenId, estado, branchId, esSuperAdmin }) {
    const { factorPrecio } = await getFactores()
    const rows = await repo.getListado({ branchId, almacenId, desde, hasta, estado, esSuperAdmin })

    let totalConComprobante = 0
    let totalSinComprobante = 0

    const items = rows.map((r) => {
      const total = toPrecioVisual(r.total, factorPrecio)
      const totalInafectos = toPrecioVisual(r.total_inafectos, factorPrecio)
      const totalExoneradas = toPrecioVisual(r.total_exoneradas, factorPrecio)
      const totalGravadas = toPrecioVisual(r.total_gravadas, factorPrecio)
      const totalIgv = toPrecioVisual(r.total_igv, factorPrecio)

      if (r.tipo_comprobante_id === '00') {
        totalSinComprobante += total
      } else {
        totalConComprobante += total
      }

      return {
        ...r,
        total,
        total_inafectos: totalInafectos,
        total_exoneradas: totalExoneradas,
        total_gravadas: totalGravadas,
        total_igv: totalIgv
      }
    })

    return {
      items,
      resumen: {
        total_con_comprobante: Number(totalConComprobante.toFixed(2)),
        total_sin_comprobante: Number(totalSinComprobante.toFixed(2))
      }
    }
  },

  async getCatalogos({ branchId, empresaId, esSuperAdmin }) {
    return repo.getCatalogos(branchId, esSuperAdmin, empresaId)
  },

  async getDetalleMovimiento({ id, branchId, esSuperAdmin }) {
    const mov = await repo.getById(id)
    if (!mov) throw createHttpError('Movimiento de almacén no encontrado.', 404)
    const tieneAccesoSucursal =
      esSuperAdmin ||
      !branchId ||
      mov.branch_id === branchId ||
      mov.almacen_destino_branch_id === branchId ||
      mov.almacen_origen_branch_id === branchId
    if (!tieneAccesoSucursal) {
      throw createHttpError('No tienes acceso a este movimiento.', 403)
    }

    const { factorPrecio, factorVolumen } = await getFactores()
    const [detallesRaw, sucursal] = await Promise.all([
      repo.getDetallesByMovimientoId(id),
      repo.getSucursalById(mov.branch_id)
    ])

    let detalles = detallesRaw.map((d) => mapDetalleVisual(d, factorPrecio, factorVolumen))

    let lotesDisponibles = []
    if (mov.tipo_movimiento === 2 && detalles.length > 0) {
      const almacenStockId = mov.id_almacen_origen || mov.id_almacen_destino
      const prodIds = [...new Set(detalles.map((d) => d.producto_id))]
      const stockRows = await repo.getStockActualPorAlmacen({
        almacenId: almacenStockId,
        productoIds: prodIds
      })
      const stockMap = {}
      for (const s of stockRows) {
        stockMap[s.producto_id] = (stockMap[s.producto_id] || 0) + Number(s.saldo_actual || 0)
      }
      detalles = detalles.map((det) => {
        const saldoBase = toVolumenVisual(stockMap[det.producto_id] || 0, factorVolumen)
        return {
          ...det,
          stock_actual: calcularStockPresentacion(saldoBase, det.multiplica_por || 1)
        }
      })

      const requiereLotes =
        Boolean(sucursal?.abastecimiento) ||
        detalles.some((d) => d.producto_maneja_lotes || d.producto_maneja_series)

      if (requiereLotes) {
        const lotesRaw = await repo.getLotesDisponibles({
          almacenId: almacenStockId,
          productoIds: prodIds
        })
        lotesDisponibles = lotesRaw.map((l) => ({
          ...l,
          cantidad_disponible: toVolumenVisual(l.cantidad_disponible, factorVolumen)
        }))
      }
    }

    let productosProveedor = []
    if (detalles.length === 0 && mov.id_proveedor) {
      const prodsRaw = await repo.getProductosPorProveedor(mov.id_proveedor)
      productosProveedor = prodsRaw.map((p) => ({
        ...p,
        precio_costo: toPrecioVisual(p.precio_costo, factorPrecio),
        precio_venta: toPrecioVisual(p.precio_venta, factorPrecio)
      }))
    }

    return {
      movimiento: {
        ...mov,
        total_gravadas: toPrecioVisual(mov.total_gravadas, factorPrecio),
        total_igv: toPrecioVisual(mov.total_igv, factorPrecio),
        total_inafectos: toPrecioVisual(mov.total_inafectos, factorPrecio),
        total_exoneradas: toPrecioVisual(mov.total_exoneradas, factorPrecio),
        total: toPrecioVisual(mov.total, factorPrecio),
        abastecimiento: Boolean(sucursal?.abastecimiento)
      },
      detalles,
      lotes_disponibles: lotesDisponibles,
      productos_proveedor: productosProveedor
    }
  },

  async createCabecera({ payload, userId, branchId, empresaId, esSuperAdmin }) {
    const almacenes = await repo.getAlmacenesByBranch(branchId, esSuperAdmin)
    const esTransferencia = Boolean(payload.id_almacen_origen)

    if (esTransferencia) {
      const almacenOrigen = almacenes.find((a) => a.id === payload.id_almacen_origen)
      if (!almacenOrigen) {
        throw createHttpError('Almacén origen no válido para la sucursal actual.', 400)
      }

      const almacenesEmpresa = empresaId
        ? await repo.getAlmacenesByEmpresa(empresaId)
        : await repo.getAlmacenesByBranch(branchId, true)
      const almacenDestino = almacenesEmpresa.find((a) => a.id === payload.id_almacen_destino)
      if (!almacenDestino) {
        throw createHttpError('Almacén destino no válido para la empresa.', 400)
      }
      if (almacenOrigen.id === almacenDestino.id) {
        throw createHttpError('El almacén origen y destino no pueden ser el mismo (R124).', 400)
      }

      const { factorPrecio } = await getFactores()
      const numeroTemporal = `TR-${Date.now().toString().slice(-8)}`
      const [created] = await db
        .insert(schema.movimiento_almacen)
        .values({
          branch_id: almacenOrigen.branch_id,
          id_almacen_destino: almacenDestino.id,
          id_almacen_origen: almacenOrigen.id,
          id_usuario: userId,
          id_proveedor: null,
          id_tipo_transaccion: '5',
          numero: numeroTemporal,
          tipo_comprobante_id: '53',
          serie: null,
          correlativo: null,
          nro_documento_sunat: null,
          fecha_movimiento: payload.fecha_movimiento,
          tipo_movimiento: 2,
          total: toPrecioInt(0, factorPrecio),
          observacion: payload.observacion || null,
          estado: 'Sin procesar'
        })
        .returning()

      return created
    }

    const almacenDestino = payload.id_almacen_destino
      ? almacenes.find((a) => a.id === payload.id_almacen_destino)
      : almacenes[0]

    if (!almacenDestino) {
      throw createHttpError('Almacén destino no válido para la sucursal actual.', 400)
    }

    const esNotaInterna = ['52', '53'].includes(payload.tipo_comprobante_id)
    let serie = payload.serie ? payload.serie.trim().toUpperCase() : null
    let correlativo = payload.correlativo ? payload.correlativo.trim() : null
    let nroDocumentoSunat = null

    if (!esNotaInterna) {
      if (!serie || !correlativo || !/^\d+$/.test(correlativo)) {
        throw createHttpError('Serie y correlativo numérico son obligatorios para este tipo de documento.', 400)
      }
      nroDocumentoSunat = `${serie}-${correlativo}`
      const dup = await repo.findDuplicateComprobante({
        almacenId: almacenDestino.id,
        nroDocumentoSunat,
        proveedorId: payload.id_proveedor
      })
      if (dup) {
        throw createHttpError('El número y serie ya ha sido registrado.', 409)
      }
    }

    const { factorPrecio } = await getFactores()
    const numeroTemporal = `MA-${Date.now().toString().slice(-8)}`
    const tipoTransaccionDefault = payload.tipo_movimiento === 1 ? '1' : '4'

    const [created] = await db
      .insert(schema.movimiento_almacen)
      .values({
        branch_id: almacenDestino.branch_id,
        id_almacen_destino: almacenDestino.id,
        id_almacen_origen: payload.id_almacen_origen || null,
        id_usuario: userId,
        id_proveedor: payload.id_proveedor,
        id_tipo_transaccion: tipoTransaccionDefault,
        id_orden_compra: payload.id_orden_compra || null,
        id_nota_egreso: payload.id_nota_egreso || null,
        id_compra_externa: payload.id_compra_externa || null,
        numero: numeroTemporal,
        tipo_comprobante_id: payload.tipo_comprobante_id,
        serie,
        correlativo,
        nro_documento_sunat: nroDocumentoSunat,
        fecha_movimiento: payload.fecha_movimiento,
        tipo_movimiento: payload.tipo_movimiento,
        total: toPrecioInt(payload.total || 0, factorPrecio),
        observacion: payload.observacion || null,
        estado: 'Sin procesar'
      })
      .returning()

    // Si es Ingreso asociado a Nota de Egreso, precargar sus ítems
    if (payload.tipo_movimiento === 1 && payload.id_nota_egreso) {
      const detsNota = await repo.getDetallesByMovimientoId(payload.id_nota_egreso)
      if (detsNota.length > 0) {
        await db.insert(schema.movimiento_almacen_detalle).values(
          detsNota.map((d) => ({
            movimiento_almacen_id: created.id,
            producto_id: d.producto_id,
            presentacion_id: d.presentacion_id,
            id_tipo_transaccion: '1',
            cantidad: d.cantidad,
            precio_unitario: d.precio_unitario,
            precio_costo: d.precio_costo,
            precio_venta: d.precio_venta,
            tipo_afectacion_igv_id: d.tipo_afectacion_igv_id || '10',
            codigo_lote: d.codigo_lote,
            fecha_vencimiento: d.fecha_vencimiento,
            subtotal: d.subtotal,
            igv: d.igv,
            total: d.total
          }))
        )
      }
    } else if (payload.tipo_movimiento === 1 && payload.id_orden_compra) {
      // Si se asocia una Orden de Compra, precargar sus ítems con COMPRA NACIONAL ('1')
      const detsOrden = await repo.getOrdenCompraDetalles(payload.id_orden_compra)
      if (detsOrden.length > 0) {
        await db.insert(schema.movimiento_almacen_detalle).values(
          detsOrden.map((row) => ({
            movimiento_almacen_id: created.id,
            producto_id: row.det.producto_id,
            presentacion_id: row.det.presentacion_id,
            id_tipo_transaccion: '1',
            cantidad: row.det.cantidad,
            precio_unitario: row.det.precio_unitario || 0,
            precio_costo: row.det.precio_unitario || 0,
            precio_venta: row.precio_venta || 0,
            tipo_afectacion_igv_id: row.tipo_tributo || '10',
            total: row.det.subtotal || 0
          }))
        )
      }
    }

    return created
  },

  async crearDesdeCompra({ compraId, userId, branchId, esSuperAdmin }) {
    const data = await repo.getCompraConDetalles(compraId)
    if (!data) throw createHttpError('Compra no encontrada.', 404)
    const { compra, detalles } = data

    if (!esSuperAdmin && branchId && compra.branch_id && compra.branch_id !== branchId) {
      throw createHttpError('No tienes acceso a esta compra.', 403)
    }

    // Verificar si ya existe un movimiento para esta compra
    const existentes = await db
      .select()
      .from(schema.movimiento_almacen)
      .where(
        and(
          eq(schema.movimiento_almacen.id_compra, compraId),
          sql`${schema.movimiento_almacen.estado} <> 'Anulado'`
        )
      )
      .limit(1)

    if (existentes[0]) {
      if (existentes[0].estado === 'Procesado') {
        throw createHttpError('Esta compra ya generó un movimiento de almacén procesado.', 409)
      }
      return existentes[0]
    }

    const almacenes = await repo.getAlmacenesByBranch(compra.branch_id || branchId, esSuperAdmin)
    const almacenDestino = almacenes[0]
    if (!almacenDestino) {
      throw createHttpError('No se encontró un almacén activo para la sucursal.', 400)
    }

    const nroDocumentoSunat =
      compra.serie && compra.correlativo ? `${compra.serie.toUpperCase()}-${compra.correlativo}` : null

    const [created] = await db
      .insert(schema.movimiento_almacen)
      .values({
        branch_id: almacenDestino.branch_id,
        id_almacen_destino: almacenDestino.id,
        id_usuario: userId,
        id_proveedor: compra.id_proveedor,
        id_tipo_transaccion: '1',
        id_compra: compra.id,
        id_orden_compra: compra.id_orden_compra || null,
        numero: `MA-${Date.now().toString().slice(-8)}`,
        tipo_comprobante_id: compra.tipo_comprobante_id || '01',
        serie: compra.serie ? compra.serie.toUpperCase() : null,
        correlativo: compra.correlativo || null,
        nro_documento_sunat: nroDocumentoSunat,
        fecha_movimiento: compra.fecha_emision || getTodayIsoDate(),
        tipo_movimiento: 1,
        total: compra.total || 0,
        observacion: `Ingreso generado desde compra ${nroDocumentoSunat || compra.id}`,
        estado: 'Sin procesar'
      })
      .returning()

    if (detalles.length > 0) {
      await db.insert(schema.movimiento_almacen_detalle).values(
        detalles.map((row) => ({
          movimiento_almacen_id: created.id,
          producto_id: row.det.producto_id,
          presentacion_id: row.det.presentacion_id,
          id_tipo_transaccion: '1',
          cantidad: row.det.cantidad || 0,
          precio_unitario: row.det.precio_unitario || 0,
          precio_costo: row.det.precio_unitario || 0,
          precio_venta: row.precio_venta || 0,
          tipo_afectacion_igv_id: row.tipo_tributo || '10',
          subtotal: row.det.subtotal || 0,
          igv: row.det.igv || 0,
          total: row.det.total || 0
        }))
      )
    }

    return created
  },

  async updateCabecera({ id, payload, branchId, empresaId, esSuperAdmin }) {
    const mov = await repo.getById(id)
    if (!mov) throw createHttpError('Movimiento no encontrado.', 404)
    if (!esSuperAdmin && branchId && mov.branch_id !== branchId) {
      throw createHttpError('Sin acceso a este movimiento.', 403)
    }
    if (mov.estado !== 'Sin procesar') {
      throw createHttpError('Solo se pueden editar movimientos en estado Sin procesar.', 400)
    }

    let nextAlmacenDestino = mov.id_almacen_destino
    if (mov.id_almacen_origen && payload.id_almacen_destino && payload.id_almacen_destino !== mov.id_almacen_destino) {
      if (payload.id_almacen_destino === mov.id_almacen_origen) {
        throw createHttpError('El almacén origen y destino no pueden ser el mismo (R124).', 400)
      }
      const almacenesEmpresa = empresaId
        ? await repo.getAlmacenesByEmpresa(empresaId)
        : await repo.getAlmacenesByBranch(branchId, true)
      const destValido = almacenesEmpresa.find((a) => a.id === payload.id_almacen_destino)
      if (!destValido) {
        throw createHttpError('Almacén destino no válido para la empresa.', 400)
      }
      nextAlmacenDestino = destValido.id
    }

    const tipoComp = payload.tipo_comprobante_id ?? mov.tipo_comprobante_id
    const esNota = ['52', '53'].includes(tipoComp)
    const serie = payload.serie !== undefined ? (payload.serie ? payload.serie.trim().toUpperCase() : null) : mov.serie
    const correlativo =
      payload.correlativo !== undefined ? (payload.correlativo ? payload.correlativo.trim() : null) : mov.correlativo
    const nroDocumentoSunat = !esNota && serie && correlativo ? `${serie}-${correlativo}` : null

    if (nroDocumentoSunat) {
      const dup = await repo.findDuplicateComprobante({
        almacenId: nextAlmacenDestino,
        nroDocumentoSunat,
        proveedorId: payload.id_proveedor ?? mov.id_proveedor,
        excludeId: id
      })
      if (dup) throw createHttpError('El número y serie ya ha sido registrado.', 409)
    }

    const { factorPrecio } = await getFactores()
    const [updated] = await db
      .update(schema.movimiento_almacen)
      .set({
        id_almacen_destino: nextAlmacenDestino,
        id_proveedor: payload.id_proveedor !== undefined ? payload.id_proveedor : mov.id_proveedor,
        tipo_comprobante_id: tipoComp,
        serie,
        correlativo,
        nro_documento_sunat: nroDocumentoSunat,
        fecha_movimiento: payload.fecha_movimiento ?? mov.fecha_movimiento,
        total: payload.total !== undefined ? toPrecioInt(payload.total, factorPrecio) : mov.total,
        id_orden_compra: payload.id_orden_compra !== undefined ? payload.id_orden_compra : mov.id_orden_compra,
        id_nota_egreso: payload.id_nota_egreso !== undefined ? payload.id_nota_egreso : mov.id_nota_egreso,
        id_compra_externa: payload.id_compra_externa !== undefined ? payload.id_compra_externa : mov.id_compra_externa,
        observacion: payload.observacion !== undefined ? payload.observacion : mov.observacion,
        updated_at: new Date().toISOString()
      })
      .where(eq(schema.movimiento_almacen.id, id))
      .returning()

    return updated
  },

  async addDetalle({ movimientoId, payload, branchId, esSuperAdmin }) {
    const mov = await repo.getById(movimientoId)
    if (!mov) throw createHttpError('Movimiento no encontrado.', 404)
    if (!esSuperAdmin && branchId && mov.branch_id !== branchId) {
      throw createHttpError('Sin acceso a este movimiento.', 403)
    }
    if (mov.estado !== 'Sin procesar') {
      throw createHttpError(`No se pueden agregar ítems a un movimiento en estado ${mov.estado}.`, 400)
    }

    const tipoTx = await repo.getTipoTransaccion(payload.id_tipo_transaccion)
    if (!tipoTx) throw createHttpError('Tipo de transacción no válido.', 400)

    const permitidos = tipoTx.tipos_comprobante_permitidos.split(',').map((s) => s.trim())
    if (mov.tipo_comprobante_id && !permitidos.includes(mov.tipo_comprobante_id)) {
      throw createHttpError('El tipo de transacción no está permitido para el documento asociado.', 400)
    }

    const existentes = await repo.getDetallesByMovimientoId(movimientoId)
    const dupCombo = existentes.find(
      (d) => d.presentacion_id === payload.presentacion_id && d.id_tipo_transaccion === payload.id_tipo_transaccion
    )
    if (dupCombo) {
      throw createHttpError('El producto con el mismo tipo de transacción ya existe en el movimiento.', 422)
    }

    const countPres = existentes.filter((d) => d.presentacion_id === payload.presentacion_id).length
    if (countPres >= 2) {
      throw createHttpError('Un producto/presentación no puede aparecer más de 2 veces en el movimiento.', 422)
    }

    const presRows = await db
      .select({
        pres: schema.presentaciones,
        producto_nombre: schema.productos.nombre,
        tipo_tributo: schema.productos.tipo_tributo,
        es_combo: schema.productos.es_combo,
        maneja_lotes: schema.productos.maneja_lotes,
        maneja_series: schema.productos.maneja_series
      })
      .from(schema.presentaciones)
      .innerJoin(schema.productos, eq(schema.presentaciones.producto_uuid, schema.productos.id))
      .where(eq(schema.presentaciones.id, payload.presentacion_id))
      .limit(1)

    if (!presRows[0]) throw createHttpError('Presentación no encontrada.', 404)
    const { pres, producto_nombre, tipo_tributo, es_combo, maneja_lotes, maneja_series } = presRows[0]
    if (es_combo) {
      throw createHttpError('No se pueden agregar combos a un movimiento de almacén.', 400)
    }
    if (pres.producto_uuid !== payload.producto_id) {
      throw createHttpError('La presentación no pertenece al producto indicado.', 400)
    }

    const { factorPrecio, factorVolumen } = await getFactores()
    const cantInt = toVolumenInt(payload.cantidad || 0, factorVolumen)
    const precioCostoVisual = toPrecioVisual(pres.precio_costo, factorPrecio)
    const precioVentaVisual = toPrecioVisual(pres.precio_venta, factorPrecio)
    const totalInt = tipoTx.afecta_total ? toPrecioInt(Number(payload.cantidad || 0) * precioCostoVisual, factorPrecio) : 0

    const [created] = await db
      .insert(schema.movimiento_almacen_detalle)
      .values({
        movimiento_almacen_id: movimientoId,
        producto_id: payload.producto_id,
        presentacion_id: payload.presentacion_id,
        lote_id: payload.lote_id || null,
        id_tipo_transaccion: payload.id_tipo_transaccion,
        cantidad: cantInt,
        precio_unitario: pres.precio_costo || 0,
        precio_costo: pres.precio_costo || 0,
        precio_venta: pres.precio_venta || 0,
        tipo_afectacion_igv_id: tipo_tributo || '10',
        codigo_lote: payload.codigo_lote ? payload.codigo_lote.trim().toUpperCase() : null,
        fecha_vencimiento: payload.fecha_vencimiento || null,
        total: totalInt
      })
      .returning()

    let stockActual = null
    if (mov.tipo_movimiento === 2) {
      const almacenStockId = mov.id_almacen_origen || mov.id_almacen_destino
      const stockRows = await repo.getStockActualPorAlmacen({
        almacenId: almacenStockId,
        productoIds: [payload.producto_id]
      })
      const saldoInt = stockRows.reduce((acc, s) => acc + Number(s.saldo_actual || 0), 0)
      const saldoBase = toVolumenVisual(saldoInt, factorVolumen)
      stockActual = calcularStockPresentacion(saldoBase, pres.multiplica_por || 1)
    }

    return {
      ...mapDetalleVisual(created, factorPrecio, factorVolumen),
      producto_nombre,
      producto_maneja_lotes: Boolean(maneja_lotes),
      producto_maneja_series: Boolean(maneja_series),
      presentacion_nombre: pres.nombre,
      multiplica_por: pres.multiplica_por,
      tipo_transaccion_nombre: tipoTx.nombre,
      afecta_total: tipoTx.afecta_total,
      ...(stockActual !== null ? { stock_actual: stockActual } : {})
    }
  },

  async bulkUpdateDetalles({ movimientoId, items, branchId, empresaId, permisosSet, esSuperAdmin }) {
    const mov = await repo.getById(movimientoId)
    if (!mov) throw createHttpError('Movimiento no encontrado.', 404)
    if (!esSuperAdmin && branchId && mov.branch_id !== branchId) {
      throw createHttpError('Sin acceso a este movimiento.', 403)
    }
    if (mov.estado !== 'Sin procesar') {
      throw createHttpError(`No se pueden modificar ítems de un movimiento en estado ${mov.estado}.`, 400)
    }

    const [existentes, sucursal, configs, { factorPrecio, factorVolumen }] = await Promise.all([
      repo.getDetallesByMovimientoId(movimientoId),
      repo.getSucursalById(mov.branch_id),
      repo.getEmpresaConfigCodes(empresaId),
      getFactores()
    ])

    const detMap = new Map(existentes.map((d) => [d.id, d]))
    const abastecimiento = Boolean(sucursal?.abastecimiento)
    const soloPrecioVenta = configs.has('MOV_ALMACEN_SOLO_PRECIO_VENTA')
    const canEditCosto = esSuperAdmin || permisosSet.has('movalmacen.modificar_precio_costo')
    const canEditVenta = esSuperAdmin || permisosSet.has('movalmacen.modificar_precio_venta')
    const hoy = getTodayIsoDate()

    let sumaTotalInt = 0

    for (const item of items) {
      const det = detMap.get(item.id)
      if (!det) throw createHttpError(`Detalle ${item.id} no pertenece al movimiento.`, 404)

      if (mov.tipo_movimiento === 1 && item.fecha_vencimiento && item.fecha_vencimiento < hoy) {
        const loteCode = (item.codigo_lote || '').trim()
        throw createHttpError(`El lote ${loteCode || det.producto_nombre || ''} tiene fecha de vencimiento expirada (< ${hoy}).`, 400)
      }

      if (mov.tipo_movimiento === 2 && item.cantidad > 0) {
        const cantBaseRequerida = toVolumenInt(item.cantidad * Math.max(1, Number(det.multiplica_por || 1)), factorVolumen)
        const requiereLoteItem = abastecimiento || Boolean(det.producto_maneja_lotes) || Boolean(det.producto_maneja_series)
        const almacenStockId = mov.id_almacen_origen || mov.id_almacen_destino
        if (requiereLoteItem) {
          const loteId = item.lote_id || det.lote_id
          if (!loteId) {
            throw createHttpError(`Debe seleccionar un lote para ${det.producto_nombre || 'el producto'}.`, 400)
          }
          const loteRows = await db.select().from(schema.lotes).where(eq(schema.lotes.id, loteId)).limit(1)
          if (!loteRows[0] || Number(loteRows[0].cantidad_disponible) < cantBaseRequerida) {
            throw createHttpError(`Stock insuficiente en el lote seleccionado para ${det.producto_nombre || 'el producto'}.`, 400)
          }
        } else {
          const saRows = await db
            .select({ saldo_actual: schema.stock_actual.saldo_actual })
            .from(schema.stock_actual)
            .where(
              and(
                eq(schema.stock_actual.almacen_id, almacenStockId),
                eq(schema.stock_actual.producto_id, det.producto_id)
              )
            )
          const saldoTotal = saRows.reduce((acc, r) => acc + Number(r.saldo_actual || 0), 0)
          if (saldoTotal < cantBaseRequerida) {
            throw createHttpError(`Stock insuficiente para ${det.producto_nombre || 'el producto'}.`, 400)
          }
        }
      }

      // Cálculo exacto en enteros (céntimos / volumen escalado)
      const cantInt = toVolumenInt(item.cantidad, factorVolumen)
      const precioCostoInt =
        canEditCosto && item.precio_costo !== undefined
          ? toPrecioInt(item.precio_costo, factorPrecio)
          : Number(det.precio_costo || 0)
      const precioVentaInt =
        canEditVenta && item.precio_venta !== undefined
          ? toPrecioInt(item.precio_venta, factorPrecio)
          : Number(det.precio_venta || 0)

      const precioBaseInt = soloPrecioVenta ? precioVentaInt : precioCostoInt
      const totalLineaInt = det.afecta_total === false ? 0 : Math.round((cantInt * precioBaseInt) / factorVolumen)
      if (det.afecta_total !== false) {
        sumaTotalInt += totalLineaInt
      }

      await db
        .update(schema.movimiento_almacen_detalle)
        .set({
          cantidad: cantInt,
          precio_costo: precioCostoInt,
          precio_venta: precioVentaInt,
          precio_unitario: precioBaseInt,
          codigo_lote: item.codigo_lote ? item.codigo_lote.trim().toUpperCase() : det.codigo_lote,
          fecha_vencimiento: item.fecha_vencimiento !== undefined ? item.fecha_vencimiento : det.fecha_vencimiento,
          lote_id: item.lote_id !== undefined ? item.lote_id : det.lote_id,
          observacion: item.observacion !== undefined ? item.observacion : det.observacion,
          total: totalLineaInt,
          updated_at: new Date().toISOString()
        })
        .where(eq(schema.movimiento_almacen_detalle.id, item.id))
    }

    // Flujo flexible (Bottom-Up): sincronizar el total real en céntimos desde los ítems
    if (mov.tipo_movimiento === 1) {
      await db
        .update(schema.movimiento_almacen)
        .set({ total: sumaTotalInt, updated_at: new Date().toISOString() })
        .where(eq(schema.movimiento_almacen.id, movimientoId))
    }

    const updated = await repo.getDetallesByMovimientoId(movimientoId)
    return updated.map((d) => mapDetalleVisual(d, factorPrecio, factorVolumen))
  },

  async deleteDetalle({ movimientoId, detId, branchId, esSuperAdmin }) {
    const mov = await repo.getById(movimientoId)
    if (!mov) throw createHttpError('Movimiento no encontrado.', 404)
    if (!esSuperAdmin && branchId && mov.branch_id !== branchId) {
      throw createHttpError('Sin acceso a este movimiento.', 403)
    }
    if (mov.estado !== 'Sin procesar') {
      throw createHttpError(`No se pueden eliminar ítems de un movimiento en estado ${mov.estado}.`, 400)
    }

    const updated = await db
      .update(schema.movimiento_almacen_detalle)
      .set({ activo: false, updated_at: new Date().toISOString() })
      .where(
        and(
          eq(schema.movimiento_almacen_detalle.id, detId),
          eq(schema.movimiento_almacen_detalle.movimiento_almacen_id, movimientoId),
          eq(schema.movimiento_almacen_detalle.activo, true)
        )
      )
      .returning()

    if (!updated[0]) throw createHttpError('Detalle no encontrado.', 404)
    return { inactivated: true }
  },

  async anularMovimiento({ id, branchId, esSuperAdmin }) {
    const mov = await repo.getById(id)
    if (!mov) throw createHttpError('Movimiento no encontrado.', 404)
    if (!esSuperAdmin && branchId && mov.branch_id !== branchId) {
      throw createHttpError('Sin acceso a este movimiento.', 403)
    }
    if (mov.estado !== 'Sin procesar') {
      throw createHttpError(`No se puede anular un movimiento en estado ${mov.estado}.`, 400)
    }

    const [updated] = await db
      .update(schema.movimiento_almacen)
      .set({ estado: 'Anulado', updated_at: new Date().toISOString() })
      .where(eq(schema.movimiento_almacen.id, id))
      .returning()

    return updated
  }
}

module.exports = movimientosAlmacenService
