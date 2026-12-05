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

      // 2b. Validar caja abierta para Nota de Egreso (53)
      if (mov.tipo_comprobante_id === '53') {
        const turnoRows = await tx
          .select({ id: schema.caja_turnos.id })
          .from(schema.caja_turnos)
          .where(
            and(
              eq(schema.caja_turnos.branch_id, mov.branch_id),
              eq(schema.caja_turnos.estado, 'ABIERTA')
            )
          )
          .limit(1)
        if (!turnoRows[0]) {
          throw createHttpError('Debe existir una caja abierta para procesar una Nota de Egreso.', 400)
        }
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

      // 5. Total calculado en enteros (céntimos) desde los ítems
      const sumaDetallesInt = detalles.reduce(
        (acc, row) => acc + (row.afecta_total === false ? 0 : Number(row.det.total || 0)),
        0
      )
      const totalFinalInt = sumaDetallesInt > 0 ? sumaDetallesInt : Number(mov.total || 0)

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
            if (det.codigo_lote) {
              if (det.fecha_vencimiento && det.fecha_vencimiento < hoy) {
                throw createHttpError(`El lote ${det.codigo_lote} tiene fecha de vencimiento expirada.`, 400)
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
                  fecha_vencimiento: det.fecha_vencimiento || null,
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
            }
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

        // Stock actual a nivel de producto/almacén con bloqueo FOR UPDATE (consistente con Stock y Ventas)
        const saRows = await tx
          .select()
          .from(schema.stock_actual)
          .where(
            and(
              eq(schema.stock_actual.almacen_id, mov.id_almacen_destino),
              eq(schema.stock_actual.producto_id, det.producto_id)
            )
          )
          .for('update')

        const saldoAnterior = saRows.reduce((acc, r) => acc + Number(r.saldo_actual || 0), 0)
        const saldoNuevo = saldoAnterior + deltaBase

        if (mov.tipo_movimiento === 2 && saldoNuevo < 0) {
          throw createHttpError('Stock insuficiente para procesar la salida.', 400)
        }

        const saTarget = saRows.find(
          (r) =>
            r.presentacion_id === det.presentacion_id &&
            (loteIdFinal ? r.lotes_id === loteIdFinal : r.lotes_id == null)
        )

        if (saTarget) {
          await tx
            .update(schema.stock_actual)
            .set({
              saldo_actual: Number(saTarget.saldo_actual || 0) + deltaBase,
              updated_at: new Date().toISOString()
            })
            .where(eq(schema.stock_actual.id, saTarget.id))
        } else {
          await tx.insert(schema.stock_actual).values({
            branch_id: mov.branch_id,
            almacen_id: mov.id_almacen_destino,
            producto_id: det.producto_id,
            presentacion_id: det.presentacion_id,
            lotes_id: loteIdFinal,
            saldo_actual: deltaBase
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

      // 9. Generar pagos en movimiento_almacen_pagos (solo Ingresos; Egreso nunca registra pagos)
      if (mov.tipo_movimiento === 1) {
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

    const { factorPrecio, factorVolumen } = await getFactores()
    const [rows, usuarios] = await Promise.all([
      repo.getAuditoriaByMovimientoId(id),
      repo.getUsuariosByIds([mov.id_usuario, mov.id_usuario_aprobador])
    ])
    const { toVolumenVisual } = require('../../../utils/factores')
    const userMap = Object.fromEntries(usuarios.map((u) => [u.id, u.nombre || u.usuario]))

    return rows.map((r) => ({
      ...r,
      cantidad_movimiento: toVolumenVisual(r.cantidad_movimiento || 0, factorVolumen),
      precio_costo: toPrecioVisual(r.precio_costo || 0, factorPrecio),
      precio_venta: toPrecioVisual(r.precio_venta || 0, factorPrecio),
      total_linea: toPrecioVisual(r.total_linea || 0, factorPrecio),
      cantidad_anterior: toVolumenVisual(r.cantidad_anterior, factorVolumen),
      cantidad_modificada: toVolumenVisual(r.cantidad_modificada, factorVolumen),
      cantidad_actual: toVolumenVisual(r.cantidad_actual, factorVolumen),
      cantidad_grabada: toVolumenVisual(r.cantidad_grabada, factorVolumen),
      almacen_nombre: r.almacen_nombre || mov.almacen_nombre || '-',
      proveedor_nombre: mov.proveedor_nombre || '-',
      proveedor_ruc: mov.proveedor_ruc || null,
      tipo_comprobante_desc: mov.tipo_comprobante_desc || '-',
      tipo_movimiento: mov.tipo_movimiento,
      numero_documento: mov.nro_documento_sunat || mov.numero || '-',
      fecha_movimiento: mov.fecha_movimiento,
      fecha_procesamiento: mov.updated_at || r.created_at,
      usuario_creador_nombre: userMap[mov.id_usuario] || '-',
      usuario_aprobador_nombre: userMap[mov.id_usuario_aprobador] || '-',
      observacion: mov.observacion || null
    }))
  }
}

module.exports = procesamientoService
