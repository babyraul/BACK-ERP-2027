'use strict'

const { eq, and, sql } = require('drizzle-orm')
const { db } = require('../../../db')
const schema = require('../../../db/schema')
const repo = require('../repositories/cajaChica.repository')
const notificacionesService = require('../../notificaciones/services/notificaciones.service')
const cuentasPorPagarService = require('../../cuentasPorPagar/services/cuentasPorPagar.service')
const { getFactores, toPrecioInt, toPrecioVisual } = require('../../../utils/factores')
const {
  getFechaLimaIso,
  validarDesgloseTributario,
  normalizarMetodoPagoCajaChica,
  validarTransicionRevisionCajaChica,
} = require('../../../utils/Operaciones')
const {
  TIPOS_INGRESO_PERMITIDOS,
  ESTADOS_REVISION_PERMITIDOS,
  ORIGENES_REPOSICION_PERMITIDOS,
  TIPOS_COMPROBANTE_FORMAL,
  METODO_EFECTIVO,
  createError,
  esMetodoEfectivo,
  puedeAdministrarCaja,
  puedeRevisarMovimiento,
  puedeAutoAprobarRevision,
  validarPoliticasEgreso,
  validarAutorizacionResponsable,
  validarAnulacionMovimiento,
  formatearMovimientoVisual,
} = require('./cajaChica.helpers')

class CajaChicaMovimientosService {
  /**
   * R90 / R96 / R197 / R198 / R199 / R201: Registra un egreso con políticas, anti-duplicidad global y alerta de saldo mínimo.
   */
  async registrarEgreso(payload, user, ipOrigen) {
    const {
      branchId,
      sesionId,
      total,
      subtotal = 0,
      igv = 0,
      concepto,
      tipoComprobanteId,
      serie,
      correlativo,
      metodoPagoId = METODO_EFECTIVO,
      proveedorId,
      proveedorRuc,
      proveedorNombre,
      categoriaId,
      areaDestino,
      fechaComprobante,
      fotoComprobante,
      archivoPdf,
      observacion,
      montoMinimoSustento = 0,
      idempotencyKey,
    } = payload

    if (!concepto || !String(concepto).trim()) {
      throw createError(400, 'El concepto del egreso es obligatorio (R90)', 'CAJA_CHICA_CONCEPTO_REQUERIDO')
    }

    const { factorPrecio: factor } = await getFactores()
    const totalInt = toPrecioInt(total, factor)
    const subtotalInt = subtotal ? toPrecioInt(subtotal, factor) : 0
    const igvInt = igv ? toPrecioInt(igv, factor) : 0
    validarDesgloseTributario({ subtotalInt, igvInt, totalInt })

    const umbralSustentoPayloadInt = montoMinimoSustento > 0 ? toPrecioInt(montoMinimoSustento, factor) : 0
    const tieneComprobante = Boolean(tipoComprobanteId && serie && correlativo)
    const tieneAdjunto = Boolean(fotoComprobante || archivoPdf)
    if (umbralSustentoPayloadInt > 0 && totalInt >= umbralSustentoPayloadInt && !tieneComprobante && !tieneAdjunto) {
      throw createError(
        400,
        'El egreso supera el monto mínimo sin comprobante y requiere sustento documentario o adjunto (R90)',
        'CAJA_CHICA_SUSTENTO_REQUERIDO'
      )
    }

    const fechaCompFinal = fechaComprobante ? String(fechaComprobante).slice(0, 10) : getFechaLimaIso()
    const empresaIdResuelta = user?.empresa_id || (await repo.obtenerEmpresaIdPorBranch(db, branchId))
    const bloqueaBancarizacion = await repo.verificarConfiguracionEmpresa(
      db,
      empresaIdResuelta,
      'CAJA_CHICA_BLOQUEAR_BANCARIZACION'
    )

    const resultado = await db.transaction(async (tx) => {
      const sesion = await repo.obtenerSesionForUpdate(tx, sesionId, branchId)
      if (!sesion) throw createError(404, 'Sesión de caja chica no encontrada', 'CAJA_CHICA_SESION_NOT_FOUND')
      if (sesion.estado !== 'ABIERTA') {
        throw createError(400, 'No se pueden registrar egresos en una sesión CERRADA (R90)', 'CAJA_CHICA_SESION_CERRADA')
      }

      const caja = await repo.obtenerCajaForUpdate(tx, sesion.caja_chica_id, branchId)
      validarAutorizacionResponsable(caja, user)

      let categoria = null
      if (categoriaId) {
        categoria = await repo.obtenerCategoriaPorId(tx, categoriaId, empresaIdResuelta)
        if (!categoria || !categoria.activo) {
          throw createError(400, 'Categoría de gasto inválida o inactiva (R197)', 'CAJA_CHICA_CAT_INVALIDA')
        }
      }

      const metodoNorm = normalizarMetodoPagoCajaChica(metodoPagoId)
      const politicaRes = validarPoliticasEgreso({
        totalInt,
        caja,
        categoria,
        user,
        bloqueaBancarizacion,
        tieneComprobante,
        tieneAdjunto,
        esEfectivo: esMetodoEfectivo(metodoNorm),
        factor,
      })

      let rucFinal = proveedorRuc ? String(proveedorRuc).trim() : null
      if (!rucFinal && proveedorId) {
        const [prov] = await tx
          .select({ ruc: schema.proveedores.ruc })
          .from(schema.proveedores)
          .where(eq(schema.proveedores.id, proveedorId))
          .limit(1)
        rucFinal = prov?.ruc || null
      }

      // R199: Anti-duplicidad global de comprobantes formales (Caja Chica <-> Compras)
      if (tipoComprobanteId && TIPOS_COMPROBANTE_FORMAL.has(String(tipoComprobanteId).trim()) && serie && correlativo && rucFinal) {
        const dup = await repo.buscarComprobanteDuplicadoEmpresaTx(tx, {
          empresaId: empresaIdResuelta,
          proveedorRuc: rucFinal,
          tipoComprobanteId,
          serie,
          correlativo,
        })
        if (dup) {
          throw createError(
            409,
            `El comprobante ${tipoComprobanteId} ${String(serie).toUpperCase()}-${correlativo} del RUC ${rucFinal} ya fue registrado en ${dup.origen === 'COMPRA' ? 'Compras' : 'Caja Chica'} (R199)`,
            'CAJA_CHICA_COMPROBANTE_DUPLICADO'
          )
        }
      }

      if (totalInt > caja.monto_actual) {
        throw createError(
          400,
          `Saldo insuficiente en caja chica. Disponible: ${toPrecioVisual(caja.monto_actual, factor)}, Solicitado: ${toPrecioVisual(totalInt, factor)} (R90)`,
          'CAJA_CHICA_SALDO_INSUFICIENTE'
        )
      }

      await repo.obtenerSaldosCajaForUpdateTx(tx, caja.id, caja.monto_actual)
      const ajusteSaldo = await repo.ajustarSaldoMetodoTx(tx, {
        cajaChicaId: caja.id,
        metodoPagoId: metodoNorm,
        deltaInt: -totalInt,
      })
      if (!ajusteSaldo.ok) {
        throw createError(
          400,
          `Saldo insuficiente en el método de pago seleccionado (${toPrecioVisual(ajusteSaldo.saldo_actual, factor)} disponible, solicitado ${toPrecioVisual(totalInt, factor)}) (R90/R190)`,
          'CAJA_CHICA_SALDO_METODO_INSUFICIENTE'
        )
      }

      const saldoAnterior = caja.monto_actual
      const saldoNuevo = saldoAnterior - totalInt
      const nuevoGastado = (Number(sesion.monto_gastado) || 0) + totalInt

      const movimiento = await repo.insertarMovimientoTx(tx, {
        branch_id: branchId,
        caja_chica_sesion_id: sesion.id,
        usuario_id: user.id,
        tipo_movimiento: 'EGRESO',
        comprobante_id: null,
        tipo_comprobante_id: tipoComprobanteId || null,
        serie: serie ? String(serie).trim().toUpperCase() : null,
        correlativo: correlativo ? String(correlativo).trim() : null,
        metodo_pago_id: metodoNorm,
        banco_id: null,
        numero_operacion: null,
        proveedor_id: proveedorId || null,
        proveedor_ruc: rucFinal,
        proveedor_nombre: proveedorNombre ? String(proveedorNombre).trim() : null,
        categoria_id: categoriaId || null,
        area_destino: areaDestino ? String(areaDestino).trim() : null,
        fecha_comprobante: fechaCompFinal,
        subtotal: subtotalInt,
        igv: igvInt,
        total: totalInt,
        concepto: String(concepto).trim(),
        foto_comprobante: fotoComprobante || null,
        archivo_pdf: archivoPdf || null,
        observacion: observacion ? String(observacion).trim() : null,
        idempotency_key: idempotencyKey || null,
        estado: 'APROBADO',
      })

      await repo.actualizarCajaTx(tx, caja.id, { monto_actual: saldoNuevo })
      await repo.actualizarSesionTx(tx, sesion.id, { monto_gastado: nuevoGastado })

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        caja_chica_id: caja.id,
        caja_chica_sesion_id: sesion.id,
        movimiento_id: movimiento.id,
        usuario_id: user.id,
        accion: 'EGRESO',
        saldo_anterior: saldoAnterior,
        monto_afectado: totalInt,
        saldo_nuevo: saldoNuevo,
        estado_anterior: 'ABIERTA',
        estado_nuevo: 'ABIERTA',
        motivo: movimiento.concepto,
        metadata: {
          tipo_comprobante_id: movimiento.tipo_comprobante_id,
          serie: movimiento.serie,
          correlativo: movimiento.correlativo,
          proveedor_id: movimiento.proveedor_id,
          proveedor_ruc: rucFinal,
          categoria_id: movimiento.categoria_id,
          area_destino: movimiento.area_destino,
          subtotal: subtotalInt,
          igv: igvInt,
        },
        ip_origen: ipOrigen || null,
      })

      return { movimiento, saldoNuevo, caja, alertaBancarizacion: politicaRes.alerta_bancarizacion }
    })

    // R201: Alerta no bloqueante cuando el saldo disponible cae por debajo del porcentaje configurado
    const pctAlerta = Number(resultado.caja.porcentaje_alerta_reposicion || 0)
    const simboloAlerta = String(resultado.caja.moneda_id || 'PEN').toUpperCase() === 'USD' ? 'US$' : 'S/'
    const umbralAlertaInt = Math.round((Number(resultado.caja.monto_fondo_fijo || 0) * pctAlerta) / 100)
    const alertaSaldoMinimo = pctAlerta > 0 && resultado.saldoNuevo <= umbralAlertaInt
    if (alertaSaldoMinimo) {
      await notificacionesService.emitirSeguro({
        empresaId: empresaIdResuelta,
        branchId,
        categoria: 'CAJA_CHICA_SALDO_MINIMO',
        severidad: resultado.saldoNuevo === 0 ? 'CRITICAL' : 'WARNING',
        tipo: resultado.saldoNuevo === 0 ? 'error' : 'warning',
        titulo: `Saldo bajo en Caja Chica: ${resultado.caja.nombre}`,
        mensaje: `Saldo disponible ${simboloAlerta} ${toPrecioVisual(resultado.saldoNuevo, factor)} (umbral ${pctAlerta}%: ${simboloAlerta} ${toPrecioVisual(umbralAlertaInt, factor)}). Requiere reposición.`,
        entidadTipo: 'caja_chica',
        entidadId: resultado.caja.id,
        claveDeduplicacion: `CC_SALDO_MIN:${resultado.caja.id}`,
        accionUrl: '/caja-chica',
        metadata: {
          caja_chica_id: resultado.caja.id,
          saldo_actual: toPrecioVisual(resultado.saldoNuevo, factor),
          fondo_fijo: toPrecioVisual(resultado.caja.monto_fondo_fijo, factor),
        },
      })
    }

    return {
      movimiento: formatearMovimientoVisual(resultado.movimiento, factor),
      saldo_actual: toPrecioVisual(resultado.saldoNuevo, factor),
      alerta_bancarizacion: resultado.alertaBancarizacion,
      alerta_saldo_minimo: alertaSaldoMinimo,
    }
  }

  /**
   * R91 / R96 / R202: Registra un ingreso (REEMBOLSO, DEVOLUCION o EXTORNO) conectado opcionalmente a Caja POS o Banco.
   */
  async registrarIngreso(payload, user, ipOrigen) {
    const {
      branchId,
      sesionId,
      tipoMovimiento = 'REEMBOLSO',
      origenReposicion = null,
      total,
      concepto,
      metodoPagoId = METODO_EFECTIVO,
      bancoId,
      numeroOperacion,
      categoriaId,
      areaDestino,
      fechaComprobante,
      fotoComprobante,
      archivoPdf,
      observacion,
      idempotencyKey,
    } = payload

    const tipoNorm = String(tipoMovimiento).toUpperCase()
    if (!TIPOS_INGRESO_PERMITIDOS.has(tipoNorm)) {
      throw createError(
        400,
        'Tipo de ingreso inválido. Use REEMBOLSO, INGRESO, DEVOLUCION o EXTORNO (R91)',
        'CAJA_CHICA_TIPO_INGRESO_INVALIDO'
      )
    }
    if (!concepto || !String(concepto).trim()) {
      throw createError(400, 'El concepto/origen del ingreso es obligatorio (R91)', 'CAJA_CHICA_CONCEPTO_REQUERIDO')
    }

    const origenRepNorm = origenReposicion
      ? String(origenReposicion).trim().toUpperCase()
      : !esMetodoEfectivo(metodoPagoId)
        ? 'BANCO'
        : 'EXTERNO'
    if (!ORIGENES_REPOSICION_PERMITIDOS.has(origenRepNorm)) {
      throw createError(
        400,
        'origen_reposicion inválido. Use CAJA_TURNO, BANCO o EXTERNO (R202)',
        'CAJA_CHICA_ORIGEN_REPOSICION_INVALIDO'
      )
    }

    const metodoNorm =
      tipoNorm === 'REEMBOLSO' && origenRepNorm === 'CAJA_TURNO'
        ? METODO_EFECTIVO
        : normalizarMetodoPagoCajaChica(metodoPagoId)

    const requiereDatosBanco =
      tipoNorm === 'REEMBOLSO' && (origenRepNorm === 'BANCO' || !esMetodoEfectivo(metodoNorm))
    if (requiereDatosBanco && (!bancoId || !numeroOperacion || !String(numeroOperacion).trim())) {
      throw createError(
        400,
        'Para reposiciones vía transferencia bancaria se exige banco_id y numero_operacion (R91/R190)',
        'CAJA_CHICA_DATOS_BANCO_REQUERIDOS'
      )
    }
    if (!esMetodoEfectivo(metodoNorm) && (!numeroOperacion || !String(numeroOperacion).trim())) {
      throw createError(
        400,
        'Todo ingreso por medio digital o bancario requiere N° de operación / referencia (R190)',
        'CAJA_CHICA_OPERACION_REQUERIDA'
      )
    }

    const { factorPrecio: factor } = await getFactores()
    const totalInt = toPrecioInt(total, factor)
    if (totalInt <= 0) {
      throw createError(400, 'El monto del ingreso debe ser mayor a 0 (R91)', 'CAJA_CHICA_MONTO_INVALIDO')
    }

    const fechaCompFinal = fechaComprobante ? String(fechaComprobante).slice(0, 10) : getFechaLimaIso()
    const resultado = await db.transaction(async (tx) => {
      const sesion = await repo.obtenerSesionForUpdate(tx, sesionId, branchId)
      if (!sesion) throw createError(404, 'Sesión de caja chica no encontrada', 'CAJA_CHICA_SESION_NOT_FOUND')
      if (sesion.estado !== 'ABIERTA') {
        throw createError(400, 'No se pueden registrar ingresos en una sesión CERRADA (R91)', 'CAJA_CHICA_SESION_CERRADA')
      }

      const caja = await repo.obtenerCajaForUpdate(tx, sesion.caja_chica_id, branchId)
      validarAutorizacionResponsable(caja, user)

      if (bancoId) {
        const banco = await repo.obtenerBancoActivoTx(tx, bancoId, branchId)
        if (!banco) {
          throw createError(400, 'La cuenta bancaria seleccionada no existe o no pertenece a la sucursal (R190)', 'CAJA_CHICA_BANCO_INVALIDO')
        }
        if (banco.tipo_moneda && String(banco.tipo_moneda).toUpperCase() !== String(caja.moneda_id || 'PEN').toUpperCase()) {
          throw createError(
            400,
            `La moneda de la cuenta bancaria (${banco.tipo_moneda}) no coincide con la moneda de la caja chica (${caja.moneda_id}) (R201)`,
            'CAJA_CHICA_MONEDA_BANCO_DIFERENTE'
          )
        }
      }

      await repo.obtenerSaldosCajaForUpdateTx(tx, caja.id, caja.monto_actual)

      const saldoAnterior = caja.monto_actual
      const saldoNuevo = saldoAnterior + totalInt

      if (tipoNorm === 'REEMBOLSO' && saldoNuevo > caja.monto_fondo_fijo && !puedeAdministrarCaja(user)) {
        throw createError(
          400,
          `La reposición supera el tope de fondo fijo (${toPrecioVisual(caja.monto_fondo_fijo, factor)}). Requiere permiso caja_chica.administrar (R91)`,
          'CAJA_CHICA_EXCEDE_FONDO_FIJO'
        )
      }

      // R202: Reposición atómica desde turno abierto de Caja POS (EGRESO en caja_movimientos)
      let cajaMovimientoOrigenId = null
      if (tipoNorm === 'REEMBOLSO' && origenRepNorm === 'CAJA_TURNO') {
        const [turno] = await tx
          .select()
          .from(schema.caja_turnos)
          .where(and(eq(schema.caja_turnos.branch_id, branchId), eq(schema.caja_turnos.estado, 'ABIERTA')))
          .for('update')
          .limit(1)
        if (!turno) {
          throw createError(400, 'No existe un turno ABIERTA en Caja POS para reponer desde CAJA_TURNO (R202)', 'CAJA_TURNO_NO_ABIERTO')
        }

        const [resumen] = await tx
          .select({ monto_apertura: schema.caja_turnos_resumen.monto_apertura })
          .from(schema.caja_turnos_resumen)
          .where(eq(schema.caja_turnos_resumen.caja_turno_id, turno.id))
          .limit(1)
        const [ventasEf] = await tx
          .select({ total: sql`COALESCE(SUM(${schema.ventas_pagos.monto}), 0)::bigint` })
          .from(schema.ventas_pagos)
          .innerJoin(schema.ventas, eq(schema.ventas_pagos.venta_id, schema.ventas.id))
          .where(
            and(
              eq(schema.ventas.caja_turno_id, turno.id),
              sql`${schema.ventas.estado} <> 'ANULADO'`,
              sql`${schema.ventas_pagos.estado} <> 'ANULADO'`,
              sql`CAST(${schema.ventas_pagos.metodo_pago_id} AS text) IN ('1', '01')`
            )
          )
        const [movsNet] = await tx
          .select({
            neto: sql`COALESCE(SUM(CASE WHEN ${schema.caja_movimientos.tipo_movimiento} = 'INGRESO' THEN ${schema.caja_movimientos.monto_total} WHEN ${schema.caja_movimientos.tipo_movimiento} = 'EGRESO' THEN -${schema.caja_movimientos.monto_total} ELSE 0 END), 0)::bigint`,
          })
          .from(schema.caja_movimientos)
          .where(eq(schema.caja_movimientos.caja_turno_id, turno.id))

        const efectivoDisponibleInt =
          Number(resumen?.monto_apertura || 0) + Number(ventasEf?.total || 0) + Number(movsNet?.neto || 0)
        if (efectivoDisponibleInt < totalInt) {
          throw createError(
            409,
            `Saldo insuficiente en gaveta de Caja POS (${toPrecioVisual(efectivoDisponibleInt, factor)}) para reponer Caja Chica (R202)`,
            'CAJA_TURNO_SALDO_INSUFICIENTE'
          )
        }

        const [movPos] = await tx
          .insert(schema.caja_movimientos)
          .values({
            branch_id: branchId,
            caja_turno_id: turno.id,
            usuario_id: user.id,
            tipo_movimiento: 'EGRESO',
            concepto: `REPOSICION CAJA CHICA: ${caja.nombre}`,
            monto_total: totalInt,
            observacion: observacion ? String(observacion).trim() : String(concepto).trim(),
          })
          .returning({ id: schema.caja_movimientos.id })
        cajaMovimientoOrigenId = movPos.id
      }

      const nuevoReembolsado =
        tipoNorm === 'REEMBOLSO'
          ? (Number(sesion.monto_reembolsado) || 0) + totalInt
          : Number(sesion.monto_reembolsado) || 0

      const movimiento = await repo.insertarMovimientoTx(tx, {
        branch_id: branchId,
        caja_chica_sesion_id: sesion.id,
        usuario_id: user.id,
        tipo_movimiento: tipoNorm,
        comprobante_id: null,
        metodo_pago_id: metodoNorm,
        banco_id: bancoId || null,
        numero_operacion: numeroOperacion ? String(numeroOperacion).trim() : null,
        origen_reposicion: tipoNorm === 'REEMBOLSO' ? origenRepNorm : null,
        caja_movimiento_origen_id: cajaMovimientoOrigenId,
        categoria_id: categoriaId || null,
        area_destino: areaDestino ? String(areaDestino).trim() : null,
        fecha_comprobante: fechaCompFinal,
        subtotal: 0,
        igv: 0,
        total: totalInt,
        concepto: String(concepto).trim(),
        foto_comprobante: fotoComprobante || null,
        archivo_pdf: archivoPdf || null,
        observacion: observacion ? String(observacion).trim() : null,
        idempotency_key: idempotencyKey || null,
        estado: 'APROBADO',
      })

      await repo.ajustarSaldoMetodoTx(tx, {
        cajaChicaId: caja.id,
        metodoPagoId: metodoNorm,
        deltaInt: totalInt,
      })
      await repo.actualizarCajaTx(tx, caja.id, { monto_actual: saldoNuevo })
      if (tipoNorm === 'REEMBOLSO') {
        await repo.actualizarSesionTx(tx, sesion.id, { monto_reembolsado: nuevoReembolsado })
      }

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        caja_chica_id: caja.id,
        caja_chica_sesion_id: sesion.id,
        movimiento_id: movimiento.id,
        usuario_id: user.id,
        accion: tipoNorm,
        saldo_anterior: saldoAnterior,
        monto_afectado: totalInt,
        saldo_nuevo: saldoNuevo,
        estado_anterior: 'ABIERTA',
        estado_nuevo: 'ABIERTA',
        motivo: movimiento.concepto,
        metadata: {
          origen_reposicion: movimiento.origen_reposicion,
          caja_movimiento_origen_id: cajaMovimientoOrigenId,
          metodo_pago_id: movimiento.metodo_pago_id,
          banco_id: movimiento.banco_id,
          numero_operacion: movimiento.numero_operacion,
          excede_fondo_fijo: saldoNuevo > caja.monto_fondo_fijo,
        },
        ip_origen: ipOrigen || null,
      })

      return { movimiento, saldoNuevo, caja }
    })

    // R144 / R201: Auto-resolver alerta de saldo mínimo si el fondo superó el umbral
    const pctAlerta = Number(resultado.caja.porcentaje_alerta_reposicion || 0)
    const umbralAlertaInt = Math.round((Number(resultado.caja.monto_fondo_fijo || 0) * pctAlerta) / 100)
    if (resultado.saldoNuevo > umbralAlertaInt) {
      await notificacionesService.autoResolverSeguro({
        entidadTipo: 'caja_chica',
        entidadId: resultado.caja.id,
        categoria: 'CAJA_CHICA_SALDO_MINIMO',
      })
    }

    return {
      movimiento: formatearMovimientoVisual(resultado.movimiento, factor),
      saldo_actual: toPrecioVisual(resultado.saldoNuevo, factor),
      excede_fondo_fijo: resultado.saldoNuevo > resultado.caja.monto_fondo_fijo,
    }
  }

  /**
   * R92 / R94 / R96: Anulación lógica (soft-delete) de un movimiento directo en sesión ABIERTA.
   */
  async anularMovimiento({ branchId, movimientoId, motivo }, user, ipOrigen) {
    if (!motivo || !String(motivo).trim()) {
      throw createError(400, 'Debe especificar un motivo para anular el movimiento (R94)', 'CAJA_CHICA_MOTIVO_REQUERIDO')
    }
    const { factorPrecio: factor } = await getFactores()

    const resultado = await db.transaction(async (tx) => {
      const movimiento = await repo.obtenerMovimientoForUpdate(tx, movimientoId, branchId)
      const sesion = movimiento
        ? await repo.obtenerSesionForUpdate(tx, movimiento.caja_chica_sesion_id, branchId)
        : null

      validarAnulacionMovimiento(movimiento, sesion)

      const caja = await repo.obtenerCajaForUpdate(tx, sesion.caja_chica_id, branchId)
      validarAutorizacionResponsable(caja, user)

      const esEgreso = movimiento.tipo_movimiento === 'EGRESO'
      const metodoMov = normalizarMetodoPagoCajaChica(movimiento.metodo_pago_id)
      const saldoAnterior = caja.monto_actual
      const saldoNuevo = esEgreso ? saldoAnterior + movimiento.total : saldoAnterior - movimiento.total

      if (saldoNuevo < 0) {
        throw createError(
          409,
          'No se puede anular este ingreso porque el efectivo ya fue gastado y dejaría saldo negativo (R90/R94)',
          'CAJA_CHICA_SALDO_NEGATIVO_ANULACION'
        )
      }

      await repo.obtenerSaldosCajaForUpdateTx(tx, caja.id, caja.monto_actual)
      const ajusteSaldo = await repo.ajustarSaldoMetodoTx(tx, {
        cajaChicaId: caja.id,
        metodoPagoId: metodoMov,
        deltaInt: esEgreso ? movimiento.total : -movimiento.total,
      })
      if (!ajusteSaldo.ok) {
        throw createError(
          409,
          'No se puede anular este ingreso porque el sub-saldo del método de pago ya fue gastado y dejaría saldo negativo (R90/R94/R190)',
          'CAJA_CHICA_SALDO_NEGATIVO_ANULACION'
        )
      }

      // R202: Si se anula una reposición originada en CAJA_TURNO, revertir atómicamente en el turno POS abierto
      let cajaMovimientoReversionId = null
      if (
        movimiento.tipo_movimiento === 'REEMBOLSO' &&
        movimiento.origen_reposicion === 'CAJA_TURNO' &&
        movimiento.caja_movimiento_origen_id
      ) {
        const [movPosOrigen] = await tx
          .select()
          .from(schema.caja_movimientos)
          .where(eq(schema.caja_movimientos.id, movimiento.caja_movimiento_origen_id))
          .limit(1)
        if (movPosOrigen) {
          const [turnoPos] = await tx
            .select()
            .from(schema.caja_turnos)
            .where(eq(schema.caja_turnos.id, movPosOrigen.caja_turno_id))
            .for('update')
            .limit(1)
          if (!turnoPos || turnoPos.estado !== 'ABIERTA') {
            throw createError(
              409,
              'No se puede anular esta reposición porque el turno de Caja POS de origen ya fue cerrado (R202)',
              'CAJA_TURNO_ORIGEN_CERRADO'
            )
          }
          const [revPos] = await tx
            .insert(schema.caja_movimientos)
            .values({
              branch_id: branchId,
              caja_turno_id: turnoPos.id,
              usuario_id: user.id,
              tipo_movimiento: 'INGRESO',
              concepto: `REVERSION REPOSICION CAJA CHICA: ${caja.nombre}`,
              monto_total: movimiento.total,
              observacion: `Anulación en Caja Chica: ${String(motivo).trim()}`,
            })
            .returning({ id: schema.caja_movimientos.id })
          cajaMovimientoReversionId = revPos.id
        }
      }

      const observacionNueva = [movimiento.observacion, `ANULADO: ${String(motivo).trim()}`]
        .filter(Boolean)
        .join(' | ')

      const anulado = await repo.anularMovimientoCondicionalTx(tx, movimiento.id, observacionNueva)
      if (!anulado) {
        throw createError(409, 'El movimiento ya fue anulado concurrentemente (R94)', 'CAJA_CHICA_MOV_YA_ANULADO')
      }

      await repo.actualizarCajaTx(tx, caja.id, { monto_actual: saldoNuevo })

      if (esEgreso) {
        const nuevoGastado = Math.max(0, (Number(sesion.monto_gastado) || 0) - movimiento.total)
        await repo.actualizarSesionTx(tx, sesion.id, { monto_gastado: nuevoGastado })
      } else if (movimiento.tipo_movimiento === 'REEMBOLSO') {
        const nuevoReembolsado = Math.max(0, (Number(sesion.monto_reembolsado) || 0) - movimiento.total)
        await repo.actualizarSesionTx(tx, sesion.id, { monto_reembolsado: nuevoReembolsado })
      }

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        caja_chica_id: caja.id,
        caja_chica_sesion_id: sesion.id,
        movimiento_id: movimiento.id,
        usuario_id: user.id,
        accion: 'ANULACION_MOVIMIENTO',
        saldo_anterior: saldoAnterior,
        monto_afectado: movimiento.total,
        saldo_nuevo: saldoNuevo,
        estado_anterior: 'APROBADO',
        estado_nuevo: 'ANULADO',
        motivo: String(motivo).trim(),
        metadata: {
          tipo_movimiento_original: movimiento.tipo_movimiento,
          concepto_original: movimiento.concepto,
          metodo_pago_id: metodoMov,
          caja_movimiento_reversion_id: cajaMovimientoReversionId,
        },
        ip_origen: ipOrigen || null,
      })

      return { anulado, saldoNuevo }
    })

    return {
      movimiento: formatearMovimientoVisual(resultado.anulado, factor),
      saldo_actual: toPrecioVisual(resultado.saldoNuevo, factor),
    }
  }

  async listarMovimientos(filtros) {
    const { factorPrecio: factor } = await getFactores()
    const rows = await repo.listarMovimientos(filtros)
    return rows.map((r) => formatearMovimientoVisual(r, factor))
  }

  async revisarMovimiento({ branchId, movimientoId, estadoRevision, notaRevision = null }, user, ipOrigen) {
    if (!puedeRevisarMovimiento(user)) {
      throw createError(403, 'Se requiere permiso caja_chica.editar para revisar movimientos (R201)', 'FORBIDDEN')
    }
    const estadoNorm = String(estadoRevision || '').trim().toUpperCase()
    if (!ESTADOS_REVISION_PERMITIDOS.has(estadoNorm)) {
      throw createError(400, 'estado_revision inválido. Use REVISADO u OBSERVADO (R201)', 'CAJA_CHICA_REVISION_INVALIDA')
    }

    const { factorPrecio: factor } = await getFactores()
    const updated = await db.transaction(async (tx) => {
      const mov = await repo.obtenerMovimientoForUpdate(tx, movimientoId, branchId)
      if (!mov) throw createError(404, 'Movimiento de caja chica no encontrado', 'CAJA_CHICA_MOV_NOT_FOUND')
      if (mov.estado === 'ANULADO') {
        throw createError(409, 'No se puede revisar un movimiento ANULADO', 'CAJA_CHICA_MOV_YA_ANULADO')
      }
      const sesion = await repo.obtenerSesionForUpdate(tx, mov.caja_chica_sesion_id, branchId)
      if (!sesion) throw createError(404, 'Sesión de caja chica no encontrada', 'CAJA_CHICA_SESION_NOT_FOUND')
      if (sesion.estado !== 'ABIERTA' && !puedeAdministrarCaja(user)) {
        throw createError(
          409,
          'Solo administración puede modificar la revisión de una sesión ya CERRADA (R93/R201)',
          'CAJA_CHICA_SESION_CERRADA'
        )
      }

      const caja = await repo.obtenerCajaForUpdate(tx, sesion.caja_chica_id, branchId || mov.branch_id)
      validarTransicionRevisionCajaChica({
        estadoActual: mov.estado_revision,
        estadoNuevo: estadoNorm,
        notaRevision,
        puedeAdministrar: puedeAdministrarCaja(user),
        puedeAutoAprobar: puedeAutoAprobarRevision(user),
        esMismoUsuarioCreador: mov.usuario_id === user.id,
        tieneVinculoCompraOCxp: Boolean(mov.compra_id || mov.comprobante_id),
      })

      const movAct = await repo.actualizarRevisionMovimientoTx(tx, mov.id, {
        estado_revision: estadoNorm,
        nota_revision: notaRevision ? String(notaRevision).trim() : null,
        revisado_por: user.id,
        revisado_at: sql`now()`,
      })

      const saldoActualCaja = Number(caja?.monto_actual || 0)
      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId || mov.branch_id,
        caja_chica_id: sesion.caja_chica_id,
        caja_chica_sesion_id: sesion.id,
        movimiento_id: mov.id,
        usuario_id: user.id,
        accion: 'REVISION_MOVIMIENTO',
        saldo_anterior: saldoActualCaja,
        monto_afectado: 0,
        saldo_nuevo: saldoActualCaja,
        estado_anterior: mov.estado_revision,
        estado_nuevo: estadoNorm,
        motivo: notaRevision ? String(notaRevision).trim() : `Revisión marcada como ${estadoNorm}`,
        ip_origen: ipOrigen || null,
      })
      return movAct
    })

    return formatearMovimientoVisual(updated, factor)
  }

  /**
   * R203: Puente opcional "Enviar a Compras" para comprobantes formales sin duplicar descuento de caja.
   */
  async enviarMovimientoACompras({ branchId, movimientoId, idempotencyKey }, user, ipOrigen) {
    const { factorPrecio: factor } = await getFactores()
    const res = await db.transaction(async (tx) => {
      const mov = await repo.obtenerMovimientoForUpdate(tx, movimientoId, branchId)
      if (!mov) throw createError(404, 'Movimiento de caja chica no encontrado', 'CAJA_CHICA_MOV_NOT_FOUND')
      if (mov.estado === 'ANULADO') {
        throw createError(409, 'No se puede enviar a Compras un movimiento ANULADO (R203)', 'CAJA_CHICA_MOV_YA_ANULADO')
      }
      if (mov.tipo_movimiento !== 'EGRESO') {
        throw createError(400, 'Solo los egresos de gasto pueden enviarse a Compras (R203)', 'CAJA_CHICA_TIPO_INVALIDO')
      }
      if (mov.compra_id || mov.comprobante_id) {
        throw createError(409, 'Este gasto ya está vinculado a Compras / Cuentas por Pagar (R203)', 'CAJA_CHICA_YA_EN_COMPRAS')
      }
      if (!mov.tipo_comprobante_id || !TIPOS_COMPROBANTE_FORMAL.has(mov.tipo_comprobante_id) || !mov.serie || !mov.correlativo) {
        throw createError(
          400,
          'Se requiere comprobante formal (01 Factura o 03 Boleta) con serie y correlativo para enviar a Compras (R203)',
          'CAJA_CHICA_COMPROBANTE_REQUERIDO'
        )
      }

      let proveedorId = mov.proveedor_id
      if (!proveedorId && mov.proveedor_ruc) {
        const rucTrim = String(mov.proveedor_ruc).trim()
        const [prov] = await tx
          .select({ id: schema.proveedores.id })
          .from(schema.proveedores)
          .where(eq(schema.proveedores.ruc, rucTrim))
          .limit(1)
        if (prov?.id) {
          proveedorId = prov.id
        } else {
          const empresaIdProv = user?.empresa_id || (await repo.obtenerEmpresaIdPorBranch(tx, branchId))
          const [provCreado] = await tx
            .insert(schema.proveedores)
            .values({
              empresa_id: empresaIdProv || null,
              ruc: rucTrim,
              razon_social: String(mov.proveedor_nombre || rucTrim).trim().slice(0, 200),
              es_servicio: true,
              activo: true,
            })
            .returning({ id: schema.proveedores.id })
          proveedorId = provCreado?.id || null
        }
      }
      if (!proveedorId) {
        throw createError(
          400,
          'El gasto debe contar con un proveedor (RUC y Razón Social) para enviarse a Compras (R203)',
          'CAJA_CHICA_PROVEEDOR_REQUERIDO'
        )
      }

      const [dupCompra] = await tx
        .select({ id: schema.compra.id })
        .from(schema.compra)
        .where(
          and(
            eq(schema.compra.branch_id, branchId),
            eq(schema.compra.id_proveedor, proveedorId),
            eq(schema.compra.tipo_comprobante_id, mov.tipo_comprobante_id),
            sql`UPPER(TRIM(${schema.compra.serie})) = ${mov.serie.toUpperCase()}`,
            sql`TRIM(${schema.compra.correlativo}) = ${mov.correlativo}`,
            sql`${schema.compra.estado} <> 'ANULADO'`
          )
        )
        .limit(1)
      if (dupCompra) {
        throw createError(409, 'Ya existe una compra registrada con ese mismo comprobante y proveedor (R68/R203)', 'COMPRA_DUPLICADA')
      }

      const sesion = await repo.obtenerSesionForUpdate(tx, mov.caja_chica_sesion_id, branchId)
      const caja = await repo.obtenerCajaPorId(tx, sesion.caja_chica_id, branchId)
      const fechaEmision = mov.fecha_comprobante || getFechaLimaIso()
      const periodo = fechaEmision.slice(0, 7).replace('-', '')
      const totalInt = Number(mov.total || 0)
      let subtotalInt = Number(mov.subtotal || 0)
      let igvInt = Number(mov.igv || 0)
      if (subtotalInt === 0 && igvInt === 0 && totalInt > 0) {
        if (mov.tipo_comprobante_id === '01') {
          subtotalInt = Math.round(totalInt / 1.18)
          igvInt = totalInt - subtotalInt
        } else {
          subtotalInt = totalInt
          igvInt = 0
        }
      }

      const [compraCreada] = await tx
        .insert(schema.compra)
        .values({
          branch_id: branchId,
          id_proveedor: proveedorId,
          id_usuario: user.id,
          tipo_comprobante_id: mov.tipo_comprobante_id,
          serie: mov.serie,
          id_moneda: caja?.moneda_id || 'PEN',
          correlativo: mov.correlativo,
          fecha_emision: fechaEmision,
          tipo_cambio: 1,
          subtotal: subtotalInt,
          igv: igvInt,
          total: totalInt,
          tipo_pago: '12',
          es_formal: true,
          tipo_origen: 'MANUAL',
          estado: 'ACEPTADO',
          estado_pago: 'PAGADO',
          estado_recepcion: 'PENDIENTE',
          estado_sunat: 'REGISTRADO',
          archivo_pdf: mov.archivo_pdf || null,
          observacion: `Generado desde Caja Chica (${mov.concepto})`,
          idempotency_key: idempotencyKey ? `cc:${idempotencyKey}` : null,
          periodo,
        })
        .returning()

      // Crea la CxP ya liquidada con origen_fondo = CAJA_CHICA enlazando el mismo mov.id (sin volver a descontar saldo)
      const cxp = await cuentasPorPagarService.crearObligacionTx(tx, {
        branchId,
        userId: user.id,
        proveedorId,
        origen: 'COMPRA',
        compraId: compraCreada.id,
        tipoPagoId: '12',
        metodoPagoId: mov.metodo_pago_id || METODO_EFECTIVO,
        origenFondo: 'CAJA_CHICA',
        cajaChicaId: sesion.caja_chica_id,
        cajaMovimientoId: mov.id,
        moneda: caja?.moneda_id || 'PEN',
        tipoCambio: 1,
        montoTotalInt: totalInt,
        fechaEmision,
        observacion: `Compra ${mov.serie}-${mov.correlativo} enviada desde Caja Chica`,
        ipOrigen,
      })

      await tx.insert(schema.auditoria_compras).values({
        branch_id: branchId,
        compra_id: compraCreada.id,
        usuario_id: user.id,
        accion: 'CREACION',
        estado_anterior: null,
        estado_nuevo: 'ACEPTADO',
        estado_recepcion_anterior: null,
        estado_recepcion_nuevo: 'PENDIENTE',
        datos_nuevos: { origen: 'CAJA_CHICA', caja_chica_movimiento_id: mov.id, total: totalInt },
        motivo: 'Envío de comprobante desde Caja Chica',
        ip_origen: ipOrigen || null,
      })

      const movActualizado = await repo.actualizarVinculoCompraMovimientoTx(tx, mov.id, {
        compra_id: compraCreada.id,
        comprobante_id: cxp.id,
      })

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        caja_chica_id: sesion.caja_chica_id,
        caja_chica_sesion_id: sesion.id,
        movimiento_id: mov.id,
        usuario_id: user.id,
        accion: 'ENVIO_A_COMPRAS',
        saldo_anterior: caja?.monto_actual || 0,
        monto_afectado: totalInt,
        saldo_nuevo: caja?.monto_actual || 0,
        estado_anterior: 'APROBADO',
        estado_nuevo: 'APROBADO',
        motivo: `Enviado a Compras (${mov.serie}-${mov.correlativo})`,
        metadata: { compra_id: compraCreada.id, cuenta_por_pagar_id: cxp.id },
        ip_origen: ipOrigen || null,
      })

      return { compra: compraCreada, cuenta_por_pagar_id: cxp.id, movimiento: movActualizado }
    })

    return {
      compra_id: res.compra.id,
      cuenta_por_pagar_id: res.cuenta_por_pagar_id,
      movimiento: formatearMovimientoVisual(res.movimiento, factor),
    }
  }
}

module.exports = new CajaChicaMovimientosService()
