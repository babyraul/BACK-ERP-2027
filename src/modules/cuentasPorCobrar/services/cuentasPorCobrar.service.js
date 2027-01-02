'use strict'

const crypto = require('crypto')
const { eq, and, sql } = require('drizzle-orm')
const { db } = require('../../../db')
const schema = require('../../../db/schema')
const repo = require('../repositories/cuentasPorCobrar.repository')
const { getFactores, toPrecioInt, toPrecioVisual } = require('../../../utils/factores')
const {
  getFechaLimaIso,
  calcularEstadoCuenta,
  sumarMontosCobrados,
  construirCronogramaCreditoVenta,
  calcularSplitAbonoParcial
} = require('../../../utils/Operaciones')

function createHttpError(message, statusCode = 400) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

/**
 * Servicio de Dominio para Cuentas por Cobrar (R170 - R173)
 */
const cuentasPorCobrarService = {
  /**
   * R170: Crea una cuenta por cobrar + cronograma de cuotas + auditoría al registrar venta al crédito.
   * Actualiza también saldo_utilizado_int del cliente (el caller debe tener transacción abierta).
   */
  async crearCuentaPorCobrarTx(tx, {
    branchId,
    userId,
    clienteId,
    ventaId,
    moneda = 'PEN',
    tipoCambio = 1,
    montoTotalInt,
    cantDiasCredito = 30,
    cantCuotas = 1,
    cronograma = null,
    fechaEmision = null,
    observacion = null,
    ipOrigen = null,
    actualizarSaldoCliente = true
  }) {
    const hoy = fechaEmision || getFechaLimaIso()
    const cuotasCalc = Array.isArray(cronograma) && cronograma.length > 0
      ? cronograma
      : construirCronogramaCreditoVenta({
          montoTotalInt,
          cantDiasCredito,
          cantCuotas,
          fechaEmision: hoy
        })

    const calc = calcularEstadoCuenta(montoTotalInt, 0)
    const fechaVenc = cuotasCalc[cuotasCalc.length - 1]?.fecha_programada || hoy

    const [cabecera] = await tx
      .insert(schema.cuentas_por_cobrar)
      .values({
        branch_id: branchId,
        usuario_id: userId,
        cliente_id: clienteId,
        venta_id: ventaId,
        tipo_pago_id: '2',
        moneda: String(moneda || 'PEN').toUpperCase(),
        tipo_cambio: Number(tipoCambio || 1),
        monto_total: calc.monto_total,
        monto_cobrado: 0,
        saldo_pendiente: calc.saldo_pendiente,
        cant_dias_credito: Number(cantDiasCredito),
        cant_cuotas: cuotasCalc.length,
        fecha_emision: hoy,
        fecha_vencimiento: fechaVenc,
        estado: 'PENDIENTE',
        observacion: observacion || null
      })
      .returning()

    const detallesValues = cuotasCalc.map((c, idx) => ({
      branch_id: branchId,
      cuenta_por_cobrar_id: cabecera.id,
      usuario_id: userId,
      numero_cuota: Number(c.numero_cuota || idx + 1),
      subcuota: Number(c.subcuota || 0),
      metodo_pago_id: null,
      destino_fondo: 'BANCO',
      monto: Number(c.monto),
      monto_cobrado: 0,
      fecha_programada: c.fecha_programada,
      fecha_pago: null,
      estado: 'PENDIENTE'
    }))

    await tx.insert(schema.cuentas_por_cobrar_detalle).values(detallesValues)

    if (actualizarSaldoCliente && clienteId) {
      await tx
        .update(schema.clientes)
        .set({
          saldo_utilizado_int: sql`COALESCE(${schema.clientes.saldo_utilizado_int}, 0) + ${calc.monto_total}`,
          updated_at: sql`NOW()`
        })
        .where(eq(schema.clientes.id, clienteId))
    }

    await repo.insertarAuditoriaTx(tx, {
      branch_id: branchId,
      cuenta_por_cobrar_id: cabecera.id,
      usuario_id: userId,
      accion: 'CREACION_CREDITO',
      saldo_anterior: 0,
      monto_afectado: calc.monto_total,
      saldo_nuevo: calc.saldo_pendiente,
      estado_anterior: null,
      estado_nuevo: 'PENDIENTE',
      motivo: observacion || `Venta al crédito (${cantDiasCredito} días, ${cuotasCalc.length} cuotas)`,
      metadata: { venta_id: ventaId, cant_dias_credito: cantDiasCredito, cant_cuotas: cuotasCalc.length },
      ip_origen: ipOrigen
    })

    return { cuenta: cabecera, fecha_vencimiento: fechaVenc }
  },

  /**
   * R172: Anulación en cascada de CxC cuando se anula la venta origen.
   * Bloquea con HTTP 409 si existen cuotas ya cobradas sin extornar.
   */
  async anularPorVentaTx(tx, { ventaId, motivo, userId, ipOrigen = null }) {
    const cuenta = await repo.obtenerCuentaPorVentaForUpdateTx(tx, ventaId)
    if (!cuenta) return null

    if (cuenta.estado === 'ANULADO') return cuenta

    const detalles = await repo.obtenerDetallesPorCuentaTx(tx, cuenta.id)
    const tieneCobros = Number(cuenta.monto_cobrado || 0) > 0 ||
      detalles.some((d) => ['PAGADO', 'PARCIAL'].includes(d.estado) || Number(d.monto_cobrado || 0) > 0)

    if (tieneCobros) {
      throw createHttpError(
        'No se puede anular una venta al crédito que ya tiene cuotas cobradas. Debe extornar los cobros primero (R172).',
        409
      )
    }

    const nowIso = sql`now()`
    const motivoText = (motivo && String(motivo).trim()) || 'Anulación de venta origen'

    await tx
      .update(schema.cuentas_por_cobrar_detalle)
      .set({
        estado: 'ANULADO',
        motivo_anulacion: motivoText,
        updated_at: nowIso
      })
      .where(
        and(
          eq(schema.cuentas_por_cobrar_detalle.cuenta_por_cobrar_id, cuenta.id),
          eq(schema.cuentas_por_cobrar_detalle.estado, 'PENDIENTE')
        )
      )

    const [anulada] = await tx
      .update(schema.cuentas_por_cobrar)
      .set({
        estado: 'ANULADO',
        saldo_pendiente: 0,
        motivo_anulacion: motivoText,
        usuario_anulacion_id: userId,
        fecha_anulacion: nowIso,
        updated_at: nowIso
      })
      .where(eq(schema.cuentas_por_cobrar.id, cuenta.id))
      .returning()

    // Liberar saldo_utilizado_int en clientes con bloqueo FOR UPDATE (R129 / R172)
    if (cuenta.cliente_id) {
      await tx
        .select({ id: schema.clientes.id })
        .from(schema.clientes)
        .where(eq(schema.clientes.id, cuenta.cliente_id))
        .for('update')
        .limit(1)

      await tx
        .update(schema.clientes)
        .set({
          saldo_utilizado_int: sql`GREATEST(0, COALESCE(${schema.clientes.saldo_utilizado_int}, 0) - ${Number(cuenta.saldo_pendiente ?? cuenta.monto_total ?? 0)})`,
          updated_at: sql`NOW()`
        })
        .where(eq(schema.clientes.id, cuenta.cliente_id))
    }

    await repo.insertarAuditoriaTx(tx, {
      branch_id: cuenta.branch_id,
      cuenta_por_cobrar_id: cuenta.id,
      usuario_id: userId,
      accion: 'ANULACION_CASCADA',
      saldo_anterior: Number(cuenta.saldo_pendiente || 0),
      monto_afectado: Number(cuenta.saldo_pendiente || 0),
      saldo_nuevo: 0,
      estado_anterior: cuenta.estado,
      estado_nuevo: 'ANULADO',
      motivo: motivoText,
      ip_origen: ipOrigen
    })

    return anulada
  },

  /**
   * R172: Valida y registra impacto de ingreso en tesorería según `destino_fondo`.
   */
  async _aplicarTesoreriaIngresoTx(tx, {
    destinoFondo,
    montoInt,
    branchId,
    userId,
    permisos = [],
    esSuperAdmin = false,
    bancoId = null,
    nuevoBanco = null,
    numeroOperacion = null,
    observacion = null,
    concepto = 'COBRO CUENTA POR COBRAR',
    grupoPagoId = null,
    cajaChicaId = null,
    comprobanteId = null,
    ipOrigen = null
  }) {
    const destino = String(destinoFondo || '').toUpperCase()
    if (!['BANCO', 'CAJA_TURNO', 'CAJA_CHICA', 'OTRO'].includes(destino)) {
      throw createHttpError('destino_fondo debe ser BANCO, CAJA_TURNO, CAJA_CHICA u OTRO (R172).', 400)
    }

    if (destino === 'BANCO') {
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
        throw createHttpError('Para cobros vía BANCO debe seleccionar banco_id o enviar nuevo_banco (R172).', 400)
      }
      const numOpNorm = String(numeroOperacion || '').trim()
      if (!numOpNorm) {
        throw createHttpError('Para cobros vía BANCO el numero_operacion es obligatorio (R172).', 400)
      }
      const [dup] = await tx
        .select({
          id: schema.cuentas_por_cobrar_detalle.id,
          grupo_pago_id: schema.cuentas_por_cobrar_detalle.grupo_pago_id
        })
        .from(schema.cuentas_por_cobrar_detalle)
        .where(and(
          eq(schema.cuentas_por_cobrar_detalle.branch_id, branchId),
          eq(schema.cuentas_por_cobrar_detalle.banco_id, resolvedBancoId),
          eq(schema.cuentas_por_cobrar_detalle.numero_operacion, numOpNorm),
          eq(schema.cuentas_por_cobrar_detalle.estado, 'PAGADO')
        ))
        .limit(1)
      if (dup && (!grupoPagoId || dup.grupo_pago_id !== grupoPagoId)) {
        throw createHttpError(`El número de operación ${numOpNorm} ya fue registrado para este banco (R172).`, 409)
      }
      return { destino_fondo: 'BANCO', banco_id: resolvedBancoId, caja_movimiento_id: null }
    }

    if (destino === 'CAJA_TURNO') {
      const puedeCajaTurno = esSuperAdmin || (Array.isArray(permisos) && permisos.includes('cuecobrar.cobrar_en_caja_turno'))
      if (!puedeCajaTurno) {
        throw createHttpError('No cuenta con el permiso cuecobrar.cobrar_en_caja_turno para cobrar en Caja POS (R172).', 403)
      }
      const [turno] = await tx
        .select()
        .from(schema.caja_turnos)
        .where(and(eq(schema.caja_turnos.branch_id, branchId), eq(schema.caja_turnos.estado, 'ABIERTA')))
        .for('update')
        .limit(1)
      if (!turno) {
        throw createHttpError('No existe un turno de caja ABIERTA en la sucursal para cobrar en CAJA_TURNO (R172).', 400)
      }
      const [movCaja] = await tx
        .insert(schema.caja_movimientos)
        .values({
          branch_id: branchId,
          caja_turno_id: turno.id,
          usuario_id: userId,
          tipo_movimiento: 'INGRESO',
          concepto,
          monto_total: montoInt,
          observacion: observacion || null
        })
        .returning({ id: schema.caja_movimientos.id })
      return { destino_fondo: 'CAJA_TURNO', banco_id: null, caja_movimiento_id: movCaja.id }
    }

    if (destino === 'CAJA_CHICA') {
      const [permiteCfg] = await tx
        .select({ id: schema.empresa_configuraciones.id })
        .from(schema.empresa_configuraciones)
        .innerJoin(schema.configuraciones, eq(schema.configuraciones.id, schema.empresa_configuraciones.configuracion_id))
        .innerJoin(schema.sucursales, eq(schema.sucursales.empresa_id, schema.empresa_configuraciones.empresa_id))
        .where(and(
          eq(schema.sucursales.id, branchId),
          eq(schema.configuraciones.codigo, 'CAJA_CHICA_PERMITIR_COBRO_CXC')
        ))
        .limit(1)
      if (!permiteCfg) {
        throw createHttpError(
          'Caja Chica está configurada solo para gastos y no admite cobranzas de clientes (R192). Use CAJA_TURNO o BANCO, o habilite CAJA_CHICA_PERMITIR_COBRO_CXC.',
          400
        )
      }

      const sesionConds = [
        eq(schema.caja_chica_sesiones.branch_id, branchId),
        eq(schema.caja_chica_sesiones.estado, 'ABIERTA')
      ]
      if (cajaChicaId) {
        sesionConds.push(eq(schema.caja_chica_sesiones.caja_chica_id, cajaChicaId))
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
        throw createHttpError('No existe una sesión ABIERTA de Caja Chica en la sucursal (R172).', 400)
      }
      if (!cajaChicaId && sesionesAbiertas.length > 1) {
        throw createHttpError('Existe más de una sesión ABIERTA de Caja Chica en la sucursal. Debe especificar caja_chica_id (R192).', 400)
      }
      const sesion = sesionesAbiertas[0]
      const [cajaChica] = await tx
        .select()
        .from(schema.caja_chica)
        .where(eq(schema.caja_chica.id, sesion.caja_chica_id))
        .for('update')
        .limit(1)
      if (!cajaChica) {
        throw createHttpError('Fondo de Caja Chica no encontrado (R172).', 404)
      }

      const saldoAnterior = Number(cajaChica.monto_actual || 0)
      const saldoNuevo = saldoAnterior + montoInt
      const nowIsoCC = sql`now()`

      await tx
        .update(schema.caja_chica)
        .set({ monto_actual: saldoNuevo, updated_at: nowIsoCC })
        .where(eq(schema.caja_chica.id, cajaChica.id))

      await tx
        .update(schema.caja_chica_sesiones)
        .set({ monto_reembolsado: Number(sesion.monto_reembolsado || 0) + montoInt, updated_at: nowIsoCC })
        .where(eq(schema.caja_chica_sesiones.id, sesion.sesion_id))

      const [movCC] = await tx
        .insert(schema.caja_chica_movimientos)
        .values({
          branch_id: branchId,
          caja_chica_sesion_id: sesion.sesion_id,
          usuario_id: userId,
          tipo_movimiento: 'DEVOLUCION',
          comprobante_id: comprobanteId || null,
          concepto,
          total: montoInt,
          estado: 'APROBADO',
          observacion: observacion || null
        })
        .returning({ id: schema.caja_chica_movimientos.id })

      await tx.insert(schema.auditoria_caja_chica).values({
        branch_id: branchId,
        caja_chica_id: cajaChica.id,
        caja_chica_sesion_id: sesion.sesion_id,
        movimiento_id: movCC.id,
        usuario_id: userId,
        accion: 'DEVOLUCION',
        saldo_anterior: saldoAnterior,
        monto_afectado: montoInt,
        saldo_nuevo: saldoNuevo,
        estado_anterior: 'ABIERTA',
        estado_nuevo: 'ABIERTA',
        motivo: concepto,
        metadata: {
          origen: 'CUENTAS_POR_COBRAR',
          comprobante_id: comprobanteId || null
        },
        ip_origen: ipOrigen || null
      })

      return { destino_fondo: 'CAJA_CHICA', banco_id: null, caja_movimiento_id: movCC.id }
    }

    if (!observacion || !String(observacion).trim()) {
      throw createHttpError('Para destino_fondo = OTRO debe ingresar una observación/sustento obligatorio (R172).', 400)
    }
    return { destino_fondo: 'OTRO', banco_id: null, caja_movimiento_id: null }
  },

  /**
   * R171 / R172: Núcleo transaccional para registrar cobro total o abono parcial sobre una cuota pendiente.
   */
  async _registrarCobroCuotaTx(tx, {
    cuentaId,
    detalleId,
    monto,
    metodoPagoId,
    destinoFondo = 'BANCO',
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
    if (!cuenta) throw createHttpError('Cuenta por cobrar no encontrada.', 404)
    if (!esSuperAdmin && branchId && cuenta.branch_id !== branchId) {
      throw createHttpError('Sin acceso a esta cuenta por cobrar.', 403)
    }
    if (['PAGADO', 'ANULADO'].includes(cuenta.estado)) {
      throw createHttpError(`No se pueden registrar cobros en una cuenta en estado ${cuenta.estado} (R171/R172).`, 409)
    }

    const detalle = await repo.obtenerDetalleForUpdateTx(tx, detalleId)
    if (!detalle || detalle.cuenta_por_cobrar_id !== cuentaId) {
      throw createHttpError('Cuota no encontrada en esta cuenta por cobrar.', 404)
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

    const tesoreria = await this._aplicarTesoreriaIngresoTx(tx, {
      destinoFondo,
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
      concepto: `COBRO CxC CUOTA #${detalle.numero_cuota}`,
      grupoPagoId,
      comprobanteId: detalle.id,
      ipOrigen
    })

    const nowIso = sql`now()`

    await tx
      .update(schema.cuentas_por_cobrar_detalle)
      .set({
        monto: split.montoCerrado,
        monto_cobrado: split.montoCerrado,
        metodo_pago_id: String(metodoPagoId),
        destino_fondo: tesoreria.destino_fondo,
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
      .where(eq(schema.cuentas_por_cobrar_detalle.id, detalle.id))

    let filaRemanente = null
    if (split.esParcial) {
      const [rem] = await tx
        .insert(schema.cuentas_por_cobrar_detalle)
        .values({
          branch_id: cuenta.branch_id,
          cuenta_por_cobrar_id: cuenta.id,
          cuota_padre_id: detalle.cuota_padre_id || detalle.id,
          usuario_id: userId,
          numero_cuota: detalle.numero_cuota,
          subcuota: Number(detalle.subcuota || 0) + 1,
          monto: split.montoRemanente,
          monto_cobrado: 0,
          fecha_programada: split.fechaRemanente,
          estado: 'PENDIENTE'
        })
        .returning()
      filaRemanente = rem
    }

    const todosDetalles = await repo.obtenerDetallesPorCuentaTx(tx, cuenta.id)
    const sumaCobrada = sumarMontosCobrados(todosDetalles)
    const nuevoCalc = calcularEstadoCuenta(cuenta.monto_total, sumaCobrada)

    const [cuentaActualizada] = await tx
      .update(schema.cuentas_por_cobrar)
      .set({
        monto_cobrado: nuevoCalc.monto_pagado,
        saldo_pendiente: nuevoCalc.saldo_pendiente,
        estado: nuevoCalc.estado,
        updated_at: nowIso
      })
      .where(eq(schema.cuentas_por_cobrar.id, cuenta.id))
      .returning()

    // Sincronizar ventas.estado_pago y liberar línea de crédito en clientes
    if (cuenta.venta_id) {
      await tx
        .update(schema.ventas)
        .set({ estado_pago: nuevoCalc.estado, updated_at: nowIso })
        .where(eq(schema.ventas.id, cuenta.venta_id))
    }

    if (cuenta.cliente_id) {
      await tx
        .update(schema.clientes)
        .set({
          saldo_utilizado_int: sql`GREATEST(0, COALESCE(${schema.clientes.saldo_utilizado_int}, 0) - ${abonoInt})`,
          updated_at: sql`NOW()`
        })
        .where(eq(schema.clientes.id, cuenta.cliente_id))
    }

    await repo.insertarAuditoriaTx(tx, {
      branch_id: cuenta.branch_id,
      cuenta_por_cobrar_id: cuenta.id,
      detalle_id: detalle.id,
      usuario_id: userId,
      accion: grupoPagoId ? 'COBRO_MASIVO' : split.esParcial ? 'ABONO_PARCIAL' : 'COBRO_CUOTA',
      saldo_anterior: Number(cuenta.saldo_pendiente || 0),
      monto_afectado: abonoInt,
      saldo_nuevo: nuevoCalc.saldo_pendiente,
      estado_anterior: cuenta.estado,
      estado_nuevo: nuevoCalc.estado,
      destino_fondo: tesoreria.destino_fondo,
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

  async registrarCobroCuota(params) {
    if (!params.metodoPagoId) throw createHttpError('metodo_pago_id es obligatorio para registrar un cobro (R171).', 400)
    const { factorPrecio } = await getFactores()
    return db.transaction(async (tx) => this._registrarCobroCuotaTx(tx, { ...params, factorPrecio }))
  },

  async registrarCobroMasivo({ items = [], metodoPagoId, destinoFondo, cajaChicaId = null, bancoId, nuevoBanco, numeroOperacion, observacion, ctx }) {
    if (!Array.isArray(items) || items.length === 0) {
      throw createHttpError('Debe enviar al menos una cuota para el cobro masivo (R171).', 400)
    }
    if (!metodoPagoId) throw createHttpError('metodo_pago_id es obligatorio para registrar un cobro (R171).', 400)
    const { factorPrecio } = await getFactores()
    const grupoPagoId = crypto.randomUUID()

    const sortedItems = [...items].sort((a, b) => {
      const cmpCuenta = String(a.cuenta_por_cobrar_id || '').localeCompare(String(b.cuenta_por_cobrar_id || ''))
      if (cmpCuenta !== 0) return cmpCuenta
      return String(a.detalle_id || '').localeCompare(String(b.detalle_id || ''))
    })

    return db.transaction(async (tx) => {
      let clienteEsperado = null
      const resultados = []
      for (let i = 0; i < sortedItems.length; i++) {
        const item = sortedItems[i]
        const cuentaChk = await repo.obtenerCuentaForUpdateTx(tx, item.cuenta_por_cobrar_id)
        if (!cuentaChk) throw createHttpError('Cuenta por cobrar no encontrada.', 404)
        if (clienteEsperado === null) {
          clienteEsperado = cuentaChk.cliente_id
        } else if (cuentaChk.cliente_id !== clienteEsperado) {
          throw createHttpError('El cobro masivo solo puede agrupar créditos de un mismo cliente (R171).', 400)
        }

        const res = await this._registrarCobroCuotaTx(tx, {
          cuentaId: item.cuenta_por_cobrar_id,
          detalleId: item.detalle_id,
          monto: item.monto,
          metodoPagoId,
          destinoFondo,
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
      return { grupo_pago_id: grupoPagoId, cobros_procesados: resultados.length, resultados }
    })
  },

  async reprogramarCuotas({ cuentaId, cuotas = [], motivo = null, userId, branchId, esSuperAdmin, ipOrigen = null }) {
    if (!Array.isArray(cuotas) || cuotas.length === 0) {
      throw createHttpError('Debe enviar el nuevo cronograma de cuotas pendientes (R171).', 400)
    }
    const { factorPrecio } = await getFactores()

    return db.transaction(async (tx) => {
      const cuenta = await repo.obtenerCuentaForUpdateTx(tx, cuentaId)
      if (!cuenta) throw createHttpError('Cuenta por cobrar no encontrada.', 404)
      if (!esSuperAdmin && branchId && cuenta.branch_id !== branchId) {
        throw createHttpError('Sin acceso a esta cuenta por cobrar.', 403)
      }
      if (['PAGADO', 'ANULADO'].includes(cuenta.estado)) {
        throw createHttpError(`No se pueden reprogramar cuotas en estado ${cuenta.estado} (R171).`, 409)
      }

      const existentes = await repo.obtenerDetallesPorCuentaTx(tx, cuentaId)
      const cobradas = existentes.filter((d) => ['PAGADO', 'PARCIAL'].includes(d.estado))
      const sumaCobrada = sumarMontosCobrados(existentes)

      const nuevasInt = cuotas.map((c, idx) => ({
        numero_cuota: Number(c.numero_cuota || cobradas.length + idx + 1),
        monto: toPrecioInt(Number(c.monto || 0), factorPrecio),
        fecha_programada: c.fecha_programada
      }))

      if (nuevasInt.some((c) => c.monto <= 0 || !c.fecha_programada)) {
        throw createHttpError('Todas las cuotas reprogramadas requieren monto > 0 y fecha_programada (R171).', 400)
      }

      const sumaNuevas = nuevasInt.reduce((a, c) => a + c.monto, 0)
      if (sumaCobrada + sumaNuevas !== Number(cuenta.monto_total)) {
        throw createHttpError(
          `La suma de cuotas cobradas + reprogramadas debe igualar exactamente el monto total (R171).`,
          409
        )
      }

      const nowIso = sql`now()`
      await tx
        .update(schema.cuentas_por_cobrar_detalle)
        .set({ estado: 'ANULADO', motivo_anulacion: motivo || 'Reprogramación de cuotas', updated_at: nowIso })
        .where(and(eq(schema.cuentas_por_cobrar_detalle.cuenta_por_cobrar_id, cuentaId), eq(schema.cuentas_por_cobrar_detalle.estado, 'PENDIENTE')))

      await tx.insert(schema.cuentas_por_cobrar_detalle).values(
        nuevasInt.map((c) => ({
          branch_id: cuenta.branch_id,
          cuenta_por_cobrar_id: cuenta.id,
          usuario_id: userId,
          numero_cuota: c.numero_cuota,
          subcuota: 0,
          monto: c.monto,
          monto_cobrado: 0,
          fecha_programada: c.fecha_programada,
          estado: 'PENDIENTE'
        }))
      )

      const nuevaFechaVenc = nuevasInt[nuevasInt.length - 1].fecha_programada
      const [actualizada] = await tx
        .update(schema.cuentas_por_cobrar)
        .set({ fecha_vencimiento: nuevaFechaVenc, cant_cuotas: cobradas.length + nuevasInt.length, updated_at: nowIso })
        .where(eq(schema.cuentas_por_cobrar.id, cuenta.id))
        .returning()

      await repo.insertarAuditoriaTx(tx, {
        branch_id: cuenta.branch_id,
        cuenta_por_cobrar_id: cuenta.id,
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

  async extornarCobro({ cuentaId, detalleId, motivoAnulacion, userId, branchId, esSuperAdmin, ipOrigen = null }) {
    if (!motivoAnulacion || !String(motivoAnulacion).trim()) {
      throw createHttpError('motivo_anulacion es obligatorio para extornar un cobro (R171).', 400)
    }

    return db.transaction(async (tx) => {
      const cuenta = await repo.obtenerCuentaForUpdateTx(tx, cuentaId)
      if (!cuenta) throw createHttpError('Cuenta por cobrar no encontrada.', 404)
      if (!esSuperAdmin && branchId && cuenta.branch_id !== branchId) {
        throw createHttpError('Sin acceso a esta cuenta por cobrar.', 403)
      }

      const detalle = await repo.obtenerDetalleForUpdateTx(tx, detalleId)
      if (!detalle || detalle.cuenta_por_cobrar_id !== cuentaId) {
        throw createHttpError('Detalle de cobro no encontrado.', 404)
      }
      if (detalle.estado !== 'PAGADO') {
        throw createHttpError(`Solo se pueden extornar cobros en estado PAGADO (actual: ${detalle.estado}) (R171).`, 409)
      }

      const nowIso = sql`now()`
      const montoExtornado = Number(detalle.monto_cobrado || 0)

      await tx
        .update(schema.cuentas_por_cobrar_detalle)
        .set({ estado: 'ANULADO', motivo_anulacion: String(motivoAnulacion).trim(), updated_at: nowIso })
        .where(eq(schema.cuentas_por_cobrar_detalle.id, detalle.id))

      // Reversión compensatoria en caja si el cobro ingresó a CAJA_CHICA o CAJA_TURNO (R171 / R79 / R192)
      if (detalle.destino_fondo === 'CAJA_CHICA') {
        let cajaChicaOrigenId = null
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
          cajaChicaOrigenId = origMov?.caja_chica_id || null
        }

        const sesionConds = [
          eq(schema.caja_chica_sesiones.branch_id, cuenta.branch_id),
          eq(schema.caja_chica_sesiones.estado, 'ABIERTA')
        ]
        if (cajaChicaOrigenId) {
          sesionConds.push(eq(schema.caja_chica_sesiones.caja_chica_id, cajaChicaOrigenId))
        }
        const sesionesAbiertas = await tx
          .select({
            sesion_id: schema.caja_chica_sesiones.id,
            caja_chica_id: schema.caja_chica_sesiones.caja_chica_id,
            monto_gastado: schema.caja_chica_sesiones.monto_gastado
          })
          .from(schema.caja_chica_sesiones)
          .where(and(...sesionConds))
          .for('update')
          .limit(2)

        if (sesionesAbiertas.length === 0) {
          throw createHttpError('No existe una sesión ABIERTA de Caja Chica para registrar el egreso compensatorio del extorno (R171).', 409)
        }
        if (!cajaChicaOrigenId && sesionesAbiertas.length > 1) {
          throw createHttpError('Existe más de una sesión ABIERTA de Caja Chica; no se pudo determinar el fondo origen del extorno (R192).', 409)
        }
        const sesion = sesionesAbiertas[0]
        const [cajaChica] = await tx
          .select()
          .from(schema.caja_chica)
          .where(eq(schema.caja_chica.id, sesion.caja_chica_id))
          .for('update')
          .limit(1)
        if (!cajaChica || Number(cajaChica.monto_actual || 0) < montoExtornado) {
          throw createHttpError('Saldo insuficiente en Caja Chica para extornar este cobro (R171).', 409)
        }
        const saldoAnterior = Number(cajaChica.monto_actual || 0)
        const saldoNuevo = saldoAnterior - montoExtornado
        await tx
          .update(schema.caja_chica)
          .set({ monto_actual: saldoNuevo, updated_at: nowIso })
          .where(eq(schema.caja_chica.id, cajaChica.id))
        // R192: Suma a monto_gastado (no resta monto_reembolsado con Math.max) para preservar el invariante exacto
        await tx
          .update(schema.caja_chica_sesiones)
          .set({ monto_gastado: Number(sesion.monto_gastado || 0) + montoExtornado, updated_at: nowIso })
          .where(eq(schema.caja_chica_sesiones.id, sesion.sesion_id))

        const [movExt] = await tx
          .insert(schema.caja_chica_movimientos)
          .values({
            branch_id: cuenta.branch_id,
            caja_chica_sesion_id: sesion.sesion_id,
            usuario_id: userId,
            tipo_movimiento: 'EGRESO',
            comprobante_id: detalle.id,
            concepto: `EXTORNO CxC CUOTA #${detalle.numero_cuota} (${String(motivoAnulacion).trim()})`,
            total: montoExtornado,
            estado: 'APROBADO'
          })
          .returning({ id: schema.caja_chica_movimientos.id })

        await tx.insert(schema.auditoria_caja_chica).values({
          branch_id: cuenta.branch_id,
          caja_chica_id: sesion.caja_chica_id,
          caja_chica_sesion_id: sesion.sesion_id,
          movimiento_id: movExt.id,
          usuario_id: userId,
          accion: 'EXTORNO_CXC',
          saldo_anterior: saldoAnterior,
          monto_afectado: montoExtornado,
          saldo_nuevo: saldoNuevo,
          estado_anterior: 'ABIERTA',
          estado_nuevo: 'ABIERTA',
          motivo: String(motivoAnulacion).trim(),
          metadata: {
            origen: 'CUENTAS_POR_COBRAR',
            cuenta_por_cobrar_id: cuenta.id,
            comprobante_id: detalle.id
          },
          ip_origen: ipOrigen || null
        })
      } else if (detalle.destino_fondo === 'CAJA_TURNO') {
        const [turnoAbierto] = await tx
          .select()
          .from(schema.caja_turnos)
          .where(and(eq(schema.caja_turnos.branch_id, cuenta.branch_id), eq(schema.caja_turnos.estado, 'ABIERTA')))
          .for('update')
          .limit(1)
        if (!turnoAbierto) {
          throw createHttpError('Debe existir un turno ABIERTA en Caja POS para registrar el egreso compensatorio del extorno (R171).', 409)
        }
        await tx.insert(schema.caja_movimientos).values({
          branch_id: cuenta.branch_id,
          caja_turno_id: turnoAbierto.id,
          usuario_id: userId,
          tipo_movimiento: 'EGRESO',
          concepto: `EXTORNO CxC CUOTA #${detalle.numero_cuota} (${String(motivoAnulacion).trim()})`,
          monto_total: montoExtornado
        })
      }

      await tx.insert(schema.cuentas_por_cobrar_detalle).values({
        branch_id: cuenta.branch_id,
        cuenta_por_cobrar_id: cuenta.id,
        cuota_padre_id: detalle.id,
        usuario_id: userId,
        numero_cuota: detalle.numero_cuota,
        subcuota: Number(detalle.subcuota || 0) + 1,
        monto: montoExtornado,
        monto_cobrado: 0,
        fecha_programada: detalle.fecha_programada || cuenta.fecha_vencimiento,
        estado: 'PENDIENTE',
        observacion: `Regenerada por extorno: ${motivoAnulacion}`
      })

      const todos = await repo.obtenerDetallesPorCuentaTx(tx, cuenta.id)
      const sumaCobrada = sumarMontosCobrados(todos)
      const nuevoCalc = calcularEstadoCuenta(cuenta.monto_total, sumaCobrada)

      const [actualizada] = await tx
        .update(schema.cuentas_por_cobrar)
        .set({
          monto_cobrado: nuevoCalc.monto_pagado,
          saldo_pendiente: nuevoCalc.saldo_pendiente,
          estado: nuevoCalc.estado,
          updated_at: nowIso
        })
        .where(eq(schema.cuentas_por_cobrar.id, cuenta.id))
        .returning()

      if (cuenta.venta_id) {
        await tx
          .update(schema.ventas)
          .set({ estado_pago: nuevoCalc.estado, updated_at: nowIso })
          .where(eq(schema.ventas.id, cuenta.venta_id))
      }

      if (cuenta.cliente_id) {
        await tx
          .update(schema.clientes)
          .set({
            saldo_utilizado_int: sql`COALESCE(${schema.clientes.saldo_utilizado_int}, 0) + ${montoExtornado}`,
            updated_at: sql`NOW()`
          })
          .where(eq(schema.clientes.id, cuenta.cliente_id))
      }

      await repo.insertarAuditoriaTx(tx, {
        branch_id: cuenta.branch_id,
        cuenta_por_cobrar_id: cuenta.id,
        detalle_id: detalle.id,
        usuario_id: userId,
        accion: 'EXTORNO_COBRO',
        saldo_anterior: Number(cuenta.saldo_pendiente || 0),
        monto_afectado: montoExtornado,
        saldo_nuevo: nuevoCalc.saldo_pendiente,
        estado_anterior: cuenta.estado,
        estado_nuevo: nuevoCalc.estado,
        destino_fondo: detalle.destino_fondo,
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
      ...r.cxc,
      cliente_nombre: r.cliente_nombre || null,
      cliente_documento: r.cliente_documento || null,
      venta_numero: r.venta_serie
        ? `${r.venta_serie}-${String(r.venta_correlativo || 0).padStart(8, '0')}`
        : null,
      venta_tipo_comprobante_id: r.venta_tipo_comprobante_id || null,
      monto_total_visual: toPrecioVisual(r.cxc.monto_total, factorPrecio),
      monto_cobrado_visual: toPrecioVisual(r.cxc.monto_cobrado, factorPrecio),
      saldo_pendiente_visual: toPrecioVisual(r.cxc.saldo_pendiente, factorPrecio)
    }))
  },

  async obtenerPorId(id, { branchId = null, esSuperAdmin = false } = {}) {
    const { factorPrecio } = await getFactores()
    const data = await repo.obtenerPorId(id)
    if (!data) throw createHttpError('Cuenta por cobrar no encontrada.', 404)
    if (!esSuperAdmin && branchId && data.branch_id !== branchId) {
      throw createHttpError('Sin acceso a esta cuenta por cobrar.', 403)
    }
    return {
      ...data,
      monto_total_visual: toPrecioVisual(data.monto_total, factorPrecio),
      monto_cobrado_visual: toPrecioVisual(data.monto_cobrado, factorPrecio),
      saldo_pendiente_visual: toPrecioVisual(data.saldo_pendiente, factorPrecio),
      detalles: data.detalles.map((d) => ({
        ...d,
        monto_visual: toPrecioVisual(d.monto, factorPrecio),
        monto_cobrado_visual: toPrecioVisual(d.monto_cobrado, factorPrecio)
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
      venta_numero: r.venta_serie
        ? `${r.venta_serie}-${String(r.venta_correlativo || 0).padStart(8, '0')}`
        : null,
      monto_visual: toPrecioVisual(r.monto, factorPrecio),
      monto_cobrado_visual: toPrecioVisual(r.monto_cobrado, factorPrecio)
    }))
  },

  async listarBancos(branchId) {
    return repo.listarBancos(branchId)
  },

  async listarAuditoria(cuentaId, { branchId = null, esSuperAdmin = false } = {}) {
    if (!esSuperAdmin && branchId) {
      const cuenta = await repo.obtenerPorId(cuentaId)
      if (!cuenta) throw createHttpError('Cuenta por cobrar no encontrada.', 404)
      if (cuenta.branch_id !== branchId) throw createHttpError('Sin acceso a esta cuenta por cobrar.', 403)
    }
    return repo.listarAuditoria(cuentaId)
  },

  async resolverEmpresaId({ empresaId = null, branchId = null } = {}) {
    if (empresaId) return empresaId
    if (branchId) return repo.obtenerEmpresaIdPorBranch(branchId)
    return null
  },

  async listarLineasCredito({
    empresaId = null,
    branchId = null,
    esSuperAdmin = false,
    q = null,
    estadoCredito = null,
    soloConTope = false,
    soloConVencidos = false,
    limit = 300,
    offset = 0
  } = {}) {
    const targetEmpresaId = await this.resolverEmpresaId({ empresaId, branchId })
    const { factorPrecio } = await getFactores()
    const rows = await repo.listarLineasCredito({
      empresaId: targetEmpresaId,
      esSuperAdmin,
      q,
      estadoCredito,
      soloConTope,
      soloConVencidos,
      limit,
      offset
    })

    return rows.map((r) => {
      const limiteInt = Number(r.limite_credito_int || 0)
      const usadoInt = Number(r.saldo_utilizado_int || 0)
      const limite = toPrecioVisual(limiteInt, factorPrecio)
      const usado = toPrecioVisual(usadoInt, factorPrecio)
      return {
        ...r,
        limite_credito_int: limiteInt,
        saldo_utilizado_int: usadoInt,
        limite_credito: limite,
        saldo_utilizado: usado,
        saldo_disponible: limiteInt > 0 ? toPrecioVisual(limiteInt - usadoInt, factorPrecio) : null,
        credito_libre: limiteInt === 0,
        monto_vencido_visual: toPrecioVisual(Number(r.monto_vencido_int || 0), factorPrecio),
        cuotas_pendientes_count: Number(r.cuotas_pendientes_count || 0),
        cuotas_vencidas_count: Number(r.cuotas_vencidas_count || 0),
        cuotas_vencidas_fuera_gracia_count: Number(r.cuotas_vencidas_fuera_gracia_count || 0),
        dias_credito_pactado: Number(r.dias_credito_pactado || 30),
        dias_credito_max: Number(r.dias_credito_max || 0),
        cantidad_cuotas: Number(r.cantidad_cuotas || 1),
        cuotas_max: Number(r.cuotas_max || 0),
        bloquear_con_vencidos: Boolean(r.bloquear_con_vencidos),
        dias_gracia_mora: Number(r.dias_gracia_mora || 0),
        estado_credito: String(r.estado_credito || 'NORMAL').toUpperCase()
      }
    })
  },

  async actualizarLineaCredito({
    clienteId,
    payload = {},
    userId,
    empresaId = null,
    branchId = null,
    esSuperAdmin = false,
    ipOrigen = null
  }) {
    const CLIENTE_VARIOS_ID = '00000000-0000-0000-0000-000000000000'
    const ESTADOS_VALIDOS = new Set(['NORMAL', 'OBSERVADO', 'BLOQUEADO'])

    if (String(clienteId || '').trim() === CLIENTE_VARIOS_ID) {
      throw createHttpError('El cliente genérico del sistema (VARIOS) no tiene línea de crédito configurable.', 403)
    }

    if (!userId) {
      throw createHttpError('Usuario autenticado requerido para auditar el cambio de línea de crédito.', 401)
    }

    const motivo = String(payload.motivo || '').trim()
    if (motivo.length < 5) {
      throw createHttpError('Debe ingresar un motivo de al menos 5 caracteres para auditar el cambio de línea de crédito.', 400)
    }

    const hasLimite = payload.limite_credito !== undefined && payload.limite_credito !== ''
    let limiteCreditoVal
    if (hasLimite) {
      limiteCreditoVal = Number(payload.limite_credito)
      if (!Number.isFinite(limiteCreditoVal) || limiteCreditoVal < 0) {
        throw createHttpError('El límite de crédito debe ser un monto mayor o igual a 0 (0 = crédito libre).', 400)
      }
    }

    const estadoNuevo = payload.estado_credito !== undefined && payload.estado_credito !== ''
      ? String(payload.estado_credito).trim().toUpperCase()
      : undefined
    if (estadoNuevo !== undefined && !ESTADOS_VALIDOS.has(estadoNuevo)) {
      throw createHttpError('Estado de crédito inválido. Valores permitidos: NORMAL, OBSERVADO, BLOQUEADO.', 400)
    }

    const parseEntero = (raw, label, min) => {
      if (raw === undefined || raw === '' || raw === null) return undefined
      const num = Number(raw)
      if (!Number.isFinite(num) || !Number.isInteger(num) || num < min) {
        throw createHttpError(`${label} debe ser un número entero mayor o igual a ${min}.`, 400)
      }
      return num
    }

    const diasPactadoInput = parseEntero(payload.dias_credito_pactado, 'Los días de crédito por defecto', 1)
    const diasMaxInput = parseEntero(payload.dias_credito_max, 'El máximo de días de crédito', 0)
    const cuotasDefaultInput = parseEntero(payload.cantidad_cuotas, 'Las cuotas por defecto', 1)
    const cuotasMaxInput = parseEntero(payload.cuotas_max, 'El máximo de cuotas', 0)
    const diasGraciaInput = parseEntero(payload.dias_gracia_mora, 'Los días de gracia por mora', 0)
    const bloquearVencidosInput = payload.bloquear_con_vencidos !== undefined
      ? Boolean(payload.bloquear_con_vencidos)
      : undefined

    const targetEmpresaId = await this.resolverEmpresaId({ empresaId, branchId })
    const { factorPrecio } = await getFactores()

    return db.transaction(async (tx) => {
      const cli = await repo.obtenerClienteCreditoForUpdateTx(tx, clienteId)
      if (!cli) {
        throw createHttpError('Cliente no encontrado.', 404)
      }

      if (!esSuperAdmin && cli.empresa_id === null) {
        throw createHttpError('No tiene permisos para modificar clientes globales del sistema.', 403)
      }
      if (!esSuperAdmin && targetEmpresaId && cli.empresa_id !== targetEmpresaId) {
        throw createHttpError('No tiene permisos para modificar la línea de crédito de un cliente de otra empresa.', 403)
      }
      if (cli.activo === false) {
        throw createHttpError('No se puede modificar la línea de crédito de un cliente suspendido. Reactívelo primero.', 409)
      }

      const limiteAnteriorInt = Number(cli.limite_credito_int || 0)
      const limiteNuevoInt = hasLimite ? toPrecioInt(limiteCreditoVal, factorPrecio) : limiteAnteriorInt
      const estadoAnterior = String(cli.estado_credito || 'NORMAL').toUpperCase()
      const estadoFinal = estadoNuevo !== undefined ? estadoNuevo : estadoAnterior
      const diasPactadoFinal = diasPactadoInput !== undefined ? diasPactadoInput : Number(cli.dias_credito_pactado || 30)
      const diasMaxAnterior = Number(cli.dias_credito_max || 0)
      const diasMaxFinal = diasMaxInput !== undefined ? diasMaxInput : diasMaxAnterior
      const cuotasDefaultFinal = cuotasDefaultInput !== undefined ? cuotasDefaultInput : Number(cli.cantidad_cuotas || 1)
      const cuotasMaxAnterior = Number(cli.cuotas_max || 0)
      const cuotasMaxFinal = cuotasMaxInput !== undefined ? cuotasMaxInput : cuotasMaxAnterior
      const bloquearAnterior = Boolean(cli.bloquear_con_vencidos)
      const bloquearFinal = bloquearVencidosInput !== undefined ? bloquearVencidosInput : bloquearAnterior
      const graciaAnterior = Number(cli.dias_gracia_mora || 0)
      const graciaFinal = diasGraciaInput !== undefined ? diasGraciaInput : graciaAnterior

      if (diasMaxFinal > 0 && diasPactadoFinal > diasMaxFinal) {
        throw createHttpError(
          `Los días de crédito por defecto (${diasPactadoFinal}) no pueden superar el máximo autorizado (${diasMaxFinal}).`,
          400
        )
      }
      if (cuotasMaxFinal > 0 && cuotasDefaultFinal > cuotasMaxFinal) {
        throw createHttpError(
          `Las cuotas por defecto (${cuotasDefaultFinal}) no pueden superar el máximo autorizado (${cuotasMaxFinal}).`,
          400
        )
      }

      const updated = await repo.actualizarLineaCreditoTx(tx, clienteId, {
        limite_credito_int: limiteNuevoInt,
        estado_credito: estadoFinal,
        dias_credito_pactado: diasPactadoFinal,
        dias_credito_max: diasMaxFinal,
        cantidad_cuotas: cuotasDefaultFinal,
        cuotas_max: cuotasMaxFinal,
        bloquear_con_vencidos: bloquearFinal,
        dias_gracia_mora: graciaFinal
      })

      let accion = 'ACTUALIZAR_LINEA'
      if (estadoFinal !== estadoAnterior) {
        if (estadoFinal === 'BLOQUEADO') accion = 'BLOQUEAR_CREDITO'
        else if (estadoFinal === 'OBSERVADO') accion = 'OBSERVAR_CREDITO'
        else if (estadoFinal === 'NORMAL') accion = 'REACTIVAR_CREDITO'
      }

      const aud = await repo.insertarAuditoriaLineaCreditoTx(tx, {
        empresa_id: cli.empresa_id || targetEmpresaId,
        cliente_id: clienteId,
        usuario_id: userId,
        accion,
        limite_anterior_int: limiteAnteriorInt,
        limite_nuevo_int: limiteNuevoInt,
        estado_anterior: estadoAnterior,
        estado_nuevo: estadoFinal,
        dias_max_anterior: diasMaxAnterior,
        dias_max_nuevo: diasMaxFinal,
        cuotas_max_anterior: cuotasMaxAnterior,
        cuotas_max_nuevo: cuotasMaxFinal,
        bloquear_vencidos_anterior: bloquearAnterior,
        bloquear_vencidos_nuevo: bloquearFinal,
        dias_gracia_anterior: graciaAnterior,
        dias_gracia_nuevo: graciaFinal,
        motivo,
        metadata: {
          dias_credito_pactado_anterior: Number(cli.dias_credito_pactado || 30),
          dias_credito_pactado_nuevo: diasPactadoFinal,
          cantidad_cuotas_anterior: Number(cli.cantidad_cuotas || 1),
          cantidad_cuotas_nuevo: cuotasDefaultFinal
        },
        ip_origen: ipOrigen
      })

      const usadoInt = Number(updated?.saldo_utilizado_int ?? cli.saldo_utilizado_int ?? 0)
      return {
        ...updated,
        limite_credito: toPrecioVisual(limiteNuevoInt, factorPrecio),
        saldo_utilizado: toPrecioVisual(usadoInt, factorPrecio),
        saldo_disponible: limiteNuevoInt > 0 ? toPrecioVisual(limiteNuevoInt - usadoInt, factorPrecio) : null,
        credito_libre: limiteNuevoInt === 0,
        auditoria_id: aud?.id || null
      }
    })
  },

  async listarAuditoriaLineaCredito(clienteId, { empresaId = null, branchId = null, esSuperAdmin = false } = {}) {
    const targetEmpresaId = await this.resolverEmpresaId({ empresaId, branchId })
    const cli = await repo.obtenerClienteBasicoCredito(clienteId)
    if (!cli) {
      throw createHttpError('Cliente no encontrado.', 404)
    }
    if (!esSuperAdmin && targetEmpresaId && cli.empresa_id !== targetEmpresaId) {
      throw createHttpError('Sin acceso al historial crediticio de este cliente.', 403)
    }

    const { factorPrecio } = await getFactores()
    const rows = await repo.listarAuditoriaLineaCredito(clienteId, {
      empresaId: targetEmpresaId,
      esSuperAdmin
    })

    return rows.map((r) => ({
      ...r,
      limite_anterior: toPrecioVisual(Number(r.limite_anterior_int || 0), factorPrecio),
      limite_nuevo: toPrecioVisual(Number(r.limite_nuevo_int || 0), factorPrecio)
    }))
  }
}

module.exports = cuentasPorCobrarService
