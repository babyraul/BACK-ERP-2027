'use strict'

/**
 * Utilidad global de cálculos matemáticos fiscales y de venta para el Backend (Operaciones.js).
 * Homologado 100% con FRONT/src/utils/Operaciones.js.
 * Centraliza la separación de bases fiscales (Gravadas, Exoneradas, Inafectas, Gratuitas, ICBPER)
 * y garantiza la exactitud monetaria en enteros (cero pérdida de céntimos en retail).
 */

const TASA_IGV = 0.18
const MONTO_ICBPER = 0.30
const FACTOR_MONETARIO = 1000
const FACTOR_COSTO = 10000
const FACTOR_PRECIO_CENTIMOS = 100

function createOpError(message, statusCode = 400, code = 'OPERACION_INVALIDA') {
  const err = new Error(message)
  err.statusCode = statusCode
  err.code = code
  return err
}

/**
 * Determina el tipo de clasificación fiscal a partir del código de afectación SUNAT.
 * 10: Gravada onerosa
 * 11-16: Gravada gratuita / retiro
 * 17: IVAP
 * 19 o ICBPER: Impuesto bolsas plásticas
 * 20: Exonerada onerosa
 * 21: Exonerada gratuita
 * 30: Inafecta onerosa
 * 31-37: Inafecta gratuita
 * 40: Exportación
 */
function getGrupoAfectacion(codigoAfectacion = '10') {
  const cod = String(codigoAfectacion || '10').trim()
  const num = parseInt(cod, 10)

  if (cod === '19' || cod === 'ICBPER') {
    return 'ICBPER'
  }
  if (num >= 11 && num <= 16) {
    return 'GRAVADA_GRATUITA'
  }
  if (num === 17) {
    return 'IVAP'
  }
  if (num === 10) {
    return 'GRAVADA'
  }
  if (num === 20) {
    return 'EXONERADA'
  }
  if (num === 21) {
    return 'EXONERADA_GRATUITA'
  }
  if (num === 30) {
    return 'INAFECTA'
  }
  if (num >= 31 && num <= 37) {
    return 'INAFECTA_GRATUITA'
  }
  if (num === 40) {
    return 'EXPORTACION'
  }
  return 'GRAVADA'
}

/**
 * Calcula los totales de una venta / preventa separando bases fiscales.
 * @param {Array} items - Arreglo de ítems con { cantidad, precio_unitario, descuento, tipo_afectacion_igv, gratuito, es_icbper }
 * @returns {{ subtotal: number, gravado: number, exonerado: number, inafecto: number, gratuito: number, icbper: number, igv: number, total: number, itemsProcesados: Array }}
 */
function calcularTotalesVenta(items = []) {
  if (!Array.isArray(items) || items.length === 0) {
    return {
      subtotal: 0.00,
      gravado: 0.00,
      exonerado: 0.00,
      inafecto: 0.00,
      gratuito: 0.00,
      icbper: 0.00,
      igv: 0.00,
      total: 0.00,
      itemsProcesados: []
    }
  }

  let totalGravadoConIgvScaled = 0
  let exoneradoTotalScaled = 0
  let inafectoTotalScaled = 0
  let gratuitoTotalScaled = 0
  let icbperTotalScaled = 0

  const itemsProcesados = items.map((item) => {
    const cant = Number(item.cantidad || 0)
    const precio = Number(item.precio_unitario || item.precio || 0)
    const isGratuito = Boolean(item.gratuito || item.es_gratuito)
    const desc = isGratuito ? 0 : Number(item.descuento || 0)

    const afectacion = String(item.tipo_afectacion_igv || item.tipo_tributo_id || item.tipo_tributo || '10')
    const grupo = getGrupoAfectacion(afectacion)

    let itemTotalVisual = 0
    let itemSubtotalVisual = 0
    let itemIgvVisual = 0

    if (isGratuito || grupo === 'GRAVADA_GRATUITA' || grupo === 'EXONERADA_GRATUITA' || grupo === 'INAFECTA_GRATUITA') {
      const valorRefScaled = Math.round(cant * precio * FACTOR_MONETARIO)
      gratuitoTotalScaled += valorRefScaled
      itemTotalVisual = 0
      itemSubtotalVisual = 0
      itemIgvVisual = 0
    } else if (grupo === 'ICBPER' || Boolean(item.es_icbper)) {
      const icbperItemScaled = Math.round(cant * MONTO_ICBPER * FACTOR_MONETARIO)
      icbperTotalScaled += icbperItemScaled
      itemTotalVisual = Number((cant * MONTO_ICBPER).toFixed(2))
      itemSubtotalVisual = itemTotalVisual
      itemIgvVisual = 0
    } else if (grupo === 'EXONERADA') {
      const totalItemScaled = Math.max(0, Math.round((cant * precio - desc) * FACTOR_MONETARIO))
      exoneradoTotalScaled += totalItemScaled
      itemTotalVisual = Number((totalItemScaled / FACTOR_MONETARIO).toFixed(2))
      itemSubtotalVisual = itemTotalVisual
      itemIgvVisual = 0
    } else if (grupo === 'INAFECTA' || grupo === 'EXPORTACION') {
      const totalItemScaled = Math.max(0, Math.round((cant * precio - desc) * FACTOR_MONETARIO))
      inafectoTotalScaled += totalItemScaled
      itemTotalVisual = Number((totalItemScaled / FACTOR_MONETARIO).toFixed(2))
      itemSubtotalVisual = itemTotalVisual
      itemIgvVisual = 0
    } else {
      // Gravadas con IGV (1.18)
      const totalItemScaled = Math.max(0, Math.round((cant * precio - desc) * FACTOR_MONETARIO))
      totalGravadoConIgvScaled += totalItemScaled
      itemTotalVisual = Number((totalItemScaled / FACTOR_MONETARIO).toFixed(2))
      itemSubtotalVisual = Number((itemTotalVisual / (1 + TASA_IGV)).toFixed(2))
      itemIgvVisual = Number((itemTotalVisual - itemSubtotalVisual).toFixed(2))
    }

    return {
      ...item,
      cantVisual: cant,
      precioVisual: precio,
      descVisual: desc,
      itemTotalVisual,
      itemSubtotalVisual,
      itemIgvVisual
    }
  })

  // Desglose fiscal exacto a partir del total gravado
  const totalGravadoConIgv = totalGravadoConIgvScaled / FACTOR_MONETARIO
  const gravado = Number((totalGravadoConIgv / (1 + TASA_IGV)).toFixed(2))
  const igv = Number((totalGravadoConIgv - gravado).toFixed(2))
  const exonerado = Number((exoneradoTotalScaled / FACTOR_MONETARIO).toFixed(2))
  const inafecto = Number((inafectoTotalScaled / FACTOR_MONETARIO).toFixed(2))
  const gratuito = Number((gratuitoTotalScaled / FACTOR_MONETARIO).toFixed(2))
  const icbper = Number((icbperTotalScaled / FACTOR_MONETARIO).toFixed(2))

  const total = Number((totalGravadoConIgv + exonerado + inafecto + icbper).toFixed(2))

  return {
    subtotal: Number((gravado + exonerado + inafecto).toFixed(2)),
    gravado,
    exonerado,
    inafecto,
    gratuito,
    icbper,
    igv,
    total,
    itemsProcesados
  }
}

// ============================================================================
// Cálculos de Kárdex Tributario (Promedio Ponderado y PEPS/FIFO)
// ============================================================================

function calcularCostoUnitarioBase(costoTotalInt, cantidadBaseInt, {
  factorVolumen = 1000000,
  factorPrecio = FACTOR_PRECIO_CENTIMOS,
  factorCosto = FACTOR_COSTO
} = {}) {
  const cantBase = Number(cantidadBaseInt || 0)
  if (cantBase <= 0) return 0
  const unidadesReales = cantBase / factorVolumen
  if (unidadesReales <= 0) return 0
  return Math.round((Number(costoTotalInt || 0) / factorPrecio / unidadesReales) * factorCosto)
}

function calcularCostoTotalDesdeUnitario(cantidadBaseInt, costoUnitarioBase, {
  factorVolumen = 1000000,
  factorPrecio = FACTOR_PRECIO_CENTIMOS,
  factorCosto = FACTOR_COSTO
} = {}) {
  const unidades = Number(cantidadBaseInt || 0) / factorVolumen
  return Math.round(((unidades * Number(costoUnitarioBase || 0)) / factorCosto) * factorPrecio)
}

function calcularEntradaPromedio({
  saldoCantAnterior,
  saldoTotalAnterior,
  entradaCantBase,
  entradaCostoTotal,
  factorVolumen = 1000000
}) {
  const nuevoSaldoCant = Number(saldoCantAnterior) + Number(entradaCantBase)
  const nuevoSaldoTotal = Number(saldoTotalAnterior) + Number(entradaCostoTotal)
  const nuevoCostoPromedio = calcularCostoUnitarioBase(nuevoSaldoTotal, nuevoSaldoCant, { factorVolumen })
  const costoUnitEntrada = calcularCostoUnitarioBase(entradaCostoTotal, entradaCantBase, { factorVolumen })

  return {
    costoUnitEntrada,
    nuevoSaldoCant,
    nuevoSaldoTotal,
    nuevoCostoPromedio
  }
}

function calcularSalidaPromedio({
  saldoCantAnterior,
  saldoTotalAnterior,
  costoPromedioActual,
  salidaCantBase,
  factorVolumen = 1000000
}) {
  if (Number(salidaCantBase) > Number(saldoCantAnterior)) {
    throw createOpError('Saldo tributario insuficiente para valorar salida bajo Promedio Ponderado (R102).', 409)
  }

  const nuevoSaldoCant = Number(saldoCantAnterior) - Number(salidaCantBase)
  let salidaCostoTotal
  let nuevoSaldoTotal
  let nuevoCostoPromedio

  if (nuevoSaldoCant === 0) {
    salidaCostoTotal = Number(saldoTotalAnterior)
    nuevoSaldoTotal = 0
    nuevoCostoPromedio = 0
  } else {
    salidaCostoTotal = calcularCostoTotalDesdeUnitario(salidaCantBase, costoPromedioActual, { factorVolumen })
    if (salidaCostoTotal > Number(saldoTotalAnterior)) {
      salidaCostoTotal = Number(saldoTotalAnterior)
    }
    nuevoSaldoTotal = Number(saldoTotalAnterior) - salidaCostoTotal
    nuevoCostoPromedio = Number(costoPromedioActual)
  }

  return {
    salidaCostoUnit: Number(costoPromedioActual),
    salidaCostoTotal,
    nuevoSaldoCant,
    nuevoSaldoTotal,
    nuevoCostoPromedio
  }
}

function calcularConsumoCapasFifo({ capasActivas = [], salidaCantBase, factorVolumen = 1000000 }) {
  let restante = Number(salidaCantBase)
  const consumos = []
  let costoTotalSalida = 0

  for (const capa of capasActivas) {
    if (restante <= 0) break
    const disp = Number(capa.cantidad_disponible_base || 0)
    if (disp <= 0) continue

    const tomar = Math.min(disp, restante)
    const agotaCapa = tomar === disp
    const costoPorcion = agotaCapa
      ? Number(capa.costo_total_disponible || 0)
      : calcularCostoTotalDesdeUnitario(tomar, capa.costo_unitario_base, { factorVolumen })

    consumos.push({
      capa_id: capa.id,
      cantidad_consumida_base: tomar,
      costo_unitario_base: Number(capa.costo_unitario_base || 0),
      costo_total: costoPorcion,
      nueva_cantidad_disponible: disp - tomar,
      nuevo_costo_total_disponible: Math.max(0, Number(capa.costo_total_disponible || 0) - costoPorcion),
      nuevo_estado: agotaCapa ? 'AGOTADA' : 'ACTIVA'
    })

    costoTotalSalida += costoPorcion
    restante -= tomar
  }

  if (restante > 0) {
    throw createOpError('Capas PEPS/FIFO insuficientes para cubrir la salida tributaria (R103).', 409)
  }

  const costoUnitPonderadoSalida = calcularCostoUnitarioBase(costoTotalSalida, salidaCantBase, { factorVolumen })

  return {
    consumos,
    salidaCostoUnit: costoUnitPonderadoSalida,
    salidaCostoTotal: costoTotalSalida
  }
}

// ============================================================================
// Cálculos de Cuentas por Pagar (Saldos, Cronogramas y Abonos Parciales)
// ============================================================================

function getFechaLimaIso(dateInput = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(dateInput)
}

function addDaysIso(dateStr, days) {
  const d = new Date(`${String(dateStr).slice(0, 10)}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function calcularEstadoCuenta(montoTotalInt, montoPagadoInt) {
  const total = Math.max(0, Math.round(Number(montoTotalInt || 0)))
  const pagado = Math.max(0, Math.round(Number(montoPagadoInt || 0)))
  if (pagado > total) {
    throw createOpError('El monto pagado no puede superar el monto total de la obligación (R76).', 409)
  }
  const saldo = total - pagado
  const estado = pagado === 0 ? 'PENDIENTE' : saldo === 0 ? 'PAGADO' : 'PARCIAL'
  return { monto_total: total, monto_pagado: pagado, saldo_pendiente: saldo, estado }
}

function sumarMontosPagados(detalles = []) {
  return (Array.isArray(detalles) ? detalles : [])
    .filter((d) => ['PAGADO', 'PARCIAL'].includes(d.estado))
    .reduce((acc, d) => acc + Number(d.monto_pagado || 0), 0)
}

function sumarMontosCobrados(detalles = []) {
  return (Array.isArray(detalles) ? detalles : [])
    .filter((d) => ['PAGADO', 'PARCIAL'].includes(d.estado))
    .reduce((acc, d) => acc + Number(d.monto_cobrado || 0), 0)
}

function construirCronogramaCuotas({ montoTotalInt, tipoPagoId = '12', cantCuotas = 1, cantDias = 0, fechaEmision }) {
  const total = Math.max(0, Math.round(Number(montoTotalInt || 0)))
  const esCredito = String(tipoPagoId) === '6' || String(tipoPagoId) === '2'
  const n = esCredito ? Math.max(1, Number(cantCuotas || 1)) : 1
  const diasTotales = esCredito ? Math.max(1, Number(cantDias || 30)) : 0

  if (!esCredito) {
    return [{ numero_cuota: 1, subcuota: 0, monto: total, fecha_programada: fechaEmision, estado: 'PAGADO' }]
  }

  const cuotaBase = Math.floor(total / n)
  const resto = total - cuotaBase * n
  const intervalo = Math.max(1, Math.floor(diasTotales / n))
  const cuotas = []

  for (let i = 1; i <= n; i++) {
    const dias = i === n ? diasTotales : intervalo * i
    cuotas.push({
      numero_cuota: i,
      subcuota: 0,
      monto: i === n ? cuotaBase + resto : cuotaBase,
      fecha_programada: addDaysIso(fechaEmision, dias),
      estado: 'PENDIENTE'
    })
  }
  return cuotas
}

function construirCronogramaCreditoVenta({ montoTotalInt, cantDiasCredito, cantCuotas, fechaEmision }) {
  const total = Number(montoTotalInt)
  const diasTotales = Number(cantDiasCredito)
  const n = Number(cantCuotas)

  if (!Number.isInteger(total) || total <= 0) {
    throw createOpError('El monto total de la venta al crédito debe ser mayor a S/ 0.00 (R169).', 422, 'CREDITO_MONTO_INVALIDO')
  }
  if (!Number.isInteger(diasTotales) || diasTotales < 1) {
    throw createOpError('La cantidad de días de crédito debe ser un entero mayor o igual a 1 (R169).', 422, 'CREDITO_DIAS_INVALIDO')
  }
  if (!Number.isInteger(n) || n < 1) {
    throw createOpError('La cantidad de cuotas debe ser un entero mayor o igual a 1 (R169).', 422, 'CREDITO_CUOTAS_INVALIDO')
  }

  const cuotaBase = Math.floor(total / n)
  if (cuotaBase < 1) {
    throw createOpError('El monto por cuota no puede ser menor a S/ 0.01 (R169).', 422, 'CREDITO_CUOTA_MINIMA')
  }

  const fechaBase = fechaEmision ? String(fechaEmision).slice(0, 10) : getFechaLimaIso()
  const resto = total - cuotaBase * n
  const cuotas = []

  for (let i = 1; i <= n; i++) {
    const dias = i === n ? diasTotales : Math.max(1, Math.round((diasTotales * i) / n))
    cuotas.push({
      numero_cuota: i,
      subcuota: 0,
      monto: i === n ? cuotaBase + resto : cuotaBase,
      fecha_programada: addDaysIso(fechaBase, dias),
      estado: 'PENDIENTE'
    })
  }
  return cuotas
}

function calcularSplitAbonoParcial({ montoCuotaInt, abonoInt, nuevaFechaProgramada, fechaOriginal }) {
  const cuota = Math.round(Number(montoCuotaInt || 0))
  const abono = Math.round(Number(abonoInt || 0))
  if (abono <= 0 || abono > cuota) {
    throw createOpError('El monto a abonar debe ser mayor a 0 y menor o igual al saldo de la cuota (R77/R83).', 400)
  }
  const remanente = cuota - abono
  return {
    esParcial: remanente > 0,
    montoCerrado: abono,
    montoRemanente: remanente,
    fechaRemanente: nuevaFechaProgramada || fechaOriginal
  }
}

// ============================================================================
// Cálculos de Caja Chica (Desglose Tributario, Saldo Teórico y Arqueo)
// ============================================================================

function validarDesgloseTributario({ subtotalInt, igvInt, totalInt }) {
  if (totalInt <= 0) {
    throw createOpError('El monto total del movimiento debe ser mayor a 0 (R90)', 400, 'CAJA_CHICA_MONTO_INVALIDO')
  }
  if (subtotalInt > 0 || igvInt > 0) {
    if (subtotalInt < 0 || igvInt < 0) {
      throw createOpError('Subtotal e IGV no pueden ser negativos (R90)', 400, 'CAJA_CHICA_DESGLOSE_INVALIDO')
    }
    if (subtotalInt + igvInt !== totalInt) {
      throw createOpError(
        'El desglose tributario no cuadra: subtotal + igv debe ser exactamente igual al total (R90)',
        400,
        'CAJA_CHICA_DESGLOSE_NO_CUADRA'
      )
    }
  }
}

function calcularSaldoSistemaCaja({ montoInicial = 0, montoReembolsado = 0, montoGastado = 0 } = {}) {
  return (Number(montoInicial) || 0) + (Number(montoReembolsado) || 0) - (Number(montoGastado) || 0)
}

function clasificarEstadoArqueo(diferencia = 0) {
  const diff = Number(diferencia) || 0
  if (diff > 0) return 'SOBRANTE'
  if (diff < 0) return 'FALTANTE'
  return 'CUADRADO'
}

function calcularResumenCierre({ montoInicial, montoReembolsado, montoGastado, montoDeclarado }) {
  const declarado = Number(montoDeclarado) || 0
  const monto_sistema = calcularSaldoSistemaCaja({ montoInicial, montoReembolsado, montoGastado })
  const diferencia = declarado - monto_sistema
  return {
    monto_sistema,
    monto_declarado: declarado,
    diferencia,
    estado_arqueo: clasificarEstadoArqueo(diferencia)
  }
}

function normalizarArqueoDenominaciones(arqueos = [], factorPrecio = 100) {
  if (!Array.isArray(arqueos)) {
    throw createOpError('El arqueo debe enviarse como una lista de denominaciones (R93)', 400, 'CAJA_CHICA_ARQUEO_INVALIDO')
  }

  let totalDeclaradoInt = 0
  const filas = []

  for (const item of arqueos) {
    const denomInt = Math.round(Number(item.denominacion || 0) * factorPrecio)
    const cantidad = Number(item.cantidad ?? 0)
    if (!Number.isFinite(denomInt) || denomInt <= 0) {
      throw createOpError('Cada denominación del arqueo debe ser mayor a 0 (R93)', 400, 'CAJA_CHICA_ARQUEO_DENOM_INVALIDA')
    }
    if (!Number.isInteger(cantidad) || cantidad < 0) {
      throw createOpError('La cantidad por denominación debe ser un entero mayor o igual a 0 (R93)', 400, 'CAJA_CHICA_ARQUEO_CANT_INVALIDA')
    }
    const subtotalInt = denomInt * cantidad
    totalDeclaradoInt += subtotalInt
    filas.push({
      denominacion: denomInt,
      cantidad,
      subtotal: subtotalInt
    })
  }

  return { filas, totalDeclaradoInt }
}

module.exports = {
  TASA_IGV,
  MONTO_ICBPER,
  FACTOR_MONETARIO,
  FACTOR_COSTO,
  FACTOR_PRECIO_CENTIMOS,
  getGrupoAfectacion,
  calcularTotalesVenta,
  calcularCostoUnitarioBase,
  calcularCostoTotalDesdeUnitario,
  calcularEntradaPromedio,
  calcularSalidaPromedio,
  calcularConsumoCapasFifo,
  addDaysIso,
  getFechaLimaIso,
  calcularEstadoCuenta,
  sumarMontosPagados,
  sumarMontosCobrados,
  construirCronogramaCuotas,
  construirCronogramaCreditoVenta,
  calcularSplitAbonoParcial,
  validarDesgloseTributario,
  calcularSaldoSistemaCaja,
  clasificarEstadoArqueo,
  calcularResumenCierre,
  normalizarArqueoDenominaciones
}
