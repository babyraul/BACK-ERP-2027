'use strict'

const crypto = require('crypto')
const { eq, and, sql } = require('drizzle-orm')
const { db } = require('../../../db')
const schema = require('../../../db/schema')
const repo = require('../repositories/cuentasPorPagar.repository')
const { getFactores, toPrecioInt, toPrecioVisual } = require('../../../utils/factores')
const {
  calcularEstadoCuenta,
  sumarMontosPagados,
  construirCronogramaCuotas,
  calcularSplitAbonoParcial,
  normalizarMetodoPagoCajaChica
} = require('../../../utils/Operaciones')
const cajaChicaRepo = require('../../cajaChica/repositories/cajaChica.repository')

function createHttpError(message, statusCode = 400) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

const cuentasPorPagarService = {
  calcularEstadoCuenta,
  construirCronogramaCuotas,
  calcularSplitAbonoParcial,

  /**
   * R64 / R76 / R86: Crea una obligación centralizada en `cuentas_por_pagar` + `cuentas_por_pagar_detalle` + auditoría.
   * Llamado desde `procesamiento.service.js` (MOVIMIENTO_ALMACEN sin compra) o futuro módulo Compras (COMPRA).
   */
  async crearObligacionTx(tx, {
    branchId,
    userId,
    proveedorId,
    origen = 'MOVIMIENTO_ALMACEN',
    compraId = null,
    movimientoAlmacenId = null,
    tipoPagoId = '12',
    metodoPagoId = '1',
    origenFondo = 'BANCO',
    cajaChicaId: _cajaChicaId = null,
    bancoId = null,
    cajaMovimientoId = null,
    numeroOperacion = null,
    moneda = 'PEN',
    tipoCambio = 1,
    montoTotalInt,
    cantCuotas = 1,
    cantDias = 0,
    fechaEmision,
    observacion = null,
    ipOrigen = null
  }) {
    // R64: Exclusividad estricta de origen
    const tieneCompra = Boolean(compraId)
    const tieneMov = Boolean(movimientoAlmacenId)
    if (tieneCompra === tieneMov) {
      throw createHttpError('Debe especificar exactamente uno de compra_id o movimiento_almacen_id (R64).', 400)
    }

    const esCredito = String(tipoPagoId) === '6'
    const hoy = fechaEmision || new Date().toISOString().slice(0, 10)
    const cronograma = construirCronogramaCuotas({
      montoTotalInt,
      tipoPagoId,
      cantCuotas,
      cantDias,
      fechaEmision: hoy
    })

    const montoPagadoInicial = esCredito ? 0 : montoTotalInt
    const calc = calcularEstadoCuenta(montoTotalInt, montoPagadoInicial)
    const fechaVenc = cronograma[cronograma.length - 1]?.fecha_programada || hoy

    const [cabecera] = await tx
      .insert(schema.cuentas_por_pagar)
      .values({
        branch_id: branchId,
        id_usuario: userId,
        id_proveedor: proveedorId,
        origen,
        compra_id: compraId,
        movimiento_almacen_id: movimientoAlmacenId,
        tipo_pago_id: String(tipoPagoId),
        id_moneda: moneda,
        tipo_cambio: Number(tipoCambio || 1),
        monto_total: calc.monto_total,
        monto_pagado: calc.monto_pagado,
        saldo_pendiente: calc.saldo_pendiente,
        cant_cuotas: cronograma.length,
        fecha_emision: hoy,
        fecha_vencimiento: fechaVenc,
        estado: calc.estado,
        observacion
      })
      .returning()

    const nowIso = new Date().toISOString()
    const detallesValues = cronograma.map((c) => ({
      branch_id: branchId,
      cuenta_por_pagar_id: cabecera.id,
      id_usuario: userId,
      numero_cuota: c.numero_cuota,
      subcuota: 0,
      metodo_pago_id: esCredito ? null : String(metodoPagoId || '1'),
      origen_fondo: esCredito ? 'BANCO' : String(origenFondo || 'BANCO').toUpperCase(),
      banco_id: esCredito ? null : bancoId,
      caja_movimiento_id: esCredito ? null : cajaMovimientoId,
      numero_operacion: esCredito ? null : numeroOperacion,
      monto: c.monto,
      monto_pagado: esCredito ? 0 : c.monto,
      fecha_programada: c.fecha_programada,
      fecha_pago: esCredito ? null : nowIso,
      estado: c.estado
    }))

    await tx.insert(schema.cuentas_por_pagar_detalle).values(detallesValues)

    await repo.insertarAuditoriaTx(tx, {
      branch_id: branchId,
      cuenta_por_pagar_id: cabecera.id,
      usuario_id: userId,
      accion: esCredito ? 'CREACION_OBLIGACION' : 'PAGO_CONTADO',
      saldo_anterior: 0,
      monto_afectado: calc.monto_total,
      saldo_nuevo: calc.saldo_pendiente,
      estado_anterior: null,
      estado_nuevo: calc.estado,
      origen_fondo: esCredito ? null : String(origenFondo || 'BANCO').toUpperCase(),
      banco_id: bancoId,
      numero_operacion: numeroOperacion,
      motivo: observacion || `Obligación generada desde ${origen}`,
      ip_origen: ipOrigen
    })

    return cabecera
  },

  /**
   * R85: Valida y aplica impacto de tesorería según `origen_fondo` dentro de `db.transaction`.
   */
  async _aplicarTesoreriaTx(tx, {
    origenFondo,
    montoInt,
    branchId,
    userId,
    permisos = [],
    esSuperAdmin = false,
    bancoId = null,
    nuevoBanco = null,
    numeroOperacion = null,
    observacion = null,
    concepto = 'PAGO CUENTA POR PAGAR',
    grupoPagoId = null,
    cajaChicaId = null,
    comprobanteId = null,
    proveedorId = null,
    tipoComprobanteId = null,
    serie = null,
    correlativo = null,
    fechaComprobante = null,
    moneda = null,
    metodoPagoId = '1',
    ipOrigen = null
  }) {
    const origen = String(origenFondo || '').toUpperCase()
    if (!['BANCO', 'CAJA_TURNO', 'CAJA_CHICA', 'OTRO'].includes(origen)) {
      throw createHttpError('origen_fondo debe ser BANCO, CAJA_TURNO, CAJA_CHICA u OTRO (R85).', 400)
    }

    if (origen === 'BANCO') {
      let resolvedBancoId = bancoId
      if (!resolvedBancoId && nuevoBanco && nuevoBanco.banco && nuevoBanco.numero_cuenta) {
        const createdBanco = await repo.crearBancoTx(tx, {
          branchId,
          banco: nuevoBanco.banco,
          numeroCuenta: nuevoBanco.numero_cuenta,
          cci: nuevoBanco.cci,
          tipoMoneda: nuevoBanco.tipo_moneda || 'PEN'
        })
        resolvedBancoId = createdBanco.id
      }
      if (!resolvedBancoId) {
        throw createHttpError('Para pagos vía BANCO debe seleccionar banco_id o enviar nuevo_banco (R85).', 400)
      }
      const numOpNorm = String(numeroOperacion || '').trim()
      if (!numOpNorm) {
        throw createHttpError('Para pagos vía BANCO el numero_operacion es obligatorio (R83/R85).', 400)
      }
      // R85.3: Anti-duplicidad de voucher (permitiendo compartir voucher dentro del mismo grupo_pago_id)
      const [dup] = await tx
        .select({
          id: schema.cuentas_por_pagar_detalle.id,
          grupo_pago_id: schema.cuentas_por_pagar_detalle.grupo_pago_id
        })
        .from(schema.cuentas_por_pagar_detalle)
        .where(and(
          eq(schema.cuentas_por_pagar_detalle.branch_id, branchId),
          eq(schema.cuentas_por_pagar_detalle.banco_id, resolvedBancoId),
          eq(schema.cuentas_por_pagar_detalle.numero_operacion, numOpNorm),
          eq(schema.cuentas_por_pagar_detalle.estado, 'PAGADO')
        ))
        .limit(1)
      if (dup && (!grupoPagoId || dup.grupo_pago_id !== grupoPagoId)) {
        throw createHttpError(`El número de operación ${numOpNorm} ya fue registrado para este banco (R85).`, 409)
      }
      return { origen_fondo: 'BANCO', banco_id: resolvedBancoId, caja_movimiento_id: null }
    }

    if (origen === 'CAJA_TURNO') {
      const puedeCajaTurno = esSuperAdmin || (Array.isArray(permisos) && permisos.includes('cuepagar.pagar_desde_caja_turno'))
      if (!puedeCajaTurno) {
        throw createHttpError('No cuenta con el permiso cuepagar.pagar_desde_caja_turno para pagar desde Caja POS (R85).', 403)
      }
      const [turno] = await tx
        .select()
        .from(schema.caja_turnos)
        .where(and(eq(schema.caja_turnos.branch_id, branchId), eq(schema.caja_turnos.estado, 'ABIERTA')))
        .for('update')
        .limit(1)
      if (!turno) {
        throw createHttpError('No existe un turno de caja ABIERTA en la sucursal para pagar desde CAJA_TURNO (R85).', 400)
      }

      // R85.2 / R35: Validar efectivo disponible en gaveta antes de egresar
      const [resumen] = await tx
        .select({ monto_apertura: schema.caja_turnos_resumen.monto_apertura })
        .from(schema.caja_turnos_resumen)
        .where(eq(schema.caja_turnos_resumen.caja_turno_id, turno.id))
        .limit(1)
      const [ventasEf] = await tx
        .select({ total: sql`COALESCE(SUM(${schema.ventas_pagos.monto}), 0)::bigint` })
        .from(schema.ventas_pagos)
        .innerJoin(schema.ventas, eq(schema.ventas_pagos.venta_id, schema.ventas.id))
        .where(and(
          eq(schema.ventas.caja_turno_id, turno.id),
          sql`${schema.ventas.estado} <> 'ANULADO'`,
          sql`${schema.ventas_pagos.estado} <> 'ANULADO'`,
          sql`CAST(${schema.ventas_pagos.metodo_pago_id} AS text) IN ('1', '01')`
        ))
      const [movsNet] = await tx
        .select({
          neto: sql`COALESCE(SUM(CASE WHEN ${schema.caja_movimientos.tipo_movimiento} = 'INGRESO' THEN ${schema.caja_movimientos.monto_total} WHEN ${schema.caja_movimientos.tipo_movimiento} = 'EGRESO' THEN -${schema.caja_movimientos.monto_total} ELSE 0 END), 0)::bigint`
        })
        .from(schema.caja_movimientos)
        .where(eq(schema.caja_movimientos.caja_turno_id, turno.id))

      const efectivoDisponibleInt =
        Number(resumen?.monto_apertura || 0) +
        Number(ventasEf?.total || 0) +
        Number(movsNet?.neto || 0)
      if (efectivoDisponibleInt < montoInt) {
        throw createHttpError('Saldo insuficiente en gaveta de Caja POS para cubrir este pago (R85).', 409)
      }

      const [movCaja] = await tx
        .insert(schema.caja_movimientos)
        .values({
          branch_id: branchId,
          caja_turno_id: turno.id,
          usuario_id: userId,
          tipo_movimiento: 'EGRESO',
          concepto,
          monto_total: montoInt,
          observacion: observacion || null
        })
        .returning({ id: schema.caja_movimientos.id })
      return { origen_fondo: 'CAJA_TURNO', banco_id: null, caja_movimiento_id: movCaja.id }
    }

    if (origen === 'CAJA_CHICA') {
      const sesionConditions = [
        eq(schema.caja_chica_sesiones.branch_id, branchId),
        eq(schema.caja_chica_sesiones.estado, 'ABIERTA')
      ]
      if (cajaChicaId) {
        sesionConditions.push(eq(schema.caja_chica_sesiones.caja_chica_id, cajaChicaId))
      }
      const sesionesAbiertas = await tx
        .select({
          sesion_id: schema.caja_chica_sesiones.id,
          caja_chica_id: schema.caja_chica_sesiones.caja_chica_id,
          monto_gastado: schema.caja_chica_sesiones.monto_gastado
        })
        .from(schema.caja_chica_sesiones)
        .where(and(...sesionConditions))
        .for('update')
        .limit(2)

      if (sesionesAbiertas.length === 0) {
        throw createHttpError(
          cajaChicaId
            ? 'La caja chica seleccionada no tiene una sesión ABIERTA en la sucursal (R85/R191).'
            : 'No existe una sesión ABIERTA de Caja Chica en la sucursal (R85).',
          400
        )
      }
      if (!cajaChicaId && sesionesAbiertas.length > 1) {
        throw createHttpError(
          'Existe más de una sesión ABIERTA de Caja Chica en la sucursal. Debe especificar caja_chica_id (R191).',
          400
        )
      }
      const sesion = sesionesAbiertas[0]
      const [cajaChica] = await tx
        .select()
        .from(schema.caja_chica)
        .where(eq(schema.caja_chica.id, sesion.caja_chica_id))
        .for('update')
        .limit(1)
      if (!cajaChica || Number(cajaChica.monto_actual || 0) < montoInt) {
        throw createHttpError('Saldo insuficiente en Caja Chica para cubrir este pago (R85).', 409)
      }
      if (moneda && cajaChica.moneda_id && String(moneda).toUpperCase() !== String(cajaChica.moneda_id).toUpperCase()) {
        throw createHttpError(
          `La moneda de la cuenta por pagar (${moneda}) no coincide con la moneda de la Caja Chica (${cajaChica.moneda_id}) (R201).`,
          400
        )
      }
      const esAdminCC = esSuperAdmin || (Array.isArray(permisos) && permisos.includes('caja_chica.administrar'))
      if (Number(cajaChica.monto_maximo_gasto || 0) > 0 && montoInt > Number(cajaChica.monto_maximo_gasto) && !esAdminCC) {
        throw createHttpError('El pago excede el tope máximo por gasto de la Caja Chica seleccionada (R201).', 400)
      }

      const metodoPagoCanon = normalizarMetodoPagoCajaChica(metodoPagoId || '1')
      await cajaChicaRepo.obtenerSaldosCajaForUpdateTx(tx, cajaChica.id, cajaChica.monto_actual)
      const ajSaldo = await cajaChicaRepo.ajustarSaldoMetodoTx(tx, {
        cajaChicaId: cajaChica.id,
        metodoPagoId: metodoPagoCanon,
        deltaInt: -montoInt
      })
      if (!ajSaldo.ok) {
        throw createHttpError('Sub-saldo insuficiente en el método de pago de Caja Chica para cubrir este pago (R85/R190).', 409)
      }

      const saldoAnterior = Number(cajaChica.monto_actual || 0)
      const saldoNuevo = saldoAnterior - montoInt
      const nowIsoCC = new Date().toISOString()

      await tx
        .update(schema.caja_chica)
        .set({ monto_actual: saldoNuevo, updated_at: nowIsoCC })
        .where(eq(schema.caja_chica.id, cajaChica.id))

      await tx
        .update(schema.caja_chica_sesiones)
        .set({ monto_gastado: Number(sesion.monto_gastado || 0) + montoInt, updated_at: nowIsoCC })
        .where(eq(schema.caja_chica_sesiones.id, sesion.sesion_id))

      const [movCC] = await tx
        .insert(schema.caja_chica_movimientos)
        .values({
          branch_id: branchId,
          caja_chica_sesion_id: sesion.sesion_id,
          usuario_id: userId,
          tipo_movimiento: 'EGRESO',
          metodo_pago_id: metodoPagoCanon,
          comprobante_id: comprobanteId || null,
          tipo_comprobante_id: tipoComprobanteId || null,
          serie: serie ? String(serie).trim().toUpperCase() : null,
          correlativo: correlativo ? String(correlativo).trim() : null,
          proveedor_id: proveedorId || null,
          fecha_comprobante: fechaComprobante ? String(fechaComprobante).slice(0, 10) : null,
          concepto,
          total: montoInt,
          observacion: observacion || null,
          estado: 'APROBADO'
        })
        .returning({ id: schema.caja_chica_movimientos.id })

      await tx.insert(schema.auditoria_caja_chica).values({
        branch_id: branchId,
        caja_chica_id: cajaChica.id,
        caja_chica_sesion_id: sesion.sesion_id,
        movimiento_id: movCC.id,
        usuario_id: userId,
        accion: 'EGRESO',
        saldo_anterior: saldoAnterior,
        monto_afectado: montoInt,
        saldo_nuevo: saldoNuevo,
        estado_anterior: 'ABIERTA',
        estado_nuevo: 'ABIERTA',
        motivo: concepto,
        metadata: {
          origen: 'CUENTAS_POR_PAGAR',
          comprobante_id: comprobanteId || null,
          proveedor_id: proveedorId || null
        },
        ip_origen: ipOrigen || null
      })

      return { origen_fondo: 'CAJA_CHICA', banco_id: null, caja_movimiento_id: movCC.id }
    }

    // OTRO
    if (!observacion || !String(observacion).trim()) {
      throw createHttpError('Para origen_fondo = OTRO debe ingresar una observación/sustento obligatorio (R85).', 400)
    }
    return { origen_fondo: 'OTRO', banco_id: null, caja_movimiento_id: null }
  },

  /**
   * R76 / R77 / R83 / R85 / R86: Núcleo transaccional para registrar pago o abono parcial sobre una cuota.
   */
  async _registrarPagoCuotaTx(tx, {
    cuentaId,
    detalleId,
    monto,
    metodoPagoId,
    origenFondo = 'BANCO',
    cajaChicaId = null,
    bancoId = null,
    nuevoBanco = null,
    numeroOperacion = null,
    nuevaFechaProgramada = null,
    observacion = null,
    grupoPagoId = null,
    idempotencyKey = null,
    userId,
    branchId,
    permisos = [],
    esSuperAdmin = false,
    ipOrigen = null,
    factorPrecio
  }) {
    const abonoInt = toPrecioInt(Number(monto || 0), factorPrecio)

    const cuenta = await repo.obtenerCuentaForUpdateTx(tx, cuentaId)
    if (!cuenta) throw createHttpError('Cuenta por pagar no encontrada.', 404)
    if (!esSuperAdmin && branchId && cuenta.branch_id !== branchId) {
      throw createHttpError('Sin acceso a esta cuenta por pagar.', 403)
    }
    if (['PAGADO', 'ANULADO'].includes(cuenta.estado)) {
      throw createHttpError(`No se pueden registrar pagos en una cuenta en estado ${cuenta.estado} (R77/R82).`, 409)
    }

    const detalle = await repo.obtenerDetalleForUpdateTx(tx, detalleId)
    if (!detalle || detalle.cuenta_por_pagar_id !== cuentaId) {
      throw createHttpError('Cuota no encontrada en esta cuenta por pagar.', 404)
    }
    if (detalle.estado !== 'PENDIENTE') {
      throw createHttpError(`La cuota ya se encuentra en estado ${detalle.estado}.`, 409)
    }

    const split = calcularSplitAbonoParcial({
      montoCuotaInt: detalle.monto,
      abonoInt,
      nuevaFechaProgramada,
      fechaOriginal: detalle.fecha_programada
    })

    let docMeta = { tipoComprobanteId: null, serie: null, correlativo: null, fechaComprobante: cuenta.fecha_emision || null }
    if (cuenta.compra_id) {
      const [comp] = await tx
        .select({
          tipo_comprobante_id: schema.compra.tipo_comprobante_id,
          serie: schema.compra.serie,
          correlativo: schema.compra.correlativo,
          fecha_emision: schema.compra.fecha_emision
        })
        .from(schema.compra)
        .where(eq(schema.compra.id, cuenta.compra_id))
        .limit(1)
      if (comp) {
        docMeta = {
          tipoComprobanteId: comp.tipo_comprobante_id,
          serie: comp.serie,
          correlativo: comp.correlativo,
          fechaComprobante: comp.fecha_emision || docMeta.fechaComprobante
        }
      }
    }

    const tesoreria = await this._aplicarTesoreriaTx(tx, {
      origenFondo,
      montoInt: abonoInt,
      branchId: cuenta.branch_id,
      userId,
      permisos,
      esSuperAdmin,
      cajaChicaId,
      bancoId,
      nuevoBanco,
      numeroOperacion,
      observacion,
      concepto: `PAGO CxP CUOTA #${detalle.numero_cuota}`,
      grupoPagoId,
      comprobanteId: detalle.id,
      proveedorId: cuenta.id_proveedor,
      tipoComprobanteId: docMeta.tipoComprobanteId,
      serie: docMeta.serie,
      correlativo: docMeta.correlativo,
      fechaComprobante: docMeta.fechaComprobante,
      moneda: cuenta.moneda,
      ipOrigen
    })

    const nowIso = new Date().toISOString()

    // 1. Cerrar la fila abonada como PAGADO por el monto exacto abonado (R83)
    await tx
      .update(schema.cuentas_por_pagar_detalle)
      .set({
        monto: split.montoCerrado,
        monto_pagado: split.montoCerrado,
        metodo_pago_id: String(metodoPagoId),
        origen_fondo: tesoreria.origen_fondo,
        banco_id: tesoreria.banco_id,
        caja_movimiento_id: tesoreria.caja_movimiento_id,
        numero_operacion: numeroOperacion || null,
        grupo_pago_id: grupoPagoId || null,
        idempotency_key: idempotencyKey || null,
        observacion: observacion || detalle.observacion,
        fecha_pago: nowIso,
        estado: 'PAGADO',
        updated_at: nowIso
      })
      .where(eq(schema.cuentas_por_pagar_detalle.id, detalle.id))

    // 2. Si es abono parcial, crear fila remanente con nueva fecha recalculada (R83)
    let filaRemanente = null
    if (split.esParcial) {
      const [rem] = await tx
        .insert(schema.cuentas_por_pagar_detalle)
        .values({
          branch_id: cuenta.branch_id,
          cuenta_por_pagar_id: cuenta.id,
          cuota_padre_id: detalle.cuota_padre_id || detalle.id,
          id_usuario: userId,
          numero_cuota: detalle.numero_cuota,
          subcuota: Number(detalle.subcuota || 0) + 1,
          monto: split.montoRemanente,
          monto_pagado: 0,
          fecha_programada: split.fechaRemanente,
          estado: 'PENDIENTE'
        })
        .returning()
      filaRemanente = rem
    }

    // 3. Recalcular invariante de cabecera desde filas activas (R76)
    const todosDetalles = await repo.obtenerDetallesPorCuentaTx(tx, cuenta.id)
    const sumaPagada = sumarMontosPagados(todosDetalles)

    const nuevoCalc = calcularEstadoCuenta(cuenta.monto_total, sumaPagada)
    const [cuentaActualizada] = await tx
      .update(schema.cuentas_por_pagar)
      .set({
        monto_pagado: nuevoCalc.monto_pagado,
        saldo_pendiente: nuevoCalc.saldo_pendiente,
        estado: nuevoCalc.estado,
        updated_at: nowIso
      })
      .where(eq(schema.cuentas_por_pagar.id, cuenta.id))
      .returning()

    // Sincronizar compra.estado_pago cuando origen = COMPRA (R76)
    if (cuenta.origen === 'COMPRA' && cuenta.compra_id) {
      await tx
        .update(schema.compra)
        .set({ estado_pago: nuevoCalc.estado, updated_at: nowIso })
        .where(eq(schema.compra.id, cuenta.compra_id))
    }

    // 4. Auditoría inmutable (R86)
    await repo.insertarAuditoriaTx(tx, {
      branch_id: cuenta.branch_id,
      cuenta_por_pagar_id: cuenta.id,
      detalle_id: detalle.id,
      usuario_id: userId,
      accion: grupoPagoId ? 'PAGO_MASIVO' : split.esParcial ? 'ABONO_PARCIAL' : 'PAGO_CUOTA',
      saldo_anterior: Number(cuenta.saldo_pendiente || 0),
      monto_afectado: abonoInt,
      saldo_nuevo: nuevoCalc.saldo_pendiente,
      estado_anterior: cuenta.estado,
      estado_nuevo: nuevoCalc.estado,
      origen_fondo: tesoreria.origen_fondo,
      banco_id: tesoreria.banco_id,
      numero_operacion: numeroOperacion || null,
      motivo: observacion || null,
      metadata: {
        grupo_pago_id: grupoPagoId || null,
        caja_movimiento_id: tesoreria.caja_movimiento_id,
        cuota_remanente_id: filaRemanente?.id || null
      },
      ip_origen: ipOrigen
    })

    return { cuenta: cuentaActualizada, cuota_remanente: filaRemanente }
  },

  async registrarPagoCuota(params) {
    if (!params.metodoPagoId) throw createHttpError('metodo_pago_id es obligatorio para registrar un pago (R77).', 400)
    const { factorPrecio } = await getFactores()
    return db.transaction(async (tx) => this._registrarPagoCuotaTx(tx, { ...params, factorPrecio }))
  },

  /**
   * R77: Pago masivo atómico de múltiples cuotas del mismo proveedor agrupadas bajo un único `grupo_pago_id`.
   */
  async registrarPagoMasivo({ items = [], metodoPagoId, origenFondo, cajaChicaId = null, bancoId, nuevoBanco, numeroOperacion, observacion, ctx }) {
    if (!Array.isArray(items) || items.length === 0) {
      throw createHttpError('Debe enviar al menos una cuota para el pago masivo (R77).', 400)
    }
    if (!metodoPagoId) throw createHttpError('metodo_pago_id es obligatorio para registrar un pago (R77).', 400)
    const { factorPrecio } = await getFactores()
    const grupoPagoId = crypto.randomUUID()

    // Orden canónico para prevenir deadlocks (R22)
    const sortedItems = [...items].sort((a, b) => {
      const cmpCuenta = String(a.cuenta_por_pagar_id || '').localeCompare(String(b.cuenta_por_pagar_id || ''))
      if (cmpCuenta !== 0) return cmpCuenta
      return String(a.detalle_id || '').localeCompare(String(b.detalle_id || ''))
    })

    return db.transaction(async (tx) => {
      let proveedorEsperado = null
      const resultados = []
      for (let i = 0; i < sortedItems.length; i++) {
        const item = sortedItems[i]
        const cuentaChk = await repo.obtenerCuentaForUpdateTx(tx, item.cuenta_por_pagar_id)
        if (!cuentaChk) throw createHttpError('Cuenta por pagar no encontrada.', 404)
        if (proveedorEsperado === null) {
          proveedorEsperado = cuentaChk.id_proveedor
        } else if (cuentaChk.id_proveedor !== proveedorEsperado) {
          throw createHttpError('El pago masivo solo puede agrupar obligaciones de un mismo proveedor (R77).', 400)
        }

        const res = await this._registrarPagoCuotaTx(tx, {
          cuentaId: item.cuenta_por_pagar_id,
          detalleId: item.detalle_id,
          monto: item.monto,
          metodoPagoId,
          origenFondo,
          cajaChicaId,
          bancoId,
          nuevoBanco,
          numeroOperacion,
          observacion,
          grupoPagoId,
          ...ctx,
          idempotencyKey: i === 0 ? ctx?.idempotencyKey || null : null,
          factorPrecio
        })
        resultados.push(res)
      }
      return { grupo_pago_id: grupoPagoId, pagos_procesados: resultados.length, resultados }
    })
  },

  /**
   * R78: Reprogramación de cuotas PENDIENTE garantizando suma exacta == monto_total.
   */
  async reprogramarCuotas({ cuentaId, cuotas = [], motivo = null, userId, branchId, esSuperAdmin, ipOrigen = null }) {
    if (!Array.isArray(cuotas) || cuotas.length === 0) {
      throw createHttpError('Debe enviar el nuevo cronograma de cuotas pendientes (R78).', 400)
    }
    const { factorPrecio } = await getFactores()

    return db.transaction(async (tx) => {
      const cuenta = await repo.obtenerCuentaForUpdateTx(tx, cuentaId)
      if (!cuenta) throw createHttpError('Cuenta por pagar no encontrada.', 404)
      if (!esSuperAdmin && branchId && cuenta.branch_id !== branchId) {
        throw createHttpError('Sin acceso a esta cuenta por pagar.', 403)
      }
      if (['PAGADO', 'ANULADO'].includes(cuenta.estado)) {
        throw createHttpError(`No se pueden reprogramar cuotas en estado ${cuenta.estado} (R78).`, 409)
      }

      const existentes = await repo.obtenerDetallesPorCuentaTx(tx, cuentaId)
      const pagadas = existentes.filter((d) => ['PAGADO', 'PARCIAL'].includes(d.estado))
      const sumaPagada = sumarMontosPagados(existentes)

      const nuevasInt = cuotas.map((c, idx) => ({
        numero_cuota: Number(c.numero_cuota || pagadas.length + idx + 1),
        monto: toPrecioInt(Number(c.monto || 0), factorPrecio),
        fecha_programada: c.fecha_programada
      }))

      if (nuevasInt.some((c) => c.monto <= 0 || !c.fecha_programada)) {
        throw createHttpError('Todas las cuotas reprogramadas requieren monto > 0 y fecha_programada (R78).', 400)
      }

      const sumaNuevas = nuevasInt.reduce((a, c) => a + c.monto, 0)
      if (sumaPagada + sumaNuevas !== Number(cuenta.monto_total)) {
        throw createHttpError(
          `La suma de cuotas pagadas + reprogramadas (${(sumaPagada + sumaNuevas) / factorPrecio}) debe igualar exactamente el monto total (${Number(cuenta.monto_total) / factorPrecio}) (R78).`,
          409
        )
      }

      // Anular únicamente cuotas PENDIENTE previas y crear nuevo cronograma
      const nowIso = new Date().toISOString()
      await tx
        .update(schema.cuentas_por_pagar_detalle)
        .set({ estado: 'ANULADO', motivo_anulacion: motivo || 'Reprogramación de cuotas', updated_at: nowIso })
        .where(and(eq(schema.cuentas_por_pagar_detalle.cuenta_por_pagar_id, cuentaId), eq(schema.cuentas_por_pagar_detalle.estado, 'PENDIENTE')))

      await tx.insert(schema.cuentas_por_pagar_detalle).values(
        nuevasInt.map((c) => ({
          branch_id: cuenta.branch_id,
          cuenta_por_pagar_id: cuenta.id,
          id_usuario: userId,
          numero_cuota: c.numero_cuota,
          subcuota: 0,
          monto: c.monto,
          monto_pagado: 0,
          fecha_programada: c.fecha_programada,
          estado: 'PENDIENTE'
        }))
      )

      const nuevaFechaVenc = nuevasInt[nuevasInt.length - 1].fecha_programada
      const [actualizada] = await tx
        .update(schema.cuentas_por_pagar)
        .set({ fecha_vencimiento: nuevaFechaVenc, cant_cuotas: pagadas.length + nuevasInt.length, updated_at: nowIso })
        .where(eq(schema.cuentas_por_pagar.id, cuenta.id))
        .returning()

      await repo.insertarAuditoriaTx(tx, {
        branch_id: cuenta.branch_id,
        cuenta_por_pagar_id: cuenta.id,
        usuario_id: userId,
        accion: 'REPROGRAMACION',
        saldo_anterior: Number(cuenta.saldo_pendiente),
        monto_afectado: sumaNuevas,
        saldo_nuevo: Number(cuenta.saldo_pendiente),
        estado_anterior: cuenta.estado,
        estado_nuevo: cuenta.estado,
        motivo: motivo || 'Reprogramación de cronograma',
        ip_origen: ipOrigen
      })

      return actualizada
    })
  },

  /**
   * R79: Extorno contable inmutable (nunca borra filas; recalcula cabecera y regenera cuota pendiente).
   */
  async extornarPago({ cuentaId, detalleId, motivoAnulacion, userId, branchId, esSuperAdmin, ipOrigen = null }) {
    if (!motivoAnulacion || !String(motivoAnulacion).trim()) {
      throw createHttpError('motivo_anulacion es obligatorio para extornar un pago (R79).', 400)
    }

    return db.transaction(async (tx) => {
      const cuenta = await repo.obtenerCuentaForUpdateTx(tx, cuentaId)
      if (!cuenta) throw createHttpError('Cuenta por pagar no encontrada.', 404)
      if (!esSuperAdmin && branchId && cuenta.branch_id !== branchId) {
        throw createHttpError('Sin acceso a esta cuenta por pagar.', 403)
      }

      const detalle = await repo.obtenerDetalleForUpdateTx(tx, detalleId)
      if (!detalle || detalle.cuenta_por_pagar_id !== cuentaId) {
        throw createHttpError('Detalle de pago no encontrado.', 404)
      }
      if (detalle.estado !== 'PAGADO') {
        throw createHttpError(`Solo se pueden extornar pagos en estado PAGADO (actual: ${detalle.estado}) (R79).`, 409)
      }

      const nowIso = new Date().toISOString()
      const montoExtornado = Number(detalle.monto_pagado || 0)

      // 1. Marcar el pago como ANULADO (jamás DELETE físico)
      await tx
        .update(schema.cuentas_por_pagar_detalle)
        .set({ estado: 'ANULADO', motivo_anulacion: String(motivoAnulacion).trim(), updated_at: nowIso })
        .where(eq(schema.cuentas_por_pagar_detalle.id, detalle.id))

      // 1b. R79 / R191 / R192: Movimiento compensatorio en caja si el pago salió de CAJA_TURNO o CAJA_CHICA
      if (detalle.origen_fondo === 'CAJA_CHICA') {
        let cajaChicaDestinoId = null
        if (detalle.caja_movimiento_id) {
          const [origMov] = await tx
            .select({ caja_chica_id: schema.caja_chica_sesiones.caja_chica_id })
            .from(schema.caja_chica_movimientos)
            .innerJoin(
              schema.caja_chica_sesiones,
              eq(schema.caja_chica_sesiones.id, schema.caja_chica_movimientos.caja_chica_sesion_id)
            )
            .where(eq(schema.caja_chica_movimientos.id, detalle.caja_movimiento_id))
            .limit(1)
          cajaChicaDestinoId = origMov?.caja_chica_id || null
        }

        const sesionConds = [
          eq(schema.caja_chica_sesiones.branch_id, cuenta.branch_id),
          eq(schema.caja_chica_sesiones.estado, 'ABIERTA')
        ]
        if (cajaChicaDestinoId) {
          sesionConds.push(eq(schema.caja_chica_sesiones.caja_chica_id, cajaChicaDestinoId))
        }
        const sesionesAbiertas = await tx
          .select({
            sesion_id: schema.caja_chica_sesiones.id,
            caja_chica_id: schema.caja_chica_sesiones.caja_chica_id,
            monto_reembolsado: schema.caja_chica_sesiones.monto_reembolsado
          })
          .from(schema.caja_chica_sesiones)
          .where(and(...sesionConds))
          .for('update')
          .limit(2)

        if (sesionesAbiertas.length === 0) {
          throw createHttpError('No existe una sesión ABIERTA de Caja Chica para registrar la devolución del extorno (R79).', 409)
        }
        if (!cajaChicaDestinoId && sesionesAbiertas.length > 1) {
          throw createHttpError('Existe más de una sesión ABIERTA de Caja Chica; no se pudo determinar el fondo origen del extorno (R191).', 409)
        }
        const sesion = sesionesAbiertas[0]
        const [cajaChica] = await tx
          .select()
          .from(schema.caja_chica)
          .where(eq(schema.caja_chica.id, sesion.caja_chica_id))
          .for('update')
          .limit(1)
        const saldoAnterior = Number(cajaChica?.monto_actual || 0)
        const saldoNuevo = saldoAnterior + montoExtornado
        const [movPagoOrig] = await tx
          .select({ metodo_pago_id: schema.caja_chica_movimientos.metodo_pago_id })
          .from(schema.caja_chica_movimientos)
          .where(eq(schema.caja_chica_movimientos.comprobante_id, detalle.id))
          .limit(1)
        const metodoExtorno = normalizarMetodoPagoCajaChica(movPagoOrig?.metodo_pago_id || '1')

        if (cajaChica) {
          await cajaChicaRepo.obtenerSaldosCajaForUpdateTx(tx, cajaChica.id, cajaChica.monto_actual)
          await cajaChicaRepo.ajustarSaldoMetodoTx(tx, {
            cajaChicaId: cajaChica.id,
            metodoPagoId: metodoExtorno,
            deltaInt: montoExtornado
          })
          await tx
            .update(schema.caja_chica)
            .set({ monto_actual: saldoNuevo, updated_at: nowIso })
            .where(eq(schema.caja_chica.id, cajaChica.id))
        }

        const [movExtorno] = await tx
          .insert(schema.caja_chica_movimientos)
          .values({
            branch_id: cuenta.branch_id,
            caja_chica_sesion_id: sesion.sesion_id,
            usuario_id: userId,
            tipo_movimiento: 'EXTORNO',
            metodo_pago_id: metodoExtorno,
            estado_revision: 'REVISADO',
            comprobante_id: detalle.id,
            proveedor_id: cuenta.id_proveedor || null,
            concepto: `EXTORNO CxP CUOTA #${detalle.numero_cuota} (${String(motivoAnulacion).trim()})`,
            total: montoExtornado,
            estado: 'APROBADO'
          })
          .returning({ id: schema.caja_chica_movimientos.id })

        await tx.insert(schema.auditoria_caja_chica).values({
          branch_id: cuenta.branch_id,
          caja_chica_id: sesion.caja_chica_id,
          caja_chica_sesion_id: sesion.sesion_id,
          movimiento_id: movExtorno.id,
          usuario_id: userId,
          accion: 'EXTORNO',
          saldo_anterior: saldoAnterior,
          monto_afectado: montoExtornado,
          saldo_nuevo: saldoNuevo,
          estado_anterior: 'ABIERTA',
          estado_nuevo: 'ABIERTA',
          motivo: String(motivoAnulacion).trim(),
          metadata: {
            origen: 'CUENTAS_POR_PAGAR',
            cuenta_por_pagar_id: cuenta.id,
            comprobante_id: detalle.id
          },
          ip_origen: ipOrigen || null
        })
      } else if (detalle.origen_fondo === 'CAJA_TURNO') {
        const [turnoAbierto] = await tx
          .select()
          .from(schema.caja_turnos)
          .where(and(eq(schema.caja_turnos.branch_id, cuenta.branch_id), eq(schema.caja_turnos.estado, 'ABIERTA')))
          .for('update')
          .limit(1)
        if (!turnoAbierto) {
          throw createHttpError('Debe existir un turno ABIERTA en Caja POS para registrar el ingreso compensatorio del extorno (R79).', 409)
        }
        await tx.insert(schema.caja_movimientos).values({
          branch_id: cuenta.branch_id,
          caja_turno_id: turnoAbierto.id,
          usuario_id: userId,
          tipo_movimiento: 'INGRESO',
          concepto: `EXTORNO CxP CUOTA #${detalle.numero_cuota} (${String(motivoAnulacion).trim()})`,
          monto_total: montoExtornado
        })
      }

      // 2. Regenerar cuota PENDIENTE por el monto extornado para preservar la suma del cronograma
      await tx.insert(schema.cuentas_por_pagar_detalle).values({
        branch_id: cuenta.branch_id,
        cuenta_por_pagar_id: cuenta.id,
        cuota_padre_id: detalle.id,
        id_usuario: userId,
        numero_cuota: detalle.numero_cuota,
        subcuota: Number(detalle.subcuota || 0) + 1,
        monto: montoExtornado,
        monto_pagado: 0,
        fecha_programada: detalle.fecha_programada || cuenta.fecha_vencimiento,
        estado: 'PENDIENTE',
        observacion: `Regenerada por extorno: ${motivoAnulacion}`
      })

      // 3. Recalcular cabecera
      const todos = await repo.obtenerDetallesPorCuentaTx(tx, cuenta.id)
      const sumaPagada = sumarMontosPagados(todos)
      const nuevoCalc = calcularEstadoCuenta(cuenta.monto_total, sumaPagada)

      const [actualizada] = await tx
        .update(schema.cuentas_por_pagar)
        .set({
          monto_pagado: nuevoCalc.monto_pagado,
          saldo_pendiente: nuevoCalc.saldo_pendiente,
          estado: nuevoCalc.estado,
          updated_at: nowIso
        })
        .where(eq(schema.cuentas_por_pagar.id, cuenta.id))
        .returning()

      if (cuenta.origen === 'COMPRA' && cuenta.compra_id) {
        await tx
          .update(schema.compra)
          .set({ estado_pago: nuevoCalc.estado, updated_at: nowIso })
          .where(eq(schema.compra.id, cuenta.compra_id))
      }

      await repo.insertarAuditoriaTx(tx, {
        branch_id: cuenta.branch_id,
        cuenta_por_pagar_id: cuenta.id,
        detalle_id: detalle.id,
        usuario_id: userId,
        accion: 'EXTORNO_PAGO',
        saldo_anterior: Number(cuenta.saldo_pendiente || 0),
        monto_afectado: montoExtornado,
        saldo_nuevo: nuevoCalc.saldo_pendiente,
        estado_anterior: cuenta.estado,
        estado_nuevo: nuevoCalc.estado,
        origen_fondo: detalle.origen_fondo,
        banco_id: detalle.banco_id,
        numero_operacion: detalle.numero_operacion,
        motivo: String(motivoAnulacion).trim(),
        ip_origen: ipOrigen
      })

      return actualizada
    })
  },

  async listar(params) {
    const { factorPrecio } = await getFactores()
    const rows = await repo.listar(params)
    return rows.map((r) => ({
      ...r.cxp,
      proveedor_razon_social: r.proveedor_razon_social || null,
      proveedor_ruc: r.proveedor_ruc || null,
      monto_total_visual: toPrecioVisual(r.cxp.monto_total, factorPrecio),
      monto_pagado_visual: toPrecioVisual(r.cxp.monto_pagado, factorPrecio),
      saldo_pendiente_visual: toPrecioVisual(r.cxp.saldo_pendiente, factorPrecio)
    }))
  },

  async obtenerPorId(id, { branchId = null, esSuperAdmin = false } = {}) {
    const { factorPrecio } = await getFactores()
    const data = await repo.obtenerPorId(id)
    if (!data) throw createHttpError('Cuenta por pagar no encontrada.', 404)
    if (!esSuperAdmin && branchId && data.branch_id !== branchId) {
      throw createHttpError('Sin acceso a esta cuenta por pagar.', 403)
    }
    return {
      ...data,
      monto_total_visual: toPrecioVisual(data.monto_total, factorPrecio),
      monto_pagado_visual: toPrecioVisual(data.monto_pagado, factorPrecio),
      saldo_pendiente_visual: toPrecioVisual(data.saldo_pendiente, factorPrecio),
      detalles: data.detalles.map((d) => ({
        ...d,
        monto_visual: toPrecioVisual(d.monto, factorPrecio),
        monto_pagado_visual: toPrecioVisual(d.monto_pagado, factorPrecio)
      }))
    }
  },

  async obtenerAntiguedadSaldos(params) {
    const { factorPrecio } = await getFactores()
    const rows = await repo.obtenerAntiguedadSaldos(params)
    return rows.map((r) => ({
      ...r,
      por_vencer_visual: toPrecioVisual(r.por_vencer, factorPrecio),
      vencido_1_15_visual: toPrecioVisual(r.vencido_1_15, factorPrecio),
      vencido_16_30_visual: toPrecioVisual(r.vencido_16_30, factorPrecio),
      vencido_mas_30_visual: toPrecioVisual(r.vencido_mas_30, factorPrecio),
      total_pendiente_visual: toPrecioVisual(r.total_pendiente, factorPrecio)
    }))
  },

  async obtenerReporteDetallado(params) {
    const { factorPrecio } = await getFactores()
    const rows = await repo.obtenerReporteDetallado(params)
    return rows.map((r) => ({
      ...r,
      monto_visual: toPrecioVisual(r.monto, factorPrecio),
      monto_pagado_visual: toPrecioVisual(r.monto_pagado, factorPrecio)
    }))
  },

  async listarAuditoria(cuentaId, { branchId = null, esSuperAdmin = false } = {}) {
    if (!esSuperAdmin && branchId) {
      const cuenta = await repo.obtenerPorId(cuentaId)
      if (!cuenta) throw createHttpError('Cuenta por pagar no encontrada.', 404)
      if (cuenta.branch_id !== branchId) throw createHttpError('Sin acceso a esta cuenta por pagar.', 403)
    }
    return repo.listarAuditoria(cuentaId)
  },

  async listarBancos(branchId) {
    return repo.listarBancos(branchId)
  }
}

module.exports = cuentasPorPagarService
