// ============================================================================
// Validador Centralizado de Dominio de Productos (R206 - R209)
// Única fuente de verdad para compatibilidad de flags, reglas de venta POS
// y resolución de tarifas escalonadas por cantidad.
// ============================================================================

function httpError(statusCode, message) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

/**
 * R206: Valida la compatibilidad entre flags de comportamiento del producto.
 */
function validarMatrizFlagsProducto({
  es_facturable = true,
  es_vendible = true,
  es_insumo = false,
  es_producido = false,
  es_combo = false
} = {}) {
  const esCombo = Boolean(es_combo)
  const esInsumo = Boolean(es_insumo)
  const esProducido = Boolean(es_producido)

  if (esCombo && esInsumo) {
    throw httpError(400, 'Un producto combo no puede marcarse como insumo o materia prima (R206).')
  }
  if (esCombo && esProducido) {
    throw httpError(400, 'Un producto combo no puede marcarse como producto producido (R206).')
  }

  return {
    es_facturable: Boolean(es_facturable),
    es_vendible: Boolean(es_vendible),
    es_insumo: esInsumo,
    es_producido: esProducido,
    es_combo: esCombo
  }
}

/**
 * R206 / R11: Valida si un producto puede venderse y emitirse con el tipo de comprobante indicado.
 */
function validarProductoParaVenta(producto, tipoComprobanteId = '03') {
  if (!producto) {
    throw httpError(404, 'Producto no encontrado para validar la venta.')
  }
  if (producto.activo === false) {
    throw httpError(422, `El producto "${producto.nombre || producto.id}" está inactivo y no puede venderse.`)
  }
  if (producto.es_vendible === false) {
    throw httpError(
      422,
      `El producto "${producto.nombre || producto.id}" no está habilitado como vendible en punto de venta (R206).`
    )
  }

  const tipoNorm = String(tipoComprobanteId || '').trim().toUpperCase()
  const esVale = tipoNorm === 'VL' || tipoNorm === 'VALE' || tipoNorm === '1'
  const esTributario = tipoNorm === '01' || tipoNorm === '03' || tipoNorm === 'FACTURA' || tipoNorm === 'BOLETA'

  if (!esVale && esTributario && producto.es_facturable === false) {
    throw httpError(
      422,
      `El producto "${producto.nombre || producto.id}" no es facturable y solo puede emitirse con Vale (R206).`
    )
  }
}

/**
 * R208: Resuelve y valida la tarifa aplicable para una presentación y cantidad.
 * - Si tarifaSolicitada es MAYOR o ESPECIAL y su cantidad_minima_* > 0:
 *   bloquea con HTTP 403 si cantidad < minimo y !puedeSaltarMinimo.
 * - Si no se especifica tarifaSolicitada (o es AUTO), aplica la mejor tarifa automática según umbrales.
 */
function resolverTarifaPresentacion(
  presentacion = {},
  cantidad = 1,
  tarifaSolicitada = null,
  { puedeSaltarMinimo = false } = {}
) {
  const cant = Number(cantidad || 0)
  const precioVenta = Number(presentacion.precio_venta || 0)
  const precioMayor = Number(presentacion.precio_mayor || 0)
  const precioEspecial = Number(presentacion.precio_especial || 0)
  const minMayor = Math.max(0, Number(presentacion.cantidad_minima_mayor || 0))
  const minEspecial = Math.max(0, Number(presentacion.cantidad_minima_especial || 0))

  const req = tarifaSolicitada ? String(tarifaSolicitada).trim().toUpperCase() : null

  if (req === 'MAYOR') {
    if (minMayor > 0 && cant < minMayor && !puedeSaltarMinimo) {
      throw httpError(
        403,
        `La tarifa MAYOR requiere una cantidad mínima de ${minMayor} unidades (permiso ventas.aplicar_tarifa_sin_minimo).`
      )
    }
    return {
      tarifa_aplicada: 'MAYOR',
      precio_sugerido: precioMayor > 0 ? precioMayor : precioVenta
    }
  }

  if (req === 'ESPECIAL') {
    if (minEspecial > 0 && cant < minEspecial && !puedeSaltarMinimo) {
      throw httpError(
        403,
        `La tarifa ESPECIAL requiere una cantidad mínima de ${minEspecial} unidades (permiso ventas.aplicar_tarifa_sin_minimo).`
      )
    }
    return {
      tarifa_aplicada: 'ESPECIAL',
      precio_sugerido: precioEspecial > 0 ? precioEspecial : precioVenta
    }
  }

  if (req === 'MANUAL') {
    return {
      tarifa_aplicada: 'MANUAL',
      precio_sugerido: precioVenta
    }
  }

  if (req === 'MENOR') {
    return {
      tarifa_aplicada: 'MENOR',
      precio_sugerido: precioVenta
    }
  }

  // Modo automático cuando no se fuerza tarifa explícita
  if (precioEspecial > 0 && minEspecial > 0 && cant >= minEspecial) {
    return { tarifa_aplicada: 'ESPECIAL', precio_sugerido: precioEspecial }
  }
  if (precioMayor > 0 && minMayor > 0 && cant >= minMayor) {
    return { tarifa_aplicada: 'MAYOR', precio_sugerido: precioMayor }
  }

  return { tarifa_aplicada: 'MENOR', precio_sugerido: precioVenta }
}

module.exports = {
  validarMatrizFlagsProducto,
  validarProductoParaVenta,
  resolverTarifaPresentacion
}
