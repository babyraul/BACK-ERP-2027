'use strict'

const { db } = require('../../../db')
const repo = require('../repositories/cajaChica.repository')
const { getFactores, toPrecioInt, toPrecioVisual } = require('../../../utils/factores')

const TIPOS_INGRESO_PERMITIDOS = new Set(['REEMBOLSO', 'DEVOLUCION', 'EXTORNO'])
const METODO_EFECTIVO = '01'

function createError(statusCode, message, code = 'CAJA_CHICA_ERROR') {
  const err = new Error(message)
  err.statusCode = statusCode
  err.code = code
  return err
}

function puedeAdministrarCaja(user) {
  if (!user) return false
  if (user.es_super_admin) return true
  const permisos = Array.isArray(user.permisos) ? user.permisos : []
  return permisos.includes('caja_chica.administrar')
}

/**
 * R89: Solo el responsable asignado o un administrador autorizado puede operar la caja chica.
 */
function validarAutorizacionResponsable(caja, user) {
  if (!caja) throw createError(404, 'Caja chica no encontrada', 'CAJA_CHICA_NOT_FOUND')
  if (caja.usuario_id !== user.id && !puedeAdministrarCaja(user)) {
    throw createError(
      403,
      'Solo el responsable asignado a la caja chica o un usuario con permiso caja_chica.administrar puede operarla (R89)',
      'CAJA_CHICA_RESPONSABLE_FORBIDDEN'
    )
  }
}

/**
 * R90: Valida coherencia contable de subtotal + igv = total cuando se proporciona desglose.
 */
function validarDesgloseTributario({ subtotalInt, igvInt, totalInt }) {
  if (totalInt <= 0) {
    throw createError(400, 'El monto total del movimiento debe ser mayor a 0 (R90)', 'CAJA_CHICA_MONTO_INVALIDO')
  }
  if (subtotalInt > 0 || igvInt > 0) {
    if (subtotalInt < 0 || igvInt < 0) {
      throw createError(400, 'Subtotal e IGV no pueden ser negativos (R90)', 'CAJA_CHICA_DESGLOSE_INVALIDO')
    }
    if (subtotalInt + igvInt !== totalInt) {
      throw createError(
        400,
        'El desglose tributario no cuadra: subtotal + igv debe ser exactamente igual al total (R90)',
        'CAJA_CHICA_DESGLOSE_NO_CUADRA'
      )
    }
  }
}

/**
 * R92 / R94: Valida que un movimiento pueda ser anulado lógicamente desde Caja Chica.
 */
function validarAnulacionMovimiento(movimiento, sesion) {
  if (!movimiento) {
    throw createError(404, 'Movimiento de caja chica no encontrado', 'CAJA_CHICA_MOV_NOT_FOUND')
  }
  if (movimiento.estado === 'ANULADO') {
    throw createError(409, 'El movimiento ya se encuentra ANULADO (R94)', 'CAJA_CHICA_MOV_YA_ANULADO')
  }
  if (movimiento.comprobante_id) {
    throw createError(
      409,
      'No se puede anular desde Caja Chica un movimiento originado en Cuentas por Pagar. Ejecute un Extorno en Cuentas por Pagar (R92)',
      'CAJA_CHICA_MOV_DESDE_CXP'
    )
  }
  if (!sesion || sesion.estado !== 'ABIERTA') {
    throw createError(
      409,
      'Solo se pueden anular movimientos mientras la sesión de caja chica permanezca ABIERTA (R93/R94)',
      'CAJA_CHICA_SESION_CERRADA'
    )
  }
}

/**
 * R93: Calcula saldo teórico del sistema y diferencia de arqueo al cierre.
 */
function calcularResumenCierre({ montoInicial, montoReembolsado, montoGastado, montoDeclarado }) {
  const inicial = Number(montoInicial) || 0
  const reembolsado = Number(montoReembolsado) || 0
  const gastado = Number(montoGastado) || 0
  const declarado = Number(montoDeclarado) || 0

  const monto_sistema = inicial + reembolsado - gastado
  const diferencia = declarado - monto_sistema

  let estado_arqueo = 'CUADRADO'
  if (diferencia > 0) estado_arqueo = 'SOBRANTE'
  else if (diferencia < 0) estado_arqueo = 'FALTANTE'

  return {
    monto_sistema,
    monto_declarado: declarado,
    diferencia,
    estado_arqueo,
  }
}

/**
 * R93: Normaliza y valida las filas de arqueo físico por denominación.
 */
function normalizarArqueoDenominaciones(arqueos = [], factorPrecio = 1000) {
  if (!Array.isArray(arqueos)) {
    throw createError(400, 'El arqueo debe enviarse como una lista de denominaciones (R93)', 'CAJA_CHICA_ARQUEO_INVALIDO')
  }

  let totalDeclaradoInt = 0
  const filas = []

  for (const item of arqueos) {
    const denomInt = toPrecioInt(item.denominacion, factorPrecio)
    const cantidad = Number(item.cantidad ?? 0)
    if (!Number.isFinite(denomInt) || denomInt <= 0) {
      throw createError(400, 'Cada denominación del arqueo debe ser mayor a 0 (R93)', 'CAJA_CHICA_ARQUEO_DENOM_INVALIDA')
    }
    if (!Number.isInteger(cantidad) || cantidad < 0) {
      throw createError(400, 'La cantidad por denominación debe ser un entero mayor o igual a 0 (R93)', 'CAJA_CHICA_ARQUEO_CANT_INVALIDA')
    }
    const subtotalInt = denomInt * cantidad
    totalDeclaradoInt += subtotalInt
    filas.push({
      denominacion: denomInt,
      cantidad,
      subtotal: subtotalInt,
    })
  }

  return { filas, totalDeclaradoInt }
}

function formatearCajaVisual(caja, factor) {
  if (!caja) return null
  return {
    ...caja,
    monto_fondo_fijo: toPrecioVisual(caja.monto_fondo_fijo, factor),
    monto_actual: toPrecioVisual(caja.monto_actual, factor),
    sesion_abierta: caja.sesion_abierta ? formatearSesionVisual(caja.sesion_abierta, factor) : null,
  }
}

function formatearSesionVisual(sesion, factor) {
  if (!sesion) return null
  const montoSistemaInt =
    (Number(sesion.monto_inicial) || 0) +
    (Number(sesion.monto_reembolsado) || 0) -
    (Number(sesion.monto_gastado) || 0)
  return {
    ...sesion,
    monto_fondo_fijo:
      sesion.monto_fondo_fijo !== undefined ? toPrecioVisual(sesion.monto_fondo_fijo, factor) : undefined,
    monto_inicial: toPrecioVisual(sesion.monto_inicial, factor),
    monto_gastado: toPrecioVisual(sesion.monto_gastado, factor),
    monto_reembolsado: toPrecioVisual(sesion.monto_reembolsado, factor),
    monto_sistema: toPrecioVisual(montoSistemaInt, factor),
  }
}

function formatearMovimientoVisual(mov, factor) {
  if (!mov) return null
  return {
    ...mov,
    subtotal: toPrecioVisual(mov.subtotal, factor),
    igv: toPrecioVisual(mov.igv, factor),
    total: toPrecioVisual(mov.total, factor),
    tiene_sustento: Boolean(mov.foto_comprobante || mov.archivo_pdf || (mov.tipo_comprobante_id && mov.serie && mov.correlativo)),
  }
}

function formatearAuditoriaVisual(aud, factor) {
  if (!aud) return null
  return {
    ...aud,
    saldo_anterior: toPrecioVisual(aud.saldo_anterior, factor),
    monto_afectado: toPrecioVisual(aud.monto_afectado, factor),
    saldo_nuevo: toPrecioVisual(aud.saldo_nuevo, factor),
  }
}

class CajaChicaService {
  async listarCajas({ branchId, soloActivas = true }) {
    const { precio: factor } = await getFactores()
    const rows = await repo.listarCajas({ branchId, soloActivas })
    return rows.map((r) => formatearCajaVisual(r, factor))
  }

  /**
   * R89 / R96: Crea una caja chica asignando responsable y tope de fondo fijo.
   */
  async crearCajaChica({ branchId, nombre, usuarioResponsableId, montoFondoFijo, montoInicial }, user, ipOrigen) {
    if (!nombre || !String(nombre).trim()) {
      throw createError(400, 'El nombre de la caja chica es obligatorio', 'CAJA_CHICA_NOMBRE_REQUERIDO')
    }
    const { precio: factor } = await getFactores()
    const fondoFijoInt = toPrecioInt(montoFondoFijo, factor)
    const montoActualInt = montoInicial !== undefined && montoInicial !== null
      ? toPrecioInt(montoInicial, factor)
      : fondoFijoInt

    if (fondoFijoInt <= 0) {
      throw createError(400, 'El monto de fondo fijo debe ser mayor a 0 (R89)', 'CAJA_CHICA_FONDO_INVALIDO')
    }
    if (montoActualInt < 0 || montoActualInt > fondoFijoInt) {
      throw createError(
        400,
        'El saldo inicial debe estar entre 0 y el monto del fondo fijo (R89)',
        'CAJA_CHICA_SALDO_INICIAL_INVALIDO'
      )
    }

    const responsableId = usuarioResponsableId || user.id

    const created = await db.transaction(async (tx) => {
      const caja = await repo.crearCajaTx(tx, {
        branch_id: branchId,
        nombre: String(nombre).trim(),
        usuario_id: responsableId,
        monto_fondo_fijo: fondoFijoInt,
        monto_actual: montoActualInt,
        activo: true,
      })

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        caja_chica_id: caja.id,
        usuario_id: user.id,
        accion: 'CREACION_CAJA',
        saldo_anterior: 0,
        monto_afectado: montoActualInt,
        saldo_nuevo: montoActualInt,
        estado_anterior: null,
        estado_nuevo: 'ACTIVA',
        motivo: `Creación de caja chica "${caja.nombre}"`,
        metadata: {
          monto_fondo_fijo: fondoFijoInt,
          responsable_id: responsableId,
        },
        ip_origen: ipOrigen || null,
      })

      return caja
    })

    return formatearCajaVisual(created, factor)
  }

  /**
   * R89 / R96: Ajusta el fondo fijo, responsable o estado activo de una caja chica.
   */
  async ajustarFondoFijo({ branchId, cajaChicaId, nombre, montoFondoFijo, usuarioResponsableId, activo, motivo }, user, ipOrigen) {
    if (!puedeAdministrarCaja(user)) {
      throw createError(403, 'Se requiere permiso caja_chica.administrar para modificar el fondo fijo (R89)', 'FORBIDDEN')
    }
    const { precio: factor } = await getFactores()

    const updated = await db.transaction(async (tx) => {
      const caja = await repo.obtenerCajaForUpdate(tx, cajaChicaId, branchId)
      if (!caja) throw createError(404, 'Caja chica no encontrada', 'CAJA_CHICA_NOT_FOUND')

      const cambios = {}
      if (nombre !== undefined && String(nombre).trim()) {
        cambios.nombre = String(nombre).trim()
      }
      if (usuarioResponsableId) {
        cambios.usuario_id = usuarioResponsableId
      }
      if (typeof activo === 'boolean') {
        if (!activo) {
          const sesionAbierta = await repo.obtenerSesionAbiertaPorCaja(tx, cajaChicaId)
          if (sesionAbierta) {
            throw createError(
              409,
              'No se puede desactivar una caja chica mientras tenga una sesión ABIERTA (R89)',
              'CAJA_CHICA_SESION_ABIERTA'
            )
          }
        }
        cambios.activo = activo
      }

      let nuevoFondoInt = caja.monto_fondo_fijo
      if (montoFondoFijo !== undefined && montoFondoFijo !== null) {
        nuevoFondoInt = toPrecioInt(montoFondoFijo, factor)
        if (nuevoFondoInt <= 0) {
          throw createError(400, 'El monto de fondo fijo debe ser mayor a 0 (R89)', 'CAJA_CHICA_FONDO_INVALIDO')
        }
        cambios.monto_fondo_fijo = nuevoFondoInt
      }

      const actualizada = await repo.actualizarCajaTx(tx, caja.id, cambios)

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        caja_chica_id: caja.id,
        usuario_id: user.id,
        accion: 'AJUSTE_FONDO',
        saldo_anterior: caja.monto_actual,
        monto_afectado: nuevoFondoInt - caja.monto_fondo_fijo,
        saldo_nuevo: actualizada.monto_actual,
        estado_anterior: caja.activo ? 'ACTIVA' : 'INACTIVA',
        estado_nuevo: actualizada.activo ? 'ACTIVA' : 'INACTIVA',
        motivo: motivo || 'Ajuste administrativo de caja chica',
        metadata: {
          fondo_fijo_anterior: caja.monto_fondo_fijo,
          fondo_fijo_nuevo: actualizada.monto_fondo_fijo,
          responsable_anterior: caja.usuario_id,
          responsable_nuevo: actualizada.usuario_id,
        },
        ip_origen: ipOrigen || null,
      })

      return actualizada
    })

    return formatearCajaVisual(updated, factor)
  }

  /**
   * R89 / R96: Apertura de sesión heredando monto_inicial = caja_chica.monto_actual.
   */
  async aperturarSesion({ branchId, cajaChicaId, observacion }, user, ipOrigen) {
    const { precio: factor } = await getFactores()

    const sesion = await db.transaction(async (tx) => {
      const caja = await repo.obtenerCajaForUpdate(tx, cajaChicaId, branchId)
      validarAutorizacionResponsable(caja, user)

      if (!caja.activo) {
        throw createError(409, 'La caja chica está inactiva y no puede aperturarse (R89)', 'CAJA_CHICA_INACTIVA')
      }

      const existente = await repo.obtenerSesionAbiertaPorCaja(tx, caja.id)
      if (existente) {
        throw createError(
          409,
          'Ya existe una sesión ABIERTA para esta caja chica. Ciérrela antes de abrir una nueva (R89)',
          'CAJA_CHICA_SESION_DUPLICADA'
        )
      }

      const nuevaSesion = await repo.crearSesionTx(tx, {
        branch_id: branchId,
        caja_chica_id: caja.id,
        usuario_id: user.id,
        monto_inicial: caja.monto_actual,
        monto_gastado: 0,
        monto_reembolsado: 0,
        estado: 'ABIERTA',
        observacion: observacion ? String(observacion).trim() : null,
      })

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        caja_chica_id: caja.id,
        caja_chica_sesion_id: nuevaSesion.id,
        usuario_id: user.id,
        accion: 'APERTURA_SESION',
        saldo_anterior: caja.monto_actual,
        monto_afectado: caja.monto_actual,
        saldo_nuevo: caja.monto_actual,
        estado_anterior: 'CERRADA',
        estado_nuevo: 'ABIERTA',
        motivo: observacion || 'Apertura de sesión de caja chica',
        metadata: { monto_fondo_fijo: caja.monto_fondo_fijo },
        ip_origen: ipOrigen || null,
      })

      return nuevaSesion
    })

    return formatearSesionVisual(sesion, factor)
  }

  /**
   * R90 / R96: Registra un egreso con bloqueo FOR UPDATE, sin permitir saldo negativo.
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
      proveedorNombre,
      fotoComprobante,
      archivoPdf,
      observacion,
      montoMinimoSustento = 0,
      idempotencyKey,
    } = payload

    if (!concepto || !String(concepto).trim()) {
      throw createError(400, 'El concepto del egreso es obligatorio (R90)', 'CAJA_CHICA_CONCEPTO_REQUERIDO')
    }

    const { precio: factor } = await getFactores()
    const totalInt = toPrecioInt(total, factor)
    const subtotalInt = subtotal ? toPrecioInt(subtotal, factor) : 0
    const igvInt = igv ? toPrecioInt(igv, factor) : 0
    validarDesgloseTributario({ subtotalInt, igvInt, totalInt })

    const umbralSustentoInt = montoMinimoSustento > 0 ? toPrecioInt(montoMinimoSustento, factor) : 0
    const tieneComprobante = Boolean(tipoComprobanteId && serie && correlativo)
    const tieneAdjunto = Boolean(fotoComprobante || archivoPdf)
    if (umbralSustentoInt > 0 && totalInt >= umbralSustentoInt && !tieneComprobante && !tieneAdjunto) {
      throw createError(
        400,
        'El egreso supera el monto mínimo sin comprobante y requiere sustento documentario o adjunto (R90)',
        'CAJA_CHICA_SUSTENTO_REQUERIDO'
      )
    }

    const resultado = await db.transaction(async (tx) => {
      const sesion = await repo.obtenerSesionForUpdate(tx, sesionId, branchId)
      if (!sesion) throw createError(404, 'Sesión de caja chica no encontrada', 'CAJA_CHICA_SESION_NOT_FOUND')
      if (sesion.estado !== 'ABIERTA') {
        throw createError(400, 'No se pueden registrar egresos en una sesión CERRADA (R90)', 'CAJA_CHICA_SESION_CERRADA')
      }

      const caja = await repo.obtenerCajaForUpdate(tx, sesion.caja_chica_id, branchId)
      validarAutorizacionResponsable(caja, user)

      if (totalInt > caja.monto_actual) {
        throw createError(
          400,
          `Saldo insuficiente en caja chica. Disponible: ${toPrecioVisual(caja.monto_actual, factor)}, Solicitado: ${toPrecioVisual(totalInt, factor)} (R90)`,
          'CAJA_CHICA_SALDO_INSUFICIENTE'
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
        metodo_pago_id: metodoPagoId || METODO_EFECTIVO,
        banco_id: null,
        numero_operacion: null,
        proveedor_id: proveedorId || null,
        proveedor_nombre: proveedorNombre ? String(proveedorNombre).trim() : null,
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
          subtotal: subtotalInt,
          igv: igvInt,
        },
        ip_origen: ipOrigen || null,
      })

      return { movimiento, saldoNuevo }
    })

    return {
      movimiento: formatearMovimientoVisual(resultado.movimiento, factor),
      saldo_actual: toPrecioVisual(resultado.saldoNuevo, factor),
    }
  }

  /**
   * R91 / R96: Registra un ingreso (REEMBOLSO, DEVOLUCION o EXTORNO).
   */
  async registrarIngreso(payload, user, ipOrigen) {
    const {
      branchId,
      sesionId,
      tipoMovimiento = 'REEMBOLSO',
      total,
      concepto,
      metodoPagoId = METODO_EFECTIVO,
      bancoId,
      numeroOperacion,
      observacion,
      idempotencyKey,
    } = payload

    const tipoNorm = String(tipoMovimiento).toUpperCase()
    if (!TIPOS_INGRESO_PERMITIDOS.has(tipoNorm)) {
      throw createError(
        400,
        'Tipo de ingreso inválido. Use REEMBOLSO, DEVOLUCION o EXTORNO (R91)',
        'CAJA_CHICA_TIPO_INGRESO_INVALIDO'
      )
    }
    if (!concepto || !String(concepto).trim()) {
      throw createError(400, 'El concepto/origen del ingreso es obligatorio (R91)', 'CAJA_CHICA_CONCEPTO_REQUERIDO')
    }

    const esTransferenciaBancaria = metodoPagoId && metodoPagoId !== METODO_EFECTIVO
    if (tipoNorm === 'REEMBOLSO' && esTransferenciaBancaria && (!bancoId || !numeroOperacion || !String(numeroOperacion).trim())) {
      throw createError(
        400,
        'Para reposiciones vía transferencia bancaria se exige banco_id y numero_operacion (R91)',
        'CAJA_CHICA_DATOS_BANCO_REQUERIDOS'
      )
    }

    const { precio: factor } = await getFactores()
    const totalInt = toPrecioInt(total, factor)
    if (totalInt <= 0) {
      throw createError(400, 'El monto del ingreso debe ser mayor a 0 (R91)', 'CAJA_CHICA_MONTO_INVALIDO')
    }

    const resultado = await db.transaction(async (tx) => {
      const sesion = await repo.obtenerSesionForUpdate(tx, sesionId, branchId)
      if (!sesion) throw createError(404, 'Sesión de caja chica no encontrada', 'CAJA_CHICA_SESION_NOT_FOUND')
      if (sesion.estado !== 'ABIERTA') {
        throw createError(400, 'No se pueden registrar ingresos en una sesión CERRADA (R91)', 'CAJA_CHICA_SESION_CERRADA')
      }

      const caja = await repo.obtenerCajaForUpdate(tx, sesion.caja_chica_id, branchId)
      validarAutorizacionResponsable(caja, user)

      const saldoAnterior = caja.monto_actual
      const saldoNuevo = saldoAnterior + totalInt

      if (tipoNorm === 'REEMBOLSO' && saldoNuevo > caja.monto_fondo_fijo && !puedeAdministrarCaja(user)) {
        throw createError(
          400,
          `La reposición supera el tope de fondo fijo (${toPrecioVisual(caja.monto_fondo_fijo, factor)}). Requiere permiso caja_chica.administrar (R91)`,
          'CAJA_CHICA_EXCEDE_FONDO_FIJO'
        )
      }

      const nuevoReembolsado = (Number(sesion.monto_reembolsado) || 0) + totalInt

      const movimiento = await repo.insertarMovimientoTx(tx, {
        branch_id: branchId,
        caja_chica_sesion_id: sesion.id,
        usuario_id: user.id,
        tipo_movimiento: tipoNorm,
        comprobante_id: null,
        metodo_pago_id: metodoPagoId || METODO_EFECTIVO,
        banco_id: bancoId || null,
        numero_operacion: numeroOperacion ? String(numeroOperacion).trim() : null,
        subtotal: 0,
        igv: 0,
        total: totalInt,
        concepto: String(concepto).trim(),
        observacion: observacion ? String(observacion).trim() : null,
        idempotency_key: idempotencyKey || null,
        estado: 'APROBADO',
      })

      await repo.actualizarCajaTx(tx, caja.id, { monto_actual: saldoNuevo })
      await repo.actualizarSesionTx(tx, sesion.id, { monto_reembolsado: nuevoReembolsado })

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
          metodo_pago_id: movimiento.metodo_pago_id,
          banco_id: movimiento.banco_id,
          numero_operacion: movimiento.numero_operacion,
          excede_fondo_fijo: saldoNuevo > caja.monto_fondo_fijo,
        },
        ip_origen: ipOrigen || null,
      })

      return { movimiento, saldoNuevo }
    })

    return {
      movimiento: formatearMovimientoVisual(resultado.movimiento, factor),
      saldo_actual: toPrecioVisual(resultado.saldoNuevo, factor),
    }
  }

  /**
   * R92 / R94 / R96: Anulación lógica (soft-delete) de un movimiento directo en sesión ABIERTA.
   */
  async anularMovimiento({ branchId, movimientoId, motivo }, user, ipOrigen) {
    if (!motivo || !String(motivo).trim()) {
      throw createError(400, 'Debe especificar un motivo para anular el movimiento (R94)', 'CAJA_CHICA_MOTIVO_REQUERIDO')
    }
    const { precio: factor } = await getFactores()

    const resultado = await db.transaction(async (tx) => {
      const movimiento = await repo.obtenerMovimientoForUpdate(tx, movimientoId, branchId)
      const sesion = movimiento
        ? await repo.obtenerSesionForUpdate(tx, movimiento.caja_chica_sesion_id, branchId)
        : null

      validarAnulacionMovimiento(movimiento, sesion)

      const caja = await repo.obtenerCajaForUpdate(tx, sesion.caja_chica_id, branchId)
      validarAutorizacionResponsable(caja, user)

      const esEgreso = movimiento.tipo_movimiento === 'EGRESO'
      const saldoAnterior = caja.monto_actual
      const saldoNuevo = esEgreso ? saldoAnterior + movimiento.total : saldoAnterior - movimiento.total

      if (saldoNuevo < 0) {
        throw createError(
          409,
          'No se puede anular este ingreso porque el efectivo ya fue gastado y dejaría saldo negativo (R90/R94)',
          'CAJA_CHICA_SALDO_NEGATIVO_ANULACION'
        )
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
      } else {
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

  /**
   * R93 / R96: Arqueo, rendición y cierre atómico de sesión de caja chica.
   */
  async cerrarSesion({ branchId, sesionId, arqueos = [], montoDeclarado, metodoPagoId = METODO_EFECTIVO, observacion }, user, ipOrigen) {
    const { precio: factor } = await getFactores()

    let filasArqueo = []
    let declaradoInt = 0

    if (Array.isArray(arqueos) && arqueos.length > 0) {
      const norm = normalizarArqueoDenominaciones(arqueos, factor)
      filasArqueo = norm.filas
      declaradoInt = norm.totalDeclaradoInt
    } else if (montoDeclarado !== undefined && montoDeclarado !== null) {
      declaradoInt = toPrecioInt(montoDeclarado, factor)
      if (declaradoInt < 0) {
        throw createError(400, 'El monto declarado no puede ser negativo (R93)', 'CAJA_CHICA_DECLARADO_INVALIDO')
      }
    }

    const resultado = await db.transaction(async (tx) => {
      const sesion = await repo.obtenerSesionForUpdate(tx, sesionId, branchId)
      if (!sesion) throw createError(404, 'Sesión de caja chica no encontrada', 'CAJA_CHICA_SESION_NOT_FOUND')
      if (sesion.estado !== 'ABIERTA') {
        throw createError(409, 'La sesión de caja chica ya se encuentra CERRADA (R93)', 'CAJA_CHICA_SESION_CERRADA')
      }

      const caja = await repo.obtenerCajaForUpdate(tx, sesion.caja_chica_id, branchId)
      validarAutorizacionResponsable(caja, user)

      const resumen = calcularResumenCierre({
        montoInicial: sesion.monto_inicial,
        montoReembolsado: sesion.monto_reembolsado,
        montoGastado: sesion.monto_gastado,
        montoDeclarado: declaradoInt,
      })

      if (resumen.monto_declarado === 0 && resumen.monto_sistema > 0 && (!observacion || !String(observacion).trim())) {
        throw createError(
          400,
          'No se permite declarar monto_declarado = 0 cuando existe saldo teórico en sistema sin una observación justificatoria (R93)',
          'CAJA_CHICA_JUSTIFICACION_REQUERIDA'
        )
      }

      const obsFinal = observacion ? String(observacion).trim() : sesion.observacion
      const sesionCerrada = await repo.cerrarSesionCondicionalTx(tx, sesion.id, {
        observacion: obsFinal,
      })
      if (!sesionCerrada) {
        throw createError(409, 'La sesión ya fue cerrada concurrentemente (R93)', 'CAJA_CHICA_SESION_CERRADA')
      }

      if (filasArqueo.length > 0) {
        await repo.insertarArqueosTx(
          tx,
          filasArqueo.map((f) => ({
            caja_chica_sesion_id: sesion.id,
            denominacion: f.denominacion,
            cantidad: f.cantidad,
            subtotal: f.subtotal,
          }))
        )
      }

      const [totalGuardado] = await repo.insertarTotalesTx(tx, [
        {
          caja_chica_sesion_id: sesion.id,
          metodo_pago_id: metodoPagoId || METODO_EFECTIVO,
          monto_sistema: resumen.monto_sistema,
          monto_declarado: resumen.monto_declarado,
          diferencia: resumen.diferencia,
          observacion: obsFinal || null,
        },
      ])

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        caja_chica_id: caja.id,
        caja_chica_sesion_id: sesion.id,
        usuario_id: user.id,
        accion: 'CIERRE_SESION',
        saldo_anterior: caja.monto_actual,
        monto_afectado: resumen.diferencia,
        saldo_nuevo: caja.monto_actual,
        estado_anterior: 'ABIERTA',
        estado_nuevo: 'CERRADA',
        motivo: obsFinal || 'Cierre y rendición de sesión de caja chica',
        metadata: {
          monto_sistema: resumen.monto_sistema,
          monto_declarado: resumen.monto_declarado,
          diferencia: resumen.diferencia,
          estado_arqueo: resumen.estado_arqueo,
          denominaciones_contadas: filasArqueo.length,
        },
        ip_origen: ipOrigen || null,
      })

      return { sesionCerrada, totalGuardado, resumen }
    })

    return {
      sesion: formatearSesionVisual(resultado.sesionCerrada, factor),
      cierre: {
        monto_sistema: toPrecioVisual(resultado.resumen.monto_sistema, factor),
        monto_declarado: toPrecioVisual(resultado.resumen.monto_declarado, factor),
        diferencia: toPrecioVisual(resultado.resumen.diferencia, factor),
        estado_arqueo: resultado.resumen.estado_arqueo,
      },
    }
  }

  async listarSesiones(filtros) {
    const { precio: factor } = await getFactores()
    const rows = await repo.listarSesiones(filtros)
    return rows.map((r) => formatearSesionVisual(r, factor))
  }

  async obtenerDetalleSesion({ branchId, sesionId }) {
    const { precio: factor } = await getFactores()
    const sesion = await repo.obtenerSesionPorId(db, sesionId, branchId)
    if (!sesion) throw createError(404, 'Sesión de caja chica no encontrada', 'CAJA_CHICA_SESION_NOT_FOUND')

    const [movimientos, arqueos, totales] = await Promise.all([
      repo.listarMovimientos({ branchId, sesionId, limit: 200 }),
      repo.listarArqueosPorSesion(db, sesionId),
      repo.listarTotalesPorSesion(db, sesionId),
    ])

    return {
      sesion: formatearSesionVisual(sesion, factor),
      movimientos: movimientos.map((m) => formatearMovimientoVisual(m, factor)),
      arqueos: arqueos.map((a) => ({
        ...a,
        denominacion: toPrecioVisual(a.denominacion, factor),
        subtotal: toPrecioVisual(a.subtotal, factor),
      })),
      totales: totales.map((t) => ({
        ...t,
        monto_sistema: toPrecioVisual(t.monto_sistema, factor),
        monto_declarado: toPrecioVisual(t.monto_declarado, factor),
        diferencia: toPrecioVisual(t.diferencia, factor),
      })),
    }
  }

  async listarMovimientos(filtros) {
    const { precio: factor } = await getFactores()
    const rows = await repo.listarMovimientos(filtros)
    return rows.map((r) => formatearMovimientoVisual(r, factor))
  }

  /**
   * R95: Reporte Genérico (Resumen de Sesión / Rendición).
   */
  async obtenerReporteResumen(filtros) {
    const { precio: factor } = await getFactores()
    const sesiones = await repo.listarSesiones({ ...filtros, page: 1, limit: 100 })
    const sesionIds = sesiones.map((s) => s.id)
    const totalesList = await repo.obtenerTotalesPorSesiones(sesionIds)

    const totalesPorSesion = new Map()
    for (const t of totalesList) {
      const acc = totalesPorSesion.get(t.caja_chica_sesion_id) || { monto_declarado: 0, diferencia: 0 }
      acc.monto_declarado += Number(t.monto_declarado) || 0
      acc.diferencia += Number(t.diferencia) || 0
      totalesPorSesion.set(t.caja_chica_sesion_id, acc)
    }

    return sesiones.map((s) => {
      const montoSistemaInt =
        (Number(s.monto_inicial) || 0) + (Number(s.monto_reembolsado) || 0) - (Number(s.monto_gastado) || 0)
      const cierre = totalesPorSesion.get(s.id) || null
      return {
        sesion_id: s.id,
        caja_chica_id: s.caja_chica_id,
        caja_nombre: s.caja_nombre,
        responsable_id: s.usuario_id,
        responsable_nombre: s.usuario_nombre,
        estado: s.estado,
        fecha_apertura: s.fecha_apertura,
        fecha_cierre: s.fecha_cierre,
        monto_fondo_fijo: toPrecioVisual(s.monto_fondo_fijo, factor),
        monto_inicial: toPrecioVisual(s.monto_inicial, factor),
        total_reposiciones: toPrecioVisual(s.monto_reembolsado, factor),
        total_gastos: toPrecioVisual(s.monto_gastado, factor),
        saldo_teorico: toPrecioVisual(montoSistemaInt, factor),
        arqueo_declarado: cierre ? toPrecioVisual(cierre.monto_declarado, factor) : null,
        diferencia: cierre ? toPrecioVisual(cierre.diferencia, factor) : null,
        estado_arqueo: cierre
          ? cierre.diferencia === 0
            ? 'CUADRADO'
            : cierre.diferencia > 0
              ? 'SOBRANTE'
              : 'FALTANTE'
          : 'PENDIENTE_CIERRE',
      }
    })
  }

  /**
   * R95: Reporte Detallado (Contable / Libro de Gastos).
   */
  async obtenerReporteDetallado(filtros) {
    const { precio: factor } = await getFactores()
    const rows = await repo.listarMovimientos({ ...filtros, page: 1, limit: 200 })

    let totalEgresosVigentes = 0
    let totalIngresosVigentes = 0
    let totalAnulados = 0

    const items = rows.map((m) => {
      const formatted = formatearMovimientoVisual(m, factor)
      if (m.estado === 'ANULADO') {
        totalAnulados += Number(m.total) || 0
      } else if (m.tipo_movimiento === 'EGRESO') {
        totalEgresosVigentes += Number(m.total) || 0
      } else {
        totalIngresosVigentes += Number(m.total) || 0
      }
      return {
        ...formatted,
        comprobante_texto:
          m.tipo_comprobante_id && m.serie && m.correlativo
            ? `${m.tipo_comprobante_id} ${m.serie}-${m.correlativo}`
            : null,
      }
    })

    return {
      resumen: {
        total_registros: items.length,
        total_egresos_vigentes: toPrecioVisual(totalEgresosVigentes, factor),
        total_ingresos_vigentes: toPrecioVisual(totalIngresosVigentes, factor),
        total_anulados: toPrecioVisual(totalAnulados, factor),
      },
      movimientos: items,
    }
  }

  async listarAuditoria(filtros) {
    const { precio: factor } = await getFactores()
    const rows = await repo.listarAuditoria(filtros)
    return rows.map((r) => formatearAuditoriaVisual(r, factor))
  }
}

const service = new CajaChicaService()

module.exports = service
module.exports.calcularResumenCierre = calcularResumenCierre
module.exports.normalizarArqueoDenominaciones = normalizarArqueoDenominaciones
module.exports.validarAutorizacionResponsable = validarAutorizacionResponsable
module.exports.validarDesgloseTributario = validarDesgloseTributario
module.exports.validarAnulacionMovimiento = validarAnulacionMovimiento
module.exports.puedeAdministrarCaja = puedeAdministrarCaja
