'use strict'

const { eq, and, gt } = require('drizzle-orm')
const { db } = require('../../../db')
const schema = require('../../../db/schema')
const productosRepository = require('../repositories/productos.repository')
const { validarMatrizFlagsProducto } = require('./productos.domain')
const mediaStorage = require('../../../services/mediaStorage.service')
const {
  getFactores,
  toPrecioInt,
  toPrecioVisual,
  toVolumenVisual,
  calcularStockPresentacion
} = require('../../../utils/factores')

function createHttpError(message, statusCode = 400) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function sanitizeNullableUuid(value, fieldName) {
  if (value === null || value === undefined) return null
  const trimmed = String(value).trim()
  if (trimmed === '') return null
  if (!UUID_REGEX.test(trimmed)) {
    throw createHttpError(`El campo ${fieldName} no tiene un formato UUID válido.`, 400)
  }
  return trimmed
}

function sanitizeCommaSeparatedList(value, { stripInnerSpaces = false, maxLength = null, fieldName = 'campo' } = {}) {
  if (value === null || value === undefined) return null
  const seen = new Set()
  const tokens = []
  for (const rawPart of String(value).split(',')) {
    const normalized = stripInnerSpaces
      ? rawPart.replace(/\s+/g, '')
      : rawPart.trim().replace(/\s+/g, ' ')
    if (!normalized) continue
    const key = normalized.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    tokens.push(normalized)
  }
  if (tokens.length === 0) return null
  const joined = tokens.join(',')
  if (maxLength && joined.length > maxLength) {
    throw createHttpError(
      `El campo ${fieldName} excede la longitud máxima permitida de ${maxLength} caracteres (R174).`,
      400
    )
  }
  return joined
}

function sanitizeCodigosBarra(value, maxLength = 100, fieldName = 'codigo_barra') {
  return sanitizeCommaSeparatedList(value, { stripInnerSpaces: true, maxLength, fieldName })
}

function sanitizePalabrasClave(value, maxLength = 255, fieldName = 'palabra_clave') {
  return sanitizeCommaSeparatedList(value, { stripInnerSpaces: false, maxLength, fieldName })
}

/**
 * Normaliza y valida presentaciones según R115, R116, R117, R122, R127 y R135.
 * - Conserva 'PRINCIPAL' como nombre canónico de la presentación base (R127).
 * - Exige nombres y (unidad_medida_id, multiplica_por) únicos por producto.
 * - Valida precios no negativos y vigencia de descuentos.
 */
function normalizarYValidarPresentaciones(presentacionesInput, unidadBaseId = 'NIU') {
  if (!Array.isArray(presentacionesInput) || presentacionesInput.length === 0) {
    throw createHttpError('El producto debe incluir al menos una presentación válida.', 400)
  }

  const nombresVistos = new Set()
  const umMultVistos = new Set()

  return presentacionesInput.map((pres) => {
    const multiplicaPor = Number(pres.multiplica_por ?? 1)
    if (!Number.isFinite(multiplicaPor) || !Number.isInteger(multiplicaPor) || multiplicaPor < 1) {
      throw createHttpError('multiplica_por debe ser un entero mayor o igual a 1 (R122).', 400)
    }

    let nombreNorm = String(pres.nombre || 'PRINCIPAL').trim().toUpperCase()
    if (!nombreNorm) nombreNorm = 'PRINCIPAL'

    // R127: Prohibido nombrar 'UNIDAD' o 'PRINCIPAL' a presentaciones derivadas (multiplica_por > 1)
    if (multiplicaPor > 1 && (nombreNorm === 'UNIDAD' || nombreNorm === 'PRINCIPAL')) {
      throw createHttpError(
        `Una presentación derivada (x${multiplicaPor}) no puede llamarse '${nombreNorm}'. Use un nombre descriptivo como 'CAJA x${multiplicaPor}' (R127).`,
        400
      )
    }

    const umId = (pres.unidad_medida_id || unidadBaseId || 'NIU').trim()
    const activo = pres.activo !== undefined ? Boolean(pres.activo) : true

    if (activo) {
      if (nombresVistos.has(nombreNorm)) {
        throw createHttpError(`Presentación duplicada '${nombreNorm}' en el mismo producto (R127).`, 400)
      }
      nombresVistos.add(nombreNorm)

      const umMultKey = `${umId}|${multiplicaPor}`
      if (umMultVistos.has(umMultKey)) {
        throw createHttpError(
          `Ya existe una presentación activa con unidad '${umId}' y factor x${multiplicaPor} en este producto (R127).`,
          400
        )
      }
      umMultVistos.add(umMultKey)
    }

    // R135 / R208: Validación numérica estricta de precios y umbrales de cantidad mínima
    const precios = ['precio_costo', 'precio_venta', 'precio_mayor', 'precio_especial', 'precio_otros', 'descuento_predefinido']
    for (const campo of precios) {
      if (pres[campo] !== undefined && pres[campo] !== null) {
        const v = Number(pres[campo])
        if (!Number.isFinite(v) || v < 0) {
          throw createHttpError(`Valor numérico inválido en ${campo} para la presentación '${nombreNorm}' (R135).`, 400)
        }
      }
    }

    const cantMinMayor = Number(pres.cantidad_minima_mayor ?? 0)
    const cantMinEspecial = Number(pres.cantidad_minima_especial ?? 0)
    if (!Number.isFinite(cantMinMayor) || !Number.isInteger(cantMinMayor) || cantMinMayor < 0) {
      throw createHttpError(`cantidad_minima_mayor debe ser un entero mayor o igual a 0 en '${nombreNorm}' (R208).`, 400)
    }
    if (!Number.isFinite(cantMinEspecial) || !Number.isInteger(cantMinEspecial) || cantMinEspecial < 0) {
      throw createHttpError(`cantidad_minima_especial debe ser un entero mayor o igual a 0 en '${nombreNorm}' (R208).`, 400)
    }

    // R117: Validación de vigencia de descuento
    const fIni = pres.fecha_inicio_descuento || null
    const fFin = pres.fecha_fin_descuento || null
    if (fIni && fFin && new Date(fFin).getTime() <= new Date(fIni).getTime()) {
      throw createHttpError(`fecha_fin_descuento debe ser posterior a fecha_inicio_descuento en '${nombreNorm}' (R117).`, 400)
    }
    if (Number(pres.descuento_predefinido || 0) > Number(pres.precio_venta || 0) && Number(pres.precio_venta || 0) > 0) {
      throw createHttpError(`descuento_predefinido no puede superar a precio_venta en '${nombreNorm}' (R117).`, 400)
    }

    return {
      ...pres,
      nombre: nombreNorm,
      cod_barra: sanitizeCodigosBarra(pres.cod_barra, 200, 'presentaciones.cod_barra'),
      unidad_medida_id: umId,
      multiplica_por: multiplicaPor,
      cantidad_minima_mayor: cantMinMayor,
      cantidad_minima_especial: cantMinEspecial,
      activo,
      fecha_inicio_descuento: fIni,
      fecha_fin_descuento: fFin,
      margen_minimo_porcentaje:
        pres.margen_minimo_porcentaje !== undefined && pres.margen_minimo_porcentaje !== null
          ? String(Number(pres.margen_minimo_porcentaje))
          : '0'
    }
  })
}

/**
 * Servicio de Dominio para Catálogo de Productos, Presentaciones y Factores de Conversión
 */
const productosService = {
  async contarProductos({ q, categoriaId, activo, empresaId, esSuperAdmin }) {
    return productosRepository.countProductos({
      q,
      categoriaId,
      activo,
      empresaId,
      esSuperAdmin
    })
  },

  // 1. Listar catálogo de productos enriquecido con presentaciones y stock
  async listarProductos({ q, categoriaId, activo, empresaId, branchId, esSuperAdmin, limit, offset }) {
    const productosRows = await productosRepository.getProductos({
      q,
      categoriaId,
      activo,
      empresaId,
      esSuperAdmin,
      limit,
      offset
    })

    const { factorPrecio, factorVolumen } = await getFactores()
    const unidadesMap = await productosRepository.getUnidadesMedidaMap()

    const prodIds = productosRows.map((p) => p.id)
    const prodById = new Map(productosRows.map((p) => [p.id, p]))
    let presentacionesRows = []
    let stockActualRows = []

    if (prodIds.length > 0) {
      presentacionesRows = await productosRepository.getPresentacionesByProdIds(prodIds)
      stockActualRows = await productosRepository.getStockActualByProdIds(prodIds, branchId)
    }

    const stockPorPres = {}
    const stockPorProd = {}
    stockActualRows.forEach((s) => {
      const saldo = toVolumenVisual(s.saldo_actual, factorVolumen)
      if (s.presentacion_id) {
        stockPorPres[s.presentacion_id] = Number(((stockPorPres[s.presentacion_id] || 0) + saldo).toFixed(4))
      }
      if (s.producto_id) {
        stockPorProd[s.producto_id] = Number(((stockPorProd[s.producto_id] || 0) + saldo).toFixed(4))
      }
    })

    // Componentes de Combos
    const comboPresIds = presentacionesRows
      .filter((pr) => {
        const prodPadre = prodById.get(pr.producto_uuid)
        return prodPadre && prodPadre.es_combo
      })
      .map((pr) => pr.id)

    const comboDetallesMap = {}
    if (comboPresIds.length > 0) {
      const comboDetallesRows = await productosRepository.getComboDetallesByComboPresIds(comboPresIds)

      // Cargar stock faltante de componentes
      const compProdIds = Array.from(new Set(comboDetallesRows.map((d) => d.comp_producto_uuid).filter(Boolean)))
      const compProdIdsFaltantes = compProdIds.filter((cId) => stockPorProd[cId] === undefined)
      if (compProdIdsFaltantes.length > 0) {
        const compStockRows = await productosRepository.getStockActualByProdIds(compProdIdsFaltantes, branchId)
        compStockRows.forEach((s) => {
          const saldo = toVolumenVisual(s.saldo_actual, factorVolumen)
          if (s.producto_id) {
            stockPorProd[s.producto_id] = Number(((stockPorProd[s.producto_id] || 0) + saldo).toFixed(4))
          }
        })
      }

      comboDetallesRows.forEach((cd) => {
        if (!comboDetallesMap[cd.presentacion_combo_id]) {
          comboDetallesMap[cd.presentacion_combo_id] = []
        }
        comboDetallesMap[cd.presentacion_combo_id].push(cd)
      })
    }

    // Mapear presentaciones por producto
    const presMap = {}
    presentacionesRows.forEach((pres) => {
      if (!presMap[pres.producto_uuid]) presMap[pres.producto_uuid] = []
      const prodPadre = prodById.get(pres.producto_uuid)
      const esCombo = Boolean(prodPadre && prodPadre.es_combo)

      let stockPres
      let precioVentaCalculado = Number(pres.precio_venta || 0) / factorPrecio
      let precioCostoCalculado = Number(pres.precio_costo || 0) / factorPrecio

      if (esCombo) {
        const detalles = comboDetallesMap[pres.id] || []
        let stockComboMin = detalles.length > 0 ? Infinity : 0
        let precioAcumuladoVisual = 0
        let costoAcumuladoVisual = 0

        detalles.forEach((det) => {
          const cantReq = Math.max(1, Number(det.cantidad || 1))
          const multiplicaComp = Math.max(1, Number(det.comp_multiplica_por || 1))
          const saldoBaseComp = Number(stockPorProd[det.comp_producto_uuid] || 0)
          const stockPresentacionComp = calcularStockPresentacion(saldoBaseComp, multiplicaComp)
          const disp = Math.floor(stockPresentacionComp / cantReq)
          if (disp < stockComboMin) {
            stockComboMin = disp
          }

          const costoUnit = Number(det.comp_precio_costo || 0) / factorPrecio
          const ventaUnit = Number(det.comp_precio_venta || 0) / factorPrecio
          const tipoAjuste = det.tipo_ajuste || 'MARGEN'
          const valorAjuste = Number(det.valor_ajuste || 0)

          let precioFinalUnit
          if (tipoAjuste === 'MARGEN') {
            precioFinalUnit = costoUnit + (costoUnit * valorAjuste) / 100
          } else {
            precioFinalUnit = ventaUnit - valorAjuste
          }

          precioAcumuladoVisual += precioFinalUnit * cantReq
          costoAcumuladoVisual += costoUnit * cantReq
        })

        const stockFisicoCombo = Number(stockPorPres[pres.id] || 0)
        stockPres = stockFisicoCombo < 0 ? stockFisicoCombo : (stockComboMin === Infinity ? 0 : stockComboMin)

        if (!pres.precio_venta || Number(pres.precio_venta) === 0) {
          precioVentaCalculado = Number(precioAcumuladoVisual.toFixed(2))
        }
        if (!pres.precio_costo || Number(pres.precio_costo) === 0) {
          precioCostoCalculado = Number(costoAcumuladoVisual.toFixed(2))
        }
      } else {
        const stockBaseTotal = Number(stockPorProd[pres.producto_uuid] || 0)
        const multiplicaPor = Math.max(1, Number(pres.multiplica_por || 1))
        stockPres = calcularStockPresentacion(stockBaseTotal, multiplicaPor)
      }

      presMap[pres.producto_uuid].push({
        id: pres.id,
        producto_uuid: pres.producto_uuid,
        nombre: pres.nombre,
        cod_barra: pres.cod_barra || '',
        unidad_medida_id: pres.unidad_medida_id || 'NIU',
        unidad_medida_descripcion: unidadesMap[pres.unidad_medida_id] || pres.unidad_medida_id || 'UNIDAD',
        multiplica_por: pres.multiplica_por,
        precio_costo: precioCostoCalculado,
        precio_venta: precioVentaCalculado,
        precio_mayor: Number(pres.precio_mayor || 0) / factorPrecio,
        cantidad_minima_mayor: Number(pres.cantidad_minima_mayor || 0),
        precio_especial: Number(pres.precio_especial || 0) / factorPrecio,
        cantidad_minima_especial: Number(pres.cantidad_minima_especial || 0),
        precio_otros: Number(pres.precio_otros || 0) / factorPrecio,
        margen_minimo_porcentaje: Number(pres.margen_minimo_porcentaje || 0),
        imagen_url: pres.imagen_url || null,
        imagen_backup_url: pres.imagen_url
          ? `/api/media/productos/${prodPadre?.empresa_id || 'default'}/by-presentacion/${pres.id}`
          : null,
        activo: pres.activo,
        stock_actual: stockPres,
        stock: stockPres,
        created_at: pres.created_at,
        updated_at: pres.updated_at
      })
    })

    // Formatear productos con su presentación principal y stock total
    return productosRows.map((prod) => {
      const presentaciones = (presMap[prod.id] || []).sort((a, b) => {
        const multDiff = Number(a.multiplica_por || 1) - Number(b.multiplica_por || 1)
        if (multDiff !== 0) return multDiff
        const aPrinc = String(a.nombre || '').trim().toUpperCase() === 'PRINCIPAL' ? 0 : 1
        const bPrinc = String(b.nombre || '').trim().toUpperCase() === 'PRINCIPAL' ? 0 : 1
        return aPrinc - bPrinc
      })
      const presPrincipal = presentaciones.find((p) => Number(p.multiplica_por || 1) === 1) || presentaciones[0] || null
      const stockTotalProducto = Number(stockPorProd[prod.id] || 0)

      return {
        ...prod,
        precio_costo: presPrincipal ? presPrincipal.precio_costo : 0,
        precio_venta: presPrincipal ? presPrincipal.precio_venta : 0,
        precio_mayor: presPrincipal ? presPrincipal.precio_mayor : 0,
        precio_especial: presPrincipal ? presPrincipal.precio_especial : 0,
        precio_otros: presPrincipal ? presPrincipal.precio_otros : 0,
        margen_minimo_porcentaje: presPrincipal ? presPrincipal.margen_minimo_porcentaje : 0,
        presentacion_id: presPrincipal ? presPrincipal.id : null,
        presentacion_nombre: presPrincipal ? presPrincipal.nombre : 'PRINCIPAL',
        multiplica_por: presPrincipal ? presPrincipal.multiplica_por : 1,
        stock_actual: prod.es_combo && presPrincipal ? presPrincipal.stock_actual : stockTotalProducto,
        stock: prod.es_combo && presPrincipal ? presPrincipal.stock_actual : stockTotalProducto,
        presentaciones
      }
    })
  },

  // 2. Obtener un producto por ID con presentaciones enriquecidas
  async obtenerPorId(id, { branchId }) {
    const producto = await productosRepository.getProductoById(id)
    if (!producto) {
      const error = new Error('Producto no encontrado')
      error.statusCode = 404
      throw error
    }

    const { factorPrecio, factorVolumen } = await getFactores()
    const unidadesMap = await productosRepository.getUnidadesMedidaMap()

    const presentacionesRows = await productosRepository.getPresentacionesByProdIds([id])
    const stockActualRows = await productosRepository.getStockActualByProdIds([id], branchId)

    const stockPorPres = {}
    let stockTotalProducto = 0
    stockActualRows.forEach((s) => {
      const saldo = toVolumenVisual(s.saldo_actual, factorVolumen)
      if (s.presentacion_id) {
        stockPorPres[s.presentacion_id] = Number(((stockPorPres[s.presentacion_id] || 0) + saldo).toFixed(4))
      }
      stockTotalProducto = Number((stockTotalProducto + saldo).toFixed(4))
    })

    let comboDetallesRows = []
    const stockCompMap = {}
    if (producto.es_combo) {
      const presIds = presentacionesRows.map((pr) => pr.id)
      if (presIds.length > 0) {
        comboDetallesRows = await productosRepository.getComboDetallesByComboPresIds(presIds)
        const compProdIds = Array.from(new Set(comboDetallesRows.map((d) => d.comp_producto_uuid).filter(Boolean)))
        if (compProdIds.length > 0) {
          const compStockRows = await productosRepository.getStockActualByProdIds(compProdIds, branchId)
          compStockRows.forEach((s) => {
            const saldo = toVolumenVisual(s.saldo_actual, factorVolumen)
            if (s.producto_id) {
              stockCompMap[s.producto_id] = Number(((stockCompMap[s.producto_id] || 0) + saldo).toFixed(4))
            }
          })
        }
      }
    }

    const presentaciones = presentacionesRows.map((pres) => {
      let stockPres
      let precioVentaCalculado = Number(pres.precio_venta || 0) / factorPrecio
      let precioCostoCalculado = Number(pres.precio_costo || 0) / factorPrecio

      if (producto.es_combo) {
        const detalles = comboDetallesRows.filter((cd) => cd.presentacion_combo_id === pres.id)
        let stockComboMin = detalles.length > 0 ? Infinity : 0
        let precioAcumuladoVisual = 0
        let costoAcumuladoVisual = 0

        detalles.forEach((det) => {
          const cantReq = Math.max(1, Number(det.cantidad || 1))
          const multiplicaComp = Math.max(1, Number(det.comp_multiplica_por || 1))
          const saldoBaseComp = Number(stockCompMap[det.comp_producto_uuid] || 0)
          const stockPresentacionComp = calcularStockPresentacion(saldoBaseComp, multiplicaComp)
          const disp = Math.floor(stockPresentacionComp / cantReq)
          if (disp < stockComboMin) {
            stockComboMin = disp
          }

          const costoUnit = Number(det.comp_precio_costo || 0) / factorPrecio
          const ventaUnit = Number(det.comp_precio_venta || 0) / factorPrecio
          const tipoAjuste = det.tipo_ajuste || 'MARGEN'
          const valorAjuste = Number(det.valor_ajuste || 0)

          let precioFinalUnit
          if (tipoAjuste === 'MARGEN') {
            precioFinalUnit = costoUnit + (costoUnit * valorAjuste) / 100
          } else {
            precioFinalUnit = ventaUnit - valorAjuste
          }

          precioAcumuladoVisual += precioFinalUnit * cantReq
          costoAcumuladoVisual += costoUnit * cantReq
        })

        const stockFisicoCombo = Number(stockPorPres[pres.id] || 0)
        stockPres = stockFisicoCombo < 0 ? stockFisicoCombo : (stockComboMin === Infinity ? 0 : stockComboMin)

        if (!pres.precio_venta || Number(pres.precio_venta) === 0) {
          precioVentaCalculado = Number(precioAcumuladoVisual.toFixed(2))
        }
        if (!pres.precio_costo || Number(pres.precio_costo) === 0) {
          precioCostoCalculado = Number(costoAcumuladoVisual.toFixed(2))
        }
      } else {
        const multiplicaPor = Math.max(1, Number(pres.multiplica_por || 1))
        stockPres = calcularStockPresentacion(stockTotalProducto, multiplicaPor)
      }

      return {
        id: pres.id,
        producto_uuid: pres.producto_uuid,
        nombre: pres.nombre,
        cod_barra: pres.cod_barra || '',
        unidad_medida_id: pres.unidad_medida_id || 'NIU',
        unidad_medida_descripcion: unidadesMap[pres.unidad_medida_id] || pres.unidad_medida_id || 'UNIDAD',
        multiplica_por: pres.multiplica_por,
        precio_costo: precioCostoCalculado,
        precio_venta: precioVentaCalculado,
        precio_mayor: Number(pres.precio_mayor || 0) / factorPrecio,
        cantidad_minima_mayor: Number(pres.cantidad_minima_mayor || 0),
        precio_especial: Number(pres.precio_especial || 0) / factorPrecio,
        cantidad_minima_especial: Number(pres.cantidad_minima_especial || 0),
        precio_otros: Number(pres.precio_otros || 0) / factorPrecio,
        margen_minimo_porcentaje: Number(pres.margen_minimo_porcentaje || 0),
        imagen_url: pres.imagen_url || null,
        imagen_backup_url: pres.imagen_url
          ? `/api/media/productos/${producto?.empresa_id || 'default'}/by-presentacion/${pres.id}`
          : null,
        activo: pres.activo,
        stock_actual: stockPres,
        stock: stockPres,
        created_at: pres.created_at,
        updated_at: pres.updated_at
      }
    })

    const presentacionesOrdenadas = [...presentaciones].sort((a, b) => {
      const multDiff = Number(a.multiplica_por || 1) - Number(b.multiplica_por || 1)
      if (multDiff !== 0) return multDiff
      const aPrinc = String(a.nombre || '').trim().toUpperCase() === 'PRINCIPAL' ? 0 : 1
      const bPrinc = String(b.nombre || '').trim().toUpperCase() === 'PRINCIPAL' ? 0 : 1
      return aPrinc - bPrinc
    })
    const presPrincipal = presentacionesOrdenadas.find((p) => Number(p.multiplica_por || 1) === 1) || presentacionesOrdenadas[0] || null
    return {
      ...producto,
      precio_costo: presPrincipal ? presPrincipal.precio_costo : 0,
      precio_venta: presPrincipal ? presPrincipal.precio_venta : 0,
      precio_mayor: presPrincipal ? presPrincipal.precio_mayor : 0,
      precio_especial: presPrincipal ? presPrincipal.precio_especial : 0,
      precio_otros: presPrincipal ? presPrincipal.precio_otros : 0,
      margen_minimo_porcentaje: presPrincipal ? presPrincipal.margen_minimo_porcentaje : 0,
      presentacion_id: presPrincipal ? presPrincipal.id : null,
      presentacion_nombre: presPrincipal ? presPrincipal.nombre : 'PRINCIPAL',
      multiplica_por: presPrincipal ? presPrincipal.multiplica_por : 1,
      stock_actual: producto.es_combo && presPrincipal ? presPrincipal.stock_actual : stockTotalProducto,
      stock: producto.es_combo && presPrincipal ? presPrincipal.stock_actual : stockTotalProducto,
      presentaciones: presentacionesOrdenadas
    }
  },

  // 3. Consultar kárdex histórico de producto
  async consultarKardex(productoId, { branchId }) {
    const { factorVolumen } = await getFactores()
    const rawMovimientos = await productosRepository.getKardexByProductoId(productoId, branchId)

    return rawMovimientos.map((m) => ({
      ...m,
      cantidad: toVolumenVisual(m.cantidad, factorVolumen),
      cantidad_base: toVolumenVisual(m.cantidad_base, factorVolumen),
      saldo: toVolumenVisual(m.saldo, factorVolumen)
    }))
  },

  // 4. Crear producto con presentaciones dentro de transacción
  async crearProducto(payload, { empresaId }) {
    if (!payload.nombre || payload.nombre.trim() === '') {
      const error = new Error('El nombre del producto es obligatorio.')
      error.statusCode = 400
      throw error
    }

    const { factorPrecio } = await getFactores()

    return db.transaction(async (tx) => {
      let codigoFinal = payload.codigo && payload.codigo.trim() !== '' ? payload.codigo.trim() : null
      if (!codigoFinal) {
        codigoFinal = await productosRepository.generarCodigoProductoTx(tx)
      }

      // R138: Prohibido combinar maneja_series = true con es_combo = true
      const esCombo = payload.es_combo !== undefined ? Boolean(payload.es_combo) : false
      const manejaLotes = payload.maneja_lotes !== undefined ? Boolean(payload.maneja_lotes) : false
      const manejaSeries = payload.maneja_series !== undefined ? Boolean(payload.maneja_series) : false
      if (manejaSeries && esCombo) {
        throw createHttpError('Un producto combo no puede manejar números de serie (R138).', 400)
      }

      const flagsValidadas = validarMatrizFlagsProducto({
        es_facturable: payload.es_facturable !== undefined ? payload.es_facturable : true,
        es_vendible: payload.es_vendible !== undefined ? payload.es_vendible : true,
        es_insumo: payload.es_insumo !== undefined ? payload.es_insumo : false,
        es_producido: payload.es_producido !== undefined ? payload.es_producido : false,
        es_combo: esCombo
      })

      const datosProducto = {
        codigo: codigoFinal,
        nombre: payload.nombre.trim(),
        descripcion: payload.descripcion || null,
        codigo_barra: sanitizeCodigosBarra(payload.codigo_barra, 100, 'codigo_barra'),
        palabra_clave: sanitizePalabrasClave(payload.palabra_clave, 255, 'palabra_clave'),
        codigo_sunat: payload.codigo_sunat || null,
        unidad_medida_id: payload.unidad_medida_id || 'NIU',
        es_facturable: flagsValidadas.es_facturable,
        es_vendible: flagsValidadas.es_vendible,
        es_insumo: flagsValidadas.es_insumo,
        es_producido: flagsValidadas.es_producido,
        es_combo: esCombo,
        maneja_lotes: manejaLotes,
        maneja_series: manejaSeries,
        dias_alerta_vencimiento: Math.max(1, Number(payload.dias_alerta_vencimiento || 30)),
        activo: payload.activo !== undefined ? payload.activo : true,
        stock_minimo: Math.max(0, Number(payload.stock_minimo || 0)),
        categoria: sanitizeNullableUuid(
          payload.categoria_id !== undefined ? payload.categoria_id : payload.categoria,
          'categoria_id'
        ),
        sub_categoria: sanitizeNullableUuid(
          payload.sub_categoria_id !== undefined ? payload.sub_categoria_id : payload.sub_categoria,
          'sub_categoria_id'
        ),
        tipo_existencia: payload.tipo_existencia_id || payload.tipo_existencia || '01',
        tipo_tributo: payload.tipo_tributo_id || payload.tipo_tributo || '10',
        empresa_id: empresaId
      }

      const nuevoProd = await productosRepository.insertProductoTx(tx, datosProducto)

      let presentacionesInput = payload.presentaciones
      if (!presentacionesInput || !Array.isArray(presentacionesInput) || presentacionesInput.length === 0) {
        presentacionesInput = [
          {
            nombre: 'PRINCIPAL',
            cod_barra: datosProducto.codigo_barra,
            unidad_medida_id: payload.unidad_medida_id || 'NIU',
            multiplica_por: 1,
            precio_costo: payload.precio_costo || 0,
            precio_venta: payload.precio_venta || 0,
            precio_mayor: payload.precio_mayor || 0,
            cantidad_minima_mayor: payload.cantidad_minima_mayor || 0,
            precio_especial: payload.precio_especial || 0,
            cantidad_minima_especial: payload.cantidad_minima_especial || 0,
            precio_otros: payload.precio_otros || 0,
            activo: true
          }
        ]
      }

      const presNormalizadas = normalizarYValidarPresentaciones(presentacionesInput, datosProducto.unidad_medida_id)

      const filasPres = presNormalizadas.map((pres) => ({
        producto_uuid: nuevoProd.id,
        nombre: pres.nombre,
        cod_barra: pres.cod_barra || null,
        unidad_medida_id: pres.unidad_medida_id,
        multiplica_por: pres.multiplica_por,
        precio_costo: toPrecioInt(Number(pres.precio_costo || 0), factorPrecio),
        precio_venta: toPrecioInt(Number(pres.precio_venta || 0), factorPrecio),
        precio_mayor: toPrecioInt(Number(pres.precio_mayor || 0), factorPrecio),
        cantidad_minima_mayor: pres.cantidad_minima_mayor || 0,
        precio_especial: toPrecioInt(Number(pres.precio_especial || 0), factorPrecio),
        cantidad_minima_especial: pres.cantidad_minima_especial || 0,
        precio_otros: toPrecioInt(Number(pres.precio_otros || 0), factorPrecio),
        descuento_predefinido: toPrecioInt(Number(pres.descuento_predefinido || 0), factorPrecio),
        fecha_inicio_descuento: pres.fecha_inicio_descuento,
        fecha_fin_descuento: pres.fecha_fin_descuento,
        margen_minimo_porcentaje: pres.margen_minimo_porcentaje,
        activo: pres.activo
      }))

      const presInsertadas = await productosRepository.insertPresentacionesTx(tx, filasPres)

      return {
        ...nuevoProd,
        presentaciones: presInsertadas.map((pres) => ({
          ...pres,
          precio_costo: Number(pres.precio_costo || 0) / factorPrecio,
          precio_venta: Number(pres.precio_venta || 0) / factorPrecio,
          precio_mayor: Number(pres.precio_mayor || 0) / factorPrecio,
          precio_especial: Number(pres.precio_especial || 0) / factorPrecio,
          precio_otros: Number(pres.precio_otros || 0) / factorPrecio
        }))
      }
    })
  },

  // 5. Actualizar producto y sincronizar presentaciones dentro de transacción
  async actualizarProducto(id, payload, { empresaId, esSuperAdmin }) {
    const existing = await productosRepository.getProductoById(id)
    if (!existing) {
      const error = new Error('Producto no encontrado')
      error.statusCode = 404
      throw error
    }

    if (!esSuperAdmin && empresaId && existing.empresa_id && existing.empresa_id !== empresaId) {
      const error = new Error('No tiene permisos para modificar productos de otra empresa.')
      error.statusCode = 403
      throw error
    }

    const { factorPrecio } = await getFactores()

    return db.transaction(async (tx) => {
      const nextUnidad = payload.unidad_medida_id || existing.unidad_medida_id
      const nextEsCombo = payload.es_combo !== undefined ? Boolean(payload.es_combo) : Boolean(existing.es_combo)
      const nextManejaLotes = payload.maneja_lotes !== undefined ? Boolean(payload.maneja_lotes) : Boolean(existing.maneja_lotes)
      const nextManejaSeries = payload.maneja_series !== undefined ? Boolean(payload.maneja_series) : Boolean(existing.maneja_series)

      if (nextManejaSeries && nextEsCombo) {
        throw createHttpError('Un producto combo no puede manejar números de serie (R138).', 400)
      }

      const nextFlags = validarMatrizFlagsProducto({
        es_facturable: payload.es_facturable !== undefined ? payload.es_facturable : existing.es_facturable,
        es_vendible: payload.es_vendible !== undefined ? payload.es_vendible : existing.es_vendible,
        es_insumo: payload.es_insumo !== undefined ? payload.es_insumo : existing.es_insumo,
        es_producido: payload.es_producido !== undefined ? payload.es_producido : existing.es_producido,
        es_combo: nextEsCombo
      })

      // R141: Inmutabilidad de flags de control si el producto ya tiene historial o stock > 0
      const camposCambiados = []
      if (nextUnidad !== existing.unidad_medida_id) camposCambiados.push('la unidad de medida')
      if (nextEsCombo !== Boolean(existing.es_combo)) camposCambiados.push('el tipo combo')
      if (nextManejaLotes !== Boolean(existing.maneja_lotes)) camposCambiados.push('el control de lotes')
      if (nextManejaSeries !== Boolean(existing.maneja_series)) camposCambiados.push('el control de series')

      if (camposCambiados.length > 0) {
        const [tieneStock] = await tx
          .select({ id: schema.stock_actual.id })
          .from(schema.stock_actual)
          .where(and(eq(schema.stock_actual.producto_id, id), gt(schema.stock_actual.saldo_actual, 0)))
          .limit(1)
        const [tieneKardex] = await tx
          .select({ id: schema.stock.id })
          .from(schema.stock)
          .where(eq(schema.stock.producto_id, id))
          .limit(1)

        if (tieneStock || tieneKardex) {
          const motivo =
            tieneStock && tieneKardex
              ? 'ya tiene stock vigente e historial de movimientos'
              : tieneStock
                ? 'tiene stock vigente'
                : 'ya tiene historial de movimientos (kárdex)'

          throw createHttpError(
            `No se puede modificar ${camposCambiados.join(', ')} porque el producto ${motivo} (R141).`,
            409
          )
        }
      }

      const datosProducto = {
        nombre: payload.nombre !== undefined ? payload.nombre.trim() : existing.nombre,
        descripcion: payload.descripcion !== undefined ? payload.descripcion : existing.descripcion,
        codigo_barra:
          payload.codigo_barra !== undefined
            ? sanitizeCodigosBarra(payload.codigo_barra, 100, 'codigo_barra')
            : existing.codigo_barra,
        palabra_clave:
          payload.palabra_clave !== undefined
            ? sanitizePalabrasClave(payload.palabra_clave, 255, 'palabra_clave')
            : existing.palabra_clave,
        codigo_sunat: payload.codigo_sunat !== undefined ? payload.codigo_sunat : existing.codigo_sunat,
        unidad_medida_id: nextUnidad,
        es_facturable: nextFlags.es_facturable,
        es_vendible: nextFlags.es_vendible,
        es_insumo: nextFlags.es_insumo,
        es_producido: nextFlags.es_producido,
        es_combo: nextEsCombo,
        maneja_lotes: nextManejaLotes,
        maneja_series: nextManejaSeries,
        dias_alerta_vencimiento:
          payload.dias_alerta_vencimiento !== undefined
            ? Math.max(1, Number(payload.dias_alerta_vencimiento))
            : existing.dias_alerta_vencimiento || 30,
        activo: payload.activo !== undefined ? payload.activo : existing.activo,
        stock_minimo: payload.stock_minimo !== undefined ? Math.max(0, Number(payload.stock_minimo)) : existing.stock_minimo,
        categoria:
          payload.categoria_id !== undefined
            ? sanitizeNullableUuid(payload.categoria_id, 'categoria_id')
            : payload.categoria !== undefined
              ? sanitizeNullableUuid(payload.categoria, 'categoria')
              : existing.categoria_id ?? null,
        sub_categoria:
          payload.sub_categoria_id !== undefined
            ? sanitizeNullableUuid(payload.sub_categoria_id, 'sub_categoria_id')
            : payload.sub_categoria !== undefined
              ? sanitizeNullableUuid(payload.sub_categoria, 'sub_categoria')
              : existing.sub_categoria_id ?? null,
        tipo_existencia: payload.tipo_existencia_id || payload.tipo_existencia || existing.tipo_existencia_id,
        tipo_tributo: payload.tipo_tributo_id || payload.tipo_tributo || existing.tipo_tributo_id
      }

      if (payload.codigo && payload.codigo.trim() !== '') {
        datosProducto.codigo = payload.codigo.trim()
      }

      const prodActualizado = await productosRepository.updateProductoTx(tx, id, datosProducto)

      let presActualizadas = []
      if (payload.presentaciones && Array.isArray(payload.presentaciones) && payload.presentaciones.length > 0) {
        const presNormalizadas = normalizarYValidarPresentaciones(payload.presentaciones, datosProducto.unidad_medida_id)

        // R122: Verificar que siga existiendo al menos una presentación base activa si el producto tiene stock > 0
        const tieneBaseActiva = presNormalizadas.some((p) => p.activo && p.multiplica_por === 1)
        if (!tieneBaseActiva && !nextEsCombo) {
          const [tieneStock] = await tx
            .select({ id: schema.stock_actual.id })
            .from(schema.stock_actual)
            .where(and(eq(schema.stock_actual.producto_id, id), gt(schema.stock_actual.saldo_actual, 0)))
            .limit(1)
          if (tieneStock) {
            throw createHttpError(
              'No se puede inactivar o eliminar la presentación base (x1) de un producto con stock vigente (R122).',
              409
            )
          }
        }

        const filasPres = presNormalizadas.map((pres) => ({
          id: pres.id || undefined,
          producto_uuid: id,
          nombre: pres.nombre,
          cod_barra: pres.cod_barra || null,
          unidad_medida_id: pres.unidad_medida_id,
          multiplica_por: pres.multiplica_por,
          precio_costo: toPrecioInt(Number(pres.precio_costo || 0), factorPrecio),
          precio_venta: toPrecioInt(Number(pres.precio_venta || 0), factorPrecio),
          precio_mayor: toPrecioInt(Number(pres.precio_mayor || 0), factorPrecio),
          cantidad_minima_mayor: pres.cantidad_minima_mayor || 0,
          precio_especial: toPrecioInt(Number(pres.precio_especial || 0), factorPrecio),
          cantidad_minima_especial: pres.cantidad_minima_especial || 0,
          precio_otros: toPrecioInt(Number(pres.precio_otros || 0), factorPrecio),
          descuento_predefinido: toPrecioInt(Number(pres.descuento_predefinido || 0), factorPrecio),
          fecha_inicio_descuento: pres.fecha_inicio_descuento,
          fecha_fin_descuento: pres.fecha_fin_descuento,
          margen_minimo_porcentaje: pres.margen_minimo_porcentaje,
          activo: pres.activo
        }))

        const nuevasPres = await productosRepository.syncPresentacionesTx(tx, id, filasPres)
        presActualizadas = nuevasPres.map((pres) => ({
          ...pres,
          precio_costo: Number(pres.precio_costo || 0) / factorPrecio,
          precio_venta: Number(pres.precio_venta || 0) / factorPrecio,
          precio_mayor: Number(pres.precio_mayor || 0) / factorPrecio,
          precio_especial: Number(pres.precio_especial || 0) / factorPrecio,
          precio_otros: Number(pres.precio_otros || 0) / factorPrecio
        }))
      }

      return {
        ...prodActualizado,
        presentaciones: presActualizadas
      }
    })
  },

  // 6. Inactivar producto (Soft delete / Baja lógica — R134 anti-huérfanos en combos)
  async eliminarProducto(id) {
    const [enComboActivo] = await db
      .select({ id: schema.combo_detalles.id })
      .from(schema.combo_detalles)
      .innerJoin(schema.presentaciones, eq(schema.combo_detalles.presentacion_componente_id, schema.presentaciones.id))
      .where(and(eq(schema.presentaciones.producto_uuid, id), eq(schema.combo_detalles.activo, true)))
      .limit(1)

    if (enComboActivo) {
      throw createHttpError(
        'No se puede inactivar el producto porque es componente activo de un combo. Desvincule o inactive el combo primero (R134).',
        409
      )
    }

    const producto = await productosRepository.deleteProducto(id)
    if (!producto) {
      const error = new Error('Producto no encontrado')
      error.statusCode = 404
      throw error
    }
    return producto
  },

  // 7. Listar precios por presentación para edición masiva
  async listarPreciosPresentaciones({ q, categoriaId, activo = true, empresaId, esSuperAdmin, limit, offset }) {
    const rows = await productosRepository.getPresentacionesConProducto({
      q,
      categoriaId,
      activo,
      empresaId,
      esSuperAdmin,
      limit,
      offset
    })

    const { factorPrecio } = await getFactores()

    return rows.map((row) => ({
      presentacion_id: row.presentacion_id,
      producto_id: row.producto_id,
      producto_codigo: row.producto_codigo || '',
      producto_nombre: row.producto_nombre,
      es_combo: Boolean(row.es_combo),
      categoria_id: row.categoria_id || null,
      categoria_nombre: row.categoria_nombre || '',
      presentacion_nombre: row.presentacion_nombre,
      cod_barra: row.cod_barra || '',
      unidad_medida_id: row.unidad_medida_id || 'NIU',
      multiplica_por: Number(row.multiplica_por || 1),
      precio_costo: toPrecioVisual(row.precio_costo, factorPrecio),
      precio_venta: toPrecioVisual(row.precio_venta, factorPrecio),
      precio_mayor: toPrecioVisual(row.precio_mayor, factorPrecio),
      precio_especial: toPrecioVisual(row.precio_especial, factorPrecio),
      precio_otros: toPrecioVisual(row.precio_otros, factorPrecio),
      descuento_predefinido: toPrecioVisual(row.descuento_predefinido, factorPrecio),
      updated_at: row.updated_at
    }))
  },

  // 8. Subir imagen de una presentación (dual: externo por defecto + respaldo local)
  async subirImagenPresentacion(productoId, presentacionId, { imageBase64, mimeType }, { empresaId, esSuperAdmin = false }) {
    if (!UUID_REGEX.test(String(productoId || ''))) {
      throw createHttpError('ID de producto inválido.', 400)
    }
    if (!UUID_REGEX.test(String(presentacionId || ''))) {
      throw createHttpError('ID de presentación inválido.', 400)
    }

    const producto = await productosRepository.getProductoById(productoId)
    if (!producto) {
      throw createHttpError('Producto no encontrado.', 404)
    }
    if (!esSuperAdmin && empresaId && producto.empresa_id && producto.empresa_id !== empresaId) {
      throw createHttpError('No tiene permiso para modificar este producto.', 403)
    }

    const presentacion = await productosRepository.getPresentacionById(presentacionId, productoId)
    if (!presentacion) {
      throw createHttpError('Presentación no encontrada para este producto.', 404)
    }

    const resolvedEmpresaId = producto.empresa_id || empresaId || 'default'
    const empresaRuc = await productosRepository.getEmpresaRucById(producto.empresa_id || empresaId)

    const saved = await mediaStorage.savePresentacionImage({
      empresaId: resolvedEmpresaId,
      empresaRuc,
      codigoProducto: producto.codigo || producto.id,
      presentacionId: presentacion.id,
      imageBase64,
      mimeType,
    })

    await productosRepository.updatePresentacionImagen(presentacion.id, saved.url)

    return {
      presentacion_id: presentacion.id,
      imagen_url: saved.url,
      local_backup_url: saved.local_backup_url,
      storage: saved.storage,
    }
  },

  // 9. Eliminar imagen de una presentación
  async eliminarImagenPresentacion(productoId, presentacionId, { empresaId, esSuperAdmin = false }) {
    if (!UUID_REGEX.test(String(productoId || ''))) {
      throw createHttpError('ID de producto inválido.', 400)
    }
    if (!UUID_REGEX.test(String(presentacionId || ''))) {
      throw createHttpError('ID de presentación inválido.', 400)
    }

    const producto = await productosRepository.getProductoById(productoId)
    if (!producto) {
      throw createHttpError('Producto no encontrado.', 404)
    }
    if (!esSuperAdmin && empresaId && producto.empresa_id && producto.empresa_id !== empresaId) {
      throw createHttpError('No tiene permiso para modificar este producto.', 403)
    }

    const presentacion = await productosRepository.getPresentacionById(presentacionId, productoId)
    if (!presentacion) {
      throw createHttpError('Presentación no encontrada para este producto.', 404)
    }

    const resolvedEmpresaId = producto.empresa_id || empresaId || 'default'
    const empresaRuc = await productosRepository.getEmpresaRucById(producto.empresa_id || empresaId)
    await mediaStorage.deletePresentacionImage({
      empresaId: resolvedEmpresaId,
      empresaRuc,
      codigoProducto: producto.codigo || producto.id,
      presentacionId: presentacion.id,
    })

    await productosRepository.updatePresentacionImagen(presentacion.id, null)

    return {
      presentacion_id: presentacion.id,
      imagen_url: null,
    }
  },

  normalizarYValidarPresentaciones
}

module.exports = productosService
