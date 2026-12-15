'use strict'

const { eq, sql } = require('drizzle-orm')
const { db } = require('../../../db')
const schema = require('../../../db/schema')
const repo = require('../repositories/cajaChica.repository')
const notificacionesService = require('../../notificaciones/services/notificaciones.service')
const { getFactores, toPrecioInt, toPrecioVisual } = require('../../../utils/factores')
const { getFechaLimaIso, validarDesgloseTributario } = require('../../../utils/Operaciones')
const {
  TIPOS_COMPROBANTE_FORMAL,
  METODO_EFECTIVO,
  createError,
  validarPoliticasEgreso,
  calcularLiquidacionVale,
  validarAutorizacionResponsable,
  formatearValeVisual,
  formatearMovimientoVisual,
} = require('./cajaChica.helpers')

class CajaChicaValesService {
  /**
   * R200: Entregas a Rendir / Vales Provisionales Livianos
   */
  async listarVales(filtros) {
    const { factorPrecio: factor } = await getFactores()
    const rows = await repo.listarVales(filtros)
    return rows.map((v) => formatearValeVisual(v, factor))
  }

  async entregarVale(
    {
      branchId,
      sesionId,
      beneficiarioUsuarioId = null,
      beneficiarioNombre,
      concepto,
      montoEntregado,
      fechaLimite,
      observacion,
      idempotencyKey,
    },
    user,
    ipOrigen
  ) {
    if (!beneficiarioNombre || !String(beneficiarioNombre).trim()) {
      throw createError(400, 'El nombre del beneficiario del vale es obligatorio (R200)', 'CAJA_CHICA_VALE_BENEFICIARIO')
    }
    if (!concepto || !String(concepto).trim()) {
      throw createError(400, 'El concepto del vale es obligatorio (R200)', 'CAJA_CHICA_VALE_CONCEPTO')
    }
    const { factorPrecio: factor } = await getFactores()
    const montoInt = toPrecioInt(montoEntregado, factor)
    if (montoInt <= 0) {
      throw createError(400, 'El monto entregado del vale debe ser mayor a 0 (R200)', 'CAJA_CHICA_VALE_MONTO_INVALIDO')
    }
    const fechaLimFinal = fechaLimite ? String(fechaLimite).slice(0, 10) : getFechaLimaIso()

    const res = await db.transaction(async (tx) => {
      const sesion = await repo.obtenerSesionForUpdate(tx, sesionId, branchId)
      if (!sesion) throw createError(404, 'Sesión de caja chica no encontrada', 'CAJA_CHICA_SESION_NOT_FOUND')
      if (sesion.estado !== 'ABIERTA') {
        throw createError(400, 'Solo se pueden emitir vales en una sesión ABIERTA (R200)', 'CAJA_CHICA_SESION_CERRADA')
      }
      const caja = await repo.obtenerCajaForUpdate(tx, sesion.caja_chica_id, branchId)
      validarAutorizacionResponsable(caja, user)

      await repo.obtenerSaldosCajaForUpdateTx(tx, caja.id, caja.monto_actual)
      const ajusteEf = await repo.ajustarSaldoMetodoTx(tx, {
        cajaChicaId: caja.id,
        metodoPagoId: METODO_EFECTIVO,
        deltaInt: -montoInt,
      })
      if (!ajusteEf.ok || montoInt > caja.monto_actual) {
        throw createError(
          400,
          `Efectivo físico insuficiente en caja chica (${toPrecioVisual(ajusteEf.saldo_actual ?? caja.monto_actual, factor)}) para entregar el vale (R200)`,
          'CAJA_CHICA_SALDO_INSUFICIENTE'
        )
      }

      const correlativo = await repo.generarSiguienteCorrelativoValeTx(tx, branchId)
      const saldoAnterior = caja.monto_actual
      const saldoNuevo = saldoAnterior - montoInt

      const vale = await repo.crearValeTx(tx, {
        branch_id: branchId,
        caja_chica_id: caja.id,
        caja_chica_sesion_id: sesion.id,
        correlativo,
        usuario_entrega_id: user.id,
        beneficiario_usuario_id: beneficiarioUsuarioId || null,
        beneficiario_nombre: String(beneficiarioNombre).trim(),
        concepto: String(concepto).trim(),
        monto_entregado: montoInt,
        monto_rendido: 0,
        monto_vuelto: 0,
        monto_reembolso_adicional: 0,
        fecha_limite: fechaLimFinal,
        estado: 'ENTREGADO',
        observacion: observacion ? String(observacion).trim() : null,
        idempotency_key: idempotencyKey || null,
      })

      await repo.actualizarCajaTx(tx, caja.id, { monto_actual: saldoNuevo })

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        caja_chica_id: caja.id,
        caja_chica_sesion_id: sesion.id,
        usuario_id: user.id,
        accion: 'ENTREGA_VALE',
        saldo_anterior: saldoAnterior,
        monto_afectado: montoInt,
        saldo_nuevo: saldoNuevo,
        estado_anterior: 'ABIERTA',
        estado_nuevo: 'ENTREGADO',
        motivo: `${correlativo}: ${vale.concepto}`,
        metadata: { vale_id: vale.id, beneficiario_nombre: vale.beneficiario_nombre, fecha_limite: fechaLimFinal },
        ip_origen: ipOrigen || null,
      })

      return { vale, saldoNuevo, caja }
    })

    const pctAlerta = Number(res.caja.porcentaje_alerta_reposicion || 0)
    const simboloAlerta = String(res.caja.moneda_id || 'PEN').toUpperCase() === 'USD' ? 'US$' : 'S/'
    const umbralAlertaInt = Math.round((Number(res.caja.monto_fondo_fijo || 0) * pctAlerta) / 100)
    if (pctAlerta > 0 && res.saldoNuevo <= umbralAlertaInt) {
      const empId = user?.empresa_id || (await repo.obtenerEmpresaIdPorBranch(db, branchId))
      await notificacionesService.emitirSeguro({
        empresaId: empId,
        branchId,
        categoria: 'CAJA_CHICA_SALDO_MINIMO',
        severidad: res.saldoNuevo === 0 ? 'CRITICAL' : 'WARNING',
        tipo: res.saldoNuevo === 0 ? 'error' : 'warning',
        titulo: `Saldo bajo en Caja Chica: ${res.caja.nombre}`,
        mensaje: `Saldo disponible ${simboloAlerta} ${toPrecioVisual(res.saldoNuevo, factor)} (umbral ${pctAlerta}%: ${simboloAlerta} ${toPrecioVisual(umbralAlertaInt, factor)}). Requiere reposición.`,
        entidadTipo: 'caja_chica',
        entidadId: res.caja.id,
        claveDeduplicacion: `CC_SALDO_MIN:${res.caja.id}`,
        accionUrl: '/caja-chica',
        metadata: {
          caja_chica_id: res.caja.id,
          saldo_actual: toPrecioVisual(res.saldoNuevo, factor),
          fondo_fijo: toPrecioVisual(res.caja.monto_fondo_fijo, factor),
        },
      })
    }

    return { vale: formatearValeVisual(res.vale, factor), saldo_actual: toPrecioVisual(res.saldoNuevo, factor) }
  }

  async rendirVale({ branchId, valeId, items = [], observacion, idempotencyKey }, user, ipOrigen) {
    if (!Array.isArray(items) || items.length === 0) {
      throw createError(400, 'Debe registrar al menos un gasto/comprobante para rendir el vale (R200)', 'CAJA_CHICA_VALE_SIN_ITEMS')
    }
    const { factorPrecio: factor } = await getFactores()
    const empresaIdResuelta = user?.empresa_id || (await repo.obtenerEmpresaIdPorBranch(db, branchId))
    const bloqueaBancarizacion = await repo.verificarConfiguracionEmpresa(
      db,
      empresaIdResuelta,
      'CAJA_CHICA_BLOQUEAR_BANCARIZACION'
    )

    const itemsParsed = items.map((it, idx) => {
      if (!it.concepto || !String(it.concepto).trim()) {
        throw createError(400, `El concepto del gasto #${idx + 1} es obligatorio (R200)`, 'CAJA_CHICA_CONCEPTO_REQUERIDO')
      }
      const totalInt = toPrecioInt(it.total, factor)
      const subtotalInt = it.subtotal ? toPrecioInt(it.subtotal, factor) : 0
      const igvInt = it.igv ? toPrecioInt(it.igv, factor) : 0
      validarDesgloseTributario({ subtotalInt, igvInt, totalInt })
      return { ...it, totalInt, subtotalInt, igvInt }
    })
    const totalRendidoInt = itemsParsed.reduce((acc, it) => acc + it.totalInt, 0)

    const res = await db.transaction(async (tx) => {
      const vale = await repo.obtenerValeForUpdate(tx, valeId, branchId)
      if (!vale) throw createError(404, 'Vale provisional no encontrado', 'CAJA_CHICA_VALE_NOT_FOUND')
      if (vale.estado !== 'ENTREGADO') {
        throw createError(409, `El vale ya se encuentra en estado ${vale.estado} (R200)`, 'CAJA_CHICA_VALE_ESTADO_INVALIDO')
      }

      const sesion = await repo.obtenerSesionForUpdate(tx, vale.caja_chica_sesion_id, branchId)
      if (!sesion || sesion.estado !== 'ABIERTA') {
        throw createError(409, 'La sesión del vale debe permanecer ABIERTA para rendirlo (R200)', 'CAJA_CHICA_SESION_CERRADA')
      }
      const caja = await repo.obtenerCajaForUpdate(tx, vale.caja_chica_id, branchId)
      validarAutorizacionResponsable(caja, user)

      const liq = calcularLiquidacionVale({
        montoEntregadoInt: vale.monto_entregado,
        totalRendidoInt,
      })
      const saldoAnterior = caja.monto_actual
      const saldoNuevo = saldoAnterior + liq.delta_efectivo_caja
      if (saldoNuevo < 0) {
        throw createError(
          400,
          'Saldo insuficiente en caja chica para cubrir el reembolso adicional del vale (R200)',
          'CAJA_CHICA_SALDO_INSUFICIENTE'
        )
      }

      if (liq.delta_efectivo_caja !== 0) {
        await repo.obtenerSaldosCajaForUpdateTx(tx, caja.id, caja.monto_actual)
        const ajVale = await repo.ajustarSaldoMetodoTx(tx, {
          cajaChicaId: caja.id,
          metodoPagoId: METODO_EFECTIVO,
          deltaInt: liq.delta_efectivo_caja,
        })
        if (!ajVale.ok) {
          throw createError(
            400,
            'Efectivo físico insuficiente en caja chica para cubrir el reembolso adicional del vale (R200)',
            'CAJA_CHICA_SALDO_METODO_INSUFICIENTE'
          )
        }
      }

      const movimientosCreados = []
      const comprobantesBatch = new Set()
      for (let i = 0; i < itemsParsed.length; i++) {
        const it = itemsParsed[i]
        const tieneComp = Boolean(it.tipo_comprobante_id && it.serie && it.correlativo)
        const tieneAdj = Boolean(it.foto_comprobante || it.archivo_pdf)
        let categoria = null
        if (it.categoria_id) {
          categoria = await repo.obtenerCategoriaPorId(tx, it.categoria_id, empresaIdResuelta)
          if (!categoria || !categoria.activo) {
            throw createError(400, `Categoría de gasto inválida o inactiva en gasto #${i + 1} (R197)`, 'CAJA_CHICA_CAT_INVALIDA')
          }
        }

        validarPoliticasEgreso({
          totalInt: it.totalInt,
          caja,
          categoria,
          user,
          bloqueaBancarizacion,
          tieneComprobante: tieneComp,
          tieneAdjunto: tieneAdj,
          esEfectivo: true,
          factor,
        })

        let rucFinal = it.proveedor_ruc ? String(it.proveedor_ruc).trim() : null
        if (!rucFinal && it.proveedor_id) {
          const [prov] = await tx
            .select({ ruc: schema.proveedores.ruc })
            .from(schema.proveedores)
            .where(eq(schema.proveedores.id, it.proveedor_id))
            .limit(1)
          rucFinal = prov?.ruc || null
        }

        if (it.tipo_comprobante_id && TIPOS_COMPROBANTE_FORMAL.has(String(it.tipo_comprobante_id).trim()) && it.serie && it.correlativo && rucFinal) {
          const batchKey = `${rucFinal}|${String(it.tipo_comprobante_id).trim()}|${String(it.serie).trim().toUpperCase()}|${String(it.correlativo).trim()}`
          if (comprobantesBatch.has(batchKey)) {
            throw createError(
              409,
              `Comprobante duplicado dentro de la misma rendición (${it.serie}-${it.correlativo}) (R199)`,
              'CAJA_CHICA_COMPROBANTE_DUPLICADO'
            )
          }
          comprobantesBatch.add(batchKey)
          const dup = await repo.buscarComprobanteDuplicadoEmpresaTx(tx, {
            empresaId: empresaIdResuelta,
            proveedorRuc: rucFinal,
            tipoComprobanteId: it.tipo_comprobante_id,
            serie: it.serie,
            correlativo: it.correlativo,
          })
          if (dup) {
            throw createError(
              409,
              `El comprobante ${it.tipo_comprobante_id} ${String(it.serie).toUpperCase()}-${it.correlativo} del RUC ${rucFinal} ya fue registrado en ${dup.origen === 'COMPRA' ? 'Compras' : 'Caja Chica'} (R199)`,
              'CAJA_CHICA_COMPROBANTE_DUPLICADO'
            )
          }
        }

        const mov = await repo.insertarMovimientoTx(tx, {
          branch_id: branchId,
          caja_chica_sesion_id: sesion.id,
          usuario_id: user.id,
          tipo_movimiento: 'EGRESO',
          vale_id: vale.id,
          tipo_comprobante_id: it.tipo_comprobante_id || null,
          serie: it.serie ? String(it.serie).trim().toUpperCase() : null,
          correlativo: it.correlativo ? String(it.correlativo).trim() : null,
          metodo_pago_id: METODO_EFECTIVO,
          proveedor_id: it.proveedor_id || null,
          proveedor_ruc: it.proveedor_ruc ? String(it.proveedor_ruc).trim() : null,
          proveedor_nombre: it.proveedor_nombre ? String(it.proveedor_nombre).trim() : null,
          categoria_id: it.categoria_id || null,
          area_destino: it.area_destino ? String(it.area_destino).trim() : null,
          fecha_comprobante: it.fecha_comprobante ? String(it.fecha_comprobante).slice(0, 10) : getFechaLimaIso(),
          subtotal: it.subtotalInt,
          igv: it.igvInt,
          total: it.totalInt,
          concepto: `${vale.correlativo} · ${String(it.concepto).trim()}`,
          foto_comprobante: it.foto_comprobante || null,
          archivo_pdf: it.archivo_pdf || null,
          observacion: it.observacion ? String(it.observacion).trim() : null,
          idempotency_key: i === 0 && idempotencyKey ? `${idempotencyKey}:0` : null,
          estado: 'APROBADO',
        })
        movimientosCreados.push(mov)
      }

      if (liq.monto_vuelto > 0) {
        const movVuelto = await repo.insertarMovimientoTx(tx, {
          branch_id: branchId,
          caja_chica_sesion_id: sesion.id,
          usuario_id: user.id,
          tipo_movimiento: 'DEVOLUCION',
          vale_id: vale.id,
          metodo_pago_id: METODO_EFECTIVO,
          subtotal: 0,
          igv: 0,
          total: liq.monto_vuelto,
          concepto: `Vuelto de rendición ${vale.correlativo}`,
          observacion: observacion ? String(observacion).trim() : null,
          estado: 'APROBADO',
        })
        movimientosCreados.push(movVuelto)
      }

      await repo.actualizarCajaTx(tx, caja.id, { monto_actual: saldoNuevo })
      await repo.actualizarSesionTx(tx, sesion.id, {
        monto_gastado: (Number(sesion.monto_gastado) || 0) + totalRendidoInt,
      })

      const valeActualizado = await repo.actualizarValeTx(tx, vale.id, {
        monto_rendido: liq.monto_rendido,
        monto_vuelto: liq.monto_vuelto,
        monto_reembolso_adicional: liq.monto_reembolso_adicional,
        fecha_rendicion: sql`now()`,
        estado: 'RENDIDO',
        observacion: observacion ? String(observacion).trim() : vale.observacion,
      })

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        caja_chica_id: caja.id,
        caja_chica_sesion_id: sesion.id,
        usuario_id: user.id,
        accion: 'RENDICION_VALE',
        saldo_anterior: saldoAnterior,
        monto_afectado: totalRendidoInt,
        saldo_nuevo: saldoNuevo,
        estado_anterior: 'ENTREGADO',
        estado_nuevo: 'RENDIDO',
        motivo: `Rendición ${vale.correlativo}`,
        metadata: { vale_id: vale.id, ...liq },
        ip_origen: ipOrigen || null,
      })

      return { valeActualizado, movimientosCreados, saldoNuevo, caja }
    })

    const pctAlerta = Number(res.caja.porcentaje_alerta_reposicion || 0)
    const simboloAlerta = String(res.caja.moneda_id || 'PEN').toUpperCase() === 'USD' ? 'US$' : 'S/'
    const umbralAlertaInt = Math.round((Number(res.caja.monto_fondo_fijo || 0) * pctAlerta) / 100)
    if (pctAlerta > 0 && res.saldoNuevo <= umbralAlertaInt) {
      await notificacionesService.emitirSeguro({
        empresaId: empresaIdResuelta,
        branchId,
        categoria: 'CAJA_CHICA_SALDO_MINIMO',
        severidad: res.saldoNuevo === 0 ? 'CRITICAL' : 'WARNING',
        tipo: res.saldoNuevo === 0 ? 'error' : 'warning',
        titulo: `Saldo bajo en Caja Chica: ${res.caja.nombre}`,
        mensaje: `Saldo disponible ${simboloAlerta} ${toPrecioVisual(res.saldoNuevo, factor)} (umbral ${pctAlerta}%: ${simboloAlerta} ${toPrecioVisual(umbralAlertaInt, factor)}). Requiere reposición.`,
        entidadTipo: 'caja_chica',
        entidadId: res.caja.id,
        claveDeduplicacion: `CC_SALDO_MIN:${res.caja.id}`,
        accionUrl: '/caja-chica',
        metadata: {
          caja_chica_id: res.caja.id,
          saldo_actual: toPrecioVisual(res.saldoNuevo, factor),
          fondo_fijo: toPrecioVisual(res.caja.monto_fondo_fijo, factor),
        },
      })
    } else if (res.saldoNuevo > umbralAlertaInt) {
      await notificacionesService.autoResolverSeguro({
        entidadTipo: 'caja_chica',
        entidadId: res.caja.id,
        categoria: 'CAJA_CHICA_SALDO_MINIMO',
      })
    }

    await notificacionesService.autoResolverSeguro({
      entidadTipo: 'caja_chica_vale',
      entidadId: valeId,
      categoria: 'CAJA_CHICA_VALE_VENCIDO',
    })

    return {
      vale: formatearValeVisual(res.valeActualizado, factor),
      movimientos: res.movimientosCreados.map((m) => formatearMovimientoVisual(m, factor)),
      saldo_actual: toPrecioVisual(res.saldoNuevo, factor),
    }
  }

  async anularVale({ branchId, valeId, motivo }, user, ipOrigen) {
    if (!motivo || !String(motivo).trim()) {
      throw createError(400, 'El motivo de anulación del vale es obligatorio (R200)', 'CAJA_CHICA_MOTIVO_REQUERIDO')
    }
    const { factorPrecio: factor } = await getFactores()

    const res = await db.transaction(async (tx) => {
      const vale = await repo.obtenerValeForUpdate(tx, valeId, branchId)
      if (!vale) throw createError(404, 'Vale provisional no encontrado', 'CAJA_CHICA_VALE_NOT_FOUND')
      if (vale.estado !== 'ENTREGADO') {
        throw createError(409, `Solo se pueden anular vales en estado ENTREGADO (actual: ${vale.estado})`, 'CAJA_CHICA_VALE_ESTADO_INVALIDO')
      }
      const sesion = await repo.obtenerSesionForUpdate(tx, vale.caja_chica_sesion_id, branchId)
      if (!sesion || sesion.estado !== 'ABIERTA') {
        throw createError(409, 'La sesión debe estar ABIERTA para anular el vale', 'CAJA_CHICA_SESION_CERRADA')
      }
      const caja = await repo.obtenerCajaForUpdate(tx, vale.caja_chica_id, branchId)
      validarAutorizacionResponsable(caja, user)

      const saldoAnterior = caja.monto_actual
      const saldoNuevo = saldoAnterior + Number(vale.monto_entregado || 0)
      await repo.obtenerSaldosCajaForUpdateTx(tx, caja.id, caja.monto_actual)
      await repo.ajustarSaldoMetodoTx(tx, {
        cajaChicaId: caja.id,
        metodoPagoId: METODO_EFECTIVO,
        deltaInt: Number(vale.monto_entregado || 0),
      })
      await repo.actualizarCajaTx(tx, caja.id, { monto_actual: saldoNuevo })

      const valeAnulado = await repo.actualizarValeTx(tx, vale.id, {
        estado: 'ANULADO',
        observacion: [vale.observacion, `ANULADO: ${String(motivo).trim()}`].filter(Boolean).join(' | '),
      })

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        caja_chica_id: caja.id,
        caja_chica_sesion_id: sesion.id,
        usuario_id: user.id,
        accion: 'ANULACION_VALE',
        saldo_anterior: saldoAnterior,
        monto_afectado: vale.monto_entregado,
        saldo_nuevo: saldoNuevo,
        estado_anterior: 'ENTREGADO',
        estado_nuevo: 'ANULADO',
        motivo: String(motivo).trim(),
        metadata: { vale_id: vale.id, correlativo: vale.correlativo },
        ip_origen: ipOrigen || null,
      })

      return { valeAnulado, saldoNuevo }
    })

    await notificacionesService.autoResolverSeguro({
      entidadTipo: 'caja_chica_vale',
      entidadId: valeId,
      categoria: 'CAJA_CHICA_VALE_VENCIDO',
    })

    return { vale: formatearValeVisual(res.valeAnulado, factor), saldo_actual: toPrecioVisual(res.saldoNuevo, factor) }
  }
}

module.exports = new CajaChicaValesService()
