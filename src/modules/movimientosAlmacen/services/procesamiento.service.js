'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, ne, isNull, sql } = require('drizzle-orm')
const repo = require('../repositories/movimientosAlmacen.repository')
const { getFactores, toPrecioVisual } = require('../../../utils/factores')

function createHttpError(message, statusCode = 400) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

function addDaysIso(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

const procesamientoService = {
  async procesarMovimiento({ id, payload, userId, branchId, empresaId, esSuperAdmin }) {
    const [{ factorPrecio }, configs] = await Promise.all([
      getFactores(),
      repo.getEmpresaConfigCodes(empresaId)
    ])

    const desactivarValMonto = configs.has('MOV_ALMACEN_DESACTIVAR_VAL_MONTO')
    const actualizarPrecios = configs.has('MOV_ALMACEN_ACTUALIZAR_PRECIOS')
    const actualizarPorcCosto = configs.has('MOV_ALMACEN_ACTUALIZAR_PORC_COSTO')
    const actualizarDifCosto = configs.has('MOV_ALMACEN_ACTUALIZAR_DIF_COSTO')

    return db.transaction(async (tx) => {
      // 1. Bloqueo pesimista de cabecera
      const movRows = await tx
        .select()
        .from(schema.movimiento_almacen)
        .where(eq(schema.movimiento_almacen.id, id))
        .for('update')

      const mov = movRows[0]
      if (!mov) throw createHttpError('Movimiento de almacén no encontrado.', 404)
      if (!esSuperAdmin && branchId && mov.branch_id !== branchId) {
        throw createHttpError('No tienes acceso a este movimiento.', 403)
      }
      if (mov.estado !== 'Sin procesar') {
        throw createHttpError(`El movimiento ya está en estado ${mov.estado}.`, 400)
      }

      // 2. Verificar detalles
      const detalles = await tx
        .select({
          det: schema.movimiento_almacen_detalle,
          multiplica_por: schema.presentaciones.multiplica_por,
          pres_precio_costo: schema.presentaciones.precio_costo,
          pres_precio_venta: schema.presentaciones.precio_venta,
          afecta_total: schema.tipo_transaccion_almacen.afecta_total
        })
        .from(schema.movimiento_almacen_detalle)
        .leftJoin(schema.presentaciones, eq(schema.movimiento_almacen_detalle.presentacion_id, schema.presentaciones.id))
        .leftJoin(
          schema.tipo_transaccion_almacen,
          eq(schema.movimiento_almacen_detalle.id_tipo_transaccion, schema.tipo_transaccion_almacen.codigo)
        )
        .where(
          and(
            eq(schema.movimiento_almacen_detalle.movimiento_almacen_id, id),
            eq(schema.movimiento_almacen_detalle.activo, true)
          )
        )

      if (detalles.length === 0) {
        throw createHttpError('No se puede procesar un movimiento sin ítems.', 400)
      }

      // 3. Validar Orden de Compra única
      if (mov.id_orden_compra) {
        const ocAtendida = await tx
          .select({ id: schema.movimiento_almacen.id })
          .from(schema.movimiento_almacen)
          .where(
            and(
              eq(schema.movimiento_almacen.id_orden_compra, mov.id_orden_compra),
              eq(schema.movimiento_almacen.estado, 'Procesado'),
              ne(schema.movimiento_almacen.id, id)
            )
          )
          .limit(1)
        if (ocAtendida[0]) {
          throw createHttpError('La orden de compra ya fue atendida por otro movimiento procesado.', 400)
        }
      }

      // 4. Validar pago (6 = Crédito, 12 = Contado)
      const esCredito = String(payload.id_tipo_pago) === '6'
      if (esCredito && (payload.cant_dias <= 0 || payload.cant_cuotas <= 0)) {
        throw createHttpError('Para pago a crédito, cant_dias y cant_cuotas deben ser mayores a 0.', 400)
      }

      // 5. Validar cuadre de totales en Ingreso (Factura/Boleta)
      const sumaDetallesInt = detalles.reduce(
        (acc, row) => acc + (row.afecta_total === false ? 0 : Number(row.det.total || 0)),
        0
      )
      const totalFinalInt = Number(mov.total || 0) > 0 ? Number(mov.total) : sumaDetallesInt

      if (
        mov.tipo_movimiento === 1 &&
        !['09', '52'].includes(mov.tipo_comprobante_id) &&
        !desactivarValMonto &&
        Number(mov.total || 0) > 0
      ) {
        const tCab = Math.trunc(toPrecioVisual(mov.total, factorPrecio))
        const tDet = Math.trunc(toPrecioVisual(sumaDetallesInt, factorPrecio))
        if (tCab !== tDet) {
          throw createHttpError('La parte entera del total de cabecera no coincide con la suma de detalles.', 422)
        }
      }

      // 6. Consultar sucursal (abastecimiento)
      const sucRows = await tx
        .select()
        .from(schema.sucursales)
        .where(eq(schema.sucursales.id, mov.branch_id))
        .limit(1)
      const abastecimiento = Boolean(sucRows[0]?.abastecimiento)
      const hoy = new Date().toISOString().slice(0, 10)

      // 7. Asignar correlativo automático si es Nota 52 o 53
      let serieFinal = mov.serie
      let correlativoFinal = mov.correlativo
      let nroDocFinal = mov.nro_documento_sunat
      let numeroFinal = mov.numero

      if (['52', '53'].includes(mov.tipo_comprobante_id)) {
        const cajaRows = await tx
          .select()
          .from(schema.caja_serie_correlativo)
          .where(
            and(
              eq(schema.caja_serie_correlativo.branch_id, mov.branch_id),
              eq(schema.caja_serie_correlativo.tipo_comprobante_id, mov.tipo_comprobante_id),
              eq(schema.caja_serie_correlativo.activo, true)
            )
          )
          .for('update')
          .limit(1)

        if (cajaRows[0]) {
          const nuevoCorr = Number(cajaRows[0].correlativo || 0) + 1
          await tx
            .update(schema.caja_serie_correlativo)
            .set({ correlativo: nuevoCorr, updated_at: new Date().toISOString() })
            .where(eq(schema.caja_serie_correlativo.id, cajaRows[0].id))

          serieFinal = cajaRows[0].serie
          correlativoFinal = String(nuevoCorr).padStart(6, '0')
          nroDocFinal = `${serieFinal}-${correlativoFinal}`
          numeroFinal = nroDocFinal
        }
      }

      // 8. Procesar cada ítem (lotes, stock_actual, kárdex stock, auditoría, precios)
      for (const row of detalles) {
        const det = row.det
        const cantInt = Number(det.cantidad || 0)
        if (cantInt <= 0) continue

        const mult = Math.max(1, Number(row.multiplica_por || 1))
        const cantAbsBase = Math.round(cantInt * mult)
        const deltaBase = mov.tipo_movimiento === 1 ? cantAbsBase : -cantAbsBase

        let loteIdFinal = det.lote_id || null

        if (abastecimiento) {
          if (mov.tipo_movimiento === 1) {
            if (!det.codigo_lote || !det.fecha_vencimiento || det.fecha_vencimiento < hoy) {
              throw createHttpError('Todo ítem de ingreso en sucursal con abastecimiento requiere lote vigente.', 400)
            }
            const [nuevoLote] = await tx
              .insert(schema.lotes)
              .values({
                branch_id: mov.branch_id,
                almacen_id: mov.id_almacen_destino,
                producto_id: det.producto_id,
                id_usuario: userId,
                movimiento_almacen_id: mov.id,
                movimiento_almacen_detalle_id: det.id,
                codigo_lote: det.codigo_lote,
                fecha_vencimiento: det.fecha_vencimiento,
                costo_unitario: det.precio_costo || 0,
                cantidad_inicial: cantAbsBase,
                cantidad_disponible: cantAbsBase
              })
              .returning()

            loteIdFinal = nuevoLote.id
            await tx
              .update(schema.movimiento_almacen_detalle)
              .set({ lote_id: loteIdFinal })
              .where(eq(schema.movimiento_almacen_detalle.id, det.id))
          } else {
            if (!loteIdFinal) {
              throw createHttpError('Todo ítem de salida en sucursal con abastecimiento requiere un lote.', 400)
            }
            const loteRows = await tx
              .select({
                lote: schema.lotes,
                mov_estado: schema.movimiento_almacen.estado
              })
              .from(schema.lotes)
              .innerJoin(schema.movimiento_almacen, eq(schema.lotes.movimiento_almacen_id, schema.movimiento_almacen.id))
              .where(eq(schema.lotes.id, loteIdFinal))
              .for('update')
              .limit(1)

            const loteInfo = loteRows[0]
            if (!loteInfo || loteInfo.mov_estado !== 'Procesado') {
              throw createHttpError('El lote seleccionado no pertenece a un ingreso procesado.', 400)
            }
            if (Number(loteInfo.lote.cantidad_disponible) < cantAbsBase) {
              throw createHttpError(`Stock insuficiente en el lote ${loteInfo.lote.codigo_lote}.`, 400)
            }
            await tx
              .update(schema.lotes)
              .set({
                cantidad_disponible: Number(loteInfo.lote.cantidad_disponible) - cantAbsBase,
                updated_at: new Date().toISOString()
              })
              .where(eq(schema.lotes.id, loteIdFinal))
          }
        }

        // Stock actual con bloqueo FOR UPDATE
        const saConds = [
          eq(schema.stock_actual.almacen_id, mov.id_almacen_destino),
          eq(schema.stock_actual.producto_id, det.producto_id),
          eq(schema.stock_actual.presentacion_id, det.presentacion_id),
          loteIdFinal ? eq(schema.stock_actual.lotes_id, loteIdFinal) : isNull(schema.stock_actual.lotes_id)
        ]
        const saRows = await tx
          .select()
          .from(schema.stock_actual)
          .where(and(...saConds))
          .for('update')
          .limit(1)

        const saldoAnterior = Number(saRows[0]?.saldo_actual || 0)
        const saldoNuevo = saldoAnterior + deltaBase

        if (mov.tipo_movimiento === 2 && saldoNuevo < 0) {
          throw createHttpError('Stock insuficiente para procesar la salida.', 400)
        }

        if (saRows[0]) {
          await tx
            .update(schema.stock_actual)
            .set({ saldo_actual: saldoNuevo, updated_at: new Date().toISOString() })
            .where(eq(schema.stock_actual.id, saRows[0].id))
        } else {
          await tx.insert(schema.stock_actual).values({
            branch_id: mov.branch_id,
            almacen_id: mov.id_almacen_destino,
            producto_id: det.producto_id,
            presentacion_id: det.presentacion_id,
            lotes_id: loteIdFinal,
            saldo_actual: saldoNuevo
          })
        }

        // Kárdex histórico en tabla stock
        await tx.insert(schema.stock).values({
          producto_id: det.producto_id,
          presentacion_id: det.presentacion_id,
          lotes_id: loteIdFinal,
          cantidad: deltaBase,
          multiplica_por: mult,
          cantidad_base: deltaBase,
          saldo: saldoNuevo,
          documento_id: mov.id,
          documento: nroDocFinal || numeroFinal,
          tipo_mov: mov.tipo_movimiento,
          concepto: mov.tipo_movimiento === 1 ? 'INGRESO ALMACÉN' : 'SALIDA ALMACÉN',
          usuario_id: userId,
          branch_id: mov.branch_id,
          almacen_id: mov.id_almacen_destino
        })

        // Auditoría de stock
        await tx.insert(schema.auditoria_movimiento_stock).values({
          movimiento_almacen_id: mov.id,
          movimiento_detalle_id: det.id,
          almacen_id: mov.id_almacen_destino,
          producto_id: det.producto_id,
          presentacion_id: det.presentacion_id,
          lote_id: loteIdFinal,
          cantidad_anterior: saldoAnterior,
          cantidad_modificada: deltaBase,
          cantidad_actual: saldoNuevo,
          cantidad_grabada: saldoNuevo
        })

        // Actualización de precios en Ingreso según configuración
        if (mov.tipo_movimiento === 1 && det.presentacion_id) {
          const costoAnterior = Number(row.pres_precio_costo || 0)
          const ventaAnterior = Number(row.pres_precio_venta || 0)
          const nuevoCosto = Number(det.precio_costo || costoAnterior)
          let nuevaVenta = Number(det.precio_venta || ventaAnterior)

          if (det.id_tipo_transaccion === '2') {
            if (actualizarPorcCosto && costoAnterior > 0) {
              const margen = ventaAnterior / costoAnterior
              nuevaVenta = Math.round(nuevoCosto * margen)
            } else if (actualizarDifCosto) {
              nuevaVenta = Math.max(0, ventaAnterior + (nuevoCosto - costoAnterior))
            }
          }

          if (actualizarPrecios || (det.id_tipo_transaccion === '2' && (actualizarPorcCosto || actualizarDifCosto))) {
            await tx
              .update(schema.presentaciones)
              .set({
                precio_costo: nuevoCosto,
                precio_venta: nuevaVenta,
                updated_at: new Date().toISOString()
              })
              .where(eq(schema.presentaciones.id, det.presentacion_id))
          }
        }
      }

      // 9. Generar pagos en movimiento_almacen_pagos
      if (esCredito) {
        const cuotas = payload.cant_cuotas
        const montoCuota = Math.floor(totalFinalInt / cuotas)
        const resto = totalFinalInt - montoCuota * cuotas
        const pagosValues = []
        for (let i = 1; i <= cuotas; i++) {
          pagosValues.push({
            branch_id: mov.branch_id,
            movimiento_almacen_id: mov.id,
            id_usuario: userId,
            numero_cuota: i,
            tipo_pago_id: String(payload.id_tipo_pago),
            metodo_pago_id: payload.metodo_pago_id || null,
            monto: i === cuotas ? montoCuota + resto : montoCuota,
            fecha_programada: addDaysIso(hoy, i * payload.cant_dias),
            estado: 'PENDIENTE'
          })
        }
        await tx.insert(schema.movimiento_almacen_pagos).values(pagosValues)
      } else {
        await tx.insert(schema.movimiento_almacen_pagos).values({
          branch_id: mov.branch_id,
          movimiento_almacen_id: mov.id,
          id_usuario: userId,
          numero_cuota: 1,
          tipo_pago_id: String(payload.id_tipo_pago),
          metodo_pago_id: payload.metodo_pago_id || '1',
          monto: totalFinalInt,
          fecha_programada: hoy,
          fecha_pago: new Date().toISOString(),
          estado: 'PAGADO'
        })
      }

      // 10. Marcar orden de compra atendida si existe
      if (mov.id_orden_compra) {
        await tx
          .update(schema.compra_orden)
          .set({ estado: 'Atendida', updated_at: new Date().toISOString() })
          .where(eq(schema.compra_orden.id, mov.id_orden_compra))
      }

      // 11. Actualizar cabecera a Procesado
      const [procesado] = await tx
        .update(schema.movimiento_almacen)
        .set({
          estado: 'Procesado',
          id_tipo_pago: String(payload.id_tipo_pago),
          total: totalFinalInt,
          serie: serieFinal,
          correlativo: correlativoFinal,
          nro_documento_sunat: nroDocFinal,
          numero: numeroFinal,
          id_usuario_aprobador: userId,
          updated_at: new Date().toISOString()
        })
        .where(eq(schema.movimiento_almacen.id, id))
        .returning()

      return procesado
    })
  },

  async getAuditoria({ id, branchId, esSuperAdmin }) {
    const mov = await repo.getById(id)
    if (!mov) throw createHttpError('Movimiento no encontrado.', 404)
    if (!esSuperAdmin && branchId && mov.branch_id !== branchId) {
      throw createHttpError('Sin acceso a este movimiento.', 403)
    }
    if (mov.estado !== 'Procesado') {
      throw createHttpError('La auditoría solo está disponible para movimientos procesados.', 400)
    }

    const { factorVolumen } = await getFactores()
    const rows = await repo.getAuditoriaByMovimientoId(id)
    const { toVolumenVisual } = require('../../../utils/factores')

    return rows.map((r) => ({
      ...r,
      cantidad_anterior: toVolumenVisual(r.cantidad_anterior, factorVolumen),
      cantidad_modificada: toVolumenVisual(r.cantidad_modificada, factorVolumen),
      cantidad_actual: toVolumenVisual(r.cantidad_actual, factorVolumen),
      cantidad_grabada: toVolumenVisual(r.cantidad_grabada, factorVolumen)
    }))
  }
}

module.exports = procesamientoService
