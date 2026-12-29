'use strict'

const productosProveedoresRepository = require('../repositories/productosProveedores.repository')
const { getFactores } = require('../../../utils/factores')

function createHttpError(statusCode, message) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

function calcDiasDesde(fechaStr) {
  if (!fechaStr) return null
  const fecha = new Date(fechaStr)
  if (Number.isNaN(fecha.getTime())) return null
  const diffMs = Date.now() - fecha.getTime()
  return Math.max(0, Math.floor(diffMs / 86400000))
}

/**
 * Servicio de negocio para Catálogo y Análisis Proveedor – Producto (R235-R239).
 */
const productosProveedoresService = {
  /**
   * Lista relaciones con métricas de compras, rentabilidad, tendencia, stock y ahorro multi-proveedor.
   */
  async listar(filtros = {}, { empresaId, esSuperAdmin = false } = {}) {
    const { factorPrecio = 100, factorVolumen = 1000000 } = await getFactores()

    const [relaciones, historial, stockRows] = await Promise.all([
      productosProveedoresRepository.listarRelaciones({
        empresaId,
        esSuperAdmin,
        proveedorId: filtros.proveedor_id,
        productoId: filtros.producto_id,
        categoriaId: filtros.categoria_id,
        subcategoriaId: filtros.subcategoria_id,
        estado: filtros.estado,
        q: filtros.q
      }),
      productosProveedoresRepository.listarHistorialCompras({
        empresaId,
        esSuperAdmin,
        proveedorId: filtros.proveedor_id,
        productoId: filtros.producto_id,
        fechaInicio: filtros.fecha_inicio,
        fechaFin: filtros.fecha_fin
      }),
      productosProveedoresRepository.listarStockActualPorEmpresa({
        empresaId,
        esSuperAdmin,
        productoId: filtros.producto_id
      })
    ])

    const stockPorProducto = new Map()
    for (const s of stockRows || []) {
      stockPorProducto.set(
        s.producto_id,
        Number((Number(s.saldo_total || 0) / factorVolumen).toFixed(4))
      )
    }

    // Agrupar historial por (proveedor_id, producto_id, presentacion_id) y fallback por (proveedor_id, producto_id)
    const statsPorPres = new Map()
    const statsPorProd = new Map()

    const acumular = (map, key, row, costoPenInt, cantidadBase, montoTotalPenInt) => {
      let entry = map.get(key)
      if (!entry) {
        entry = {
          ultimo_costo_pen_int: costoPenInt,
          penultimo_costo_pen_int: null,
          fecha_ultima_compra: row.fecha_emision,
          costo_min_pen_int: costoPenInt > 0 ? costoPenInt : null,
          costo_max_pen_int: costoPenInt > 0 ? costoPenInt : null,
          suma_costos_int: costoPenInt > 0 ? costoPenInt : 0,
          conteo_costos: costoPenInt > 0 ? 1 : 0,
          total_comprado_int: cantidadBase,
          monto_total_comprado_pen_int: montoTotalPenInt,
          comprasIds: new Set([row.compra_id])
        }
        map.set(key, entry)
        return
      }

      if (entry.penultimo_costo_pen_int === null && costoPenInt > 0) {
        entry.penultimo_costo_pen_int = costoPenInt
      }

      if (costoPenInt > 0) {
        if (entry.costo_min_pen_int === null || costoPenInt < entry.costo_min_pen_int) {
          entry.costo_min_pen_int = costoPenInt
        }
        if (entry.costo_max_pen_int === null || costoPenInt > entry.costo_max_pen_int) {
          entry.costo_max_pen_int = costoPenInt
        }
        entry.suma_costos_int += costoPenInt
        entry.conteo_costos += 1
      }
      entry.total_comprado_int += cantidadBase
      entry.monto_total_comprado_pen_int += montoTotalPenInt
      entry.comprasIds.add(row.compra_id)
    }

    for (const row of historial) {
      const tcFactor =
        row.id_moneda && row.id_moneda !== 'PEN' && row.tipo_cambio
          ? Number(row.tipo_cambio) / factorPrecio
          : 1
      const costoPenInt = Math.round(Number(row.precio_unitario || 0) * tcFactor)
      const cantidadBase = Number(row.cantidad || 0)
      const montoLineaPenInt = row.total
        ? Math.round(Number(row.total) * tcFactor)
        : Math.round((costoPenInt * cantidadBase) / factorVolumen)

      const keyProd = `${row.proveedor_id}::${row.producto_id}`
      acumular(statsPorProd, keyProd, row, costoPenInt, cantidadBase, montoLineaPenInt)

      if (row.presentacion_id) {
        const keyPres = `${row.proveedor_id}::${row.producto_id}::${row.presentacion_id}`
        acumular(statsPorPres, keyPres, row, costoPenInt, cantidadBase, montoLineaPenInt)
      }
    }

    // Enriquecer cada relación con sus métricas
    const items = relaciones.map((rel) => {
      const keyPres = rel.presentacion_id
        ? `${rel.proveedor_id}::${rel.producto_id}::${rel.presentacion_id}`
        : null
      const keyProd = `${rel.proveedor_id}::${rel.producto_id}`
      const st = (keyPres && statsPorPres.get(keyPres)) || statsPorProd.get(keyProd) || null

      const ultimoCostoPen = st ? Number((st.ultimo_costo_pen_int / factorPrecio).toFixed(2)) : null
      const penultimoCostoPen =
        st && st.penultimo_costo_pen_int !== null
          ? Number((st.penultimo_costo_pen_int / factorPrecio).toFixed(2))
          : null

      let variacionCostoPct = null
      if (ultimoCostoPen !== null && penultimoCostoPen !== null && penultimoCostoPen > 0) {
        variacionCostoPct = Number(
          (((ultimoCostoPen - penultimoCostoPen) / penultimoCostoPen) * 100).toFixed(2)
        )
      }

      const costoMinPen =
        st && st.costo_min_pen_int !== null
          ? Number((st.costo_min_pen_int / factorPrecio).toFixed(2))
          : null
      const costoMaxPen =
        st && st.costo_max_pen_int !== null
          ? Number((st.costo_max_pen_int / factorPrecio).toFixed(2))
          : null
      const costoPromPen =
        st && st.conteo_costos > 0
          ? Number((st.suma_costos_int / st.conteo_costos / factorPrecio).toFixed(2))
          : null
      const totalComprado = st
        ? Number((st.total_comprado_int / factorVolumen).toFixed(4))
        : 0
      const montoTotalCompradoPen = st
        ? Number((st.monto_total_comprado_pen_int / factorPrecio).toFixed(2))
        : 0

      // Rentabilidad contra precio de venta de la presentación
      const precioVenta =
        rel.presentacion_precio_venta !== null && rel.presentacion_precio_venta !== undefined
          ? Number((Number(rel.presentacion_precio_venta) / factorPrecio).toFixed(2))
          : null
      const costoRef =
        ultimoCostoPen !== null
          ? ultimoCostoPen
          : rel.presentacion_precio_costo
            ? Number((Number(rel.presentacion_precio_costo) / factorPrecio).toFixed(2))
            : null

      let utilidadBrutaPen = null
      let margenPorcentaje = null
      let alertaMargen = false
      const margenMinimo = Number(rel.presentacion_margen_minimo || 0)

      if (precioVenta !== null && precioVenta > 0 && costoRef !== null) {
        utilidadBrutaPen = Number((precioVenta - costoRef).toFixed(2))
        margenPorcentaje = Number((((precioVenta - costoRef) / precioVenta) * 100).toFixed(2))
        if (margenMinimo > 0 && margenPorcentaje < margenMinimo) {
          alertaMargen = true
        }
      }

      // Stock actual vs mínimo
      const stockActual = stockPorProducto.get(rel.producto_id) ?? 0
      const stockMinimo = Number(rel.producto_stock_minimo || 0)
      const estadoStock =
        stockActual <= 0 ? 'AGOTADO' : stockMinimo > 0 && stockActual <= stockMinimo ? 'BAJO' : 'OK'

      return {
        ...rel,
        ultimo_costo_pen: ultimoCostoPen,
        penultimo_costo_pen: penultimoCostoPen,
        variacion_costo_pct: variacionCostoPct,
        subio_costo: variacionCostoPct !== null && variacionCostoPct > 0,
        costo_min_pen: costoMinPen,
        costo_max_pen: costoMaxPen,
        costo_promedio_pen: costoPromPen,
        fecha_ultima_compra: st ? st.fecha_ultima_compra : null,
        dias_desde_ultima_compra: st ? calcDiasDesde(st.fecha_ultima_compra) : null,
        total_comprado: totalComprado,
        monto_total_comprado_pen: montoTotalCompradoPen,
        num_compras: st ? st.comprasIds.size : 0,
        precio_venta: precioVenta,
        utilidad_bruta_pen: utilidadBrutaPen,
        margen_porcentaje: margenPorcentaje,
        alerta_margen: alertaMargen,
        stock_actual: stockActual,
        stock_minimo: stockMinimo,
        estado_stock: estadoStock,
        es_mejor_precio: false,
        mejor_costo_producto_pen: null,
        diferencia_mejor_precio_pen: null,
        diferencia_mejor_precio_pct: null,
        ahorro_potencial_pen: 0,
        proveedores_del_producto: 0
      }
    })

    // Competitividad multi-proveedor (mejor precio, brecha y ahorro potencial)
    const proveedoresPorProducto = new Map()
    const costosPorProducto = new Map()

    for (const item of items) {
      if (!proveedoresPorProducto.has(item.producto_id)) {
        proveedoresPorProducto.set(item.producto_id, new Set())
      }
      proveedoresPorProducto.get(item.producto_id).add(item.proveedor_id)

      if (item.ultimo_costo_pen !== null && item.ultimo_costo_pen > 0) {
        if (!costosPorProducto.has(item.producto_id)) {
          costosPorProducto.set(item.producto_id, [])
        }
        costosPorProducto.get(item.producto_id).push({
          proveedor_id: item.proveedor_id,
          costo: item.ultimo_costo_pen
        })
      }
    }

    const mejorCostoPorProducto = new Map()
    for (const [prodId, lista] of costosPorProducto.entries()) {
      const proveedoresUnicos = new Set(lista.map((x) => x.proveedor_id))
      if (proveedoresUnicos.size >= 2) {
        const minCosto = Math.min(...lista.map((x) => x.costo))
        mejorCostoPorProducto.set(prodId, minCosto)
      }
    }

    let montoTotalInvertido = 0
    let ahorroPotencialTotal = 0

    for (const item of items) {
      const totalProv = proveedoresPorProducto.get(item.producto_id)?.size || 1
      item.proveedores_del_producto = totalProv
      montoTotalInvertido += item.monto_total_comprado_pen

      const minCosto = mejorCostoPorProducto.get(item.producto_id)
      if (minCosto !== undefined && item.ultimo_costo_pen !== null) {
        item.mejor_costo_producto_pen = minCosto
        if (item.ultimo_costo_pen === minCosto) {
          item.es_mejor_precio = true
          item.diferencia_mejor_precio_pen = 0
          item.diferencia_mejor_precio_pct = 0
        } else if (minCosto > 0) {
          const diffPen = Number((item.ultimo_costo_pen - minCosto).toFixed(2))
          const diffPct = Number(((diffPen / minCosto) * 100).toFixed(2))
          item.diferencia_mejor_precio_pen = diffPen
          item.diferencia_mejor_precio_pct = diffPct
          if (item.total_comprado > 0 && diffPen > 0) {
            const ahorro = Number((diffPen * item.total_comprado).toFixed(2))
            item.ahorro_potencial_pen = ahorro
            ahorroPotencialTotal += ahorro
          }
        }
      }
    }

    const proveedoresUnicos = new Set(items.map((i) => i.proveedor_id))
    const productosUnicos = new Set(items.map((i) => i.producto_id))
    let productosMultiProveedor = 0
    for (const setProv of proveedoresPorProducto.values()) {
      if (setProv.size >= 2) productosMultiProveedor += 1
    }

    return {
      items,
      kpis: {
        total_relaciones: items.length,
        proveedores_vinculados: proveedoresUnicos.size,
        productos_afiliados: productosUnicos.size,
        productos_multi_proveedor: productosMultiProveedor,
        monto_total_comprado_pen: Number(montoTotalInvertido.toFixed(2)),
        ahorro_potencial_pen: Number(ahorroPotencialTotal.toFixed(2))
      }
    }
  },

  /**
   * Detalle drill-down: historial de comprobantes del vínculo + comparativo de todos los proveedores del producto.
   */
  async obtenerDetalle({ proveedorId, productoId }, { empresaId, esSuperAdmin = false } = {}) {
    if (!proveedorId || !productoId) {
      throw createHttpError(400, 'Debe especificar proveedor_id y producto_id')
    }

    const { factorPrecio = 100, factorVolumen = 1000000 } = await getFactores()

    const [comprasRaw, comparativoRes] = await Promise.all([
      productosProveedoresRepository.listarDetalleCompras({
        empresaId,
        esSuperAdmin,
        proveedorId,
        productoId,
        limit: 20
      }),
      this.listar({ producto_id: productoId }, { empresaId, esSuperAdmin })
    ])

    const historial = (comprasRaw || []).map((c) => {
      const tcFactor =
        c.id_moneda && c.id_moneda !== 'PEN' && c.tipo_cambio
          ? Number(c.tipo_cambio) / factorPrecio
          : 1
      const costoUnitPen = Number(((Number(c.precio_unitario || 0) * tcFactor) / factorPrecio).toFixed(2))
      const cantidad = Number((Number(c.cantidad || 0) / factorVolumen).toFixed(4))
      const totalPen = Number(((Number(c.total || 0) * tcFactor) / factorPrecio).toFixed(2))

      return {
        compra_id: c.compra_id,
        comprobante: `${c.tipo_comprobante_id} ${c.serie}-${c.correlativo}`,
        id_moneda: c.id_moneda || 'PEN',
        fecha_emision: c.fecha_emision,
        created_at: c.created_at,
        presentacion_nombre: c.presentacion_nombre || 'General',
        cantidad,
        costo_unitario_pen: costoUnitPen,
        total_pen: totalPen
      }
    })

    const comparativo_proveedores = [...(comparativoRes.items || [])].sort((a, b) => {
      if (a.ultimo_costo_pen === null && b.ultimo_costo_pen === null) return 0
      if (a.ultimo_costo_pen === null) return 1
      if (b.ultimo_costo_pen === null) return -1
      return a.ultimo_costo_pen - b.ultimo_costo_pen
    })

    return {
      historial,
      comparativo_proveedores
    }
  },

  async crear(payload, { empresaId, esSuperAdmin = false } = {}) {
    const productoId = payload?.producto_id
    const proveedorId = payload?.proveedor_id
    const presentacionId = payload?.presentacion_id || null

    if (!productoId || !proveedorId) {
      throw createHttpError(400, 'Debe seleccionar un proveedor y un producto válidos')
    }

    const [producto, proveedor] = await Promise.all([
      productosProveedoresRepository.findProductoById(productoId, { empresaId, esSuperAdmin }),
      productosProveedoresRepository.findProveedorById(proveedorId, { empresaId, esSuperAdmin })
    ])

    if (!producto) {
      throw createHttpError(404, 'Producto no encontrado en la empresa activa')
    }
    if (producto.es_combo) {
      throw createHttpError(400, 'No se permite afiliar productos de tipo combo (R51/R238)')
    }
    if (!proveedor) {
      throw createHttpError(404, 'Proveedor no encontrado en la empresa activa')
    }

    if (presentacionId) {
      const pres = await productosProveedoresRepository.findPresentacionById(presentacionId, productoId)
      if (!pres) {
        throw createHttpError(400, 'La presentación seleccionada no pertenece al producto')
      }
    }

    const duplicado = await productosProveedoresRepository.existsDuplicate({
      proveedorId,
      productoId,
      presentacionId
    })
    if (duplicado) {
      throw createHttpError(
        409,
        'Ya existe un vínculo registrado para este proveedor, producto y presentación (R238)'
      )
    }

    return productosProveedoresRepository.create({
      producto_id: productoId,
      proveedor_id: proveedorId,
      presentacion_id: presentacionId,
      codigo_sku_proveedor: payload.codigo_sku_proveedor?.trim() || null,
      descripcion_proveedor: payload.descripcion_proveedor?.trim() || null
    })
  },

  async actualizar(id, payload, { empresaId, esSuperAdmin = false } = {}) {
    const actual = await productosProveedoresRepository.findById(id, { empresaId, esSuperAdmin })
    if (!actual) {
      throw createHttpError(404, 'Vínculo proveedor-producto no encontrado')
    }

    const presentacionId =
      payload.presentacion_id !== undefined ? (payload.presentacion_id || null) : actual.presentacion_id

    if (presentacionId) {
      const pres = await productosProveedoresRepository.findPresentacionById(
        presentacionId,
        actual.producto_id
      )
      if (!pres) {
        throw createHttpError(400, 'La presentación seleccionada no pertenece al producto')
      }
    }

    const duplicado = await productosProveedoresRepository.existsDuplicate({
      proveedorId: actual.proveedor_id,
      productoId: actual.producto_id,
      presentacionId,
      excludeId: id
    })
    if (duplicado) {
      throw createHttpError(
        409,
        'Ya existe otro vínculo con la misma presentación para este proveedor y producto (R238)'
      )
    }

    return productosProveedoresRepository.update(id, {
      presentacion_id: presentacionId,
      codigo_sku_proveedor:
        payload.codigo_sku_proveedor !== undefined
          ? payload.codigo_sku_proveedor?.trim() || null
          : undefined,
      descripcion_proveedor:
        payload.descripcion_proveedor !== undefined
          ? payload.descripcion_proveedor?.trim() || null
          : undefined
    })
  },

  async eliminar(id, { empresaId, esSuperAdmin = false } = {}) {
    const actual = await productosProveedoresRepository.findById(id, { empresaId, esSuperAdmin })
    if (!actual) {
      throw createHttpError(404, 'Vínculo proveedor-producto no encontrado')
    }
    return productosProveedoresRepository.remove(id)
  }
}

module.exports = productosProveedoresService
