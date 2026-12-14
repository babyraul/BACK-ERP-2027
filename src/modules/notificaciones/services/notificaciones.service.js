'use strict'

const crypto = require('crypto')
const notificacionesRepository = require('../repositories/notificaciones.repository')
const { getFactores, toVolumenVisual } = require('../../../utils/factores')

const DIGEST_THRESHOLD = 15

const PERMISOS_POR_CATEGORIA = {
  VENCIMIENTO_LOTE: ['stock.ver', 'movalmacen.ver'],
  STOCK_MINIMO: ['stock.ver', 'movalmacen.ver'],
  TRANSFERENCIA_TRANSITO: ['movalmacen.aprobar', 'movalmacen.procesar'],
  KARDEX_ERROR: ['kardex.recalcular', 'stock.editar'],
  CXP_VENCIDA: ['cuentas_pagar.ver'],
  CAJA_CHICA_SALDO_MINIMO: ['caja_chica.reembolsar', 'caja_chica.administrar'],
  CAJA_CHICA_VALE_VENCIDO: ['caja_chica.ver', 'caja_chica.administrar'],
  SISTEMA: []
}

function getLimaTodayStr(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now)
}

function diffDaysIso(fechaObjetivoStr, hoyStr) {
  const a = new Date(`${String(fechaObjetivoStr).slice(0, 10)}T00:00:00Z`)
  const b = new Date(`${String(hoyStr).slice(0, 10)}T00:00:00Z`)
  return Math.round((a.getTime() - b.getTime()) / (24 * 60 * 60 * 1000))
}

/**
 * R143: Calcula el tramo discreto de vencimiento respecto a productos.dias_alerta_vencimiento (D).
 * Retorna null si aún no entra en la ventana de alerta (> D días).
 */
function calcularTramoVencimiento(diasRestantes, diasAlerta = 30) {
  const D = Math.max(1, Number(diasAlerta || 30))
  if (diasRestantes > D) return null

  if (diasRestantes < 0) {
    return { tramo: 'VENCIDO', severidad: 'CRITICAL', tipo: 'error' }
  }
  if (diasRestantes <= 7) {
    return { tramo: 'URGENTE', severidad: 'CRITICAL', tipo: 'error' }
  }
  const mitad = Math.ceil(D / 2)
  if (diasRestantes <= mitad) {
    return { tramo: 'PROXIMO', severidad: 'WARNING', tipo: 'warning' }
  }
  return { tramo: 'PREVENTIVO', severidad: 'INFO', tipo: 'info' }
}

/**
 * R146: Agrupa alertas en modo DIGEST cuando un mismo almacén supera 15 eventos de la misma categoría.
 */
function aplicarModoDigest(alertasPorAlmacen = [], { categoria, threshold = DIGEST_THRESHOLD } = {}) {
  if (alertasPorAlmacen.length <= threshold) return alertasPorAlmacen

  const directas = alertasPorAlmacen.slice(0, threshold)
  const excedentes = alertasPorAlmacen.slice(threshold)
  const sample = excedentes[0]
  const hoy = getLimaTodayStr()
  const severidadMax = excedentes.some((a) => a.severidad === 'CRITICAL')
    ? 'CRITICAL'
    : excedentes.some((a) => a.severidad === 'WARNING')
      ? 'WARNING'
      : 'INFO'

  directas.push({
    empresaId: sample.empresaId,
    branchId: sample.branchId,
    categoria,
    severidad: severidadMax,
    tipo: severidadMax === 'CRITICAL' ? 'error' : severidadMax === 'WARNING' ? 'warning' : 'info',
    titulo:
      categoria === 'VENCIMIENTO_LOTE'
        ? `Resumen: +${excedentes.length} lotes adicionales por vencer o vencidos`
        : `Resumen: +${excedentes.length} productos adicionales bajo stock mínimo`,
    mensaje: `Se detectaron ${alertasPorAlmacen.length} alertas de ${categoria} en este almacén (${excedentes.length} agrupadas en resumen para evitar saturación).`,
    entidadTipo: 'almacen',
    entidadId: sample.almacenId || sample.entidadId,
    claveDeduplicacion: `DIGEST:${categoria}:${sample.almacenId || sample.branchId}:${hoy}`,
    accionUrl: categoria === 'VENCIMIENTO_LOTE' ? '/stock?filtro=vencimientos' : '/stock?filtro=stock_minimo',
    metadata: {
      almacen_id: sample.almacenId || null,
      total_alertas: alertasPorAlmacen.length,
      agrupadas: excedentes.length,
      es_digest: true
    }
  })

  return directas
}

/**
 * Servicio Enterprise de Notificaciones In-App (R142 - R148)
 */
const notificacionesService = {
  calcularTramoVencimiento,
  aplicarModoDigest,

  async listar({ userId, branchId, esSuperAdmin = false, leido, tipo, categoria, severidad, estado = 'ACTIVA', limit = 50, offset = 0 }) {
    if (!userId || (!branchId && !esSuperAdmin)) {
      const err = new Error('Sesión sin usuario o sucursal activa (R148).')
      err.statusCode = 403
      throw err
    }
    return notificacionesRepository.listar({ userId, branchId, leido, tipo, categoria, severidad, estado, limit, offset })
  },

  async obtenerResumen({ userId, branchId, esSuperAdmin = false }) {
    if (!userId || (!branchId && !esSuperAdmin)) {
      const err = new Error('Sesión sin usuario o sucursal activa (R148).')
      err.statusCode = 403
      throw err
    }
    const [no_leidas, ultimas] = await Promise.all([
      notificacionesRepository.contarNoLeidas({ userId, branchId }),
      notificacionesRepository.obtenerUltimas({ userId, branchId, limit: 10 })
    ])

    return { no_leidas, ultimas }
  },

  async marcarLeida(id, { userId, branchId, esSuperAdmin = false }) {
    if (!userId || (!branchId && !esSuperAdmin)) {
      const err = new Error('Sesión sin usuario o sucursal activa (R148).')
      err.statusCode = 403
      throw err
    }
    const updated = await notificacionesRepository.marcarLeida(id, { userId, branchId })
    if (!updated) {
      const error = new Error('Notificación no encontrada o sin acceso (R148).')
      error.statusCode = 404
      throw error
    }
    return updated
  },

  async marcarTodasLeidas({ userId, branchId, esSuperAdmin = false }) {
    if (!userId || (!branchId && !esSuperAdmin)) {
      const err = new Error('Sesión sin usuario o sucursal activa (R148).')
      err.statusCode = 403
      throw err
    }
    const actualizadas = await notificacionesRepository.marcarTodasLeidas({ userId, branchId })
    return { actualizadas }
  },

  /**
   * Emisión individual validada (R148)
   */
  async crear({
    empresaId = null,
    branchId,
    usuarioId,
    categoria = 'SISTEMA',
    severidad = 'INFO',
    tipo = 'info',
    titulo,
    mensaje,
    entidadTipo = null,
    entidadId = null,
    claveDeduplicacion = null,
    accionUrl = null,
    metadata = null,
    expiresAt = null
  }) {
    if (!branchId || !titulo || !mensaje) {
      const error = new Error('branchId, titulo y mensaje son obligatorios para crear una notificación (R148).')
      error.statusCode = 400
      throw error
    }
    if (!usuarioId && categoria !== 'SISTEMA') {
      const error = new Error('Las notificaciones operativas requieren usuario_id explícito (R142).')
      error.statusCode = 400
      throw error
    }

    const row = {
      id: crypto.randomUUID(),
      empresa_id: empresaId,
      branch_id: branchId,
      usuario_id: usuarioId || null,
      categoria: String(categoria).toUpperCase().slice(0, 40),
      severidad: String(severidad).toUpperCase().slice(0, 20),
      tipo: String(tipo || 'info').toLowerCase().slice(0, 50),
      titulo: String(titulo).slice(0, 255),
      mensaje: String(mensaje),
      entidad_tipo: entidadTipo,
      entidad_id: entidadId,
      clave_deduplicacion: claveDeduplicacion ? String(claveDeduplicacion).slice(0, 150) : null,
      estado: 'ACTIVA',
      accion_url: accionUrl,
      metadata,
      leido: false,
      expires_at: expiresAt
    }

    if (row.clave_deduplicacion) {
      const inserted = await notificacionesRepository.emitirIdempotente([row])
      return inserted[0] || null
    }
    return notificacionesRepository.crear(row)
  },

  /**
   * R142 + R143: Emite una alerta dirigida a todos los usuarios autorizados por RBAC en una sucursal
   */
  async emitirPorPermiso({
    empresaId = null,
    branchId,
    permisos = null,
    categoria = 'SISTEMA',
    severidad = 'INFO',
    tipo = 'info',
    titulo,
    mensaje,
    entidadTipo = null,
    entidadId = null,
    claveDeduplicacion = null,
    accionUrl = null,
    metadata = null,
    expiresAt = null
  }) {
    if (!branchId || !titulo || !mensaje) return { emitidas: 0 }

    const catNorm = String(categoria).toUpperCase()
    const permsObjetivo = permisos || PERMISOS_POR_CATEGORIA[catNorm] || []
    const destinatarios = await notificacionesRepository.obtenerUsuariosPorPermisoBranch({
      branchId,
      permisos: permsObjetivo
    })

    if (destinatarios.length === 0) return { emitidas: 0 }

    const rows = destinatarios.map((uid) => ({
      id: crypto.randomUUID(),
      empresa_id: empresaId,
      branch_id: branchId,
      usuario_id: uid,
      categoria: catNorm.slice(0, 40),
      severidad: String(severidad).toUpperCase().slice(0, 20),
      tipo: String(tipo || 'info').toLowerCase().slice(0, 50),
      titulo: String(titulo).slice(0, 255),
      mensaje: String(mensaje),
      entidad_tipo: entidadTipo,
      entidad_id: entidadId,
      clave_deduplicacion: claveDeduplicacion ? String(claveDeduplicacion).slice(0, 150) : null,
      estado: 'ACTIVA',
      accion_url: accionUrl,
      metadata,
      leido: false,
      expires_at: expiresAt
    }))

    const inserted = await notificacionesRepository.emitirIdempotente(rows)
    return { emitidas: inserted.length }
  },

  /**
   * R148: Wrapper resiliente — un fallo en notificaciones jamás revierte una venta o movimiento de almacén
   */
  async emitirSeguro(params, logger = console) {
    try {
      return await this.emitirPorPermiso(params)
    } catch (err) {
      if (logger && typeof logger.error === 'function') {
        logger.error({ err, categoria: params?.categoria }, '[Notificaciones] Error no bloqueante al emitir alerta (R148)')
      }
      return { emitidas: 0, error: err.message }
    }
  },

  /**
   * R144: Auto-resolución segura por entidad (Self-Healing)
   */
  async autoResolverSeguro({ entidadTipo, entidadId, categoria = null }, logger = console) {
    try {
      return await notificacionesRepository.autoResolverPorEntidad({ entidadTipo, entidadId, categoria })
    } catch (err) {
      if (logger && typeof logger.error === 'function') {
        logger.error({ err, entidadTipo, entidadId }, '[Notificaciones] Error no bloqueante en auto-resolución (R144)')
      }
      return 0
    }
  },

  /**
   * R119 + R143 + R144 + R146 + R147: Evaluación integral de vencimientos de lotes, stock mínimo y purga
   */
  async ejecutarEvaluacionInventario({ branchId = null, logger = console } = {}) {
    const acquired = await notificacionesRepository.tryAcquireWorkerLock()
    if (!acquired) {
      return { skipped: true, reason: 'Otra instancia del clúster ya está ejecutando la evaluación (R146).' }
    }

    try {
      const hoyStr = getLimaTodayStr()
      const { factorVolumen } = await getFactores()

      // 1. Self-Healing de lotes ya agotados (R144)
      const lotesAutoResueltos = await notificacionesRepository.autoResolverLotesAgotados()

      // 2. Evaluación escalonada de vencimientos de lotes (R143)
      const lotes = await notificacionesRepository.obtenerLotesConVencimiento({ branchId })
      const alertasVencPorAlmacen = new Map()

      for (const l of lotes) {
        const diasRestantes = diffDaysIso(l.fecha_vencimiento, hoyStr)
        const tramoInfo = calcularTramoVencimiento(diasRestantes, l.dias_alerta_vencimiento)
        if (!tramoInfo) continue

        const clave = `VENC_LOTE:${l.lote_id}:${tramoInfo.tramo}`
        await notificacionesRepository.cerrarTramosPreviosLote({ loteId: l.lote_id, claveActual: clave })

        const cantVisual = toVolumenVisual(l.cantidad_disponible, factorVolumen)
        const titulo =
          tramoInfo.tramo === 'VENCIDO'
            ? `Lote vencido en cuarentena: ${l.producto_nombre} (${l.codigo_lote})`
            : `Lote por vencer (${diasRestantes}d): ${l.producto_nombre} (${l.codigo_lote})`
        const mensaje =
          tramoInfo.tramo === 'VENCIDO'
            ? `El lote ${l.codigo_lote} venció el ${l.fecha_vencimiento} con ${cantVisual} u. disponibles. Bloqueado para venta (R137); registre baja por merma/desmedro.`
            : `El lote ${l.codigo_lote} vence el ${l.fecha_vencimiento} (en ${diasRestantes} días) con ${cantVisual} u. disponibles.`

        const groupKey = `${l.branch_id}|${l.almacen_id || 'default'}`
        if (!alertasVencPorAlmacen.has(groupKey)) alertasVencPorAlmacen.set(groupKey, [])
        alertasVencPorAlmacen.get(groupKey).push({
          empresaId: l.empresa_id,
          branchId: l.branch_id,
          almacenId: l.almacen_id,
          categoria: 'VENCIMIENTO_LOTE',
          severidad: tramoInfo.severidad,
          tipo: tramoInfo.tipo,
          titulo,
          mensaje,
          entidadTipo: 'lote',
          entidadId: l.lote_id,
          claveDeduplicacion: clave,
          accionUrl:
            tramoInfo.tramo === 'VENCIDO'
              ? `/movalmacen?accion=merma&lote_id=${l.lote_id}`
              : `/stock?lote_id=${l.lote_id}`,
          metadata: {
            almacen_id: l.almacen_id,
            producto_id: l.producto_id,
            codigo_lote: l.codigo_lote,
            fecha_vencimiento: l.fecha_vencimiento,
            dias_restantes: diasRestantes,
            cantidad_disponible: cantVisual,
            tramo: tramoInfo.tramo
          }
        })
      }

      let vencimientosEmitidos = 0
      for (const lista of alertasVencPorAlmacen.values()) {
        const procesadas = aplicarModoDigest(lista, { categoria: 'VENCIMIENTO_LOTE' })
        for (const alerta of procesadas) {
          const r = await this.emitirSeguro(alerta, logger)
          vencimientosEmitidos += r.emitidas || 0
        }
      }

      // 3. Evaluación de stock mínimo y auto-resolución (R119, R144)
      const productosStock = await notificacionesRepository.obtenerProductosConStockMinimo({ branchId })
      const alertasStockPorAlmacen = new Map()
      let stockAutoResueltos = 0

      for (const p of productosStock) {
        const stockMinBase = Number(p.stock_minimo || 0) * factorVolumen
        const saldoBase = Number(p.saldo_total_base || 0)

        if (saldoBase > stockMinBase) {
          stockAutoResueltos += await this.autoResolverSeguro(
            { entidadTipo: 'producto', entidadId: p.producto_id, categoria: 'STOCK_MINIMO' },
            logger
          )
          continue
        }

        const saldoVisual = toVolumenVisual(saldoBase, factorVolumen)
        const esQuiebre = saldoBase <= 0
        const clave = `STOCK_MIN:${p.almacen_id}:${p.producto_id}:${esQuiebre ? 'QUIEBRE' : 'MINIMO'}`
        const groupKey = `${p.branch_id}|${p.almacen_id}`
        if (!alertasStockPorAlmacen.has(groupKey)) alertasStockPorAlmacen.set(groupKey, [])

        alertasStockPorAlmacen.get(groupKey).push({
          empresaId: p.empresa_id,
          branchId: p.branch_id,
          almacenId: p.almacen_id,
          categoria: 'STOCK_MINIMO',
          severidad: esQuiebre ? 'CRITICAL' : 'WARNING',
          tipo: esQuiebre ? 'error' : 'warning',
          titulo: esQuiebre
            ? `Quiebre de stock: ${p.producto_nombre}`
            : `Stock mínimo alcanzado: ${p.producto_nombre}`,
          mensaje: `Saldo actual ${saldoVisual} u. (mínimo configurado: ${p.stock_minimo} u.). Considere generar orden de reposición.`,
          entidadTipo: 'producto',
          entidadId: p.producto_id,
          claveDeduplicacion: clave,
          accionUrl: `/stock?producto_id=${p.producto_id}`,
          metadata: {
            almacen_id: p.almacen_id,
            producto_id: p.producto_id,
            stock_actual: saldoVisual,
            stock_minimo: Number(p.stock_minimo),
            cantidad_sugerida: Math.max(1, Number(p.stock_minimo) * 2 - Math.max(0, saldoVisual))
          }
        })
      }

      let stockMinEmitidos = 0
      for (const lista of alertasStockPorAlmacen.values()) {
        const procesadas = aplicarModoDigest(lista, { categoria: 'STOCK_MINIMO' })
        for (const alerta of procesadas) {
          const r = await this.emitirSeguro(alerta, logger)
          stockMinEmitidos += r.emitidas || 0
        }
      }

      // 4. Evaluación no-bloqueante de vales vencidos en Caja Chica (R200)
      const valesVencidosEmitidos = await this.evaluarValesVencidosCajaChica({ branchId, logger })

      // 5. Purga de notificaciones antiguas > 90 días (R147)
      const purgadas = await notificacionesRepository.purgarAntiguas({ diasRetencion: 90 })

      return {
        skipped: false,
        fecha_evaluacion: hoyStr,
        lotes_auto_resueltos: lotesAutoResueltos,
        stock_auto_resueltos: stockAutoResueltos,
        vencimientos_emitidos: vencimientosEmitidos,
        stock_minimo_emitidos: stockMinEmitidos,
        vales_vencidos_emitidos: valesVencidosEmitidos,
        purgadas
      }
    } finally {
      await notificacionesRepository.releaseWorkerLock().catch(() => {})
    }
  },

  /**
   * R200: Emite alertas deduplicadas para vales provisionales de Caja Chica vencidos sin rendir.
   */
  async evaluarValesVencidosCajaChica({ branchId = null, logger = console } = {}) {
    try {
      const hoyStr = getLimaTodayStr()
      const vales = await notificacionesRepository.obtenerValesVencidosCajaChica({ branchId, hoyStr })
      let emitidas = 0
      for (const v of vales) {
        const res = await this.emitirSeguro(
          {
            empresaId: v.empresa_id,
            branchId: v.branch_id,
            categoria: 'CAJA_CHICA_VALE_VENCIDO',
            severidad: 'WARNING',
            tipo: 'warning',
            titulo: `Vale por rendir vencido: ${v.correlativo}`,
            mensaje: `El vale ${v.correlativo} (${v.beneficiario_nombre}) en ${v.caja_nombre} venció el ${v.fecha_limite}.`,
            entidadTipo: 'caja_chica_vale',
            entidadId: v.vale_id,
            claveDeduplicacion: `VENC_VALE_CC:${v.vale_id}`,
            accionUrl: '/caja-chica',
            metadata: {
              vale_id: v.vale_id,
              caja_chica_id: v.caja_chica_id,
              sesion_id: v.caja_chica_sesion_id,
              fecha_limite: v.fecha_limite
            }
          },
          logger
        )
        emitidas += res.emitidas || 0
      }
      return emitidas
    } catch (err) {
      if (logger && typeof logger.error === 'function') {
        logger.error({ err }, '[Notificaciones] Error no bloqueante evaluando vales de caja chica')
      }
      return 0
    }
  }
}

module.exports = notificacionesService
