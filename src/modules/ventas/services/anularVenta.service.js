'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const kardexTributarioService = require('../../kardexTributario/services/kardexTributario.service')
const cuentasPorCobrarService = require('../../cuentasPorCobrar/services/cuentasPorCobrar.service')
const stockRepository = require('../../stock/repositories/stock.repository')
const { eq, and, sql, desc } = require('drizzle-orm')
const ventasRepository = require('../repositories/ventas.repository')
const { getFactores, normalizeVolumenInt } = require('../../../utils/factores')

function createHttpError(message, statusCode = 400) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

/**
 * Caso de Uso Especializado: Anulación y Reversión Integral de Ventas (R165, R166, R175)
 */
const anularVentaService = {
  async anularVenta(id, { motivo, usuarioId, branchId = null, esSuperAdmin = false, ipOrigen = null, permitirAnularAceptadoSunat = false }) {
    const motivoNorm = String(motivo || '').trim()
    if (motivoNorm.length < 5) {
      throw createHttpError('El motivo de anulación es obligatorio (mínimo 5 caracteres, R165).', 400)
    }

    const venta = await ventasRepository.getRawVentaById(id)
    if (!venta) {
      throw createHttpError('Venta no encontrada', 404)
    }

    if (!esSuperAdmin && branchId && venta.branch_id && venta.branch_id !== branchId) {
      throw createHttpError('No tiene permisos para anular comprobantes de otra sucursal (R01/R165).', 403)
    }

    const estActual = String(venta.estado || '').toUpperCase()
    if (estActual === 'ANULADO' || estActual === 'ANULADA') {
      throw createHttpError('El comprobante ya se encuentra anulado', 400)
    }

    const esVale = String(venta.tipo_comprobante_id || '').toUpperCase() === 'VL'
    const estSunatActual = String(venta.estado_sunat || '').toUpperCase()
    if (!esVale && !permitirAnularAceptadoSunat) {
      if (venta.facturado === true || ['ACEPTADO', 'OBSERVADO'].includes(estSunatActual)) {
        throw createHttpError(
          'El comprobante ya fue aceptado por SUNAT. Debe emitir una Nota de Crédito (07) o Comunicación de Baja (R165).',
          409
        )
      }
      if (['EN_PROCESO', 'ANULACION_PENDIENTE'].includes(estSunatActual)) {
        throw createHttpError(
          'El comprobante tiene un envío o baja en proceso con SUNAT/OSE. Espere la respuesta antes de anular.',
          409
        )
      }
      if (estSunatActual === 'ANULADO' || Boolean(venta.baja_ticket)) {
        throw createHttpError(
          'El comprobante ya cuenta con una baja registrada ante SUNAT.',
          409
        )
      }
    }

    const numeroComprobante = `${venta.serie || 'S/N'}-${String(venta.correlativo || 0).padStart(8, '0')}`
    const userIdOperador = usuarioId || venta.usuario_id
    const { factorVolumen } = await getFactores()

    return db.transaction(async (tx) => {
      // 1. Update condicional atómico (R125 anti-race condition)
      const updateSet = {
        estado: 'ANULADO',
        estado_pago: 'ANULADO',
        observacion_venta: `ANULADO: ${motivoNorm}`,
        updated_at: sql`NOW()`
      }
      if (!esVale && !permitirAnularAceptadoSunat) {
        updateSet.estado_sunat = 'NO_APLICA'
        if (!venta.observacion_sunat) {
          updateSet.observacion_sunat = 'Anulado internamente antes de aceptación SUNAT'
        }
      }

      const updateQuery = tx
        .update(schema.ventas)
        .set(updateSet)
        .where(and(eq(schema.ventas.id, id), eq(schema.ventas.estado, 'EMITIDO')))

      const updatedRows = typeof updateQuery.returning === 'function'
        ? await updateQuery.returning({ id: schema.ventas.id })
        : [{ id }]

      if (!updatedRows || updatedRows.length === 0) {
        throw createHttpError('La venta ya fue procesada o anulada por otra operación concurrente (R125).', 409)
      }

      // 2. Si fue venta al crédito, validar y anular en cascada su Cuenta por Cobrar (R172)
      if (String(venta.tipo_pago_id || '') === '2') {
        await cuentasPorCobrarService.anularPorVentaTx(tx, {
          ventaId: id,
          motivo: motivoNorm,
          userId: userIdOperador,
          ipOrigen
        })
      }

      // Marcar pagos registrados como ANULADO usando la columna observacion (R165)
      await tx
        .update(schema.ventas_pagos)
        .set({
          estado: 'ANULADO',
          observacion: `ANULADO: ${motivoNorm}`,
          updated_at: sql`NOW()`
        })
        .where(eq(schema.ventas_pagos.venta_id, id))

      // 3. Obtener almacén de la sucursal de la venta
      const [almacen] = await tx
        .select({ id: schema.almacenes.id })
        .from(schema.almacenes)
        .where(eq(schema.almacenes.branch_id, venta.branch_id))
        .orderBy(desc(schema.almacenes.es_principal))
        .limit(1)

      let empresaIdKardex = null
      if (!esVale && almacen) {
        const [sucAnul] = await tx
          .select({ empresa_id: schema.sucursales.empresa_id })
          .from(schema.sucursales)
          .where(eq(schema.sucursales.id, venta.branch_id))
          .limit(1)
        empresaIdKardex = sucAnul?.empresa_id || null
      }

      // 4. Revertir stock de los ítems vendidos (tipo_mov: 1 = Entrada por anulación)
      if (almacen) {
        const detallesRaw = await tx
          .select()
          .from(schema.detalle_ventas)
          .where(eq(schema.detalle_ventas.venta_id, id))

        const detalles = [...detallesRaw].sort((a, b) =>
          String(a.producto_id || '').localeCompare(String(b.producto_id || ''))
        )

        const restituirStockTx = async ({
          productoId,
          presentacionId,
          loteId = null,
          cantidadInt,
          multiplicaPor,
          cantidadBaseInt,
          concepto
        }) => {
          if (typeof tx.execute === 'function') {
            await stockRepository.acquireProductStockLock(tx, almacen.id, productoId)
          }

          const stockRows = await tx
            .select()
            .from(schema.stock_actual)
            .where(
              and(
                eq(schema.stock_actual.branch_id, venta.branch_id),
                eq(schema.stock_actual.almacen_id, almacen.id),
                eq(schema.stock_actual.producto_id, productoId)
              )
            )
            .for('update')

          const saldoBaseAnteriorInt = stockRows.reduce(
            (acc, r) => acc + normalizeVolumenInt(r.saldo_actual, factorVolumen),
            0
          )
          const stockExistente = stockRows.find(
            (r) =>
              r.presentacion_id === presentacionId &&
              (loteId ? r.lotes_id === loteId : !r.lotes_id)
          ) || (loteId ? null : stockRows.find((r) => r.presentacion_id === presentacionId))

          const nuevoSaldoBaseTotalInt = saldoBaseAnteriorInt + cantidadBaseInt

          if (stockExistente) {
            const saldoFilaActualInt = normalizeVolumenInt(stockExistente.saldo_actual, factorVolumen)
            await tx
              .update(schema.stock_actual)
              .set({
                saldo_actual: saldoFilaActualInt + cantidadBaseInt,
                updated_at: sql`NOW()`
              })
              .where(eq(schema.stock_actual.id, stockExistente.id))
          } else {
            await tx.insert(schema.stock_actual).values({
              branch_id: venta.branch_id,
              almacen_id: almacen.id,
              producto_id: productoId,
              presentacion_id: presentacionId,
              lotes_id: loteId || null,
              saldo_actual: cantidadBaseInt,
              updated_at: sql`NOW()`
            })
          }

          const stockInsert = tx
            .insert(schema.stock)
            .values({
              producto_id: productoId,
              presentacion_id: presentacionId,
              lotes_id: loteId || null,
              cantidad: cantidadInt,
              multiplica_por: multiplicaPor,
              cantidad_base: cantidadBaseInt,
              saldo: nuevoSaldoBaseTotalInt,
              documento_id: venta.id,
              documento: numeroComprobante,
              tipo_mov: 1,
              concepto,
              usuario_id: userIdOperador,
              branch_id: venta.branch_id,
              almacen_id: almacen.id
            })

          const [stockOp] = typeof stockInsert.returning === 'function'
            ? await stockInsert.returning({ id: schema.stock.id })
            : [null]

          if (!esVale && empresaIdKardex) {
            await kardexTributarioService.encolarEventoTx(tx, {
              empresaId: empresaIdKardex,
              branchId: venta.branch_id,
              almacenId: almacen.id,
              productoId,
              presentacionId,
              loteId: loteId || null,
              multiplicaPor,
              stockOperativoId: stockOp?.id || null,
              documentoId: venta.id,
              tipoOrigen: 'ANULACION_VENTA',
              fechaDocumento: null,
              tipoComprobanteId: venta.tipo_comprobante_id,
              serieDocumento: venta.serie,
              numeroDocumento: String(venta.correlativo || ''),
              codigoOperacionSunat: '05',
              tipoMov: 1,
              cantidadPresentacion: cantidadInt,
              cantidadBase: cantidadBaseInt,
              concepto: `ANULACIÓN VENTA - ${numeroComprobante}`,
              usuarioId: userIdOperador
            })
          }
        }

        for (const det of detalles) {
          if (!det.producto_id || !det.presentacion_id) continue

          const componentesRaw = await tx
            .select()
            .from(schema.combo_detalle_ventas)
            .where(eq(schema.combo_detalle_ventas.detalle_venta_id, det.id))

          if (componentesRaw.length > 0) {
            const componentes = [...componentesRaw].sort((a, b) =>
              String(a.producto_componente_id || '').localeCompare(String(b.producto_componente_id || ''))
            )
            for (const comp of componentes) {
              if (!comp.producto_componente_id || !comp.presentacion_componente_id) continue
              const cantBaseCompInt = normalizeVolumenInt(comp.cantidad_base, factorVolumen)
              const multiplicaComp = Math.max(1, Number(comp.multiplica_por_snapshot || 1))
              const cantCompInt = Math.round(cantBaseCompInt / multiplicaComp)

              await restituirStockTx({
                productoId: comp.producto_componente_id,
                presentacionId: comp.presentacion_componente_id,
                loteId: comp.lote_id || null,
                cantidadInt: cantCompInt,
                multiplicaPor: multiplicaComp,
                cantidadBaseInt: cantBaseCompInt,
                concepto: `ANULACIÓN VENTA COMBO - ${numeroComprobante} (${motivoNorm})`
              })
            }
          } else {
            const [pres] = await tx
              .select({ multiplica_por: schema.presentaciones.multiplica_por })
              .from(schema.presentaciones)
              .where(eq(schema.presentaciones.id, det.presentacion_id))
              .limit(1)

            const multiplicaPor = Math.max(1, Number(pres?.multiplica_por || 1))
            const cantInt = normalizeVolumenInt(det.cantidad, factorVolumen)
            const cantidadBaseInt = cantInt * multiplicaPor

            await restituirStockTx({
              productoId: det.producto_id,
              presentacionId: det.presentacion_id,
              loteId: det.lote_id || null,
              cantidadInt: cantInt,
              multiplicaPor,
              cantidadBaseInt,
              concepto: `ANULACIÓN VENTA - ${numeroComprobante} (${motivoNorm})`
            })
          }
        }
      }

      return venta
    })
  }
}

module.exports = anularVentaService
