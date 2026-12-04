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
  toVolumenVisual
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

  async getCatalogos({ branchId, esSuperAdmin }) {
    return repo.getCatalogos(branchId, esSuperAdmin)
  },

  async getDetalleMovimiento({ id, branchId, esSuperAdmin }) {
    const mov = await repo.getById(id)
    if (!mov) throw createHttpError('Movimiento de almacén no encontrado.', 404)
    if (!esSuperAdmin && branchId && mov.branch_id !== branchId) {
      throw createHttpError('No tienes acceso a este movimiento.', 403)
    }

    const { factorPrecio, factorVolumen } = await getFactores()
    const [detallesRaw, sucursal] = await Promise.all([
      repo.getDetallesByMovimientoId(id),
      repo.getSucursalById(mov.branch_id)
    ])

    const detalles = detallesRaw.map((d) => mapDetalleVisual(d, factorPrecio, factorVolumen))

    let lotesDisponibles = []
    if (mov.tipo_movimiento === 2 && sucursal?.abastecimiento && detalles.length > 0) {
      const prodIds = [...new Set(detalles.map((d) => d.producto_id))]
      const lotesRaw = await repo.getLotesDisponibles({
        almacenId: mov.id_almacen_destino,
        productoIds: prodIds
      })
      lotesDisponibles = lotesRaw.map((l) => ({
        ...l,
        cantidad_disponible: toVolumenVisual(l.cantidad_disponible, factorVolumen)
      }))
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

    const configs = await repo.getEmpresaConfigCodes(empresaId)
    const skipMonto = configs.has('MOV_ALMACEN_DESACTIVAR_VAL_MONTO')
    if (
      payload.tipo_movimiento === 1 &&
      ['01', '03'].includes(payload.tipo_comprobante_id) &&
      !skipMonto &&
      Number(payload.total || 0) <= 0
    ) {
      throw createHttpError('El monto Total es obligatorio para Factura o Boleta.', 400)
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
            id_tipo_transaccion: '3',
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
    }

    return created
  },

  async updateCabecera({ id, payload, branchId, esSuperAdmin }) {
    const mov = await repo.getById(id)
    if (!mov) throw createHttpError('Movimiento no encontrado.', 404)
    if (!esSuperAdmin && branchId && mov.branch_id !== branchId) {
      throw createHttpError('Sin acceso a este movimiento.', 403)
    }
    if (mov.estado !== 'Sin procesar') {
      throw createHttpError('Solo se pueden editar movimientos en estado Sin procesar.', 400)
    }

    const tipoComp = payload.tipo_comprobante_id ?? mov.tipo_comprobante_id
    const esNota = ['52', '53'].includes(tipoComp)
    const serie = payload.serie !== undefined ? (payload.serie ? payload.serie.trim().toUpperCase() : null) : mov.serie
    const correlativo =
      payload.correlativo !== undefined ? (payload.correlativo ? payload.correlativo.trim() : null) : mov.correlativo
    const nroDocumentoSunat = !esNota && serie && correlativo ? `${serie}-${correlativo}` : null

    if (nroDocumentoSunat) {
      const dup = await repo.findDuplicateComprobante({
        almacenId: mov.id_almacen_destino,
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
        id_proveedor: payload.id_proveedor ?? mov.id_proveedor,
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
    if (mov.estado === 'Procesado' || mov.estado === 'Anulado') {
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
        tipo_tributo: schema.productos.tipo_tributo
      })
      .from(schema.presentaciones)
      .innerJoin(schema.productos, eq(schema.presentaciones.producto_uuid, schema.productos.id))
      .where(eq(schema.presentaciones.id, payload.presentacion_id))
      .limit(1)

    if (!presRows[0]) throw createHttpError('Presentación no encontrada.', 404)
    const { pres, tipo_tributo } = presRows[0]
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

    return mapDetalleVisual(created, factorPrecio, factorVolumen)
  },

  async bulkUpdateDetalles({ movimientoId, items, branchId, empresaId, permisosSet, esSuperAdmin }) {
    const mov = await repo.getById(movimientoId)
    if (!mov) throw createHttpError('Movimiento no encontrado.', 404)
    if (!esSuperAdmin && branchId && mov.branch_id !== branchId) {
      throw createHttpError('Sin acceso a este movimiento.', 403)
    }
    if (mov.estado === 'Procesado' || mov.estado === 'Anulado') {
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
    const desactivarValMonto = configs.has('MOV_ALMACEN_DESACTIVAR_VAL_MONTO')
    const canEditCosto = esSuperAdmin || permisosSet.has('movalmacen.modificar_precio_costo')
    const canEditVenta = esSuperAdmin || permisosSet.has('movalmacen.modificar_precio_venta')
    const hoy = getTodayIsoDate()

    let sumaTotalVisual = 0

    for (const item of items) {
      const det = detMap.get(item.id)
      if (!det) throw createHttpError(`Detalle ${item.id} no pertenece al movimiento.`, 404)

      if (mov.tipo_movimiento === 1 && abastecimiento && item.cantidad > 0) {
        const loteCode = (item.codigo_lote || '').trim()
        if (!loteCode) {
          throw createHttpError(`El producto ${det.producto_nombre || ''} requiere código de lote.`, 400)
        }
        if (!item.fecha_vencimiento || item.fecha_vencimiento < hoy) {
          throw createHttpError(`El lote ${loteCode} requiere fecha de vencimiento vigente (>= ${hoy}).`, 400)
        }
      }

      if (mov.tipo_movimiento === 2 && item.cantidad > 0) {
        const cantBaseRequerida = toVolumenInt(item.cantidad * Math.max(1, Number(det.multiplica_por || 1)), factorVolumen)
        if (abastecimiento) {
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
                eq(schema.stock_actual.almacen_id, mov.id_almacen_destino),
                eq(schema.stock_actual.producto_id, det.producto_id)
              )
            )
          const saldoTotal = saRows.reduce((acc, r) => acc + Number(r.saldo_actual || 0), 0)
          if (saldoTotal < cantBaseRequerida) {
            throw createHttpError(`Stock insuficiente para ${det.producto_nombre || 'el producto'}.`, 400)
          }
        }
      }

      const precioCostoVisual =
        canEditCosto && item.precio_costo !== undefined
          ? Number(item.precio_costo)
          : toPrecioVisual(det.precio_costo, factorPrecio)
      const precioVentaVisual =
        canEditVenta && item.precio_venta !== undefined
          ? Number(item.precio_venta)
          : toPrecioVisual(det.precio_venta, factorPrecio)

      const precioBase = soloPrecioVenta ? precioVentaVisual : precioCostoVisual
      const totalLineaVisual = det.afecta_total === false ? 0 : Number((item.cantidad * precioBase).toFixed(2))
      if (det.afecta_total !== false) {
        sumaTotalVisual += totalLineaVisual
      }

      await db
        .update(schema.movimiento_almacen_detalle)
        .set({
          cantidad: toVolumenInt(item.cantidad, factorVolumen),
          precio_costo: toPrecioInt(precioCostoVisual, factorPrecio),
          precio_venta: toPrecioInt(precioVentaVisual, factorPrecio),
          precio_unitario: toPrecioInt(precioBase, factorPrecio),
          codigo_lote: item.codigo_lote ? item.codigo_lote.trim().toUpperCase() : det.codigo_lote,
          fecha_vencimiento: item.fecha_vencimiento !== undefined ? item.fecha_vencimiento : det.fecha_vencimiento,
          lote_id: item.lote_id !== undefined ? item.lote_id : det.lote_id,
          observacion: item.observacion !== undefined ? item.observacion : det.observacion,
          total: toPrecioInt(totalLineaVisual, factorPrecio),
          updated_at: new Date().toISOString()
        })
        .where(eq(schema.movimiento_almacen_detalle.id, item.id))
    }

    const totalCabeceraVisual = toPrecioVisual(mov.total, factorPrecio)
    if (
      mov.tipo_movimiento === 1 &&
      !['09', '52'].includes(mov.tipo_comprobante_id) &&
      !desactivarValMonto &&
      totalCabeceraVisual > 0 &&
      Math.abs(sumaTotalVisual - totalCabeceraVisual) > 0.01
    ) {
      throw createHttpError(
        `El total de los ítems (${sumaTotalVisual.toFixed(2)}) no coincide con el total de cabecera (${totalCabeceraVisual.toFixed(2)}).`,
        422
      )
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
    if (mov.estado === 'Procesado' || mov.estado === 'Anulado') {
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
    if (mov.estado === 'Procesado' || mov.estado === 'Anulado') {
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
