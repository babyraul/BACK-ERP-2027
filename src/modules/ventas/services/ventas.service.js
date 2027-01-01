'use strict'

const ventasRepository = require('../repositories/ventas.repository')
const registrarVentaService = require('./registrarVenta.service')
const anularVentaService = require('./anularVenta.service')
const { getFactores, toVolumenVisual, calcularStockPresentacion } = require('../../../utils/factores')

/**
 * Servicio de Dominio para Gestión y Consulta de Ventas
 */
const ventasService = {
  // Listar ventas con filtros y RLS por sucursal
  async listarVentas({ fechaInicio, fechaFin, estado, tipoDocumento, excluirVales = false, q, branchId, esSuperAdmin, limit, offset }) {
    const { factorPrecio } = await getFactores()
    return ventasRepository.getVentas({
      fechaInicio,
      fechaFin,
      estado,
      tipoDocumento,
      excluirVales,
      q,
      branchId,
      esSuperAdmin,
      factorPrecio,
      limit,
      offset
    })
  },

  // Obtener detalle completo de venta por ID (ítems, pagos, combos y stock vigente R162/R177)
  async obtenerVentaPorId(id, { branchId = null, esSuperAdmin = false } = {}) {
    const { factorPrecio, factorVolumen } = await getFactores()

    const venta = await ventasRepository.getVentaById(id, factorPrecio, { branchId, esSuperAdmin })
    if (!venta) {
      const error = new Error('Venta no encontrada')
      error.statusCode = 404
      throw error
    }

    if (!esSuperAdmin && branchId && venta.branch_id && venta.branch_id !== branchId) {
      const error = new Error('No tiene permisos para consultar comprobantes de otra sucursal (R01/R162).')
      error.statusCode = 403
      throw error
    }

    const rawItems = await ventasRepository.getDetalleVenta(id, factorPrecio)
    const detalleVentaIds = rawItems.map((it) => it.id).filter(Boolean)
    const prodIds = [...new Set(rawItems.map((it) => it.producto_id).filter(Boolean))]

    const comboDetallesVentaMap = await ventasRepository.getComboDetallesByVentaDetalleIds(detalleVentaIds, {
      factorPrecio,
      factorVolumen
    })

    let stockBaseMap = {}
    if (prodIds.length > 0) {
      try {
        stockBaseMap = (await ventasRepository.getStockBaseByProdIds(prodIds, branchId || venta.branch_id)) || {}
      } catch {
        stockBaseMap = {}
      }
    }

    const items = rawItems.map((it) => {
      const unidad = it.presentacion_unidad_medida_id || it.producto_unidad_medida_id || 'NIU'
      const multiplicaPor = Math.max(1, Number(it.multiplica_por || 1))
      const saldoBaseVisual = toVolumenVisual(Number(stockBaseMap[it.producto_id] || 0), factorVolumen)
      const stockVigente = calcularStockPresentacion(saldoBaseVisual, multiplicaPor)
      return {
        ...it,
        presentacion_nombre: it.presentacion_nombre || 'PRINCIPAL',
        unidad_medida_id: unidad,
        cantidad: toVolumenVisual(it.cantidad, factorVolumen),
        cantidad_raw: Number(it.cantidad || 0),
        stock_actual_vigente: stockVigente,
        stock_base: saldoBaseVisual,
        combo_detalles: comboDetallesVentaMap[it.id] || []
      }
    })

    const pagos = await ventasRepository.getPagosByVentaId(id, factorPrecio)

    return {
      ...venta,
      items,
      detalles: items,
      pagos
    }
  },

  // Delegar registro transaccional de venta
  async registrarVenta(payload, { branchId, usuarioId, empresaId = null, ipOrigen = null, permisos = [], esSuperAdmin = false }) {
    return registrarVentaService.procesarVenta(payload, { branchId, usuarioId, empresaId, ipOrigen, permisos, esSuperAdmin })
  },

  // Delegar anulación y reversión transaccional de venta
  async anularVenta(id, { motivo, usuarioId, branchId = null, esSuperAdmin = false, ipOrigen = null }) {
    return anularVentaService.anularVenta(id, { motivo, usuarioId, branchId, esSuperAdmin, ipOrigen })
  }
}

module.exports = ventasService
