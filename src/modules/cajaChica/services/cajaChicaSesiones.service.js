'use strict'

const { eq } = require('drizzle-orm')
const { db } = require('../../../db')
const schema = require('../../../db/schema')
const repo = require('../repositories/cajaChica.repository')
const { getFactores, toPrecioInt, toPrecioVisual } = require('../../../utils/factores')
const {
  calcularSaldoSistemaCaja,
  clasificarEstadoArqueo,
  normalizarArqueoDenominaciones,
  normalizarMetodoPagoCajaChica,
  calcularConciliacionMultiMetodoCajaChica,
} = require('../../../utils/Operaciones')
const {
  RESOLUCIONES_DIFERENCIA_PERMITIDAS,
  METODO_EFECTIVO,
  createError,
  esMetodoEfectivo,
  puedeVerTotalesCierre,
  validarAutorizacionResponsable,
  formatearSaldosVisual,
  formatearCajaVisual,
  formatearSesionVisual,
  formatearMovimientoVisual,
  formatearValeVisual,
  formatearAuditoriaVisual,
} = require('./cajaChica.helpers')

class CajaChicaSesionesService {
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

module.exports = new CajaChicaSesionesService()
