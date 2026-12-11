'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, ne, isNull, sql } = require('drizzle-orm')
const repo = require('../repositories/movimientosAlmacen.repository')
const { getFactores, toPrecioVisual } = require('../../../utils/factores')
const notificacionesService = require('../../notificaciones/services/notificaciones.service')
const kardexTributarioService = require('../../stock/services/kardexTributario.service')
const cuentasPorPagarService = require('../../cuentasPorPagar/services/cuentasPorPagar.service')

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
  async procesarMovimiento({ id, payload, userId, branchId, empresaId, esSuperAdmin, idempotencyKey = null, ipOrigen = null }) {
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

      // 2. Verificar detalles (incluyendo flags de control de producto: maneja_lotes, maneja_series)
      const detalles = await tx
        .select({
          det: schema.movimiento_almacen_detalle,
          multiplica_por: schema.presentaciones.multiplica_por,
          pres_precio_costo: schema.presentaciones.precio_costo,
          pres_precio_venta: schema.presentaciones.precio_venta,
          prod_maneja_lotes: schema.productos.maneja_lotes,
          prod_maneja_series: schema.productos.maneja_series,
          afecta_total: schema.tipo_transaccion_almacen.afecta_total
        })
        .from(schema.movimiento_almacen_detalle)
        .leftJoin(schema.presentaciones, eq(schema.movimiento_almacen_detalle.presentacion_id, schema.presentaciones.id))
        .leftJoin(schema.productos, eq(schema.movimiento_almacen_detalle.producto_id, schema.productos.id))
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

        const requiereLote = abastecimiento || Boolean(row.prod_maneja_lotes) || Boolean(row.prod_maneja_series)
        if (requiereLote) {
          if (mov.tipo_movimiento === 1) {
            const codigoLoteNorm = det.codigo_lote ? String(det.codigo_lote).trim().toUpperCase() : ''
            if ((row.prod_maneja_lotes || row.prod_maneja_series) && !codigoLoteNorm) {
              throw createHttpError('Este producto requiere código de lote o serie obligatorio en ingresos (R136/R138).', 400)
            }
            if (row.prod_maneja_lotes && !det.fecha_vencimiento) {
              throw createHttpError(`El lote ${codigoLoteNorm} requiere fecha de vencimiento obligatoria (R136).`, 400)
            }
            if (codigoLoteNorm) {
              if (det.fecha_vencimiento && det.fecha_vencimiento < hoy) {
                throw createHttpError(`El lote ${codigoLoteNorm} tiene fecha de vencimiento expirada.`, 400)
              }

              // R136: Si ya existe el mismo codigo_lote en este almacén/producto, validar fecha y acumular
              const [loteExistente] = await tx
                .select()
                .from(schema.lotes)
                .where(
                  and(
                    eq(schema.lotes.branch_id, mov.branch_id),
                    eq(schema.lotes.almacen_id, mov.id_almacen_destino),
                    eq(schema.lotes.producto_id, det.producto_id),
                    sql`UPPER(TRIM(${schema.lotes.codigo_lote})) = ${codigoLoteNorm}`
                  )
                )
                .for('update')
                .limit(1)

              if (loteExistente) {
                if (row.prod_maneja_series) {
                  throw createHttpError(`El número de serie '${codigoLoteNorm}' ya existe registrado (R138).`, 409)
                }
                if (det.fecha_vencimiento && loteExistente.fecha_vencimiento && String(loteExistente.fecha_vencimiento) !== String(det.fecha_vencimiento)) {
                  throw createHttpError(
                    `El lote '${codigoLoteNorm}' ya existe con fecha de vencimiento ${loteExistente.fecha_vencimiento} distinta a ${det.fecha_vencimiento} (R136).`,
                    409
                  )
                }
                await tx
                  .update(schema.lotes)
                  .set({
                    cantidad_inicial: Number(loteExistente.cantidad_inicial || 0) + cantAbsBase,
                    cantidad_disponible: Number(loteExistente.cantidad_disponible || 0) + cantAbsBase,
                    updated_at: new Date().toISOString()
                  })
                  .where(eq(schema.lotes.id, loteExistente.id))
                loteIdFinal = loteExistente.id
              } else {
                const [nuevoLote] = await tx
                  .insert(schema.lotes)
                  .values({
                    empresa_id: empresaId || null,
                    branch_id: mov.branch_id,
                    almacen_id: mov.id_almacen_destino,
                    producto_id: det.producto_id,
                    id_usuario: userId,
                    movimiento_almacen_id: mov.id,
                    movimiento_almacen_detalle_id: det.id,
                    codigo_lote: codigoLoteNorm,
                    es_serie: Boolean(row.prod_maneja_series),
                    fecha_vencimiento: det.fecha_vencimiento || null,
                    costo_unitario: det.precio_costo || 0,
                    cantidad_inicial: cantAbsBase,
                    cantidad_disponible: cantAbsBase
                  })
                  .returning()
                loteIdFinal = nuevoLote.id
              }

              await tx
                .update(schema.movimiento_almacen_detalle)
                .set({ lote_id: loteIdFinal, codigo_lote: codigoLoteNorm })
                .where(eq(schema.movimiento_almacen_detalle.id, det.id))
            }
          } else {
            if (!loteIdFinal) {
              throw createHttpError('Todo ítem de salida de un producto con lotes/series requiere especificar lote_id (R136/R138).', 400)
            }
            const loteRows = await tx
              .select({
                lote: schema.lotes
              })
              .from(schema.lotes)
              .where(eq(schema.lotes.id, loteIdFinal))
              .for('update')
              .limit(1)

            const loteInfo = loteRows[0]?.lote
            if (!loteInfo) {
              throw createHttpError('El lote seleccionado no existe.', 404)
            }
            // R137: Bloquear lotes vencidos salvo salida por MERMAS (8) o DESMEDROS (9)
            const esBajaVencidoPermitida = ['8', '9'].includes(String(det.id_tipo_transaccion))
            if (loteInfo.fecha_vencimiento && String(loteInfo.fecha_vencimiento) < hoy && !esBajaVencidoPermitida) {
              throw createHttpError(
                `El lote ${loteInfo.codigo_lote} está vencido (${loteInfo.fecha_vencimiento}) y en cuarentena; solo puede salir por MERMAS o DESMEDROS (R137).`,
                422
              )
            }
            if (Number(loteInfo.cantidad_disponible) < cantAbsBase) {
              throw createHttpError(`Stock insuficiente en el lote ${loteInfo.codigo_lote}.`, 400)
            }
            await tx
              .update(schema.lotes)
              .set({
                cantidad_disponible: Number(loteInfo.cantidad_disponible) - cantAbsBase,
                documento_salida_id: loteInfo.es_serie ? mov.id : loteInfo.documento_salida_id,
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
        const [stockOp] = await tx
          .insert(schema.stock)
          .values({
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
          .returning({ id: schema.stock.id })

        // R98 / R108: Encolar en Kárdex Tributario Outbox (solo comprobantes formales 01/03/07/09)
        if (empresaId) {
          await kardexTributarioService.encolarEventoTx(tx, {
            empresaId,
            branchId: mov.branch_id,
            almacenId: mov.id_almacen_destino,
            productoId: det.producto_id,
            presentacionId: det.presentacion_id,
            multiplicaPor: mult,
            lotesId: loteIdFinal,
            stockOperativoId: stockOp?.id || null,
            documentoId: mov.id,
            tipoOrigen: 'MOV_ALMACEN',
            fechaDocumento: mov.fecha_movimiento || new Date().toISOString(),
            tipoComprobanteId: mov.tipo_comprobante_id,
            serieDocumento: serieFinal,
            numeroDocumento: correlativoFinal,
            codigoOperacionSunat: mov.tipo_movimiento === 1 ? '02' : '99',
            tipoMov: mov.tipo_movimiento,
            cantidadPresentacion: Math.abs(Number(det.cantidad || 0)),
            cantidadBase: cantAbsBase,
            costoTotalPen: Math.max(0, Number(det.subtotal || det.total || 0)),
            concepto: mov.tipo_movimiento === 1 ? 'INGRESO ALMACÉN' : 'SALIDA ALMACÉN',
            usuarioId: userId
          })
        }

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

      // 9. Centralización de Pagos en Cuentas por Pagar (R49, R55, R64):
      //    - Solo Ingresos SIN id_compra vinculado generan obligación aquí (si tiene id_compra, la CxP ya existe en Compras)
      //    - Egresos nunca registran pagos (R63)
      if (mov.tipo_movimiento === 1 && !mov.id_compra && mov.id_proveedor) {
        await cuentasPorPagarService.crearObligacionTx(tx, {
          branchId: mov.branch_id,
          userId,
          proveedorId: mov.id_proveedor,
          origen: 'MOVIMIENTO_ALMACEN',
          movimientoAlmacenId: mov.id,
          tipoPagoId: String(payload.id_tipo_pago || '12'),
          metodoPagoId: payload.metodo_pago_id || '1',
          origenFondo: payload.origen_fondo || 'BANCO',
          bancoId: payload.banco_id || null,
          numeroOperacion: payload.numero_operacion || null,
          montoTotalInt: totalFinalInt,
          cantCuotas: esCredito ? Number(payload.cant_cuotas || 1) : 1,
          cantDias: esCredito ? Number(payload.cant_dias || 30) : 0,
          fechaEmision: hoy,
          observacion: mov.observacion || `Ingreso almacén ${nroDocFinal || numeroFinal || ''}`.trim(),
          ipOrigen
        })
      }

      // 10. Marcar orden de compra atendida si existe
      if (mov.id_orden_compra) {
        await tx
          .update(schema.compra_orden)
          .set({ estado: 'Atendida', updated_at: new Date().toISOString() })
          .where(eq(schema.compra_orden.id, mov.id_orden_compra))
      }

      // 11. Actualizar cabecera a Procesado con guard condicional anti-race (R125)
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
          idempotency_key: idempotencyKey || mov.idempotency_key || null,
          updated_at: new Date().toISOString()
        })
        .where(and(eq(schema.movimiento_almacen.id, id), eq(schema.movimiento_almacen.estado, 'Sin procesar')))
        .returning()

      if (!procesado) {
        throw createHttpError('El movimiento ya fue procesado o modificado concurrentemente (R125).', 409)
      }

      return procesado
    })
  },

  // R139: Paso A — Despachar transferencia interna (Intra-sucursal 1 paso / Inter-sucursal -> 'En transito')
  async despacharTransferencia({ id, userId, branchId, empresaId, esSuperAdmin, idempotencyKey = null, ipOrigen = null }) {
    const hoy = new Date().toISOString().slice(0, 10)
    return db.transaction(async (tx) => {
      const [mov] = await tx
        .select()
        .from(schema.movimiento_almacen)
        .where(eq(schema.movimiento_almacen.id, id))
        .for('update')

      if (!mov) throw createHttpError('Movimiento de transferencia no encontrado.', 404)
      if (!mov.id_almacen_origen) {
        throw createHttpError('El movimiento no es una transferencia (falta id_almacen_origen).', 400)
      }
      if (mov.id_almacen_origen === mov.id_almacen_destino) {
        throw createHttpError('No se puede transferir de un almacén hacia sí mismo (R124).', 400)
      }
      if (mov.estado !== 'Sin procesar') {
        throw createHttpError(`Solo se pueden despachar transferencias en estado Sin procesar (actual: ${mov.estado}).`, 409)
      }

      const [almOrigen] = await tx.select().from(schema.almacenes).where(eq(schema.almacenes.id, mov.id_almacen_origen)).limit(1)
      const [almDestino] = await tx.select().from(schema.almacenes).where(eq(schema.almacenes.id, mov.id_almacen_destino)).limit(1)
      if (!almOrigen || !almDestino) throw createHttpError('Almacén origen o destino no encontrado.', 404)
      if (!esSuperAdmin && branchId && almOrigen.branch_id !== branchId) {
        throw createHttpError('Solo un usuario de la sucursal origen puede despachar la transferencia (R139).', 403)
      }

      const detalles = await tx
        .select({
          det: schema.movimiento_almacen_detalle,
          multiplica_por: schema.presentaciones.multiplica_por
        })
        .from(schema.movimiento_almacen_detalle)
        .leftJoin(schema.presentaciones, eq(schema.movimiento_almacen_detalle.presentacion_id, schema.presentaciones.id))
        .where(and(eq(schema.movimiento_almacen_detalle.movimiento_almacen_id, id), eq(schema.movimiento_almacen_detalle.activo, true)))

      if (detalles.length === 0) throw createHttpError('La transferencia no tiene ítems.', 400)

      const esIntraSucursal = almOrigen.branch_id === almDestino.branch_id

      for (const row of detalles) {
        const det = row.det
        const mult = Math.max(1, Number(row.multiplica_por || 1))
        const cantAbsBase = Math.abs(Number(det.cantidad || 0)) * mult

        if (det.lote_id) {
          const [lote] = await tx.select().from(schema.lotes).where(eq(schema.lotes.id, det.lote_id)).for('update').limit(1)
          if (!lote) throw createHttpError('Lote de origen no encontrado.', 404)
          if (lote.fecha_vencimiento && String(lote.fecha_vencimiento) < hoy) {
            throw createHttpError(`No se puede transferir el lote vencido ${lote.codigo_lote} (R137).`, 422)
          }
          if (Number(lote.cantidad_disponible) < cantAbsBase) {
            throw createHttpError(`Stock insuficiente en lote ${lote.codigo_lote}.`, 409)
          }
          await tx
            .update(schema.lotes)
            .set({ cantidad_disponible: Number(lote.cantidad_disponible) - cantAbsBase, updated_at: new Date().toISOString() })
            .where(eq(schema.lotes.id, lote.id))
        }

        // Descontar en almacén origen
        const saOrigen = await tx
          .select()
          .from(schema.stock_actual)
          .where(and(eq(schema.stock_actual.almacen_id, mov.id_almacen_origen), eq(schema.stock_actual.producto_id, det.producto_id)))
          .for('update')
        const saldoAntOrigen = saOrigen.reduce((a, r) => a + Number(r.saldo_actual || 0), 0)
        if (saldoAntOrigen < cantAbsBase) {
          throw createHttpError('Stock insuficiente en almacén origen para la transferencia (R139).', 409)
        }
        const saTarget = saOrigen.find(
          (r) => r.presentacion_id === det.presentacion_id && (det.lote_id ? r.lotes_id === det.lote_id : r.lotes_id == null)
        )
        if (saTarget) {
          await tx
            .update(schema.stock_actual)
            .set({ saldo_actual: Number(saTarget.saldo_actual || 0) - cantAbsBase, updated_at: new Date().toISOString() })
            .where(eq(schema.stock_actual.id, saTarget.id))
        }
        await tx.insert(schema.stock).values({
          producto_id: det.producto_id,
          presentacion_id: det.presentacion_id,
          lotes_id: det.lote_id || null,
          cantidad: -cantAbsBase,
          multiplica_por: mult,
          cantidad_base: -cantAbsBase,
          saldo: saldoAntOrigen - cantAbsBase,
          documento_id: mov.id,
          documento: mov.numero || 'TRANSF-SAL',
          tipo_mov: 2,
          concepto: 'SALIDA POR TRANSFERENCIA ENTRE ALMACENES',
          usuario_id: userId,
          branch_id: almOrigen.branch_id,
          almacen_id: mov.id_almacen_origen
        })

        // Si es intra-sucursal, acreditar destino inmediatamente en la misma transacción
        if (esIntraSucursal) {
          const saDest = await tx
            .select()
            .from(schema.stock_actual)
            .where(and(eq(schema.stock_actual.almacen_id, mov.id_almacen_destino), eq(schema.stock_actual.producto_id, det.producto_id)))
            .for('update')
          const saldoAntDest = saDest.reduce((a, r) => a + Number(r.saldo_actual || 0), 0)
          const saDestTarget = saDest.find(
            (r) => r.presentacion_id === det.presentacion_id && (det.lote_id ? r.lotes_id === det.lote_id : r.lotes_id == null)
          )
          if (saDestTarget) {
            await tx
              .update(schema.stock_actual)
              .set({ saldo_actual: Number(saDestTarget.saldo_actual || 0) + cantAbsBase, updated_at: new Date().toISOString() })
              .where(eq(schema.stock_actual.id, saDestTarget.id))
          } else {
            await tx.insert(schema.stock_actual).values({
              branch_id: almDestino.branch_id,
              almacen_id: mov.id_almacen_destino,
              producto_id: det.producto_id,
              presentacion_id: det.presentacion_id,
              lotes_id: det.lote_id || null,
              saldo_actual: cantAbsBase
            })
          }
          await tx.insert(schema.stock).values({
            producto_id: det.producto_id,
            presentacion_id: det.presentacion_id,
            lotes_id: det.lote_id || null,
            cantidad: cantAbsBase,
            multiplica_por: mult,
            cantidad_base: cantAbsBase,
            saldo: saldoAntDest + cantAbsBase,
            documento_id: mov.id,
            documento: mov.numero || 'TRANSF-ING',
            tipo_mov: 1,
            concepto: 'INGRESO POR TRANSFERENCIA INTRA-SUCURSAL',
            usuario_id: userId,
            branch_id: almDestino.branch_id,
            almacen_id: mov.id_almacen_destino
          })
        }
      }

      const nuevoEstado = esIntraSucursal ? 'Procesado' : 'En transito'
      const [actualizado] = await tx
        .update(schema.movimiento_almacen)
        .set({
          estado: nuevoEstado,
          idempotency_key: idempotencyKey || mov.idempotency_key || null,
          updated_at: new Date().toISOString()
        })
        .where(and(eq(schema.movimiento_almacen.id, id), eq(schema.movimiento_almacen.estado, 'Sin procesar')))
        .returning()

      if (!actualizado) throw createHttpError('La transferencia ya fue despachada concurrentemente (R125).', 409)

      // R142/R145/R148: Notificar en sucursal destino sin bloquear ni revertir el despacho
      if (!esIntraSucursal) {
        notificacionesService.emitirSeguro({
          empresaId,
          branchId: almDestino.branch_id,
          categoria: 'TRANSFERENCIA_TRANSITO',
          severidad: 'WARNING',
          tipo: 'warning',
          titulo: `Transferencia en tránsito pendiente de recepción (${actualizado.numero || actualizado.id.slice(0, 8)})`,
          mensaje: `Se despachó mercadería desde ${almOrigen.nombre} hacia ${almDestino.nombre}. Confirme la recepción al recibirla.`,
          entidadTipo: 'movimiento_almacen',
          entidadId: actualizado.id,
          claveDeduplicacion: `TRANSF_TRANSITO:${actualizado.id}`,
          accionUrl: `/movalmacen?id=${actualizado.id}`,
          metadata: {
            movimiento_id: actualizado.id,
            almacen_origen_id: mov.id_almacen_origen,
            almacen_destino_id: mov.id_almacen_destino
          }
        })
      }

      return actualizado
    })
  },

  // R139: Paso B — Recepcionar transferencia 'En transito' en almacén destino
  async recepcionarTransferencia({ id, itemsRecibidos = [], motivoFaltante = null, userId, branchId, esSuperAdmin, ipOrigen = null }) {
    return db.transaction(async (tx) => {
      const [mov] = await tx
        .select()
        .from(schema.movimiento_almacen)
        .where(eq(schema.movimiento_almacen.id, id))
        .for('update')

      if (!mov) throw createHttpError('Transferencia no encontrada.', 404)
      if (mov.estado !== 'En transito') {
        throw createHttpError(`Solo se pueden recepcionar transferencias en estado En transito (actual: ${mov.estado}).`, 409)
      }
      if (!esSuperAdmin && mov.id_usuario === userId) {
        throw createHttpError('La recepción debe ser aprobada por un usuario distinto al que despachó (Maker-Checker, R139).', 403)
      }

      const [almDestino] = await tx.select().from(schema.almacenes).where(eq(schema.almacenes.id, mov.id_almacen_destino)).limit(1)
      if (!almDestino) throw createHttpError('Almacén destino no encontrado.', 404)
      if (!esSuperAdmin && branchId && almDestino.branch_id !== branchId) {
        throw createHttpError('Solo un usuario de la sucursal destino puede recepcionar esta transferencia (R139).', 403)
      }

      const detalles = await tx
        .select({
          det: schema.movimiento_almacen_detalle,
          multiplica_por: schema.presentaciones.multiplica_por
        })
        .from(schema.movimiento_almacen_detalle)
        .leftJoin(schema.presentaciones, eq(schema.movimiento_almacen_detalle.presentacion_id, schema.presentaciones.id))
        .where(and(eq(schema.movimiento_almacen_detalle.movimiento_almacen_id, id), eq(schema.movimiento_almacen_detalle.activo, true)))

      const recibidosMap = new Map((itemsRecibidos || []).map((i) => [i.detalle_id, Number(i.cantidad_recibida)]))

      for (const row of detalles) {
        const det = row.det
        const mult = Math.max(1, Number(row.multiplica_por || 1))
        const cantDespachada = Math.abs(Number(det.cantidad || 0))
        const cantRecibida = recibidosMap.has(det.id) ? recibidosMap.get(det.id) : cantDespachada
        if (!Number.isFinite(cantRecibida) || cantRecibida < 0 || cantRecibida > cantDespachada) {
          throw createHttpError('cantidad_recibida debe estar entre 0 y la cantidad despachada (R139).', 400)
        }

        const cantRecBase = cantRecibida * mult
        const faltanteBase = (cantDespachada - cantRecibida) * mult

        if (faltanteBase > 0 && !motivoFaltante) {
          throw createHttpError('Debe registrar motivo_faltante cuando hay diferencias en recepción de transferencia (R139).', 400)
        }

        if (cantRecBase > 0) {
          const saDest = await tx
            .select()
            .from(schema.stock_actual)
            .where(and(eq(schema.stock_actual.almacen_id, mov.id_almacen_destino), eq(schema.stock_actual.producto_id, det.producto_id)))
            .for('update')
          const saldoAntDest = saDest.reduce((a, r) => a + Number(r.saldo_actual || 0), 0)
          const saTarget = saDest.find((r) => r.presentacion_id === det.presentacion_id && r.lotes_id == null)
          if (saTarget) {
            await tx
              .update(schema.stock_actual)
              .set({ saldo_actual: Number(saTarget.saldo_actual || 0) + cantRecBase, updated_at: new Date().toISOString() })
              .where(eq(schema.stock_actual.id, saTarget.id))
          } else {
            await tx.insert(schema.stock_actual).values({
              branch_id: almDestino.branch_id,
              almacen_id: mov.id_almacen_destino,
              producto_id: det.producto_id,
              presentacion_id: det.presentacion_id,
              lotes_id: null,
              saldo_actual: cantRecBase
            })
          }
          await tx.insert(schema.stock).values({
            producto_id: det.producto_id,
            presentacion_id: det.presentacion_id,
            lotes_id: null,
            cantidad: cantRecBase,
            multiplica_por: mult,
            cantidad_base: cantRecBase,
            saldo: saldoAntDest + cantRecBase,
            documento_id: mov.id,
            documento: mov.numero || 'TRANSF-REC',
            tipo_mov: 1,
            concepto: 'RECEPCIÓN TRANSFERENCIA INTER-SUCURSAL',
            usuario_id: userId,
            branch_id: almDestino.branch_id,
            almacen_id: mov.id_almacen_destino
          })
        }

        if (faltanteBase > 0) {
          await tx.insert(schema.auditoria_movimiento_stock).values({
            tipo_evento: 'FALTANTE_TRANSITO',
            movimiento_almacen_id: mov.id,
            movimiento_detalle_id: det.id,
            almacen_id: mov.id_almacen_destino,
            producto_id: det.producto_id,
            presentacion_id: det.presentacion_id,
            lote_id: det.lote_id || null,
            usuario_id: userId,
            cantidad_anterior: cantDespachada * mult,
            cantidad_modificada: -faltanteBase,
            cantidad_actual: cantRecBase,
            cantidad_grabada: faltanteBase,
            motivo: motivoFaltante,
            ip_origen: ipOrigen
          })
        }
      }

      const [recepcionado] = await tx
        .update(schema.movimiento_almacen)
        .set({
          estado: 'Procesado',
          id_usuario_aprobador: userId,
          updated_at: new Date().toISOString()
        })
        .where(and(eq(schema.movimiento_almacen.id, id), eq(schema.movimiento_almacen.estado, 'En transito')))
        .returning()

      if (!recepcionado) throw createHttpError('La transferencia ya fue recepcionada concurrentemente (R125).', 409)
      // R144: Auto-resolver alertas de transferencia en tránsito
      notificacionesService.autoResolverSeguro({
        entidadTipo: 'movimiento_almacen',
        entidadId: recepcionado.id,
        categoria: 'TRANSFERENCIA_TRANSITO'
      })
      return recepcionado
    })
  },

  // R139: Revertir transferencia 'En transito' devolviendo stock al almacén origen
  async revertirTransito({ id, motivo, userId, branchId, esSuperAdmin }) {
    if (!motivo || !String(motivo).trim()) {
      throw createHttpError('Debe indicar un motivo para revertir la transferencia en tránsito (R139).', 400)
    }
    return db.transaction(async (tx) => {
      const [mov] = await tx
        .select()
        .from(schema.movimiento_almacen)
        .where(eq(schema.movimiento_almacen.id, id))
        .for('update')

      if (!mov) throw createHttpError('Transferencia no encontrada.', 404)
      if (mov.estado !== 'En transito') {
        throw createHttpError(`Solo se pueden revertir transferencias en estado En transito (actual: ${mov.estado}).`, 409)
      }

      const [almOrigen] = await tx.select().from(schema.almacenes).where(eq(schema.almacenes.id, mov.id_almacen_origen)).limit(1)
      if (!almOrigen) throw createHttpError('Almacén origen no encontrado.', 404)
      if (!esSuperAdmin && branchId && almOrigen.branch_id !== branchId) {
        throw createHttpError('No tiene permisos para revertir esta transferencia.', 403)
      }

      const detalles = await tx
        .select({
          det: schema.movimiento_almacen_detalle,
          multiplica_por: schema.presentaciones.multiplica_por
        })
        .from(schema.movimiento_almacen_detalle)
        .leftJoin(schema.presentaciones, eq(schema.movimiento_almacen_detalle.presentacion_id, schema.presentaciones.id))
        .where(and(eq(schema.movimiento_almacen_detalle.movimiento_almacen_id, id), eq(schema.movimiento_almacen_detalle.activo, true)))

      for (const row of detalles) {
        const det = row.det
        const mult = Math.max(1, Number(row.multiplica_por || 1))
        const cantAbsBase = Math.abs(Number(det.cantidad || 0)) * mult

        if (det.lote_id) {
          const [lote] = await tx.select().from(schema.lotes).where(eq(schema.lotes.id, det.lote_id)).for('update').limit(1)
          if (lote) {
            await tx
              .update(schema.lotes)
              .set({ cantidad_disponible: Number(lote.cantidad_disponible || 0) + cantAbsBase, updated_at: new Date().toISOString() })
              .where(eq(schema.lotes.id, lote.id))
          }
        }

        const saOrigen = await tx
          .select()
          .from(schema.stock_actual)
          .where(and(eq(schema.stock_actual.almacen_id, mov.id_almacen_origen), eq(schema.stock_actual.producto_id, det.producto_id)))
          .for('update')
        const saldoAntOrigen = saOrigen.reduce((a, r) => a + Number(r.saldo_actual || 0), 0)
        const saTarget = saOrigen.find(
          (r) => r.presentacion_id === det.presentacion_id && (det.lote_id ? r.lotes_id === det.lote_id : r.lotes_id == null)
        )
        if (saTarget) {
          await tx
            .update(schema.stock_actual)
            .set({ saldo_actual: Number(saTarget.saldo_actual || 0) + cantAbsBase, updated_at: new Date().toISOString() })
            .where(eq(schema.stock_actual.id, saTarget.id))
        }
        await tx.insert(schema.stock).values({
          producto_id: det.producto_id,
          presentacion_id: det.presentacion_id,
          lotes_id: det.lote_id || null,
          cantidad: cantAbsBase,
          multiplica_por: mult,
          cantidad_base: cantAbsBase,
          saldo: saldoAntOrigen + cantAbsBase,
          documento_id: mov.id,
          documento: mov.numero || 'TRANSF-REV',
          tipo_mov: 1,
          concepto: `REVERSIÓN DE TRÁNSITO: ${motivo}`,
          usuario_id: userId,
          branch_id: almOrigen.branch_id,
          almacen_id: mov.id_almacen_origen
        })
      }

      const [anulado] = await tx
        .update(schema.movimiento_almacen)
        .set({
          estado: 'Anulado',
          observacion: `${mov.observacion ? `${mov.observacion} | ` : ''}REVERTIDO: ${motivo}`,
          updated_at: new Date().toISOString()
        })
        .where(and(eq(schema.movimiento_almacen.id, id), eq(schema.movimiento_almacen.estado, 'En transito')))
        .returning()

      if (!anulado) throw createHttpError('La transferencia cambió de estado concurrentemente (R125).', 409)
      // R144: Auto-resolver alertas de transferencia en tránsito al revertir
      notificacionesService.autoResolverSeguro({
        entidadTipo: 'movimiento_almacen',
        entidadId: anulado.id,
        categoria: 'TRANSFERENCIA_TRANSITO'
      })
      return anulado
    })
  },

  async getAuditoria({ id, branchId, esSuperAdmin }) {
    const mov = await repo.getById(id)
    if (!mov) throw createHttpError('Movimiento no encontrado.', 404)
    const tieneAcceso =
      esSuperAdmin ||
      !branchId ||
      mov.branch_id === branchId ||
      mov.almacen_destino_branch_id === branchId ||
      mov.almacen_origen_branch_id === branchId
    if (!tieneAcceso) {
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
