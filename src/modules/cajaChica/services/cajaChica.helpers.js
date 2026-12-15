'use strict'

const { toPrecioVisual } = require('../../../utils/factores')
const {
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

function puedeAutoAprobarRevision(user) {
  if (!user) return false
  if (user.es_super_admin) return true
  const permisos = Array.isArray(user.permisos) ? user.permisos : []
  return permisos.includes('caja_chica.autoaprobar_revision') || permisos.includes('caja_chica.administrar')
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

module.exports = {
  TIPOS_INGRESO_PERMITIDOS,
  RESOLUCIONES_DIFERENCIA_PERMITIDAS,
  TIPOS_AJUSTE_CIERRE,
  ESTADOS_REVISION_PERMITIDOS,
  ORIGENES_REPOSICION_PERMITIDOS,
  TIPOS_COMPROBANTE_FORMAL,
  MONEDAS_PERMITIDAS,
  METODO_EFECTIVO,
  createError,
  esMetodoEfectivo,
  puedeVerTotalesCierre,
  puedeAdministrarCaja,
  puedeRevisarMovimiento,
  puedeAutoAprobarRevision,
  validarPoliticasEgreso,
  calcularLiquidacionVale,
  calcularConciliacionArqueoConVales,
  validarAutorizacionResponsable,
  validarAnulacionMovimiento,
  formatearSaldosVisual,
  formatearSaldosMapVisual,
  formatearCajaVisual,
  formatearSesionVisual,
  formatearMovimientoVisual,
  formatearValeVisual,
  formatearAuditoriaVisual,
  // Re-exportados desde Operaciones para la fachada
  validarDesgloseTributario,
  calcularResumenCierre,
  normalizarArqueoDenominaciones,
  normalizarMetodoPagoCajaChica,
  validarTransicionRevisionCajaChica,
  calcularConciliacionMultiMetodoCajaChica,
}
