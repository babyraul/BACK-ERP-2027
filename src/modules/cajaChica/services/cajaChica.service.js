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
  calcularSaldoSistemaCaja,
  clasificarEstadoArqueo,
  calcularResumenCierre,
  normalizarArqueoDenominaciones,
  METODO_EFECTIVO_CANONICO,
  normalizarMetodoPagoCajaChica,
  validarTransicionRevisionCajaChica,
  calcularConciliacionMultiMetodoCajaChica,
} = require('../../../utils/Operaciones')

const TIPOS_INGRESO_PERMITIDOS = new Set(['REEMBOLSO', 'INGRESO', 'DEVOLUCION'])
const RESOLUCIONES_DIFERENCIA_PERMITIDAS = new Set(['CARGO_RESPONSABLE', 'AJUSTE_ADMIN'])
const TIPOS_AJUSTE_CIERRE = new Set(['AJUSTE_FALTANTE', 'AJUSTE_SOBRANTE'])
const ESTADOS_REVISION_PERMITIDOS = new Set(['PENDIENTE_REVISION', 'REVISADO', 'OBSERVADO'])
const ORIGENES_REPOSICION_PERMITIDOS = new Set(['CAJA_TURNO', 'BANCO', 'EXTERNO'])
const TIPOS_COMPROBANTE_FORMAL = new Set(['01', '03'])
const MONEDAS_PERMITIDAS = new Set(['PEN', 'USD'])
const METODO_EFECTIVO = METODO_EFECTIVO_CANONICO

function createError(statusCode, message, code = 'CAJA_CHICA_ERROR') {
  const err = new Error(message)
  err.statusCode = statusCode
  err.code = code
  return err
}

/**
 * R190: Homologa los identificadores de Efectivo ('1', '01', 'EFECTIVO') entre frontend y catálogo SUNAT.
 */
function esMetodoEfectivo(metodoPagoId) {
  if (metodoPagoId === undefined || metodoPagoId === null || String(metodoPagoId).trim() === '') return true
  const norm = String(metodoPagoId).trim().toUpperCase()
  return norm === '1' || norm === '01' || norm === 'EFECTIVO'
}

/**
 * R194: Determina si el usuario puede ver los saldos teóricos y diferencias antes del cierre (Cierre a Ciegas).
 */
function puedeVerTotalesCierre(user) {
  if (!user) return false
  if (user.es_super_admin) return true
  const permisos = Array.isArray(user.permisos) ? user.permisos : []
  return permisos.includes('caja_chica.ver_totales_cierre') || permisos.includes('caja_chica.administrar')
}

function puedeAdministrarCaja(user) {
  if (!user) return false
  if (user.es_super_admin) return true
  const permisos = Array.isArray(user.permisos) ? user.permisos : []
  return permisos.includes('caja_chica.administrar')
}

function puedeRevisarMovimiento(user) {
  if (!user) return false
  if (user.es_super_admin) return true
  const permisos = Array.isArray(user.permisos) ? user.permisos : []
  return permisos.includes('caja_chica.editar')
}

/**
 * R201: Valida tope máximo por gasto, sustento obligatorio y umbral de bancarización (S/ 2,000 / US$ 500).
 */
function validarPoliticasEgreso({
  totalInt,
  caja,
  categoria = null,
  user = null,
  bloqueaBancarizacion = false,
  tieneComprobante = false,
  tieneAdjunto = false,
  esEfectivo = true,
  factor = 100,
}) {
  const maxGastoInt = Number(caja?.monto_maximo_gasto || 0)
  const simbolo = String(caja?.moneda_id || 'PEN').toUpperCase() === 'USD' ? 'US$' : 'S/'
  if (maxGastoInt > 0 && totalInt > maxGastoInt && !puedeAdministrarCaja(user)) {
    throw createError(
      400,
      `El gasto supera el tope máximo permitido (${simbolo} ${toPrecioVisual(maxGastoInt, factor)}) para esta caja chica (R201)`,
      'CAJA_CHICA_EXCEDE_TOPE_GASTO'
    )
  }

  const minSustentoInt = Number(caja?.monto_minimo_sustento || 0)
  const requierePorCategoria = Boolean(categoria?.requiere_sustento)
  const requierePorMonto = minSustentoInt > 0 && totalInt >= minSustentoInt
  if ((requierePorCategoria || requierePorMonto) && !tieneComprobante && !tieneAdjunto) {
    throw createError(
      400,
      'El egreso requiere comprobante o sustento digital adjunto según la política de la caja/categoría (R90/R201)',
      'CAJA_CHICA_SUSTENTO_REQUERIDO'
    )
  }

  let alertaBancarizacion = false
  if (esEfectivo) {
    const moneda = String(caja?.moneda_id || 'PEN').toUpperCase()
    const umbralBancarizacionInt = (moneda === 'USD' ? 500 : 2000) * factor
    if (totalInt >= umbralBancarizacionInt) {
      if (bloqueaBancarizacion) {
        throw createError(
          400,
          `El gasto en efectivo supera el límite de bancarización (${moneda === 'USD' ? 'US$ 500' : 'S/ 2,000'}) (R201)`,
          'CAJA_CHICA_BANCARIZACION_BLOQUEADA'
        )
      }
      alertaBancarizacion = true
    }
  }

  return { alerta_bancarizacion: alertaBancarizacion }
}

/**
 * R200: Calcula la liquidación neta de un vale provisional (vuelto vs reembolso adicional).
 */
function calcularLiquidacionVale({ montoEntregadoInt, totalRendidoInt }) {
  const entregado = Number(montoEntregadoInt) || 0
  const rendido = Number(totalRendidoInt) || 0
  if (entregado <= 0 || rendido < 0) {
    throw createError(400, 'Montos inválidos para liquidación de vale provisional (R200)', 'CAJA_CHICA_VALE_MONTO_INVALIDO')
  }
  const monto_vuelto = rendido < entregado ? entregado - rendido : 0
  const monto_reembolso_adicional = rendido > entregado ? rendido - entregado : 0
  return {
    monto_rendido: rendido,
    monto_vuelto,
    monto_reembolso_adicional,
    delta_efectivo_caja: monto_vuelto - monto_reembolso_adicional,
  }
}

/**
 * R200: Concilia el arqueo físico sumando vales pendientes por rendir contra el saldo teórico del sistema.
 */
function calcularConciliacionArqueoConVales({
  montoInicial = 0,
  montoReembolsado = 0,
  montoOtrosIngresos = 0,
  montoGastado = 0,
  montoDeclarado = 0,
  montoValesPendientes = 0,
}) {
  const monto_sistema = calcularSaldoSistemaCaja({
    montoInicial,
    montoReembolsado,
    montoOtrosIngresos,
    montoGastado,
  })
  const valesPend = Number(montoValesPendientes) || 0
  const declarado = Number(montoDeclarado) || 0
  const diferencia = declarado + valesPend - monto_sistema
  return {
    monto_sistema,
    monto_declarado: declarado,
    monto_vales_pendientes: valesPend,
    diferencia,
    estado_arqueo: clasificarEstadoArqueo(diferencia),
  }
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
      'No se puede anular desde Caja Chica un movimiento originado en Cuentas por Pagar o Compras. Ejecute un Extorno en Cuentas por Pagar (R92)',
      'CAJA_CHICA_MOV_DESDE_CXP'
    )
  }
  if (movimiento.compra_id) {
    throw createError(
      409,
      'No se puede anular un movimiento ya enviado a Compras (R94/R203)',
      'CAJA_CHICA_MOV_EN_COMPRAS'
    )
  }
  if (movimiento.vale_id) {
    throw createError(
      409,
      'No se puede anular individualmente un movimiento derivado de la rendición de un vale provisional (R200)',
      'CAJA_CHICA_MOV_DE_VALE'
    )
  }
  if (String(movimiento.estado_revision || '').toUpperCase() === 'REVISADO') {
    throw createError(
      409,
      'No se puede anular un movimiento que ya fue conformado como REVISADO (R94/R201)',
      'CAJA_CHICA_MOV_REVISADO_INMUTABLE'
    )
  }
  if (TIPOS_AJUSTE_CIERRE.has(movimiento.tipo_movimiento)) {
    throw createError(
      409,
      'No se puede anular un movimiento de ajuste de cierre (R193/R196)',
      'CAJA_CHICA_MOV_AJUSTE_INMUTABLE'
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

function formatearSaldosVisual(saldos = [], factor) {
  return (Array.isArray(saldos) ? saldos : []).map((s) => ({
    ...s,
    saldo_actual: toPrecioVisual(s.saldo_actual, factor),
  }))
}

function formatearSaldosMapVisual(saldosMap = {}, factor) {
  const out = {}
  for (const [k, v] of Object.entries(saldosMap || {})) {
    out[k] = toPrecioVisual(v, factor)
  }
  return out
}

function formatearCajaVisual(caja, factor) {
  if (!caja) return null
  return {
    ...caja,
    monto_fondo_fijo: toPrecioVisual(caja.monto_fondo_fijo, factor),
    monto_actual: toPrecioVisual(caja.monto_actual, factor),
    monto_maximo_gasto: toPrecioVisual(caja.monto_maximo_gasto || 0, factor),
    monto_minimo_sustento: toPrecioVisual(caja.monto_minimo_sustento || 0, factor),
    saldos_por_metodo: formatearSaldosVisual(caja.saldos_por_metodo, factor),
    sesion_abierta: caja.sesion_abierta ? formatearSesionVisual(caja.sesion_abierta, factor) : null,
  }
}

function formatearSesionVisual(sesion, factor) {
  if (!sesion) return null
  const montoOtrosIngresosInt = Number(sesion.monto_otros_ingresos || 0)
  const montoSistemaInt = calcularSaldoSistemaCaja({
    montoInicial: sesion.monto_inicial,
    montoReembolsado: sesion.monto_reembolsado,
    montoOtrosIngresos: montoOtrosIngresosInt,
    montoGastado: sesion.monto_gastado,
  })
  return {
    ...sesion,
    monto_fondo_fijo:
      sesion.monto_fondo_fijo !== undefined ? toPrecioVisual(sesion.monto_fondo_fijo, factor) : undefined,
    monto_inicial: toPrecioVisual(sesion.monto_inicial, factor),
    saldos_apertura: formatearSaldosMapVisual(sesion.saldos_apertura, factor),
    monto_gastado: toPrecioVisual(sesion.monto_gastado, factor),
    monto_reembolsado: toPrecioVisual(sesion.monto_reembolsado, factor),
    monto_otros_ingresos: toPrecioVisual(montoOtrosIngresosInt, factor),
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

function formatearValeVisual(vale, factor) {
  if (!vale) return null
  return {
    ...vale,
    monto_entregado: toPrecioVisual(vale.monto_entregado, factor),
    monto_rendido: toPrecioVisual(vale.monto_rendido, factor),
    monto_vuelto: toPrecioVisual(vale.monto_vuelto, factor),
    monto_reembolso_adicional: toPrecioVisual(vale.monto_reembolso_adicional, factor),
  }
}

function formatearAuditoriaVisual(aud, factor) {
  if (!aud) return null
  return {
    ...aud,
    saldo_anterior: toPrecioVisual(aud.saldo_anterior, factor),
    monto_afectado: toPrecioVisual(aud.monto_afectado, factor),
    saldo_nuevo: toPrecioVisual(aud.saldo_nuevo, factor),
    mov_subtotal:
      aud.mov_subtotal !== null && aud.mov_subtotal !== undefined ? toPrecioVisual(aud.mov_subtotal, factor) : null,
    mov_igv: aud.mov_igv !== null && aud.mov_igv !== undefined ? toPrecioVisual(aud.mov_igv, factor) : null,
    mov_total: aud.mov_total !== null && aud.mov_total !== undefined ? toPrecioVisual(aud.mov_total, factor) : null,
  }
}

class CajaChicaService {
  async listarCajas({ branchId, soloActivas = true, soloOperativas = false, user = null }) {
    const { factorPrecio: factor } = await getFactores()
    let rows = await repo.listarCajas({ branchId, soloActivas: soloOperativas ? true : soloActivas })
    if (soloOperativas && user && !puedeAdministrarCaja(user)) {
      rows = rows.filter((r) => r.usuario_id === user.id)
    }
    const verTotales = user ? puedeVerTotalesCierre(user) : true
    return rows.map((r) => {
      const formatted = formatearCajaVisual(r, factor)
      if (!verTotales) {
        formatted.monto_actual = null
        formatted.saldos_por_metodo = (formatted.saldos_por_metodo || []).map((s) => ({ ...s, saldo_actual: null }))
        if (formatted.sesion_abierta) {
          formatted.sesion_abierta.monto_inicial = null
          formatted.sesion_abierta.monto_sistema = null
          formatted.sesion_abierta.saldos_apertura = null
        }
      }
      return formatted
    })
  }

  /**
   * R89 / R96 / R201 / R204: Crea una caja chica asignando identificador único, responsable, fondo fijo y políticas.
   */
  async crearCajaChica(
    {
      branchId,
      identificadorCaja,
      nombre,
      usuarioResponsableId,
      monedaId = 'PEN',
      montoFondoFijo,
      montoInicial,
      montoMaximoGasto = 0,
      montoMinimoSustento = 0,
      porcentajeAlertaReposicion = 20,
    },
    user,
    ipOrigen
  ) {
    if (!nombre || !String(nombre).trim()) {
      throw createError(400, 'El nombre de la caja chica es obligatorio', 'CAJA_CHICA_NOMBRE_REQUERIDO')
    }
    const { factorPrecio: factor } = await getFactores()
    const fondoFijoInt = toPrecioInt(montoFondoFijo, factor)
    const montoActualInt = montoInicial !== undefined && montoInicial !== null
      ? toPrecioInt(montoInicial, factor)
      : fondoFijoInt
    const maxGastoInt = montoMaximoGasto ? toPrecioInt(montoMaximoGasto, factor) : 0
    const minSustentoInt = montoMinimoSustento ? toPrecioInt(montoMinimoSustento, factor) : 0
    const pctAlerta = Number(porcentajeAlertaReposicion ?? 20)
    const monedaNorm = String(monedaId || 'PEN').trim().toUpperCase()

    if (!MONEDAS_PERMITIDAS.has(monedaNorm)) {
      throw createError(400, 'moneda_id debe ser PEN o USD (R201)', 'CAJA_CHICA_MONEDA_INVALIDA')
    }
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
    if (maxGastoInt < 0 || minSustentoInt < 0 || !Number.isInteger(pctAlerta) || pctAlerta < 0 || pctAlerta > 100) {
      throw createError(400, 'Las políticas operativas de la caja chica tienen valores inválidos (R201)', 'CAJA_CHICA_POLITICA_INVALIDA')
    }

    const identificadorNorm = identificadorCaja && String(identificadorCaja).trim()
      ? String(identificadorCaja).trim().toUpperCase()
      : `CC-${Date.now().toString(36).toUpperCase().slice(-6)}`
    const responsableId = usuarioResponsableId || user.id

    const created = await db.transaction(async (tx) => {
      const duplicada = await repo.obtenerCajaPorIdentificadorTx(tx, branchId, identificadorNorm)
      if (duplicada) {
        throw createError(
          409,
          `Ya existe una caja chica con el identificador "${identificadorNorm}" en esta sucursal (R204)`,
          'CAJA_CHICA_IDENTIFICADOR_DUPLICADO'
        )
      }

      const caja = await repo.crearCajaTx(tx, {
        branch_id: branchId,
        identificador_caja: identificadorNorm,
        nombre: String(nombre).trim(),
        usuario_id: responsableId,
        moneda_id: monedaNorm,
        monto_fondo_fijo: fondoFijoInt,
        monto_actual: montoActualInt,
        monto_maximo_gasto: maxGastoInt,
        monto_minimo_sustento: minSustentoInt,
        porcentaje_alerta_reposicion: pctAlerta,
        activo: true,
      })

      await repo.reemplazarSaldoMetodoTx(tx, {
        cajaChicaId: caja.id,
        metodoPagoId: METODO_EFECTIVO,
        nuevoSaldoInt: montoActualInt,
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
        motivo: `Creación de caja chica "${caja.nombre}" (${identificadorNorm})`,
        metadata: {
          identificador_caja: identificadorNorm,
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
   * R89 / R96 / R201 / R204: Ajusta el fondo fijo, identificador, responsable, políticas o estado activo.
   */
  async ajustarFondoFijo(
    {
      branchId,
      cajaChicaId,
      identificadorCaja,
      nombre,
      monedaId,
      montoFondoFijo,
      montoMaximoGasto,
      montoMinimoSustento,
      porcentajeAlertaReposicion,
      usuarioResponsableId,
      activo,
      motivo,
    },
    user,
    ipOrigen
  ) {
    if (!puedeAdministrarCaja(user)) {
      throw createError(403, 'Se requiere permiso caja_chica.administrar para modificar el fondo fijo (R89)', 'FORBIDDEN')
    }
    const { factorPrecio: factor } = await getFactores()

    const updated = await db.transaction(async (tx) => {
      const caja = await repo.obtenerCajaForUpdate(tx, cajaChicaId, branchId)
      if (!caja) throw createError(404, 'Caja chica no encontrada', 'CAJA_CHICA_NOT_FOUND')
      const targetBranchId = branchId || caja.branch_id

      const cambios = {}
      if (identificadorCaja !== undefined && String(identificadorCaja).trim()) {
        const identificadorNorm = String(identificadorCaja).trim().toUpperCase()
        const duplicada = await repo.obtenerCajaPorIdentificadorTx(tx, targetBranchId, identificadorNorm, caja.id)
        if (duplicada) {
          throw createError(
            409,
            `Ya existe otra caja chica con el identificador "${identificadorNorm}" en esta sucursal (R204)`,
            'CAJA_CHICA_IDENTIFICADOR_DUPLICADO'
          )
        }
        cambios.identificador_caja = identificadorNorm
      }
      if (nombre !== undefined && String(nombre).trim()) {
        cambios.nombre = String(nombre).trim()
      }
      if (monedaId !== undefined && String(monedaId).trim()) {
        const monedaNorm = String(monedaId).trim().toUpperCase()
        if (!MONEDAS_PERMITIDAS.has(monedaNorm)) {
          throw createError(400, 'moneda_id debe ser PEN o USD (R201)', 'CAJA_CHICA_MONEDA_INVALIDA')
        }
        cambios.moneda_id = monedaNorm
      }
      if (usuarioResponsableId) {
        cambios.usuario_id = usuarioResponsableId
      }
      if (montoMaximoGasto !== undefined && montoMaximoGasto !== null) {
        const maxGastoInt = toPrecioInt(montoMaximoGasto, factor)
        if (maxGastoInt < 0) throw createError(400, 'monto_maximo_gasto inválido', 'CAJA_CHICA_POLITICA_INVALIDA')
        cambios.monto_maximo_gasto = maxGastoInt
      }
      if (montoMinimoSustento !== undefined && montoMinimoSustento !== null) {
        const minSustentoInt = toPrecioInt(montoMinimoSustento, factor)
        if (minSustentoInt < 0) throw createError(400, 'monto_minimo_sustento inválido', 'CAJA_CHICA_POLITICA_INVALIDA')
        cambios.monto_minimo_sustento = minSustentoInt
      }
      if (porcentajeAlertaReposicion !== undefined && porcentajeAlertaReposicion !== null) {
        const pct = Number(porcentajeAlertaReposicion)
        if (!Number.isInteger(pct) || pct < 0 || pct > 100) {
          throw createError(400, 'porcentaje_alerta_reposicion debe estar entre 0 y 100', 'CAJA_CHICA_POLITICA_INVALIDA')
        }
        cambios.porcentaje_alerta_reposicion = pct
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
        branch_id: targetBranchId,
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
    const { factorPrecio: factor } = await getFactores()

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

      const existenteBranch = await repo.obtenerSesionAbiertaPorBranch(tx, branchId)
      if (existenteBranch) {
        throw createError(
          409,
          'Ya existe una sesión de caja chica ABIERTA en esta sucursal. Ciérrela antes de abrir otra (R89)',
          'CAJA_CHICA_BRANCH_SESION_ABIERTA'
        )
      }

      const saldosRows = await repo.obtenerSaldosCajaForUpdateTx(tx, caja.id, caja.monto_actual)
      const saldosApertura = {}
      for (const s of saldosRows) {
        saldosApertura[String(s.metodo_pago_id)] = Number(s.saldo_actual || 0)
      }

      const nuevaSesion = await repo.crearSesionTx(tx, {
        branch_id: branchId,
        caja_chica_id: caja.id,
        usuario_id: user.id,
        monto_inicial: caja.monto_actual,
        saldos_apertura: saldosApertura,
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
   * R197: Catálogo operativo de categorías de gasto de Caja Chica por empresa.
   */
  async listarCategorias({ branchId, empresaId: explicitEmpresaId = null, soloActivas = true }, user) {
    const empresaId =
      user?.empresa_id ||
      (branchId ? await repo.obtenerEmpresaIdPorBranch(db, branchId) : null) ||
      (user?.es_super_admin ? explicitEmpresaId : null)
    if (!empresaId && !user?.es_super_admin) {
      throw createError(400, 'No se pudo resolver la empresa activa', 'CAJA_CHICA_EMPRESA_REQUERIDA')
    }
    return repo.listarCategorias({ empresaId: empresaId || null, soloActivas })
  }

  async crearCategoria({ branchId, empresaId: explicitEmpresaId = null, nombre, descripcion, requiereSustento = false, orden = 0 }, user) {
    if (!puedeAdministrarCaja(user)) {
      throw createError(403, 'Se requiere permiso caja_chica.administrar para gestionar categorías (R204)', 'FORBIDDEN')
    }
    if (!nombre || !String(nombre).trim()) {
      throw createError(400, 'El nombre de la categoría es obligatorio (R197)', 'CAJA_CHICA_CAT_NOMBRE_REQUERIDO')
    }
    const empresaId =
      user?.empresa_id ||
      (branchId ? await repo.obtenerEmpresaIdPorBranch(db, branchId) : null) ||
      (user?.es_super_admin ? explicitEmpresaId : null)
    if (!empresaId) {
      throw createError(400, 'Debe seleccionar una empresa o sucursal para crear la categoría', 'CAJA_CHICA_EMPRESA_REQUERIDA')
    }

    const nombreTrim = String(nombre).trim()
    return db.transaction(async (tx) => {
      const dup = await repo.obtenerCategoriaPorNombreTx(tx, empresaId, nombreTrim)
      if (dup) {
        throw createError(409, `La categoría "${nombreTrim}" ya existe en la empresa (R197)`, 'CAJA_CHICA_CAT_DUPLICADA')
      }
      return repo.crearCategoriaTx(tx, {
        empresa_id: empresaId,
        nombre: nombreTrim,
        descripcion: descripcion ? String(descripcion).trim() : null,
        requiere_sustento: Boolean(requiereSustento),
        orden: Number(orden) || 0,
        activo: true,
      })
    })
  }

  async actualizarCategoria({ branchId, categoriaId, nombre, descripcion, requiereSustento, orden, activo }, user) {
    if (!puedeAdministrarCaja(user)) {
      throw createError(403, 'Se requiere permiso caja_chica.administrar para gestionar categorías (R204)', 'FORBIDDEN')
    }
    const empresaId = user?.empresa_id || (branchId ? await repo.obtenerEmpresaIdPorBranch(db, branchId) : null)
    if (!empresaId && !user?.es_super_admin) {
      throw createError(400, 'No se pudo resolver la empresa activa', 'CAJA_CHICA_EMPRESA_REQUERIDA')
    }

    return db.transaction(async (tx) => {
      const actual = await repo.obtenerCategoriaPorId(tx, categoriaId, empresaId)
      if (!actual) throw createError(404, 'Categoría de caja chica no encontrada', 'CAJA_CHICA_CAT_NOT_FOUND')
      const targetEmpresaId = empresaId || actual.empresa_id

      const cambios = {}
      if (nombre !== undefined && String(nombre).trim()) {
        const nombreTrim = String(nombre).trim()
        const dup = await repo.obtenerCategoriaPorNombreTx(tx, targetEmpresaId, nombreTrim, categoriaId)
        if (dup) {
          throw createError(409, `Ya existe otra categoría llamada "${nombreTrim}" (R197)`, 'CAJA_CHICA_CAT_DUPLICADA')
        }
        cambios.nombre = nombreTrim
      }
      if (descripcion !== undefined) cambios.descripcion = descripcion ? String(descripcion).trim() : null
      if (typeof requiereSustento === 'boolean') cambios.requiere_sustento = requiereSustento
      if (orden !== undefined) cambios.orden = Number(orden) || 0
      if (typeof activo === 'boolean') cambios.activo = activo

      return repo.actualizarCategoriaTx(tx, categoriaId, targetEmpresaId, cambios)
    })
  }

  async inactivarCategoria({ branchId, categoriaId }, user) {
    return this.actualizarCategoria({ branchId, categoriaId, activo: false }, user)
  }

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

  /**
   * R93 / R96 / R193: Arqueo, rendición, sincronización física y cierre atómico de sesión de caja chica.
   */
  async cerrarSesion(
    {
      branchId,
      sesionId,
      arqueos = [],
      montoDeclarado,
      metodoPagoId: _metodoPagoId = METODO_EFECTIVO,
      totalesMetodos = [],
      observacion,
      resolucionDiferencia,
    },
    user,
    ipOrigen
  ) {
    const { factorPrecio: factor } = await getFactores()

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

    const resolucionNorm = resolucionDiferencia
      ? String(resolucionDiferencia).trim().toUpperCase()
      : 'AJUSTE_ADMIN'
    if (!RESOLUCIONES_DIFERENCIA_PERMITIDAS.has(resolucionNorm)) {
      throw createError(
        400,
        'resolución de diferencia inválida. Use CARGO_RESPONSABLE o AJUSTE_ADMIN (R193)',
        'CAJA_CHICA_RESOLUCION_INVALIDA'
      )
    }

    const resultado = await db.transaction(async (tx) => {
      const sesion = await repo.obtenerSesionForUpdate(tx, sesionId, branchId)
      if (!sesion) throw createError(404, 'Sesión de caja chica no encontrada', 'CAJA_CHICA_SESION_NOT_FOUND')
      if (sesion.estado !== 'ABIERTA') {
        throw createError(409, 'La sesión de caja chica ya se encuentra CERRADA (R93)', 'CAJA_CHICA_SESION_CERRADA')
      }

      const caja = await repo.obtenerCajaForUpdate(tx, sesion.caja_chica_id, branchId)
      validarAutorizacionResponsable(caja, user)

      const valesPendientesCount = await repo.contarValesPendientesSesionTx(tx, sesion.id)
      if (valesPendientesCount > 0) {
        throw createError(
          409,
          `No se puede cerrar la sesión mientras existan ${valesPendientesCount} vale(s) provisional(es) en estado ENTREGADO. Ríndalos o anúlelos antes de cerrar (R200)`,
          'CAJA_CHICA_VALES_PENDIENTES_CIERRE'
        )
      }

      const montoValesPendientes = await repo.sumarValesPendientesSesionTx(tx, sesion.id)
      const montoOtrosIngresos = await repo.sumarOtrosIngresosSesionTx(tx, sesion.id)
      await repo.obtenerSaldosCajaForUpdateTx(tx, caja.id, caja.monto_actual)

      const saldosAperturaRaw =
        sesion.saldos_apertura && typeof sesion.saldos_apertura === 'object' && Object.keys(sesion.saldos_apertura).length > 0
          ? sesion.saldos_apertura
          : { [METODO_EFECTIVO]: Number(sesion.monto_inicial || 0) }
      const saldosApertura = {}
      for (const [k, v] of Object.entries(saldosAperturaRaw)) {
        const keyNorm = normalizarMetodoPagoCajaChica(k)
        saldosApertura[keyNorm] = (saldosApertura[keyNorm] || 0) + Number(v || 0)
      }

      const resumenMetodos = await repo.resumirMovimientosPorMetodoSesionTx(tx, sesion.id)
      const netosMap = {}
      for (const m of resumenMetodos) {
        const keyNorm = normalizarMetodoPagoCajaChica(m.metodo_pago_id)
        netosMap[keyNorm] = (netosMap[keyNorm] || 0) + Number(m.neto || 0)
      }

      const declaradosPorMetodo = {}
      for (const t of Array.isArray(totalesMetodos) ? totalesMetodos : []) {
        const keyNorm = normalizarMetodoPagoCajaChica(t.metodo_pago_id)
        const valInt = toPrecioInt(t.monto_declarado ?? 0, factor)
        if (valInt < 0) {
          throw createError(400, 'El monto declarado por método no puede ser negativo (R93)', 'CAJA_CHICA_DECLARADO_INVALIDO')
        }
        declaradosPorMetodo[keyNorm] = valInt
      }

      const conciliaciones = calcularConciliacionMultiMetodoCajaChica({
        saldosApertura,
        movimientosNetosPorMetodo: netosMap,
        declaradosPorMetodo,
        metodoEfectivoId: METODO_EFECTIVO,
        declaradoEfectivoInt: declaradoInt,
      })

      const totalSistemaGlobal = conciliaciones.reduce((acc, c) => acc + c.monto_sistema, 0)
      const totalDeclaradoGlobal = conciliaciones.reduce((acc, c) => acc + c.monto_declarado, 0)
      const diferenciaGlobal = totalDeclaradoGlobal - totalSistemaGlobal
      const resumen = {
        monto_sistema: totalSistemaGlobal,
        monto_declarado: totalDeclaradoGlobal,
        monto_vales_pendientes: montoValesPendientes,
        diferencia: diferenciaGlobal,
        estado_arqueo: clasificarEstadoArqueo(diferenciaGlobal),
      }

      const requiereJustificacionCero = conciliaciones.some((c) => c.monto_declarado === 0 && c.monto_sistema > 0)
      if (requiereJustificacionCero && (!observacion || !String(observacion).trim())) {
        throw createError(
          400,
          'No se permite declarar monto_declarado = 0 cuando existe saldo teórico en sistema sin una observación justificatoria (R93)',
          'CAJA_CHICA_JUSTIFICACION_REQUERIDA'
        )
      }

      const hayDiferenciaEnAlgunMetodo = conciliaciones.some((c) => c.diferencia !== 0)
      if (hayDiferenciaEnAlgunMetodo && (!observacion || !String(observacion).trim())) {
        throw createError(
          400,
          'Debe ingresar una observación justificatoria cuando el cierre tenga faltante o sobrante en algún método de pago (R193)',
          'CAJA_CHICA_OBS_DIFERENCIA_REQUERIDA'
        )
      }

      const obsFinal = observacion ? String(observacion).trim() : sesion.observacion
      const sesionCerrada = await repo.cerrarSesionCondicionalTx(tx, sesion.id, {
        observacion: obsFinal,
      })
      if (!sesionCerrada) {
        throw createError(409, 'La sesión ya fue cerrada concurrentemente (R93)', 'CAJA_CHICA_SESION_CERRADA')
      }

      const saldoAnteriorCaja = caja.monto_actual
      let movimientoAjuste = null

      for (const c of conciliaciones) {
        if (c.diferencia !== 0) {
          const esFaltante = c.diferencia < 0
          const montoAjuste = Math.abs(c.diferencia)
          const movAj = await repo.insertarMovimientoTx(tx, {
            branch_id: branchId,
            caja_chica_sesion_id: sesion.id,
            usuario_id: user.id,
            tipo_movimiento: esFaltante ? 'AJUSTE_FALTANTE' : 'AJUSTE_SOBRANTE',
            metodo_pago_id: c.metodo_pago_id,
            estado_revision: 'REVISADO',
            subtotal: 0,
            igv: 0,
            total: montoAjuste,
            concepto: esFaltante
              ? `Ajuste por faltante al cierre método ${c.metodo_pago_id} (${resolucionNorm})`
              : `Ajuste por sobrante al cierre método ${c.metodo_pago_id} (${resolucionNorm})`,
            observacion: obsFinal || null,
            resolucion_diferencia: resolucionNorm,
            estado: 'APROBADO',
          })
          if (!movimientoAjuste) movimientoAjuste = movAj
        }
        await repo.reemplazarSaldoMetodoTx(tx, {
          cajaChicaId: caja.id,
          metodoPagoId: c.metodo_pago_id,
          nuevoSaldoInt: c.monto_declarado,
        })
      }

      if (hayDiferenciaEnAlgunMetodo || saldoAnteriorCaja !== totalDeclaradoGlobal) {
        // R193: Sincronizar saldo físico real para eliminar dinero fantasma en la siguiente apertura
        await repo.actualizarCajaTx(tx, caja.id, { monto_actual: totalDeclaradoGlobal })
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

      const filasTotales = conciliaciones.map((c) => ({
        caja_chica_sesion_id: sesion.id,
        metodo_pago_id: c.metodo_pago_id,
        monto_sistema: c.monto_sistema,
        monto_declarado: c.monto_declarado,
        monto_vales_pendientes: c.metodo_pago_id === METODO_EFECTIVO ? montoValesPendientes : 0,
        diferencia: c.diferencia,
        resolucion_diferencia: c.diferencia !== 0 ? resolucionNorm : null,
        observacion: obsFinal || null,
      }))

      const totalesGuardados = await repo.insertarTotalesTx(tx, filasTotales)
      const totalGuardado = totalesGuardados[0]

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        caja_chica_id: caja.id,
        caja_chica_sesion_id: sesion.id,
        movimiento_id: movimientoAjuste?.id || null,
        usuario_id: user.id,
        accion: 'CIERRE_SESION',
        saldo_anterior: saldoAnteriorCaja,
        monto_afectado: resumen.diferencia,
        saldo_nuevo: resumen.monto_declarado,
        estado_anterior: 'ABIERTA',
        estado_nuevo: 'CERRADA',
        motivo: obsFinal || 'Cierre y rendición de sesión de caja chica',
        metadata: {
          monto_sistema: resumen.monto_sistema,
          monto_otros_ingresos: montoOtrosIngresos,
          monto_declarado: resumen.monto_declarado,
          monto_vales_pendientes: resumen.monto_vales_pendientes,
          diferencia: resumen.diferencia,
          resolucion_diferencia: resumen.diferencia !== 0 ? resolucionNorm : null,
          estado_arqueo: resumen.estado_arqueo,
          denominaciones_contadas: filasArqueo.length,
          totales_por_metodo: totalesGuardados.map((t) => ({
            metodo_pago_id: t.metodo_pago_id,
            monto_sistema: t.monto_sistema,
            monto_declarado: t.monto_declarado,
            diferencia: t.diferencia,
          })),
        },
        ip_origen: ipOrigen || null,
      })

      return { sesionCerrada: { ...sesionCerrada, monto_otros_ingresos: montoOtrosIngresos }, totalGuardado, resumen }
    })

    return {
      sesion: formatearSesionVisual(resultado.sesionCerrada, factor),
      cierre: {
        monto_sistema: toPrecioVisual(resultado.resumen.monto_sistema, factor),
        monto_declarado: toPrecioVisual(resultado.resumen.monto_declarado, factor),
        monto_vales_pendientes: toPrecioVisual(resultado.resumen.monto_vales_pendientes, factor),
        diferencia: toPrecioVisual(resultado.resumen.diferencia, factor),
        estado_arqueo: resultado.resumen.estado_arqueo,
      },
    }
  }

  async listarSesiones(filtros, user = null) {
    const { factorPrecio: factor } = await getFactores()
    const rows = await repo.listarSesiones(filtros)
    const verTotales = user ? puedeVerTotalesCierre(user) : true
    return rows.map((r) => {
      const formatted = formatearSesionVisual(r, factor)
      if (!verTotales && r.estado === 'ABIERTA') {
        formatted.monto_inicial = null
        formatted.monto_sistema = null
        formatted.saldos_apertura = null
      }
      return formatted
    })
  }

  async obtenerDetalleSesion({ branchId, sesionId, user = null }) {
    const { factorPrecio: factor } = await getFactores()
    const sesion = await repo.obtenerSesionPorId(db, sesionId, branchId)
    if (!sesion) throw createError(404, 'Sesión de caja chica no encontrada', 'CAJA_CHICA_SESION_NOT_FOUND')

    const [movimientos, arqueos, totales, vales, saldosMap] = await Promise.all([
      repo.listarMovimientos({ branchId, sesionId, limit: 200 }),
      repo.listarArqueosPorSesion(db, sesionId),
      repo.listarTotalesPorSesion(db, sesionId),
      repo.listarVales({ branchId, sesionId, limit: 100 }),
      repo.listarSaldosPorCajas(db, [sesion.caja_chica_id]),
    ])

    const verTotales = user ? puedeVerTotalesCierre(user) : true
    const sesionVisual = formatearSesionVisual(sesion, factor)
    const saldosRaw = saldosMap.get(sesion.caja_chica_id) || []
    const saldosVisual = formatearSaldosVisual(saldosRaw, factor)
    const efectivoRow = saldosVisual.find((s) => esMetodoEfectivo(s.metodo_pago_id))
    const montoValesPendInt = vales
      .filter((v) => v.estado === 'ENTREGADO')
      .reduce((acc, v) => acc + (Number(v.monto_entregado) || 0), 0)
    if (sesion.estado === 'ABIERTA' && !verTotales) {
      sesionVisual.monto_inicial = null
      sesionVisual.monto_sistema = null
      sesionVisual.saldos_apertura = null
    }

    return {
      puede_ver_totales_cierre: verTotales,
      sesion: sesionVisual,
      saldos_por_metodo:
        sesion.estado === 'ABIERTA' && !verTotales
          ? saldosVisual.map((s) => ({ ...s, saldo_actual: null }))
          : saldosVisual,
      efectivo_disponible: sesion.estado === 'ABIERTA' && !verTotales ? null : Number(efectivoRow?.saldo_actual || 0),
      monto_vales_pendientes: toPrecioVisual(montoValesPendInt, factor),
      vales: vales.map((v) => formatearValeVisual(v, factor)),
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
        monto_vales_pendientes: toPrecioVisual(t.monto_vales_pendientes || 0, factor),
        diferencia: toPrecioVisual(t.diferencia, factor),
      })),
    }
  }

  async listarMovimientos(filtros) {
    const { factorPrecio: factor } = await getFactores()
    const rows = await repo.listarMovimientos(filtros)
    return rows.map((r) => formatearMovimientoVisual(r, factor))
  }

  /**
   * R95: Reporte Genérico (Resumen de Sesión / Rendición).
   */
  async obtenerReporteResumen(filtros) {
    const { factorPrecio: factor } = await getFactores()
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
      const montoOtrosIngresosInt = Number(s.monto_otros_ingresos || 0)
      const montoSistemaInt = calcularSaldoSistemaCaja({
        montoInicial: s.monto_inicial,
        montoReembolsado: s.monto_reembolsado,
        montoOtrosIngresos: montoOtrosIngresosInt,
        montoGastado: s.monto_gastado,
      })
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
        total_otros_ingresos: toPrecioVisual(montoOtrosIngresosInt, factor),
        total_gastos: toPrecioVisual(s.monto_gastado, factor),
        saldo_teorico: toPrecioVisual(montoSistemaInt, factor),
        arqueo_declarado: cierre ? toPrecioVisual(cierre.monto_declarado, factor) : null,
        diferencia: cierre ? toPrecioVisual(cierre.diferencia, factor) : null,
        estado_arqueo: cierre ? clasificarEstadoArqueo(cierre.diferencia) : 'PENDIENTE_CIERRE',
      }
    })
  }

  /**
   * R95: Reporte Detallado (Contable / Libro de Gastos).
   */
  async obtenerReporteDetallado(filtros) {
    const { factorPrecio: factor } = await getFactores()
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

  async listarAuditoria(filtros, user = null) {
    const { factorPrecio: factor } = await getFactores()
    const rows = await repo.listarAuditoria(filtros)
    const verTotales = user ? puedeVerTotalesCierre(user) : true
    return rows.map((r) => {
      const formatted = formatearAuditoriaVisual(r, factor)
      if (!verTotales && r.sesion_estado === 'ABIERTA') {
        formatted.saldo_anterior = null
        formatted.saldo_nuevo = null
      }
      return formatted
    })
  }

  /**
   * R200: Entregas a Rendir / Vales Provisionales Livianos
   */
  async listarVales(filtros) {
    const { factorPrecio: factor } = await getFactores()
    const rows = await repo.listarVales(filtros)
    return rows.map((v) => formatearValeVisual(v, factor))
  }

  async entregarVale(
    { branchId, sesionId, beneficiarioUsuarioId = null, beneficiarioNombre, concepto, montoEntregado, fechaLimite, observacion, idempotencyKey },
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
          `Saldo insuficiente en caja chica para cubrir el reembolso adicional del vale (R200)`,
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
            throw createError(409, `Comprobante duplicado dentro de la misma rendición (${it.serie}-${it.correlativo}) (R199)`, 'CAJA_CHICA_COMPROBANTE_DUPLICADO')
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

  /**
   * R201: Revisión ligera por administración (PENDIENTE_REVISION | REVISADO | OBSERVADO)
   */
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

  /**
   * R203: Hoja de Rendición consolidada para impresión (PDF A4 / Ticket 80mm / Excel).
   */
  async obtenerHojaRendicion({ branchId, sesionId, user = null }) {
    const detalle = await this.obtenerDetalleSesion({ branchId, sesionId, user })
    const [sucursal] = await db
      .select({
        sucursal_nombre: schema.sucursales.sucursal_nombre,
        nombre_comercial: schema.sucursales.nombre_comercial,
        razon_social: schema.sucursales.razon_social,
        ruc: schema.sucursales.ruc,
        direccion: schema.sucursales.direccion,
      })
      .from(schema.sucursales)
      .where(eq(schema.sucursales.id, branchId))
      .limit(1)

    const [caja, auditoria] = await Promise.all([
      repo.obtenerCajaPorId(db, detalle.sesion.caja_chica_id, branchId),
      this.listarAuditoria({ branchId, sesionId, limit: 500 }, user),
    ])
    const categoriasMap = new Map()
    for (const m of detalle.movimientos) {
      if (m.estado === 'ANULADO' || m.tipo_movimiento !== 'EGRESO') continue
      const key = m.categoria_nombre || 'Sin categoría'
      const acc = categoriasMap.get(key) || { categoria: key, cantidad: 0, total: 0 }
      acc.cantidad += 1
      acc.total = Number((acc.total + Number(m.total || 0)).toFixed(2))
      categoriasMap.set(key, acc)
    }

    const cajaVisual = formatearCajaVisual(caja, (await getFactores()).factorPrecio)
    if (cajaVisual && !detalle.puede_ver_totales_cierre && detalle.sesion.estado === 'ABIERTA') {
      cajaVisual.monto_actual = null
    }

    return {
      sucursal: sucursal || null,
      caja: cajaVisual,
      ...detalle,
      auditoria,
      resumen_por_categoria: Array.from(categoriasMap.values()).sort((a, b) => b.total - a.total),
    }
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
module.exports.puedeRevisarMovimiento = puedeRevisarMovimiento
module.exports.esMetodoEfectivo = esMetodoEfectivo
module.exports.puedeVerTotalesCierre = puedeVerTotalesCierre
module.exports.validarPoliticasEgreso = validarPoliticasEgreso
module.exports.calcularLiquidacionVale = calcularLiquidacionVale
module.exports.calcularConciliacionArqueoConVales = calcularConciliacionArqueoConVales
module.exports.normalizarMetodoPagoCajaChica = normalizarMetodoPagoCajaChica
module.exports.validarTransicionRevisionCajaChica = validarTransicionRevisionCajaChica
module.exports.calcularConciliacionMultiMetodoCajaChica = calcularConciliacionMultiMetodoCajaChica
