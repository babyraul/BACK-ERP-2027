'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, or, sql } = require('drizzle-orm')
const cajasRepository = require('../repositories/cajas.repository')
const aperturaTurnoService = require('./aperturaTurno.service')
const cierreTurnoService = require('./cierreTurno.service')
const { getFactores } = require('../../../utils/factores')

const PREFIJO_SERIE_POR_COMPROBANTE = Object.freeze({
  '01': 'F',
  '03': 'B',
  '07': 'F',
  '08': 'B',
  '09': 'T',
  '31': 'V'
})

function puedeVerTotalesCierreTurno(user) {
  if (!user) return true
  if (user.es_super_admin) return true
  const permisos = Array.isArray(user.permisos) ? user.permisos : []
  return permisos.includes('caja.ver_totales_cierre')
}

function validarPrefijoSerie(tipoComprobanteId, serie) {
  const serieNorm = String(serie || '').trim().toUpperCase()
  const tipoNorm = String(tipoComprobanteId || '').trim().toUpperCase()
  const prefijoEsperado = PREFIJO_SERIE_POR_COMPROBANTE[tipoNorm] || null

  if (!serieNorm) {
    return {
      valido: false,
      prefijoEsperado,
      serieNormalizada: '',
      mensaje: 'La serie es obligatoria.'
    }
  }

  if (prefijoEsperado && !serieNorm.startsWith(prefijoEsperado)) {
    return {
      valido: false,
      prefijoEsperado,
      serieNormalizada: serieNorm,
      mensaje: `La serie para el comprobante ${tipoNorm} debe iniciar con "${prefijoEsperado}" (ej. ${prefijoEsperado}001).`
    }
  }

  return {
    valido: true,
    prefijoEsperado,
    serieNormalizada: serieNorm,
    mensaje: null
  }
}

/**
 * Servicio de Dominio para Gestión de Cajas, Turnos, Arqueos y Conciliación
 */
const cajasService = {
  PREFIJO_SERIE_POR_COMPROBANTE,
  validarPrefijoSerie,

  // ── SERIES Y CAJAS CONFIGURADAS ──────────────────────────────────────────
  async resolverEmpresaParaSucursal({ targetBranchId, empresaId }) {
    if (targetBranchId) {
      const suc = await cajasRepository.getSucursalById(targetBranchId)
      if (suc?.empresa_id) return suc.empresa_id
    }
    return empresaId || null
  },

  async validarIdentificadorCaja({ identificadorCaja, branchId, empresaId, allowSameBranch = false }) {
    const idenNorm = String(identificadorCaja || '').trim().toUpperCase()
    if (!idenNorm) {
      return {
        disponible: false,
        duplicado: false,
        mensaje: 'El identificador de caja es obligatorio.',
        conflicto: null
      }
    }

    const targetEmpresaId = await this.resolverEmpresaParaSucursal({
      targetBranchId: branchId,
      empresaId
    })

    const duplicado = await cajasRepository.findIdentificadorDuplicadoEmpresa({
      empresaId: targetEmpresaId,
      branchId,
      identificadorCaja: idenNorm,
      allowSameBranch
    })

    if (duplicado) {
      const ubicacion = duplicado.sucursal_nombre
        ? `la sucursal "${duplicado.sucursal_nombre}"`
        : 'otra sucursal de la empresa'
      return {
        disponible: false,
        duplicado: true,
        mensaje: `El identificador "${idenNorm}" ya está en uso en ${ubicacion}${duplicado.nombre ? ` (${duplicado.nombre})` : ''}.`,
        conflicto: duplicado
      }
    }

    return {
      disponible: true,
      duplicado: false,
      mensaje: 'Identificador disponible',
      conflicto: null
    }
  },

  async validarSerieCaja({ serie, tipoComprobanteId, branchId, empresaId, excludeId = null }) {
    const pref = validarPrefijoSerie(tipoComprobanteId, serie)
    if (!pref.valido) {
      return {
        disponible: false,
        prefijo_valido: false,
        prefijo_esperado: pref.prefijoEsperado,
        duplicada: false,
        mensaje: pref.mensaje,
        conflicto: null
      }
    }

    const targetEmpresaId = await this.resolverEmpresaParaSucursal({
      targetBranchId: branchId,
      empresaId
    })

    const duplicada = await cajasRepository.findSerieDuplicadaEmpresa({
      empresaId: targetEmpresaId,
      branchId,
      serie: pref.serieNormalizada,
      tipoComprobanteId,
      excludeId
    })

    if (duplicada) {
      const detalleUbicacion = [
        duplicada.sucursal_nombre || null,
        duplicada.identificador_caja ? `Caja ${duplicada.identificador_caja}` : null
      ]
        .filter(Boolean)
        .join(' · ')

      return {
        disponible: false,
        prefijo_valido: true,
        prefijo_esperado: pref.prefijoEsperado,
        duplicada: true,
        mensaje: `La serie ${pref.serieNormalizada} ya está registrada en la empresa${detalleUbicacion ? ` (${detalleUbicacion})` : ''}.`,
        conflicto: duplicada
      }
    }

    return {
      disponible: true,
      prefijo_valido: true,
      prefijo_esperado: pref.prefijoEsperado,
      duplicada: false,
      mensaje: 'Serie disponible',
      conflicto: null
    }
  },

  async listarSeriesCaja({ branchId, esSuperAdmin }) {
    return cajasRepository.getSeriesCaja({ branchId, esSuperAdmin })
  },

  async listarCajasConfiguradas({ branchId, userId, esSuperAdmin }) {
    const [series, turnosAbiertos] = await Promise.all([
      cajasRepository.getCajasConfiguradas({ branchId, userId, esSuperAdmin }),
      cajasRepository.getTurnosAbiertosSucursal({ branchId, esSuperAdmin })
    ])

    const turnosPorCaja = {}
    turnosAbiertos.forEach((t) => {
      const key = `${t.branch_id || ''}::${t.identificador_caja}`
      turnosPorCaja[key] = t
    })

    const cajasMap = {}
    series.forEach((s) => {
      const iden = s.identificador_caja || s.nombre || 'CAJA-01'
      if (!cajasMap[iden]) {
        const turnoAbierto =
          turnosPorCaja[`${s.branch_id || ''}::${iden}`] ||
          turnosAbiertos.find((t) => t.identificador_caja === iden && (!s.branch_id || t.branch_id === s.branch_id)) ||
          null

        cajasMap[iden] = {
          identificador_caja: iden,
          nombre: s.nombre || iden,
          branch_id: s.branch_id,
          tipo_caja: s.tipo_caja,
          usuario_id: s.usuario_id,
          usuarios_asignados: Array.isArray(s.usuarios_asignados)
            ? s.usuarios_asignados
            : (s.usuario_id ? [s.usuario_id] : []),
          activo: s.activo,
          disponible: !turnoAbierto,
          ocupada_por: turnoAbierto
            ? {
                turno_id: turnoAbierto.id,
                usuario_id: turnoAbierto.usuario_id,
                usuario_nombre: turnoAbierto.usuario_nombre || turnoAbierto.usuario || 'Usuario',
                fecha_apertura: turnoAbierto.fecha_apertura
              }
            : null,
          series: []
        }
      }
      cajasMap[iden].series.push({
        id: s.id,
        serie: s.serie,
        correlativo: s.correlativo,
        tipo_comprobante_id: s.tipo_comprobante_id,
        tipo_comprobante_descripcion: s.tipo_comprobante_descripcion
      })
    })

    return Object.values(cajasMap)
  },

  async crearSerieCaja(payload, { branchId, empresaId, esSuperAdmin }) {
    const targetBranchId = !esSuperAdmin && branchId ? branchId : payload.branch_id
    const idenNorm = String(payload.identificador_caja || '').trim().toUpperCase()

    const valIden = await this.validarIdentificadorCaja({
      identificadorCaja: idenNorm,
      branchId: targetBranchId,
      empresaId,
      allowSameBranch: true
    })
    if (valIden.duplicado) {
      const error = new Error(valIden.mensaje)
      error.statusCode = 409
      throw error
    }

    const validacion = await this.validarSerieCaja({
      serie: payload.serie,
      tipoComprobanteId: payload.tipo_comprobante_id,
      branchId: targetBranchId,
      empresaId
    })

    if (!validacion.prefijo_valido) {
      const error = new Error(validacion.mensaje)
      error.statusCode = 400
      throw error
    }

    if (validacion.duplicada) {
      const error = new Error(validacion.mensaje)
      error.statusCode = 409
      throw error
    }

    const usuariosAsignados = Array.isArray(payload.usuarios_asignados)
      ? [...new Set(payload.usuarios_asignados.filter(Boolean).map(String))]
      : (payload.usuario_id ? [String(payload.usuario_id)] : [])

    return cajasRepository.createSerieCaja({
      ...payload,
      usuarios_asignados: usuariosAsignados,
      usuario_id: usuariosAsignados[0] || null,
      serie: String(payload.serie || '').trim().toUpperCase(),
      branch_id: targetBranchId,
      activo: payload.activo !== undefined ? payload.activo : true
    })
  },

  async actualizarSerieCaja(id, payload, { branchId, empresaId, esSuperAdmin } = {}) {
    const actual = await cajasRepository.getSerieById(id)
    if (!actual) {
      const error = new Error('Serie de caja no encontrada')
      error.statusCode = 404
      throw error
    }

    const serieFinal = payload.serie !== undefined ? payload.serie : actual.serie
    const tipoFinal = payload.tipo_comprobante_id !== undefined ? payload.tipo_comprobante_id : actual.tipo_comprobante_id
    const targetBranchId = !esSuperAdmin && branchId ? branchId : (payload.branch_id || actual.branch_id)
    const idenFinal = payload.identificador_caja !== undefined ? payload.identificador_caja : actual.identificador_caja

    if (idenFinal) {
      const valIden = await this.validarIdentificadorCaja({
        identificadorCaja: idenFinal,
        branchId: targetBranchId,
        empresaId,
        allowSameBranch: true
      })
      if (valIden.duplicado) {
        const error = new Error(valIden.mensaje)
        error.statusCode = 409
        throw error
      }
    }

    const validacion = await this.validarSerieCaja({
      serie: serieFinal,
      tipoComprobanteId: tipoFinal,
      branchId: targetBranchId,
      empresaId,
      excludeId: id
    })

    if (!validacion.prefijo_valido) {
      const error = new Error(validacion.mensaje)
      error.statusCode = 400
      throw error
    }

    if (validacion.duplicada) {
      const error = new Error(validacion.mensaje)
      error.statusCode = 409
      throw error
    }

    const hasUsuariosAsignados = payload.usuarios_asignados !== undefined || payload.usuario_id !== undefined
    const usuariosAsignados = Array.isArray(payload.usuarios_asignados)
      ? [...new Set(payload.usuarios_asignados.filter(Boolean).map(String))]
      : (payload.usuario_id ? [String(payload.usuario_id)] : [])

    const updated = await cajasRepository.updateSerieCaja(id, {
      ...payload,
      ...(hasUsuariosAsignados ? {
        usuarios_asignados: usuariosAsignados,
        usuario_id: usuariosAsignados[0] || null
      } : {}),
      serie: String(serieFinal || '').trim().toUpperCase(),
      branch_id: targetBranchId
    })
    if (!updated) {
      const error = new Error('Serie de caja no encontrada')
      error.statusCode = 404
      throw error
    }
    return updated
  },

  async eliminarSerieCaja(id) {
    const deleted = await cajasRepository.deleteSerieCaja(id)
    if (!deleted) {
      const error = new Error('Serie de caja no encontrada')
      error.statusCode = 404
      throw error
    }
    return deleted
  },

  async cambiarEstadoGrupoCaja({ identificadorCaja, branchId, seriesIds = [], activo }, { userBranchId, esSuperAdmin } = {}) {
    if (typeof activo !== 'boolean') {
      const error = new Error('El estado "activo" (boolean) es obligatorio.')
      error.statusCode = 400
      throw error
    }

    const idenNorm = typeof identificadorCaja === 'string' ? identificadorCaja.trim() : ''
    const hasIden = Boolean(idenNorm && idenNorm !== 'S/N')
    const ids = Array.isArray(seriesIds) ? seriesIds.filter(Boolean) : []

    if (!hasIden && ids.length === 0) {
      const error = new Error('Debe especificar el identificador de la caja o las series a actualizar.')
      error.statusCode = 400
      throw error
    }

    const targetBranchId = !esSuperAdmin && userBranchId ? userBranchId : (branchId || userBranchId || null)

    if (activo === false && hasIden) {
      const turnoAbierto = await cajasRepository.hasTurnoAbiertoCaja({
        branchId: targetBranchId,
        identificadorCaja: idenNorm
      })
      if (turnoAbierto) {
        const error = new Error(
          `No se puede inactivar la caja "${idenNorm}" porque tiene un turno abierto. Cierre el turno antes de inactivarla.`
        )
        error.statusCode = 409
        throw error
      }
    }

    const updated = await cajasRepository.updateEstadoGrupoCaja({
      branchId: targetBranchId,
      identificadorCaja: hasIden ? idenNorm : null,
      seriesIds: ids,
      activo
    })

    if (!updated || updated.length === 0) {
      const error = new Error('No se encontraron series para la caja especificada.')
      error.statusCode = 404
      throw error
    }

    return {
      actualizadas: updated.length,
      activo,
      series: updated
    }
  },

  // ── TURNOS DE CAJA ───────────────────────────────────────────────────────
  async listarTurnos({ estado, fecha, usuarioId, identificadorCaja, branchId, esSuperAdmin, limit, offset }) {
    const { factorPrecio } = await getFactores()
    const turnos = await cajasRepository.getTurnos({
      estado,
      fecha,
      usuarioId,
      identificadorCaja,
      branchId,
      esSuperAdmin,
      limit,
      offset
    })

    return turnos.map((t) => ({
      ...t,
      monto_apertura: Number(t.monto_apertura || 0) / factorPrecio
    }))
  },

  async obtenerTurnoActivo({ branchId, userId, esSuperAdmin, user = null }) {
    const turno = await cajasRepository.getTurnoActivo({ branchId, userId, esSuperAdmin })
    if (!turno) return null

    const verTotales = puedeVerTotalesCierreTurno(user)
    const pagosMetodos = await cajasRepository.getPagosMetodosTurno(turno.id)
    const pagosVentas = await cajasRepository.getTotalesPagosVentasTurno(turno.id)
    const resumenCredito = await cajasRepository.getResumenVentasCreditoTurno(turno.id)

    const mapaPagos = {}
    pagosVentas.forEach((p) => {
      mapaPagos[String(p.metodo_pago_id)] = Number(p.total || 0)
    })

    const movsTurno = await cajasRepository.getTotalesMovimientosCaja(turno.id)
    let netMovsEfectivo = 0
    let totalIngresos = 0
    let totalEgresos = 0
    movsTurno.forEach((m) => {
      if (m.tipo === 'INGRESO') {
        totalIngresos += Number(m.total || 0)
        netMovsEfectivo += Number(m.total || 0)
      }
      if (m.tipo === 'EGRESO') {
        totalEgresos += Number(m.total || 0)
        netMovsEfectivo -= Number(m.total || 0)
      }
    })

    const { factorPrecio } = await getFactores()
    const ocultar = turno.estado === 'ABIERTA' && !verTotales

    const totalesFormateados = pagosMetodos.map((t) => {
      const metodoId = String(t.metodo_pago_id)
      const montoVentasPagos = mapaPagos[metodoId] || 0
      return {
        ...t,
        monto_sistema: ocultar ? null : montoVentasPagos / factorPrecio,
        monto_declarado: Number(t.monto_declarado || 0) / factorPrecio,
        diferencia: ocultar ? null : Number(t.diferencia || 0) / factorPrecio
      }
    })

    const totalEfectivoVentasPagos = (mapaPagos['1'] || mapaPagos['01'] || 0) / factorPrecio
    const montoAperturaNum = Number(turno.monto_apertura || 0)
    const tieneMovimientosEfectivo = Boolean(
      (mapaPagos['1'] || 0) > 0 || (mapaPagos['01'] || 0) > 0 || totalIngresos > 0 || totalEgresos > 0
    )
    const requiereDeclaracionEfectivo = Boolean(montoAperturaNum > 0 || tieneMovimientosEfectivo)
    const totalEfectivoNeto =
      (montoAperturaNum + (mapaPagos['1'] || mapaPagos['01'] || 0) + netMovsEfectivo) / factorPrecio
    const totalVentasCredito = Number(resumenCredito?.total || 0) / factorPrecio
    const cantidadVentasCredito = Number(resumenCredito?.cantidad || 0)

    return {
      ...turno,
      puede_ver_totales_cierre: verTotales,
      tiene_movimientos_efectivo: tieneMovimientosEfectivo,
      requiere_declaracion_efectivo: requiereDeclaracionEfectivo,
      monto_apertura: montoAperturaNum / factorPrecio,
      totales: totalesFormateados,
      efectivo_ventas_pagos: ocultar ? null : totalEfectivoVentasPagos,
      efectivo_total_en_caja: ocultar ? null : totalEfectivoNeto,
      total_ventas_credito: ocultar ? null : totalVentasCredito,
      cantidad_ventas_credito: ocultar ? null : cantidadVentasCredito
    }
  },

  async obtenerTurnoDetalle(id, user = null) {
    const turno = await cajasRepository.getTurnoById(id)
    if (!turno) {
      const error = new Error('Turno de caja no encontrado')
      error.statusCode = 404
      throw error
    }

    const verTotales = puedeVerTotalesCierreTurno(user)
    const pagosMetodos = await cajasRepository.getPagosMetodosTurno(id)
    const resumenCierre = await cajasRepository.getResumenTurno(id)
    const ventasTurno = await cajasRepository.getVentasTurno(id)
    const pagosVentas = await cajasRepository.getTotalesPagosVentasTurno(id)
    const resumenCredito = await cajasRepository.getResumenVentasCreditoTurno(id)

    const mapaPagos = {}
    pagosVentas.forEach((p) => {
      mapaPagos[String(p.metodo_pago_id)] = Number(p.total || 0)
    })

    const movsTurno = await cajasRepository.getTotalesMovimientosCaja(id)
    let netMovsEfectivo = 0
    let totalIngresos = 0
    let totalEgresos = 0
    movsTurno.forEach((m) => {
      if (m.tipo === 'INGRESO') {
        totalIngresos += Number(m.total || 0)
        netMovsEfectivo += Number(m.total || 0)
      }
      if (m.tipo === 'EGRESO') {
        totalEgresos += Number(m.total || 0)
        netMovsEfectivo -= Number(m.total || 0)
      }
    })

    const { factorPrecio } = await getFactores()

    const montoAperturaNum = Number(resumenCierre?.monto_apertura || 0)
    const tieneMovimientosEfectivo = Boolean(
      (mapaPagos['1'] || 0) > 0 || (mapaPagos['01'] || 0) > 0 || totalIngresos > 0 || totalEgresos > 0
    )
    const requiereDeclaracionEfectivo = Boolean(montoAperturaNum > 0 || tieneMovimientosEfectivo)
    const esCerrada = turno.estado === 'CERRADA'
    const ocultar = !esCerrada && !verTotales

    const totalesFormateados = pagosMetodos.map((t) => {
      const metodoId = String(t.metodo_pago_id)
      const esEfectivo = metodoId === '1' || metodoId === '01'
      const montoVentasPagos = mapaPagos[metodoId] || 0
      const montoSistemaInt = esCerrada
        ? Number(t.monto_sistema || 0)
        : esEfectivo
          ? montoAperturaNum + montoVentasPagos + netMovsEfectivo
          : montoVentasPagos
      return {
        ...t,
        monto_sistema: ocultar ? null : montoSistemaInt / factorPrecio,
        monto_declarado: Number(t.monto_declarado || 0) / factorPrecio,
        diferencia: ocultar ? null : Number(t.diferencia || 0) / factorPrecio
      }
    })

    const totalEfectivoVentasPagos = (mapaPagos['1'] || mapaPagos['01'] || 0) / factorPrecio
    const totalEfectivoNeto =
      (montoAperturaNum + (mapaPagos['1'] || mapaPagos['01'] || 0) + netMovsEfectivo) / factorPrecio
    const totalVentasCredito = Number(resumenCredito?.total || 0) / factorPrecio
    const cantidadVentasCredito = Number(resumenCredito?.cantidad || 0)

    const ventasFormateadas = ventasTurno.map((v) => ({
      ...v,
      total_venta: Number(v.total_venta || 0) / factorPrecio
    }))

    const resumenFormateado = resumenCierre
      ? {
          ...resumenCierre,
          total_ventas_brutas: ocultar ? null : Number(resumenCierre.total_ventas_brutas || 0) / factorPrecio,
          total_ventas_netas: ocultar ? null : Number(resumenCierre.total_ventas_netas || 0) / factorPrecio,
          total_ingresos: ocultar ? null : Number(resumenCierre.total_ingresos || 0) / factorPrecio,
          total_egresos: ocultar ? null : Number(resumenCierre.total_egresos || 0) / factorPrecio,
          total_ventas_credito: ocultar ? null : Number(resumenCierre.total_ventas_credito || 0) / factorPrecio,
          total_ventas_contado: ocultar ? null : Number(resumenCierre.total_ventas_contado || 0) / factorPrecio,
          total_facturas: ocultar ? null : Number(resumenCierre.total_facturas || 0) / factorPrecio,
          total_boletas: ocultar ? null : Number(resumenCierre.total_boletas || 0) / factorPrecio,
          total_vales: ocultar ? null : Number(resumenCierre.total_vales || 0) / factorPrecio,
          total_notas_credito: ocultar ? null : Number(resumenCierre.total_notas_credito || 0) / factorPrecio,
          total_notas_debito: ocultar ? null : Number(resumenCierre.total_notas_debito || 0) / factorPrecio,
          total_anulaciones: ocultar ? null : Number(resumenCierre.total_anulaciones || 0) / factorPrecio,
          total_descuentos: ocultar ? null : Number(resumenCierre.total_descuentos || 0) / factorPrecio,
          total_impuestos: ocultar ? null : Number(resumenCierre.total_impuestos || 0) / factorPrecio,
          total_gravado: ocultar ? null : Number(resumenCierre.total_gravado || 0) / factorPrecio,
          total_exonerado: ocultar ? null : Number(resumenCierre.total_exonerado || 0) / factorPrecio,
          total_inafecto: ocultar ? null : Number(resumenCierre.total_inafecto || 0) / factorPrecio,
          monto_apertura: Number(resumenCierre.monto_apertura || 0) / factorPrecio,
          monto_sistema: ocultar ? null : Number(resumenCierre.monto_sistema || 0) / factorPrecio,
          monto_declarado: Number(resumenCierre.monto_declarado || 0) / factorPrecio,
          diferencia: ocultar ? null : Number(resumenCierre.diferencia || 0) / factorPrecio
        }
      : null

    return {
      ...turno,
      puede_ver_totales_cierre: verTotales,
      tiene_movimientos_efectivo: tieneMovimientosEfectivo,
      requiere_declaracion_efectivo: requiereDeclaracionEfectivo,
      monto_apertura: montoAperturaNum / factorPrecio,
      totales: totalesFormateados,
      resumen: resumenFormateado,
      ventas: ventasFormateadas,
      total_ventas_registradas: ventasTurno.length,
      efectivo_ventas_pagos: ocultar ? null : totalEfectivoVentasPagos,
      efectivo_total_en_caja: ocultar ? null : totalEfectivoNeto,
      total_ventas_credito: ocultar ? null : totalVentasCredito,
      cantidad_ventas_credito: ocultar ? null : cantidadVentasCredito
    }
  },

  // ── APERTURA DE TURNO (Delegado a Caso de Uso Especializado) ─────────────
  async aperturarTurno(params) {
    return aperturaTurnoService.aperturarTurno(params)
  },

  // ── MOVIMIENTOS MANUALES Y ARQUEOS ───────────────────────────────────────
  async listarMovimientos(cajaTurnoId) {
    const { factorPrecio } = await getFactores()
    const movs = await cajasRepository.getMovimientosTurno(cajaTurnoId)

    return movs.map((m) => ({
      ...m,
      monto_total: Number(m.monto_total || 0) / factorPrecio
    }))
  },

  async registrarMovimiento(cajaTurnoId, body, { userId, branchId, idempotencyKey = null, ipOrigen = null }) {
    const { tipo_movimiento, concepto, monto, observacion, conteos, arqueo } = body

    if (!tipo_movimiento || !['INGRESO', 'EGRESO'].includes(tipo_movimiento.toUpperCase())) {
      const error = new Error('El tipo_movimiento debe ser INGRESO o EGRESO.')
      error.statusCode = 400
      throw error
    }

    if (!concepto || concepto.trim() === '') {
      const error = new Error('El concepto del movimiento es requerido.')
      error.statusCode = 400
      throw error
    }

    const montoNum = Number(monto || 0)
    if (montoNum <= 0) {
      const error = new Error('El monto debe ser mayor a cero.')
      error.statusCode = 400
      throw error
    }

    const turno = await cajasRepository.getTurnoById(cajaTurnoId)
    if (!turno) {
      const error = new Error('Turno de caja no encontrado')
      error.statusCode = 404
      throw error
    }

    if (turno.estado !== 'ABIERTA') {
      const error = new Error('No se pueden registrar movimientos en un turno cerrado.')
      error.statusCode = 400
      throw error
    }

    const { factorPrecio } = await getFactores()
    const montoCentimos = Math.round(montoNum * factorPrecio)
    const tipoNorm = tipo_movimiento.toUpperCase()

    // Normalizar denominaciones de arqueo
    let billete_200 = 0
    let billete_100 = 0
    let billete_50 = 0
    let billete_20 = 0
    let billete_10 = 0
    let moneda_5 = 0
    let moneda_2 = 0
    let moneda_1 = 0
    let moneda_050 = 0
    let moneda_020 = 0
    let moneda_010 = 0

    if (arqueo && typeof arqueo === 'object') {
      billete_200 = Math.max(0, parseInt(arqueo.billete_200 || 0, 10) || 0)
      billete_100 = Math.max(0, parseInt(arqueo.billete_100 || 0, 10) || 0)
      billete_50 = Math.max(0, parseInt(arqueo.billete_50 || 0, 10) || 0)
      billete_20 = Math.max(0, parseInt(arqueo.billete_20 || 0, 10) || 0)
      billete_10 = Math.max(0, parseInt(arqueo.billete_10 || 0, 10) || 0)
      moneda_5 = Math.max(0, parseInt(arqueo.moneda_5 || 0, 10) || 0)
      moneda_2 = Math.max(0, parseInt(arqueo.moneda_2 || 0, 10) || 0)
      moneda_1 = Math.max(0, parseInt(arqueo.moneda_1 || 0, 10) || 0)
      moneda_050 = Math.max(0, parseInt(arqueo.moneda_050 || 0, 10) || 0)
      moneda_020 = Math.max(0, parseInt(arqueo.moneda_020 || 0, 10) || 0)
      moneda_010 = Math.max(0, parseInt(arqueo.moneda_010 || 0, 10) || 0)
    } else if (Array.isArray(conteos)) {
      conteos.forEach((c) => {
        const val = Number(c.denominacion || c.valor || 0)
        const cant = Math.max(0, parseInt(c.cantidad || 0, 10) || 0)
        if (val === 200) billete_200 = cant
        else if (val === 100) billete_100 = cant
        else if (val === 50) billete_50 = cant
        else if (val === 20) billete_20 = cant
        else if (val === 10) billete_10 = cant
        else if (val === 5) moneda_5 = cant
        else if (val === 2) moneda_2 = cant
        else if (val === 1) moneda_1 = cant
        else if (Math.abs(val - 0.5) < 0.001) moneda_050 = cant
        else if (Math.abs(val - 0.2) < 0.001) moneda_020 = cant
        else if (Math.abs(val - 0.1) < 0.001) moneda_010 = cant
      })
    }

    return db.transaction(async (tx) => {
      const [turnoLocked] = await tx
        .select({
          id: schema.caja_turnos.id,
          estado: schema.caja_turnos.estado,
          branch_id: schema.caja_turnos.branch_id
        })
        .from(schema.caja_turnos)
        .where(eq(schema.caja_turnos.id, cajaTurnoId))
        .for('update')
        .limit(1)

      if (!turnoLocked || turnoLocked.estado !== 'ABIERTA') {
        const error = new Error('No se pueden registrar movimientos en un turno cerrado.')
        error.statusCode = 400
        throw error
      }

      const [resumenTurno, movsPrevios] = await Promise.all([
        cajasRepository.getResumenTurno(cajaTurnoId, tx),
        cajasRepository.getTotalesMovimientosCaja(cajaTurnoId, tx)
      ])
      const aperturaEfectivo = Number(resumenTurno?.monto_apertura || 0)
      const [ventasEfectivo] = await tx
        .select({ total: sql`COALESCE(SUM(${schema.ventas_pagos.monto}), 0)` })
        .from(schema.ventas_pagos)
        .innerJoin(schema.ventas, eq(schema.ventas_pagos.venta_id, schema.ventas.id))
        .where(
          and(
            eq(schema.ventas.caja_turno_id, cajaTurnoId),
            eq(schema.ventas_pagos.estado, 'PAGADO'),
            or(eq(schema.ventas_pagos.metodo_pago_id, '1'), eq(schema.ventas_pagos.metodo_pago_id, '01')),
            or(eq(schema.ventas.estado, 'EMITIDO'), sql`${schema.ventas.estado} IS NULL`)
          )
        )
      const ventasEfectivoTotal = Number(ventasEfectivo?.total || 0)
      let netMovsPrevios = 0
      movsPrevios.forEach((m) => {
        if (m.tipo === 'INGRESO') netMovsPrevios += Number(m.total || 0)
        if (m.tipo === 'EGRESO') netMovsPrevios -= Number(m.total || 0)
      })
      const saldoAnteriorCentimos = aperturaEfectivo + ventasEfectivoTotal + netMovsPrevios

      if (tipoNorm === 'EGRESO' && montoCentimos > saldoAnteriorCentimos) {
        const saldoDisponibleVisual = (saldoAnteriorCentimos / factorPrecio).toFixed(2)
        const error = new Error(
          `Saldo insuficiente en caja. El saldo disponible en efectivo es de S/ ${saldoDisponibleVisual}, no es posible retirar S/ ${montoNum.toFixed(2)}.`
        )
        error.statusCode = 400
        throw error
      }

      const saldoNuevoCentimos =
        tipoNorm === 'INGRESO' ? saldoAnteriorCentimos + montoCentimos : saldoAnteriorCentimos - montoCentimos

      const [mov] = await tx
        .insert(schema.caja_movimientos)
        .values({
          branch_id: branchId || turno.branch_id,
          caja_turno_id: cajaTurnoId,
          usuario_id: userId,
          tipo_movimiento: tipoNorm,
          metodo_pago_id: '01',
          concepto: concepto.trim(),
          monto_total: montoCentimos,
          observacion: observacion || null,
          estado: 'APROBADO',
          idempotency_key: idempotencyKey || null,
          sincronizado: false,
          created_at: sql`NOW()`,
          updated_at: sql`NOW()`
        })
        .returning()

      const [arq] = await tx
        .insert(schema.caja_arqueos)
        .values({
          caja_movimiento_id: mov.id,
          subtotal: montoCentimos,
          billete_200,
          billete_100,
          billete_50,
          billete_20,
          billete_10,
          moneda_5,
          moneda_2,
          moneda_1,
          moneda_050,
          moneda_020,
          moneda_010,
          sincronizado: false,
          created_at: sql`NOW()`,
          updated_at: sql`NOW()`
        })
        .returning()

      await tx.insert(schema.auditoria_caja_turnos).values({
        branch_id: branchId || turno.branch_id,
        caja_turno_id: cajaTurnoId,
        movimiento_id: mov.id,
        usuario_id: userId,
        accion: tipoNorm,
        saldo_anterior: saldoAnteriorCentimos,
        monto_afectado: montoCentimos,
        saldo_nuevo: saldoNuevoCentimos,
        estado_anterior: 'ABIERTA',
        estado_nuevo: 'ABIERTA',
        motivo: concepto.trim(),
        metadata: { metodo_pago_id: '01', observacion: observacion || null },
        ip_origen: ipOrigen || null
      })

      return {
        ...mov,
        monto_total: Number(mov.monto_total || 0) / factorPrecio,
        arqueo: {
          ...arq,
          subtotal: Number(arq.subtotal || 0) / factorPrecio
        }
      }
    })
  },

  async anularMovimiento({ movimientoId, motivo, userId, branchId, ipOrigen = null }) {
    if (!motivo || !String(motivo).trim()) {
      const error = new Error('Debe especificar el motivo de anulación del movimiento (R212).')
      error.statusCode = 400
      throw error
    }

    const { factorPrecio } = await getFactores()
    return db.transaction(async (tx) => {
      const [mov] = await tx
        .select()
        .from(schema.caja_movimientos)
        .where(eq(schema.caja_movimientos.id, movimientoId))
        .for('update')
        .limit(1)

      if (!mov) {
        const error = new Error('Movimiento de caja no encontrado.')
        error.statusCode = 404
        throw error
      }
      if (mov.estado === 'ANULADO') {
        const error = new Error('El movimiento ya se encuentra ANULADO (R212).')
        error.statusCode = 409
        throw error
      }

      const [turno] = await tx
        .select()
        .from(schema.caja_turnos)
        .where(eq(schema.caja_turnos.id, mov.caja_turno_id))
        .for('update')
        .limit(1)
      if (!turno || turno.estado !== 'ABIERTA') {
        const error = new Error('Solo se pueden anular movimientos mientras el turno permanezca ABIERTA (R212).')
        error.statusCode = 409
        throw error
      }

      const [vinculoCc] = await tx
        .select({ id: schema.caja_chica_movimientos.id })
        .from(schema.caja_chica_movimientos)
        .where(eq(schema.caja_chica_movimientos.caja_movimiento_origen_id, mov.id))
        .limit(1)
      if (vinculoCc) {
        const error = new Error('No se puede anular desde Caja de Turno una reposición vinculada a Caja Chica (R202/R212).')
        error.statusCode = 409
        throw error
      }

      const [resumenTurno, movsPrevios] = await Promise.all([
        cajasRepository.getResumenTurno(turno.id, tx),
        cajasRepository.getTotalesMovimientosCaja(turno.id, tx)
      ])
      const aperturaEfectivo = Number(resumenTurno?.monto_apertura || 0)
      const [ventasEfectivo] = await tx
        .select({ total: sql`COALESCE(SUM(${schema.ventas_pagos.monto}), 0)` })
        .from(schema.ventas_pagos)
        .innerJoin(schema.ventas, eq(schema.ventas_pagos.venta_id, schema.ventas.id))
        .where(
          and(
            eq(schema.ventas.caja_turno_id, turno.id),
            eq(schema.ventas_pagos.estado, 'PAGADO'),
            or(eq(schema.ventas_pagos.metodo_pago_id, '1'), eq(schema.ventas_pagos.metodo_pago_id, '01')),
            or(eq(schema.ventas.estado, 'EMITIDO'), sql`${schema.ventas.estado} IS NULL`)
          )
        )
      let netMovs = 0
      movsPrevios.forEach((m) => {
        if (m.tipo === 'INGRESO') netMovs += Number(m.total || 0)
        if (m.tipo === 'EGRESO') netMovs -= Number(m.total || 0)
      })
      const saldoAnterior = aperturaEfectivo + Number(ventasEfectivo?.total || 0) + netMovs
      const esIngreso = mov.tipo_movimiento === 'INGRESO'
      const saldoNuevo = esIngreso ? saldoAnterior - Number(mov.monto_total || 0) : saldoAnterior + Number(mov.monto_total || 0)
      if (saldoNuevo < 0) {
        const error = new Error('No se puede anular este ingreso porque el efectivo ya fue gastado y dejaría saldo negativo (R212).')
        error.statusCode = 409
        throw error
      }

      const [anulado] = await tx
        .update(schema.caja_movimientos)
        .set({
          estado: 'ANULADO',
          motivo_anulacion: String(motivo).trim(),
          anulado_por: userId,
          anulado_at: sql`NOW()`,
          updated_at: sql`NOW()`
        })
        .where(and(eq(schema.caja_movimientos.id, mov.id), eq(schema.caja_movimientos.estado, 'APROBADO')))
        .returning()

      await tx.insert(schema.auditoria_caja_turnos).values({
        branch_id: branchId || turno.branch_id,
        caja_turno_id: turno.id,
        movimiento_id: mov.id,
        usuario_id: userId,
        accion: 'ANULACION_MOVIMIENTO',
        saldo_anterior: saldoAnterior,
        monto_afectado: Number(mov.monto_total || 0),
        saldo_nuevo: saldoNuevo,
        estado_anterior: 'APROBADO',
        estado_nuevo: 'ANULADO',
        motivo: String(motivo).trim(),
        metadata: { tipo_movimiento_original: mov.tipo_movimiento, concepto_original: mov.concepto },
        ip_origen: ipOrigen || null
      })

      return {
        ...anulado,
        monto_total: Number(anulado.monto_total || 0) / factorPrecio
      }
    })
  },

  async listarAuditoriaTurno({ turnoId, user = null }) {
    const turno = await cajasRepository.getTurnoById(turnoId)
    if (!turno) {
      const error = new Error('Turno de caja no encontrado')
      error.statusCode = 404
      throw error
    }
    const { factorPrecio } = await getFactores()
    const rows = await cajasRepository.getAuditoriaByTurnoId(turnoId)
    const ocultar = turno.estado === 'ABIERTA' && !puedeVerTotalesCierreTurno(user)
    return rows.map((r) => ({
      ...r,
      saldo_anterior: ocultar ? null : Number(r.saldo_anterior || 0) / factorPrecio,
      monto_afectado: Number(r.monto_afectado || 0) / factorPrecio,
      saldo_nuevo: ocultar ? null : Number(r.saldo_nuevo || 0) / factorPrecio
    }))
  },

  async obtenerArqueoMovimiento(movimientoId) {
    const { factorPrecio } = await getFactores()
    const arq = await cajasRepository.getArqueoByMovimientoId(movimientoId)
    if (!arq) return null
    return {
      ...arq,
      subtotal: Number(arq.subtotal || 0) / factorPrecio
    }
  },

  async listarArqueosTurno(cajaTurnoId) {
    const { factorPrecio } = await getFactores()
    const arqs = await cajasRepository.getArqueosByTurnoId(cajaTurnoId)
    return arqs.map((a) => ({
      ...a,
      subtotal: Number(a.subtotal || 0) / factorPrecio
    }))
  },

  // ── CIERRE DE TURNO Y CONCILIACIÓN FINAL (Delegado a Caso de Uso Especializado) ──
  async cerrarTurno(cajaTurnoId, body, meta = {}) {
    return cierreTurnoService.cerrarTurno(cajaTurnoId, body, meta)
  },

  async listarTurnosAbiertosOtrosUsuarios({ branchId, userId }) {
    if (!branchId) return []
    const turnos = await cajasRepository.getTurnosAbiertosSucursal({
      branchId,
      esSuperAdmin: false
    })
    return (turnos || [])
      .filter((t) => String(t.usuario_id) !== String(userId))
      .map((t) => ({
        id: t.id,
        identificador_caja: t.identificador_caja,
        usuario_id: t.usuario_id,
        usuario_nombre: t.usuario_nombre,
        usuario: t.usuario,
        fecha_apertura: t.fecha_apertura
      }))
  }
}

module.exports = cajasService
