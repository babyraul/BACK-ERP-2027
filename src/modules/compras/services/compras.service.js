'use strict'

const { eq, and, desc, sql, inArray } = require('drizzle-orm')
const { db } = require('../../../db')
const schema = require('../../../db/schema')
const repo = require('../repositories/compras.repository')
const cuentasPorPagarService = require('../../cuentasPorPagar/services/cuentasPorPagar.service')
const { calcularTotalesVenta, getGrupoAfectacion } = require('../../../utils/Operaciones')
const {
  getFactores,
  toPrecioInt,
  toPrecioVisual,
  toVolumenInt,
  toVolumenVisual,
} = require('../../../utils/factores')
const { getFechaLima } = require('../../../utils/fechaLima')

const TIPOS_ORIGEN_VALIDOS = new Set(['MANUAL', 'XML', 'OCR', 'PDF', 'SIRE'])

const normalizarCorrelativo = (val) => String(val || '').trim().replace(/^0+/, '') || '0'

const isUUID = (str) =>
  Boolean(str && typeof str === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str))

function createError(statusCode, message, code = 'COMPRAS_ERROR') {
  const err = new Error(message)
  err.statusCode = statusCode
  err.code = code
  return err
}

/**
 * R71: Valida moneda y tipo de cambio congelado.
 */
function validarMonedaYTipoCambio({ idMoneda = 'PEN', tipoCambio = 1 }) {
  const moneda = String(idMoneda || 'PEN').toUpperCase()
  const tc = Number(tipoCambio)
  if (moneda !== 'PEN') {
    if (!Number.isFinite(tc) || tc <= 0) {
      throw createError(
        400,
        `Las compras en moneda extranjera (${moneda}) exigen un tipo_cambio mayor a 0 (R71)`,
        'COMPRA_TIPO_CAMBIO_INVALIDO'
      )
    }
    return { idMoneda: moneda, tipoCambioNum: tc }
  }
  return { idMoneda: 'PEN', tipoCambioNum: Number.isFinite(tc) && tc > 0 ? tc : 1 }
}

/**
 * R73 / R87 / R88: Calcula líneas y bases fiscales mediante la utilidad global Operaciones.js,
 * excluye bonificaciones de totales/CxP y aplica tolerancia de redondeo (±0.05 por defecto).
 */
function calcularTotalesCompra({
  items = [],
  totalDeclaradoInt = null,
  toleranciaRedondeoInt = 5, // 0.05 * 100
  factorPrecio = 100,
  factorVolumen = 1000000,
  factorCantidad,
}) {
  if (!Array.isArray(items) || items.length === 0) {
    throw createError(400, 'La compra debe incluir al menos un ítem de detalle', 'COMPRA_SIN_ITEMS')
  }

  const volFactor = factorCantidad ?? factorVolumen

  const itemsParaOperaciones = items.map((item) => {
    const cantidadNum = Number(item.cantidad)
    const precioUnitNum = Number(item.precio_unitario ?? item.precio ?? 0)

    if (!Number.isFinite(cantidadNum) || cantidadNum <= 0) {
      throw createError(400, 'La cantidad de cada ítem debe ser mayor a 0 (R73)', 'COMPRA_CANTIDAD_INVALIDA')
    }
    if (!Number.isFinite(precioUnitNum) || precioUnitNum < 0) {
      throw createError(400, 'El precio unitario no puede ser negativo (R73)', 'COMPRA_PRECIO_INVALIDO')
    }

    const afectacion = String(
      item.tipo_afectacion_igv_id || item.tipo_afectacion_igv || item.tipo_tributo_id || item.tipo_tributo || '10'
    ).trim()
    const grupo = getGrupoAfectacion(afectacion)
    const esGratuitoFiscal =
      grupo === 'GRAVADA_GRATUITA' || grupo === 'EXONERADA_GRATUITA' || grupo === 'INAFECTA_GRATUITA'
    const esBonificacion = Boolean(item.es_bonificacion || item.gratuito || item.es_gratuito) || esGratuitoFiscal

    return {
      ...item,
      cantidad: cantidadNum,
      precio_unitario: precioUnitNum,
      descuento: esBonificacion ? 0 : Number(item.descuento || 0),
      tipo_afectacion_igv: afectacion,
      tipo_afectacion_igv_id: afectacion,
      gratuito: esBonificacion,
      es_bonificacion: esBonificacion,
    }
  })

  // Calcular bases fiscales centralizadas mediante Operaciones.js (homologado con ventas.service)
  const totalesCalc = calcularTotalesVenta(itemsParaOperaciones)

  const lineasNormalizadas = totalesCalc.itemsProcesados.map((procItem) => {
    const esBonificacion = Boolean(procItem.es_bonificacion)
    const cantidadInt = toVolumenInt(procItem.cantVisual, volFactor)
    const precioUnitInt = esBonificacion ? 0 : toPrecioInt(procItem.precioVisual, factorPrecio)
    const precioVentaInt = toPrecioInt(Number(procItem.precio_venta || 0), factorPrecio)

    // R87: Bonificaciones / ítems gratuitos nunca suman a subtotal, igv, total ni CxP
    const lineaSubtotalInt = esBonificacion ? 0 : toPrecioInt(procItem.itemSubtotalVisual, factorPrecio)
    const lineaIgvInt = esBonificacion ? 0 : toPrecioInt(procItem.itemIgvVisual, factorPrecio)
    const lineaTotalInt = esBonificacion ? 0 : toPrecioInt(procItem.itemTotalVisual, factorPrecio)

    return {
      producto_id: procItem.producto_id,
      presentacion_id: procItem.presentacion_id || null,
      tipo_afectacion_igv_id: procItem.tipo_afectacion_igv_id,
      es_bonificacion: esBonificacion,
      cantidad: cantidadInt,
      cantidad_recibida: 0,
      precio_unitario: precioUnitInt,
      precio_venta: precioVentaInt,
      subtotal: lineaSubtotalInt,
      igv: lineaIgvInt,
      total: lineaTotalInt,
      descripcion_proveedor: procItem.descripcion_proveedor ? String(procItem.descripcion_proveedor).slice(0, 255) : null,
      codigo_sku_proveedor: procItem.codigo_sku_proveedor ? String(procItem.codigo_sku_proveedor).slice(0, 100) : null,
    }
  })

  const subtotalInt = toPrecioInt(totalesCalc.subtotal, factorPrecio)
  const igvInt = toPrecioInt(totalesCalc.igv, factorPrecio)
  const totalCalculadoInt = toPrecioInt(totalesCalc.total, factorPrecio)

  let ajusteRedondeoInt = 0
  let totalFinalInt = totalCalculadoInt

  // R88: Tolerancia de redondeo XML/SUNAT vs cálculo fiscal Operaciones.js
  if (totalDeclaradoInt !== null && totalDeclaradoInt !== undefined) {
    ajusteRedondeoInt = totalDeclaradoInt - totalCalculadoInt
    if (Math.abs(ajusteRedondeoInt) > toleranciaRedondeoInt) {
      throw createError(
        400,
        `Diferencia entre suma calculada (${toPrecioVisual(totalCalculadoInt, factorPrecio)}) y total declarado (${toPrecioVisual(totalDeclaradoInt, factorPrecio)}) excede la tolerancia de redondeo permitida (R88)`,
        'COMPRA_REDONDEO_EXCEDIDO'
      )
    }
    totalFinalInt = totalDeclaradoInt
  }

  return {
    lineas: lineasNormalizadas,
    subtotal: subtotalInt,
    gravadas: toPrecioInt(totalesCalc.gravado, factorPrecio),
    exoneradas: toPrecioInt(totalesCalc.exonerado, factorPrecio),
    inafectas: toPrecioInt(totalesCalc.inafecto, factorPrecio),
    gratuitas: toPrecioInt(totalesCalc.gratuito, factorPrecio),
    icbper: toPrecioInt(totalesCalc.icbper, factorPrecio),
    igv: igvInt,
    ajuste_redondeo: ajusteRedondeoInt,
    total: totalFinalInt,
  }
}

/**
 * R70: Cálculo y validación de detracción (SPOT Perú).
 */
function calcularDetraccion({
  aplicaDetraccion = false,
  codigoDetraccion = null,
  porcentaje = 0,
  montoDetraccionManualInt = null,
  totalInt = 0,
}) {
  if (!aplicaDetraccion) {
    return {
      aplica_detraccion: false,
      codigo_detraccion: null,
      monto_detraccion: 0,
      monto_neto_cxp: totalInt,
    }
  }

  if (!codigoDetraccion || !String(codigoDetraccion).trim()) {
    throw createError(
      400,
      'Debe especificar un codigo_detraccion válido cuando aplica_detraccion = true (R70)',
      'COMPRA_DETRACCION_CODIGO_REQUERIDO'
    )
  }

  let montoDetraccionInt =
    montoDetraccionManualInt !== null && montoDetraccionManualInt !== undefined
      ? Math.round(Number(montoDetraccionManualInt))
      : Math.round((totalInt * Number(porcentaje || 0)) / 100)

  if (!Number.isFinite(montoDetraccionInt) || montoDetraccionInt < 0 || montoDetraccionInt > totalInt) {
    throw createError(
      400,
      'El monto de detracción no puede ser negativo ni mayor al total de la compra (R70)',
      'COMPRA_DETRACCION_INVALIDA'
    )
  }

  return {
    aplica_detraccion: true,
    codigo_detraccion: String(codigoDetraccion).trim(),
    monto_detraccion: montoDetraccionInt,
    monto_neto_cxp: totalInt - montoDetraccionInt,
  }
}

/**
 * R73: Prorrateo proporcional de flete entre ítems no bonificados (por VALOR o CANTIDAD).
 */
function prorratearFlete({ items = [], montoFleteInt = 0, modo = 'VALOR' }) {
  if (!montoFleteInt || montoFleteInt <= 0) {
    return items.map((it) => ({ ...it, flete_asignado: 0 }))
  }

  const elegibles = items.filter((it) => !it.es_bonificacion)
  if (elegibles.length === 0) {
    return items.map((it) => ({ ...it, flete_asignado: 0 }))
  }

  const baseTotal = elegibles.reduce(
    (acc, it) => acc + (modo === 'CANTIDAD' ? Number(it.cantidad) || 0 : Number(it.total) || Number(it.cantidad) || 0),
    0
  )

  if (baseTotal <= 0) {
    return items.map((it) => ({ ...it, flete_asignado: 0 }))
  }

  let acumulado = 0
  let elegibleIdx = 0

  return items.map((it) => {
    if (it.es_bonificacion) return { ...it, flete_asignado: 0 }
    elegibleIdx += 1
    const esUltimo = elegibleIdx === elegibles.length
    const peso = modo === 'CANTIDAD' ? Number(it.cantidad) || 0 : Number(it.total) || Number(it.cantidad) || 0
    const asignado = esUltimo ? montoFleteInt - acumulado : Math.round((montoFleteInt * peso) / baseTotal)
    acumulado += asignado
    return { ...it, flete_asignado: asignado }
  })
}

/**
 * R69: Evalúa coincidencia exacta entre Compra y registro SIRE SUNAT.
 */
function evaluarConciliacionSire({ compraTotalInt, compraMoneda, sireTotalInt, sireMoneda, toleranciaInt = 50 }) {
  const mCompra = String(compraMoneda || 'PEN').toUpperCase()
  const mSire = String(sireMoneda || 'PEN').toUpperCase()
  if (mCompra !== mSire) {
    return {
      coincide: false,
      discrepancia: 'MONEDA',
      motivo: `Discrepancia de moneda: Compra=${mCompra} vs SIRE=${mSire} (R69)`,
    }
  }
  const diff = Math.abs((Number(compraTotalInt) || 0) - (Number(sireTotalInt) || 0))
  if (diff > toleranciaInt) {
    return {
      coincide: false,
      discrepancia: 'MONTO',
      motivo: `Discrepancia de monto total contra SUNAT SIRE (diferencia=${diff}) (R69)`,
    }
  }
  return { coincide: true, discrepancia: null, motivo: null }
}

/**
 * R74: Valida que la compra pueda editarse o anularse directamente.
 */
function validarBloqueoCicloVida(compra, cxp) {
  if (!compra) throw createError(404, 'Compra no encontrada', 'COMPRA_NOT_FOUND')
  if (compra.estado === 'ANULADO') {
    throw createError(409, 'La compra ya se encuentra ANULADA (R74)', 'COMPRA_YA_ANULADA')
  }
  if (compra.estado_recepcion && compra.estado_recepcion !== 'PENDIENTE') {
    throw createError(
      409,
      'No se puede editar ni anular una compra con mercadería ya recepcionada en almacén. Emita una Nota de Crédito (07) (R74)',
      'COMPRA_CON_RECEPCION'
    )
  }
  if (cxp && Number(cxp.monto_pagado) > 0) {
    throw createError(
      409,
      'No se puede editar ni anular una compra que ya tiene pagos confirmados en Cuentas por Pagar. Extorne el pago o emita Nota de Crédito (07) (R74)',
      'COMPRA_CON_PAGOS'
    )
  }
}

function formatearCompraVisual(c, factorPrecio = 100, factorVolumen = 1000000) {
  if (!c) return null
  return {
    ...c,
    subtotal: toPrecioVisual(c.subtotal, factorPrecio),
    igv: toPrecioVisual(c.igv, factorPrecio),
    monto_flete: toPrecioVisual(c.monto_flete, factorPrecio),
    ajuste_redondeo: toPrecioVisual(c.ajuste_redondeo, factorPrecio),
    total: toPrecioVisual(c.total, factorPrecio),
    monto_detraccion: toPrecioVisual(c.monto_detraccion, factorPrecio),
    tipo_cambio: c.tipo_cambio ? Number(c.tipo_cambio) / factorPrecio : 1,
    detalles: Array.isArray(c.detalles)
      ? c.detalles.map((d) => ({
          ...d,
          cantidad: toVolumenVisual(d.cantidad, factorVolumen),
          cantidad_recibida: toVolumenVisual(d.cantidad_recibida, factorVolumen),
          precio_unitario: toPrecioVisual(d.precio_unitario, factorPrecio),
          precio_venta: toPrecioVisual(d.precio_venta, factorPrecio),
          subtotal: toPrecioVisual(d.subtotal, factorPrecio),
          igv: toPrecioVisual(d.igv, factorPrecio),
          total: toPrecioVisual(d.total, factorPrecio),
        }))
      : undefined,
  }
}

async function validarNoCombos(items = []) {
  const prodIds = [...new Set(items.map((i) => i.producto_id).filter((id) => isUUID(id)))]
  if (prodIds.length === 0) return
  const prods = await repo.obtenerProductosPorIds(db, prodIds)
  const combo = prods.find((p) => p.es_combo === true)
  if (combo) {
    throw createError(
      400,
      `El producto "${combo.nombre}" es un combo y no puede incluirse en compras (R51)`,
      'COMPRA_COMBO_NO_PERMITIDO'
    )
  }
}

async function enriquecerItemsConAfectacionProducto(items = []) {
  const prodIdsFaltantes = [
    ...new Set(
      items
        .filter((i) => !i.tipo_afectacion_igv_id && !i.tipo_afectacion_igv && isUUID(i.producto_id))
        .map((i) => i.producto_id)
    ),
  ]
  if (prodIdsFaltantes.length === 0) return items

  const prodsDb = await db
    .select({
      id: schema.productos.id,
      tipo_tributo: schema.productos.tipo_tributo,
    })
    .from(schema.productos)
    .where(inArray(schema.productos.id, prodIdsFaltantes))

  const prodsMap = {}
  for (const p of prodsDb) {
    prodsMap[p.id] = p.tipo_tributo
  }

  return items.map((item) => ({
    ...item,
    tipo_afectacion_igv_id: item.tipo_afectacion_igv_id || item.tipo_afectacion_igv || prodsMap[item.producto_id] || '10',
  }))
}

class ComprasService {
  async listarCompras(filtros) {
    const { factorPrecio, factorVolumen } = await getFactores()
    const rows = await repo.listarCompras(filtros)
    return rows.map((r) => formatearCompraVisual(r, factorPrecio, factorVolumen))
  }

  async obtenerCompraPorId({ branchId, compraId }) {
    const { factorPrecio, factorVolumen } = await getFactores()
    const compra = await repo.obtenerCompraPorId(db, compraId, branchId)
    if (!compra) throw createError(404, 'Compra no encontrada', 'COMPRA_NOT_FOUND')

    const [detalles, movimientos, cxp] = await Promise.all([
      repo.obtenerDetallesPorCompra(db, compra.id),
      repo.obtenerMovimientosVinculados(db, compra.id),
      repo.obtenerCxpPorCompra(db, compra.id),
    ])

    return {
      ...formatearCompraVisual({ ...compra, detalles }, factorPrecio, factorVolumen),
      movimientos_almacen: (movimientos || []).map((m) => ({
        ...m,
        total: toPrecioVisual(m.total, factorPrecio),
      })),
      cuenta_por_pagar: cxp
        ? {
            ...cxp,
            monto_total: toPrecioVisual(cxp.monto_total, factorPrecio),
            monto_pagado: toPrecioVisual(cxp.monto_pagado, factorPrecio),
            saldo_pendiente: toPrecioVisual(cxp.saldo_pendiente, factorPrecio),
          }
        : null,
    }
  }

  /**
   * R40, R64, R66, R68, R69, R70, R71, R72, R73, R86, R87, R88
   */
  async crearCompra(payload, user, ipOrigen) {
    const {
      branchId,
      idOrdenCompra = null,
      proveedorId,
      tipoComprobanteId = '01',
      serie,
      correlativo,
      idMoneda = 'PEN',
      tipoCambio = 1,
      fechaEmision,
      fechaVencimiento = null,
      montoFlete = 0,
      totalDeclarado = null,
      toleranciaRedondeo = 0.05,
      tipoPago = '12',
      aplicaDetraccion = false,
      codigoDetraccion = null,
      montoDetraccion = null,
      esFormal = true,
      tipoOrigen = 'MANUAL',
      archivoXml = null,
      archivoCdr = null,
      archivoPdf = null,
      observacion = null,
      sireId = null,
      idempotencyKey = null,
      items = [],
    } = payload

    if (!proveedorId) throw createError(400, 'id_proveedor es obligatorio', 'COMPRA_PROVEEDOR_REQUERIDO')
    if (!serie || !correlativo) {
      throw createError(400, 'serie y correlativo son obligatorios', 'COMPRA_DOCUMENTO_REQUERIDO')
    }

    const origenNorm = String(tipoOrigen || 'MANUAL').toUpperCase()
    if (!TIPOS_ORIGEN_VALIDOS.has(origenNorm)) {
      throw createError(400, 'tipo_origen inválido. Use MANUAL, XML, OCR, PDF o SIRE (R66)', 'COMPRA_ORIGEN_INVALIDO')
    }

    const { idMoneda: monedaNorm, tipoCambioNum } = validarMonedaYTipoCambio({ idMoneda, tipoCambio })
    const { factorPrecio, factorVolumen } = await getFactores()

    const serieNorm = String(serie).trim().toUpperCase()
    const correlativoNorm = normalizarCorrelativo(correlativo)
    const fechaEmisionNorm = fechaEmision || getFechaLima()
    const periodo = fechaEmisionNorm.replace(/-/g, '').slice(0, 6)

    await validarNoCombos(items)
    const itemsConAfectacion = await enriquecerItemsConAfectacionProducto(items)
    const calculo = calcularTotalesCompra({
      items: itemsConAfectacion,
      totalDeclaradoInt: totalDeclarado !== null && totalDeclarado !== undefined ? toPrecioInt(totalDeclarado, factorPrecio) : null,
      toleranciaRedondeoInt: toPrecioInt(toleranciaRedondeo, factorPrecio),
      factorPrecio,
      factorVolumen,
    })

    const fleteInt = montoFlete ? toPrecioInt(montoFlete, factorPrecio) : 0
    if (fleteInt < 0) throw createError(400, 'monto_flete no puede ser negativo (R73)', 'COMPRA_FLETE_INVALIDO')

    const tcInt = Math.round(tipoCambioNum * factorPrecio)

    const resultado = await db.transaction(async (tx) => {
      // R68: Anti-duplicidad de comprobante formal por proveedor
      if (esFormal) {
        const dup = await repo.verificarComprobanteFormalDuplicadoTx(tx, {
          branchId,
          proveedorId,
          tipoComprobanteId,
          serie: serieNorm,
          correlativo: correlativoNorm,
        })
        if (dup) {
          throw createError(
            409,
            `El comprobante formal ${tipoComprobanteId} ${serieNorm}-${correlativoNorm} ya está registrado para este proveedor (R68)`,
            'COMPRA_COMPROBANTE_DUPLICADO'
          )
        }
      }

      // R70: Validar detracción contra catálogo oficial si aplica
      let porcentajeDetraccion = 0
      if (aplicaDetraccion) {
        if (!codigoDetraccion) {
          throw createError(400, 'codigo_detraccion es obligatorio cuando aplica_detraccion = true (R70)', 'COMPRA_DETRACCION_CODIGO_REQUERIDO')
        }
        const catDet = await repo.obtenerCodigoDetraccion(tx, String(codigoDetraccion).trim())
        if (!catDet) {
          throw createError(400, `Código de detracción ${codigoDetraccion} no válido o inactivo (R70)`, 'COMPRA_DETRACCION_INVALIDA')
        }
        porcentajeDetraccion = Number(catDet.porcentaje || 0)
      }

      const detraccion = calcularDetraccion({
        aplicaDetraccion,
        codigoDetraccion,
        porcentaje: porcentajeDetraccion,
        montoDetraccionManualInt:
          montoDetraccion !== null && montoDetraccion !== undefined ? toPrecioInt(montoDetraccion, factorPrecio) : null,
        totalInt: calculo.total,
      })

      // R69: Conciliación automática contra compras_sire si es formal
      let sireConciliadoId = sireId || null
      let estadoSunat = 'REGISTRADO'
      let alertaSire = null

      if (esFormal) {
        const proveedor = await repo.obtenerProveedorPorId(tx, proveedorId)
        let sireRow = null
        if (sireId) {
          sireRow = await repo.obtenerSireForUpdateTx(tx, sireId, branchId)
          if (sireRow && sireRow.estado_reconciliacion === 'CONCILIADO') {
            throw createError(409, 'El registro SIRE ya fue conciliado previamente (R69)', 'SIRE_YA_CONCILIADO')
          }
        } else if (proveedor?.ruc) {
          sireRow = await repo.buscarSirePorComprobanteTx(tx, {
            branchId,
            ruc: proveedor.ruc,
            tipoComprobante: tipoComprobanteId,
            serie: serieNorm,
            correlativo: correlativoNorm,
          })
        }

        if (sireRow && sireRow.estado_reconciliacion !== 'CONCILIADO') {
          const evalSire = evaluarConciliacionSire({
            compraTotalInt: calculo.total,
            compraMoneda: monedaNorm,
            sireTotalInt: sireRow.monto_total,
            sireMoneda: sireRow.moneda,
            toleranciaInt: toPrecioInt(toleranciaRedondeo, factorPrecio),
          })
          if (evalSire.coincide) {
            sireConciliadoId = sireRow.id
            estadoSunat = 'CONCILIADO_SIRE'
            await repo.actualizarSireTx(tx, sireRow.id, { estado_reconciliacion: 'CONCILIADO' })
          } else {
            alertaSire = evalSire.motivo
            await repo.actualizarSireTx(tx, sireRow.id, { estado_reconciliacion: 'DISCREPANCIA' })
          }
        }
      }

      const compraCreada = await repo.crearCompraTx(tx, {
        branch_id: branchId,
        id_orden_compra: idOrdenCompra,
        id_proveedor: proveedorId,
        id_usuario: user.id,
        tipo_comprobante_id: String(tipoComprobanteId),
        serie: serieNorm,
        correlativo: correlativoNorm,
        id_moneda: monedaNorm,
        fecha_emision: fechaEmisionNorm,
        fecha_vencimiento: fechaVencimiento || fechaEmisionNorm,
        tipo_cambio: tcInt,
        subtotal: calculo.subtotal,
        igv: calculo.igv,
        monto_flete: fleteInt,
        ajuste_redondeo: calculo.ajuste_redondeo,
        total: calculo.total,
        tipo_pago: String(tipoPago || '6'),
        aplica_detraccion: detraccion.aplica_detraccion,
        codigo_detraccion: detraccion.codigo_detraccion,
        monto_detraccion: detraccion.monto_detraccion,
        es_formal: Boolean(esFormal),
        tipo_origen: origenNorm,
        estado: 'PENDIENTE',
        estado_pago: 'PENDIENTE',
        estado_recepcion: 'PENDIENTE',
        estado_sunat: estadoSunat,
        archivo_xml: archivoXml,
        archivo_cdr: archivoCdr,
        archivo_pdf: archivoPdf,
        observacion,
        idempotency_key: idempotencyKey || null,
        sire_id: sireConciliadoId,
        periodo,
      })

      const detallesInsertados = await repo.insertarDetallesTx(
        tx,
        calculo.lineas.map((l) => ({ ...l, id_compra: compraCreada.id }))
      )

      // R67: Persistir homologación producto <-> proveedor
      for (const l of calculo.lineas) {
        await repo.registrarHomologacionProveedorTx(tx, {
          productoId: l.producto_id,
          proveedorId,
          presentacionId: l.presentacion_id,
          codigoSkuProveedor: l.codigo_sku_proveedor,
          descripcionProveedor: l.descripcion_proveedor,
        })
      }

      // R40: Flujo trazable de abastecimiento
      await repo.registrarFlujoCompraTx(tx, {
        idCompra: compraCreada.id,
        idOrdenCompra,
        tipoFlujoId: idOrdenCompra ? 2 : 1,
        indicadorPasos: idOrdenCompra ? 3 : 1,
      })

      // R64: El registro inicial crea la compra en estado PENDIENTE sin procesar pagos ni mover tesorería.
      const cxp = null

      // R86: Auditoría inmutable de compra
      const accionAuditoria =
        origenNorm === 'XML'
          ? 'IMPORTACION_XML'
          : origenNorm === 'OCR'
            ? 'IMPORTACION_OCR'
            : origenNorm === 'SIRE'
              ? 'CONVERSION_SIRE'
              : 'CREACION'

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        compra_id: compraCreada.id,
        usuario_id: user.id,
        accion: accionAuditoria,
        estado_anterior: null,
        estado_nuevo: 'PENDIENTE',
        estado_recepcion_anterior: null,
        estado_recepcion_nuevo: 'PENDIENTE',
        datos_anteriores: null,
        datos_nuevos: {
          serie: serieNorm,
          correlativo: correlativoNorm,
          moneda: monedaNorm,
          total: calculo.total,
          monto_detraccion: detraccion.monto_detraccion,
          sire_id: sireConciliadoId,
          items_count: detallesInsertados.length,
        },
        motivo: observacion || `Registro de compra (${origenNorm})`,
        ip_origen: ipOrigen || null,
      })

      return { compra: compraCreada, detalles: detallesInsertados, cxp, alertaSire }
    })

    return {
      compra: formatearCompraVisual({ ...resultado.compra, detalles: resultado.detalles }, factorPrecio, factorVolumen),
      cuenta_por_pagar_id: resultado.cxp?.id || null,
      alerta_sire: resultado.alertaSire,
    }
  }

  /**
   * R74 / R86: Edición de compra (solo mientras PENDIENTE de recepción y 0 pagos en CxP).
   */
  async editarCompra(compraId, payload, user, ipOrigen) {
    const {
      branchId,
      idOrdenCompra = null,
      proveedorId,
      tipoComprobanteId = '01',
      serie,
      correlativo,
      idMoneda = 'PEN',
      tipoCambio = 1,
      fechaEmision,
      fechaVencimiento = null,
      montoFlete = 0,
      totalDeclarado = null,
      toleranciaRedondeo = 0.05,
      tipoPago = '12',
      metodoPagoId = '1',
      origenFondo = 'BANCO',
      bancoId = null,
      nuevoBanco = null,
      numeroOperacion = null,
      cantCuotas = 1,
      cantDias = 0,
      aplicaDetraccion = false,
      codigoDetraccion = null,
      montoDetraccion = null,
      esFormal = true,
      archivoXml = null,
      archivoCdr = null,
      archivoPdf = null,
      observacion = null,
      items = [],
    } = payload

    if (!proveedorId) throw createError(400, 'id_proveedor es obligatorio', 'COMPRA_PROVEEDOR_REQUERIDO')
    if (!serie || !correlativo) {
      throw createError(400, 'serie y correlativo son obligatorios', 'COMPRA_DOCUMENTO_REQUERIDO')
    }

    const { idMoneda: monedaNorm, tipoCambioNum } = validarMonedaYTipoCambio({ idMoneda, tipoCambio })
    const { factorPrecio, factorVolumen } = await getFactores()

    const serieNorm = String(serie).trim().toUpperCase()
    const correlativoNorm = normalizarCorrelativo(correlativo)
    const fechaEmisionNorm = fechaEmision || getFechaLima()
    const periodo = fechaEmisionNorm.replace(/-/g, '').slice(0, 6)

    await validarNoCombos(items)
    const itemsConAfectacion = await enriquecerItemsConAfectacionProducto(items)
    const calculo = calcularTotalesCompra({
      items: itemsConAfectacion,
      totalDeclaradoInt: totalDeclarado !== null && totalDeclarado !== undefined ? toPrecioInt(totalDeclarado, factorPrecio) : null,
      toleranciaRedondeoInt: toPrecioInt(toleranciaRedondeo, factorPrecio),
      factorPrecio,
      factorVolumen,
    })

    const fleteInt = montoFlete ? toPrecioInt(montoFlete, factorPrecio) : 0
    if (fleteInt < 0) throw createError(400, 'monto_flete no puede ser negativo (R73)', 'COMPRA_FLETE_INVALIDO')
    const tcInt = Math.round(tipoCambioNum * factorPrecio)

    const resultado = await db.transaction(async (tx) => {
      const compra = await repo.obtenerCompraForUpdate(tx, compraId, branchId)
      const cxp = compra ? await repo.obtenerCxpPorCompraForUpdateTx(tx, compra.id) : null

      validarBloqueoCicloVida(compra, cxp)

      if (esFormal) {
        const dup = await repo.verificarComprobanteFormalDuplicadoTx(tx, {
          branchId,
          proveedorId,
          tipoComprobanteId: String(tipoComprobanteId),
          serie: serieNorm,
          correlativo: correlativoNorm,
          excluirId: compra.id,
        })
        if (dup) {
          throw createError(
            409,
            `El comprobante formal ${tipoComprobanteId} ${serieNorm}-${correlativoNorm} ya está registrado para este proveedor (R68)`,
            'COMPRA_COMPROBANTE_DUPLICADO'
          )
        }
      }

      let porcentajeDetraccion = 0
      if (aplicaDetraccion) {
        if (!codigoDetraccion) {
          throw createError(400, 'codigo_detraccion es obligatorio cuando aplica_detraccion = true (R70)', 'COMPRA_DETRACCION_CODIGO_REQUERIDO')
        }
        const catDet = await repo.obtenerCodigoDetraccion(tx, String(codigoDetraccion).trim())
        if (!catDet) {
          throw createError(400, `Código de detracción ${codigoDetraccion} no válido o inactivo (R70)`, 'COMPRA_DETRACCION_INVALIDA')
        }
        porcentajeDetraccion = Number(catDet.porcentaje || 0)
      }

      const detraccion = calcularDetraccion({
        aplicaDetraccion,
        codigoDetraccion,
        porcentaje: porcentajeDetraccion,
        montoDetraccionManualInt:
          montoDetraccion !== null && montoDetraccion !== undefined ? toPrecioInt(montoDetraccion, factorPrecio) : null,
        totalInt: calculo.total,
      })

      const esCredito = String(tipoPago) === '6'
      const estaPendiente = compra.estado === 'PENDIENTE'
      const estadoPagoNuevo = estaPendiente
        ? 'PENDIENTE'
        : detraccion.monto_neto_cxp === 0
          ? 'PAGADO'
          : esCredito
            ? 'PENDIENTE'
            : 'PAGADO'

      const updated = await repo.actualizarCompraTx(tx, compra.id, {
        id_orden_compra: idOrdenCompra !== undefined ? idOrdenCompra : compra.id_orden_compra,
        id_proveedor: proveedorId,
        tipo_comprobante_id: String(tipoComprobanteId),
        serie: serieNorm,
        correlativo: correlativoNorm,
        id_moneda: monedaNorm,
        fecha_emision: fechaEmisionNorm,
        fecha_vencimiento: fechaVencimiento || fechaEmisionNorm,
        tipo_cambio: tcInt,
        subtotal: calculo.subtotal,
        igv: calculo.igv,
        monto_flete: fleteInt,
        ajuste_redondeo: calculo.ajuste_redondeo,
        total: calculo.total,
        tipo_pago: String(tipoPago),
        aplica_detraccion: detraccion.aplica_detraccion,
        codigo_detraccion: detraccion.codigo_detraccion,
        monto_detraccion: detraccion.monto_detraccion,
        es_formal: Boolean(esFormal),
        estado_pago: estadoPagoNuevo,
        archivo_xml: archivoXml !== undefined ? archivoXml : compra.archivo_xml,
        archivo_cdr: archivoCdr !== undefined ? archivoCdr : compra.archivo_cdr,
        archivo_pdf: archivoPdf !== undefined ? archivoPdf : compra.archivo_pdf,
        observacion: observacion !== undefined ? observacion : compra.observacion,
        periodo,
      })

      const detallesInsertados = await repo.reemplazarDetallesTx(
        tx,
        compra.id,
        calculo.lineas.map((l) => ({ ...l, id_compra: compra.id }))
      )

      if (cxp && cxp.estado !== 'ANULADO') {
        if (detraccion.monto_neto_cxp > 0) {
          const origenFondoNorm = String(origenFondo || 'BANCO').toUpperCase()
          let resolvedBancoId = bancoId
          let resolvedCajaMovId = null
          if (!esCredito) {
            const tesoreria = await cuentasPorPagarService._aplicarTesoreriaTx(tx, {
              origenFondo: origenFondoNorm,
              montoInt: detraccion.monto_neto_cxp,
              branchId,
              userId: user.id,
              permisos: user.permisos || [],
              esSuperAdmin: Boolean(user.es_super_admin),
              bancoId,
              nuevoBanco,
              numeroOperacion,
              observacion: origenFondoNorm === 'OTRO' ? observacion : (observacion || `Compra ${serieNorm}-${correlativoNorm}`),
              concepto: `COMPRA ${serieNorm}-${correlativoNorm}`,
            })
            resolvedBancoId = tesoreria.banco_id
            resolvedCajaMovId = tesoreria.caja_movimiento_id
          }

          const cronograma = cuentasPorPagarService.construirCronogramaCuotas({
            montoTotalInt: detraccion.monto_neto_cxp,
            tipoPagoId: String(tipoPago),
            cantCuotas,
            cantDias,
            fechaEmision: fechaEmisionNorm,
          })
          const montoPagadoNuevo = esCredito ? 0 : detraccion.monto_neto_cxp
          const calcCxp = cuentasPorPagarService.calcularEstadoCuenta(detraccion.monto_neto_cxp, montoPagadoNuevo)
          const fechaVenc = cronograma[cronograma.length - 1]?.fecha_programada || fechaEmisionNorm

          await tx
            .update(schema.cuentas_por_pagar)
            .set({
              id_proveedor: proveedorId,
              tipo_pago_id: String(tipoPago),
              id_moneda: monedaNorm,
              tipo_cambio: tcInt,
              monto_total: calcCxp.monto_total,
              monto_pagado: calcCxp.monto_pagado,
              saldo_pendiente: calcCxp.saldo_pendiente,
              cant_cuotas: cronograma.length,
              fecha_emision: fechaEmisionNorm,
              fecha_vencimiento: fechaVenc,
              estado: calcCxp.estado,
              updated_at: sql`now()`,
            })
            .where(eq(schema.cuentas_por_pagar.id, cxp.id))

          await tx.delete(schema.cuentas_por_pagar_detalle).where(eq(schema.cuentas_por_pagar_detalle.cuenta_por_pagar_id, cxp.id))

          await tx.insert(schema.cuentas_por_pagar_detalle).values(
            cronograma.map((c) => ({
              branch_id: branchId,
              cuenta_por_pagar_id: cxp.id,
              id_usuario: user.id,
              numero_cuota: c.numero_cuota,
              subcuota: 0,
              metodo_pago_id: esCredito ? null : String(metodoPagoId || '1'),
              origen_fondo: esCredito ? 'BANCO' : origenFondoNorm,
              banco_id: esCredito ? null : resolvedBancoId,
              caja_movimiento_id: esCredito ? null : resolvedCajaMovId,
              numero_operacion: esCredito ? null : numeroOperacion,
              monto: c.monto,
              monto_pagado: esCredito ? 0 : c.monto,
              fecha_programada: c.fecha_programada,
              fecha_pago: esCredito ? null : sql`now()`,
              estado: c.estado,
            }))
          )
        } else {
          await tx
            .update(schema.cuentas_por_pagar)
            .set({
              estado: 'ANULADO',
              saldo_pendiente: 0,
              motivo_anulacion: 'Edición de compra sin neto a pagar',
              updated_at: sql`now()`,
            })
            .where(eq(schema.cuentas_por_pagar.id, cxp.id))
        }
      } else if (!estaPendiente && detraccion.monto_neto_cxp > 0) {
        await cuentasPorPagarService.crearObligacionTx(tx, {
          branchId,
          userId: user.id,
          proveedorId,
          origen: 'COMPRA',
          compraId: compra.id,
          tipoPagoId: String(tipoPago),
          metodoPagoId: String(metodoPagoId || '1'),
          origenFondo: String(origenFondo || 'BANCO').toUpperCase(),
          bancoId,
          numeroOperacion,
          moneda: monedaNorm,
          tipoCambio: tcInt,
          montoTotalInt: detraccion.monto_neto_cxp,
          cantCuotas,
          cantDias,
          fechaEmision: fechaEmisionNorm,
          observacion: `Edición Compra ${serieNorm}-${correlativoNorm}`,
          ipOrigen,
        })
      }

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        compra_id: compra.id,
        usuario_id: user.id,
        accion: 'EDICION',
        estado_anterior: compra.estado,
        estado_nuevo: updated.estado,
        estado_recepcion_anterior: compra.estado_recepcion,
        estado_recepcion_nuevo: updated.estado_recepcion,
        datos_anteriores: {
          serie: compra.serie,
          correlativo: compra.correlativo,
          id_proveedor: compra.id_proveedor,
          total: compra.total,
          tipo_pago: compra.tipo_pago,
        },
        datos_nuevos: {
          serie: serieNorm,
          correlativo: correlativoNorm,
          id_proveedor: proveedorId,
          total: calculo.total,
          tipo_pago: String(tipoPago),
          items_count: detallesInsertados.length,
        },
        motivo: observacion || 'Edición de compra',
        ip_origen: ipOrigen || null,
      })

      return { compra: updated, detalles: detallesInsertados }
    })

    return formatearCompraVisual({ ...resultado.compra, detalles: resultado.detalles }, factorPrecio, factorVolumen)
  }

  /**
   * R64 / R72 / R85: Procesar compra PENDIENTE (aplica tesorería si es Contado y crea obligación en cuentas_por_pagar).
   */
  async procesarCompra(compraId, payload, user, ipOrigen) {
    const {
      branchId,
      tipoPago = '12',
      metodoPagoId = '1',
      origenFondo = 'BANCO',
      bancoId = null,
      nuevoBanco = null,
      numeroOperacion = null,
      cantCuotas = 1,
      cantDias = 30,
      observacion = null,
    } = payload

    const { factorPrecio, factorVolumen } = await getFactores()

    const resultado = await db.transaction(async (tx) => {
      const compra = await repo.obtenerCompraForUpdate(tx, compraId, branchId)
      if (!compra) throw createError(404, 'Compra no encontrada', 'COMPRA_NO_ENCONTRADA')
      if (compra.estado !== 'PENDIENTE') {
        throw createError(409, 'Solo se pueden procesar compras en estado PENDIENTE', 'COMPRA_YA_PROCESADA')
      }

      const netoCxp = Math.max(0, Number(compra.total || 0) - Number(compra.monto_detraccion || 0))
      const esCredito = String(tipoPago) === '6'
      const origenFondoNorm = String(origenFondo || 'BANCO').toUpperCase()

      let cxp = null
      if (netoCxp > 0) {
        let resolvedBancoId = bancoId
        let resolvedCajaMovId = null

        if (!esCredito) {
          const tesoreria = await cuentasPorPagarService._aplicarTesoreriaTx(tx, {
            origenFondo: origenFondoNorm,
            montoInt: netoCxp,
            branchId,
            userId: user.id,
            permisos: user.permisos || [],
            esSuperAdmin: Boolean(user.es_super_admin),
            bancoId,
            nuevoBanco,
            numeroOperacion,
            observacion: observacion || `Compra ${compra.serie}-${compra.correlativo}`,
            concepto: `COMPRA ${compra.serie}-${compra.correlativo}`,
          })
          resolvedBancoId = tesoreria.banco_id
          resolvedCajaMovId = tesoreria.caja_movimiento_id
        }

        cxp = await cuentasPorPagarService.crearObligacionTx(tx, {
          branchId,
          userId: user.id,
          proveedorId: compra.id_proveedor,
          origen: 'COMPRA',
          compraId: compra.id,
          tipoPagoId: String(tipoPago),
          metodoPagoId: String(metodoPagoId || '1'),
          origenFondo: origenFondoNorm,
          bancoId: resolvedBancoId,
          cajaMovimientoId: resolvedCajaMovId,
          numeroOperacion,
          moneda: compra.id_moneda || 'PEN',
          tipoCambio: Number(compra.tipo_cambio || factorPrecio),
          montoTotalInt: netoCxp,
          cantCuotas,
          cantDias,
          fechaEmision: compra.fecha_emision,
          observacion: compra.aplica_detraccion
            ? `Compra ${compra.serie}-${compra.correlativo} (neto tras detracción ${compra.codigo_detraccion})`
            : `Compra ${compra.serie}-${compra.correlativo}`,
          ipOrigen,
        })
      }

      const estadoPagoNuevo = netoCxp === 0 || !esCredito ? 'PAGADO' : 'PENDIENTE'
      const updated = await repo.actualizarCompraTx(tx, compra.id, {
        estado: 'ACEPTADO',
        tipo_pago: String(tipoPago),
        estado_pago: estadoPagoNuevo,
        observacion: observacion !== null && observacion !== undefined ? observacion : compra.observacion,
      })

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        compra_id: compra.id,
        usuario_id: user.id,
        accion: 'PROCESAMIENTO',
        estado_anterior: compra.estado,
        estado_nuevo: 'ACEPTADO',
        estado_recepcion_anterior: compra.estado_recepcion,
        estado_recepcion_nuevo: updated.estado_recepcion,
        datos_anteriores: { estado: compra.estado, estado_pago: compra.estado_pago },
        datos_nuevos: {
          estado: 'ACEPTADO',
          tipo_pago: String(tipoPago),
          estado_pago: estadoPagoNuevo,
          cuenta_por_pagar_id: cxp?.id || null,
        },
        motivo: observacion || `Procesamiento de compra (${esCredito ? 'Crédito' : 'Contado'})`,
        ip_origen: ipOrigen || null,
      })

      return { compra: updated, cxp }
    })

    return {
      compra: formatearCompraVisual(resultado.compra, factorPrecio, factorVolumen),
      cuenta_por_pagar_id: resultado.cxp?.id || null,
    }
  }

  /**
   * R74 / R86: Anulación lógica en cascada (solo si PENDIENTE de recepción y 0 pagos).
   */
  async anularCompra({ branchId, compraId, motivo }, user, ipOrigen) {
    if (!motivo || !String(motivo).trim()) {
      throw createError(400, 'Debe indicar el motivo de anulación de la compra (R74)', 'COMPRA_MOTIVO_REQUERIDO')
    }
    const { factorPrecio, factorVolumen } = await getFactores()

    const anulada = await db.transaction(async (tx) => {
      const compra = await repo.obtenerCompraForUpdate(tx, compraId, branchId)
      const cxp = compra ? await repo.obtenerCxpPorCompraForUpdateTx(tx, compra.id) : null

      validarBloqueoCicloVida(compra, cxp)

      const updated = await repo.actualizarCompraTx(tx, compra.id, {
        estado: 'ANULADO',
        estado_pago: 'ANULADO',
        observacion: [compra.observacion, `ANULADO: ${String(motivo).trim()}`].filter(Boolean).join(' | '),
      })

      // Anular CxP en cascada (R74 / R80)
      if (cxp) {
        await tx
          .update(schema.cuentas_por_pagar)
          .set({
            estado: 'ANULADO',
            saldo_pendiente: 0,
            motivo_anulacion: String(motivo).trim(),
            usuario_anulacion_id: user.id,
            fecha_anulacion: sql`now()`,
            updated_at: sql`now()`,
          })
          .where(eq(schema.cuentas_por_pagar.id, cxp.id))

        await tx
          .update(schema.cuentas_por_pagar_detalle)
          .set({
            estado: 'ANULADO',
            motivo_anulacion: String(motivo).trim(),
            updated_at: sql`now()`,
          })
          .where(eq(schema.cuentas_por_pagar_detalle.cuenta_por_pagar_id, cxp.id))
      }

      // Liberar SIRE si estaba enlazado
      if (compra.sire_id) {
        await repo.actualizarSireTx(tx, compra.sire_id, { estado_reconciliacion: 'PENDIENTE' })
      }

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        compra_id: compra.id,
        usuario_id: user.id,
        accion: 'ANULACION',
        estado_anterior: compra.estado,
        estado_nuevo: 'ANULADO',
        estado_recepcion_anterior: compra.estado_recepcion,
        estado_recepcion_nuevo: compra.estado_recepcion,
        datos_anteriores: { total: compra.total, estado_pago: compra.estado_pago },
        datos_nuevos: { estado: 'ANULADO', estado_pago: 'ANULADO' },
        motivo: String(motivo).trim(),
        ip_origen: ipOrigen || null,
      })

      return updated
    })

    return formatearCompraVisual(anulada, factorPrecio, factorVolumen)
  }

  /**
   * R74 / R86: Registra Nota de Crédito de Compra (07) que reduce saldo en CxP de la compra origen.
   */
  async registrarNotaCreditoCompra(payload, user, ipOrigen) {
    const {
      branchId,
      compraReferenciaId,
      serie,
      correlativo,
      fechaEmision,
      motivo,
      items = [],
      totalDeclarado = null,
      idempotencyKey = null,
    } = payload

    if (!compraReferenciaId) {
      throw createError(400, 'compra_referencia_id es obligatorio para Nota de Crédito de Compra (R74)', 'NC_REFERENCIA_REQUERIDA')
    }
    if (!serie || !correlativo) {
      throw createError(400, 'serie y correlativo de la Nota de Crédito son obligatorios', 'NC_DOCUMENTO_REQUERIDO')
    }

    const { factorPrecio, factorVolumen } = await getFactores()
    await validarNoCombos(items)
    const itemsConAfectacion = await enriquecerItemsConAfectacionProducto(items)
    const calculo = calcularTotalesCompra({
      items: itemsConAfectacion,
      totalDeclaradoInt: totalDeclarado !== null && totalDeclarado !== undefined ? toPrecioInt(totalDeclarado, factorPrecio) : null,
      toleranciaRedondeoInt: toPrecioInt(0.05, factorPrecio),
      factorPrecio,
      factorVolumen,
    })

    const resultado = await db.transaction(async (tx) => {
      const compraOrigen = await repo.obtenerCompraForUpdate(tx, compraReferenciaId, branchId)
      if (!compraOrigen) throw createError(404, 'Compra de referencia no encontrada', 'COMPRA_NOT_FOUND')
      if (compraOrigen.estado === 'ANULADO') {
        throw createError(409, 'No se puede aplicar una Nota de Crédito a una compra ya ANULADA (R74)', 'COMPRA_YA_ANULADA')
      }
      if (compraOrigen.estado !== 'ACEPTADO') {
        throw createError(409, 'Solo se puede aplicar una Nota de Crédito a una compra en estado ACEPTADO (R74)', 'COMPRA_NO_ACEPTADA')
      }

      const serieNorm = String(serie).trim().toUpperCase()
      const correlativoNorm = normalizarCorrelativo(correlativo)
      const dup = await repo.verificarComprobanteFormalDuplicadoTx(tx, {
        branchId,
        proveedorId: compraOrigen.id_proveedor,
        tipoComprobanteId: '07',
        serie: serieNorm,
        correlativo: correlativoNorm,
      })
      if (dup) {
        throw createError(409, `La Nota de Crédito 07 ${serieNorm}-${correlativoNorm} ya existe (R68)`, 'COMPRA_COMPROBANTE_DUPLICADO')
      }

      const fechaNorm = fechaEmision || getFechaLima()
      const nc = await repo.crearCompraTx(tx, {
        branch_id: branchId,
        id_proveedor: compraOrigen.id_proveedor,
        id_usuario: user.id,
        tipo_comprobante_id: '07',
        serie: serieNorm,
        correlativo: correlativoNorm,
        id_moneda: compraOrigen.id_moneda,
        fecha_emision: fechaNorm,
        fecha_vencimiento: fechaNorm,
        tipo_cambio: compraOrigen.tipo_cambio,
        subtotal: calculo.subtotal,
        igv: calculo.igv,
        ajuste_redondeo: calculo.ajuste_redondeo,
        total: calculo.total,
        tipo_pago: compraOrigen.tipo_pago,
        compra_referencia_id: compraOrigen.id,
        es_formal: compraOrigen.es_formal,
        tipo_origen: 'MANUAL',
        estado: 'ACEPTADO',
        estado_pago: 'PAGADO',
        estado_recepcion: 'RECIBIDO',
        observacion: motivo || `Nota de Crédito sobre ${compraOrigen.serie}-${compraOrigen.correlativo}`,
        idempotency_key: idempotencyKey || null,
        periodo: fechaNorm.replace(/-/g, '').slice(0, 6),
      })

      await repo.insertarDetallesTx(
        tx,
        calculo.lineas.map((l) => ({ ...l, id_compra: nc.id }))
      )

      // R80: Reducir saldo pendiente de CxP de la compra origen si existe (sin exceder saldo_pendiente)
      const cxp = await repo.obtenerCxpPorCompraForUpdateTx(tx, compraOrigen.id)
      if (cxp && cxp.estado !== 'ANULADO') {
        const saldoActualCxp = Number(cxp.saldo_pendiente) || 0
        if (calculo.total > saldoActualCxp) {
          throw createError(
            400,
            `El monto de la Nota de Crédito (${toPrecioVisual(calculo.total, factorPrecio)}) excede el saldo pendiente en Cuentas por Pagar (${toPrecioVisual(saldoActualCxp, factorPrecio)}) (R80)`,
            'NC_EXCEDE_SALDO_CXP'
          )
        }

        const reduccion = calculo.total
        const nuevoTotal = Math.max(0, (Number(cxp.monto_total) || 0) - reduccion)
        const nuevoSaldo = Math.max(0, nuevoTotal - (Number(cxp.monto_pagado) || 0))
        const nuevoEstadoCxp = nuevoSaldo === 0 ? 'PAGADO' : Number(cxp.monto_pagado) > 0 ? 'PARCIAL' : 'PENDIENTE'

        await tx
          .update(schema.cuentas_por_pagar)
          .set({
            monto_total: nuevoTotal,
            saldo_pendiente: nuevoSaldo,
            estado: nuevoEstadoCxp,
            updated_at: sql`now()`,
          })
          .where(eq(schema.cuentas_por_pagar.id, cxp.id))

        // Ajustar cuotas PENDIENTE en orden inverso para conservar la suma exacta
        if (reduccion > 0) {
          const cuotasPendientes = await tx
            .select()
            .from(schema.cuentas_por_pagar_detalle)
            .where(
              and(
                eq(schema.cuentas_por_pagar_detalle.cuenta_por_pagar_id, cxp.id),
                eq(schema.cuentas_por_pagar_detalle.estado, 'PENDIENTE')
              )
            )
            .orderBy(desc(schema.cuentas_por_pagar_detalle.numero_cuota), desc(schema.cuentas_por_pagar_detalle.subcuota))
            .for('update')

          let porDescontar = reduccion
          for (const cuota of cuotasPendientes) {
            if (porDescontar <= 0) break
            const montoCuota = Number(cuota.monto) || 0
            if (montoCuota <= porDescontar) {
              await tx
                .update(schema.cuentas_por_pagar_detalle)
                .set({
                  monto: 0,
                  estado: 'ANULADO',
                  motivo_anulacion: `Nota de Crédito 07 ${serieNorm}-${correlativoNorm}`,
                  updated_at: sql`now()`,
                })
                .where(eq(schema.cuentas_por_pagar_detalle.id, cuota.id))
              porDescontar -= montoCuota
            } else {
              await tx
                .update(schema.cuentas_por_pagar_detalle)
                .set({
                  monto: montoCuota - porDescontar,
                  updated_at: sql`now()`,
                })
                .where(eq(schema.cuentas_por_pagar_detalle.id, cuota.id))
              porDescontar = 0
            }
          }
        }

        await tx.insert(schema.auditoria_cuentas_por_pagar).values({
          branch_id: branchId,
          cuenta_por_pagar_id: cxp.id,
          usuario_id: user.id,
          accion: 'APLICACION_NC',
          saldo_anterior: saldoActualCxp,
          monto_afectado: reduccion,
          saldo_nuevo: nuevoSaldo,
          estado_anterior: cxp.estado,
          estado_nuevo: nuevoEstadoCxp,
          motivo: motivo || `Aplicación NC 07 ${serieNorm}-${correlativoNorm}`,
          metadata: { nota_credito_id: nc.id, serie: serieNorm, correlativo: correlativoNorm },
          ip_origen: ipOrigen || null,
        })

        await repo.actualizarCompraTx(tx, compraOrigen.id, { estado_pago: nuevoEstadoCxp })
      }

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        compra_id: compraOrigen.id,
        usuario_id: user.id,
        accion: 'NOTA_CREDITO',
        estado_anterior: compraOrigen.estado,
        estado_nuevo: compraOrigen.estado,
        datos_nuevos: { nota_credito_id: nc.id, serie: serieNorm, correlativo: correlativoNorm, monto: calculo.total },
        motivo: motivo || 'Aplicación de Nota de Crédito de Compra (07)',
        ip_origen: ipOrigen || null,
      })

      return nc
    })

    return formatearCompraVisual(resultado, factorPrecio, factorVolumen)
  }

  /**
   * R67 / R71 / R73 / R87: Genera movimiento_almacen vinculado desde una compra (soporta recepciones parciales,
   * prorrateo de flete, conversión USD->PEN y bonificaciones a costo 0).
   */
  async generarRecepcionAlmacen({ branchId, compraId, almacenDestinoId, items = null, modoProrrateo = 'VALOR', permitirExcedente = false, observacion = null }, user, ipOrigen) {
    if (!almacenDestinoId) {
      throw createError(400, 'id_almacen_destino es obligatorio para recepcionar la compra (R67)', 'COMPRA_ALMACEN_REQUERIDO')
    }
    const { factorPrecio, factorVolumen } = await getFactores()

    const resultado = await db.transaction(async (tx) => {
      const compra = await repo.obtenerCompraForUpdate(tx, compraId, branchId)
      if (!compra) throw createError(404, 'Compra no encontrada', 'COMPRA_NOT_FOUND')
      if (compra.estado === 'ANULADO') {
        throw createError(409, 'No se puede recepcionar una compra ANULADA (R67)', 'COMPRA_YA_ANULADA')
      }
      if (compra.estado !== 'ACEPTADO') {
        throw createError(409, 'Solo se puede recepcionar una compra en estado ACEPTADO (R67)', 'COMPRA_NO_ACEPTADA')
      }

      const detallesCompra = await repo.obtenerDetallesPorCompra(tx, compra.id)
      const mapaDetalles = new Map(detallesCompra.map((d) => [d.id, d]))

      const solicitudes = Array.isArray(items) && items.length > 0
        ? items
        : detallesCompra
            .filter((d) => Number(d.cantidad) > Number(d.cantidad_recibida))
            .map((d) => ({
              compra_detalle_id: d.id,
              cantidad: (Number(d.cantidad) - Number(d.cantidad_recibida)) / factorVolumen,
            }))

      if (solicitudes.length === 0) {
        throw createError(409, 'La compra ya fue recepcionada en su totalidad (R67)', 'COMPRA_YA_RECEPCIONADA')
      }

      const tcFactor = compra.id_moneda !== 'PEN' && compra.tipo_cambio ? Number(compra.tipo_cambio) / factorPrecio : 1
      const fleteTotalCompraPenInt = Math.round((Number(compra.monto_flete) || 0) * tcFactor)

      const vistos = new Set()
      const lineasParaIngreso = []
      for (const sol of solicitudes) {
        if (vistos.has(sol.compra_detalle_id)) {
          throw createError(400, 'No se permiten ítems duplicados en la misma recepción', 'COMPRA_DETALLE_DUPLICADO')
        }
        vistos.add(sol.compra_detalle_id)
        const det = mapaDetalles.get(sol.compra_detalle_id)
        if (!det) {
          throw createError(400, `Detalle de compra ${sol.compra_detalle_id} no pertenece a esta compra`, 'COMPRA_DETALLE_INVALIDO')
        }
        const cantRecibirInt = toVolumenInt(sol.cantidad, factorVolumen)
        if (cantRecibirInt <= 0) {
          throw createError(400, 'La cantidad a recepcionar debe ser mayor a 0 (R67)', 'COMPRA_CANTIDAD_INVALIDA')
        }
        const pendienteInt = Number(det.cantidad) - Number(det.cantidad_recibida)
        if (!permitirExcedente && cantRecibirInt > pendienteInt) {
          throw createError(
            409,
            `La cantidad a recepcionar excede el saldo pendiente del ítem (${pendienteInt / factorVolumen}) (R67)`,
            'COMPRA_EXCEDE_PENDIENTE'
          )
        }

        const cantOrig = Number(det.cantidad) || 1
        const ratio = Math.min(1, cantRecibirInt / cantOrig)
        const precioUnitPenInt = det.es_bonificacion ? 0 : Math.round(Number(det.precio_unitario) * tcFactor)
        const subtotalPenInt = det.es_bonificacion ? 0 : Math.round(Number(det.subtotal || 0) * tcFactor * ratio)
        const igvPenInt = det.es_bonificacion ? 0 : Math.round(Number(det.igv || 0) * tcFactor * ratio)
        const totalPenInt = det.es_bonificacion ? 0 : Math.round(Number(det.total || 0) * tcFactor * ratio) || Math.round((cantRecibirInt / factorVolumen) * precioUnitPenInt)

        lineasParaIngreso.push({
          det,
          cantidad: cantRecibirInt,
          es_bonificacion: det.es_bonificacion,
          precio_unitario_pen: precioUnitPenInt,
          subtotal_pen: subtotalPenInt,
          igv_pen: igvPenInt,
          total: totalPenInt,
        })
      }

      let fletePenInt = 0
      if (fleteTotalCompraPenInt > 0) {
        const [{ flete_asignado_previo }] = await tx
          .select({
            flete_asignado_previo: sql`COALESCE(SUM(${schema.movimiento_almacen_detalle.monto_flete}), 0)::bigint`,
          })
          .from(schema.movimiento_almacen_detalle)
          .innerJoin(
            schema.movimiento_almacen,
            eq(schema.movimiento_almacen.id, schema.movimiento_almacen_detalle.movimiento_almacen_id)
          )
          .where(eq(schema.movimiento_almacen.id_compra, compra.id))
        const fleteRestante = Math.max(0, fleteTotalCompraPenInt - Number(flete_asignado_previo || 0))
        const totalUnidadesCompra = detallesCompra
          .filter((d) => !d.es_bonificacion)
          .reduce((acc, d) => acc + Number(d.cantidad || 0), 0)
        const unidadesEstaRecepcion = lineasParaIngreso
          .filter((l) => !l.es_bonificacion)
          .reduce((acc, l) => acc + Number(l.cantidad || 0), 0)
        const todoQuedaRecibido = detallesCompra.every((d) => {
          const recibiendo = lineasParaIngreso.find((l) => l.det.id === d.id)?.cantidad || 0
          return Number(d.cantidad_recibida) + recibiendo >= Number(d.cantidad)
        })
        fletePenInt = todoQuedaRecibido
          ? fleteRestante
          : totalUnidadesCompra > 0
            ? Math.min(fleteRestante, Math.round((fleteTotalCompraPenInt * unidadesEstaRecepcion) / totalUnidadesCompra))
            : 0
      }

      // R73: Prorratear flete sobre los ítems no bonificados
      const lineasConFlete = prorratearFlete({
        items: lineasParaIngreso,
        montoFleteInt: fletePenInt,
        modo: modoProrrateo,
      })

      let totalGravadasPen = 0
      let totalIgvPen = 0
      let totalInafectosPen = 0
      let totalExoneradasPen = 0
      for (const l of lineasConFlete) {
        if (l.es_bonificacion) continue
        const grupo = getGrupoAfectacion(l.det.tipo_afectacion_igv_id || '10')
        if (grupo === 'EXONERADA') totalExoneradasPen += l.subtotal_pen
        else if (grupo === 'INAFECTA' || grupo === 'EXPORTACION') totalInafectosPen += l.subtotal_pen
        else {
          totalGravadasPen += l.subtotal_pen
          totalIgvPen += l.igv_pen
        }
      }
      const totalIngresoInt = lineasConFlete.reduce((acc, l) => acc + l.total + l.flete_asignado, 0)

      const [movimiento] = await tx
        .insert(schema.movimiento_almacen)
        .values({
          branch_id: branchId,
          id_almacen_destino: almacenDestinoId,
          id_usuario: user.id,
          id_proveedor: compra.id_proveedor,
          id_tipo_transaccion: '1', // Ingreso Compra Nacional
          id_compra: compra.id,
          id_orden_compra: compra.id_orden_compra,
          numero: `MA-${Date.now().toString().slice(-8)}`,
          tipo_comprobante_id: compra.tipo_comprobante_id,
          serie: compra.serie,
          correlativo: compra.correlativo,
          nro_documento_sunat: `${compra.serie}-${compra.correlativo}`,
          id_tipo_pago: compra.tipo_pago,
          fecha_movimiento: sql`now()`,
          tipo_movimiento: 1,
          total_gravadas: totalGravadasPen,
          total_igv: totalIgvPen,
          total_inafectos: totalInafectosPen,
          total_exoneradas: totalExoneradasPen,
          total: totalIngresoInt,
          observacion: observacion || `Recepción generada desde Compra ${compra.serie}-${compra.correlativo}`,
          estado: 'Sin procesar',
        })
        .returning()

      for (const l of lineasConFlete) {
        const cantNum = l.cantidad / factorVolumen
        const fleteUnitPen = cantNum > 0 ? Math.round(l.flete_asignado / cantNum) : 0
        const precioCostoPen = l.es_bonificacion ? 0 : l.precio_unitario_pen + fleteUnitPen

        await tx.insert(schema.movimiento_almacen_detalle).values({
          movimiento_almacen_id: movimiento.id,
          producto_id: l.det.producto_id,
          presentacion_id: l.det.presentacion_id,
          id_tipo_transaccion: '1',
          cantidad: l.cantidad,
          precio_unitario: l.precio_unitario_pen,
          precio_costo: precioCostoPen,
          precio_venta: Number(l.det.precio_venta || l.det.presentacion_precio_venta || 0),
          monto_flete: l.flete_asignado,
          tipo_afectacion_igv_id: l.det.tipo_afectacion_igv_id || '10',
          subtotal: l.subtotal_pen,
          igv: l.igv_pen,
          total: l.total + l.flete_asignado,
          activo: true,
        })

        const nuevaRecibida = Number(l.det.cantidad_recibida) + l.cantidad
        await repo.actualizarCantidadRecibidaDetalleTx(tx, l.det.id, nuevaRecibida)
        l.det.cantidad_recibida = nuevaRecibida
      }

      const todoRecibido = detallesCompra.every((d) => Number(d.cantidad_recibida) >= Number(d.cantidad))
      const nuevoEstadoRecepcion = todoRecibido ? 'RECIBIDO' : 'PARCIAL'

      await repo.actualizarCompraTx(tx, compra.id, { estado_recepcion: nuevoEstadoRecepcion })
      await repo.registrarFlujoCompraTx(tx, {
        idCompra: compra.id,
        idMovimientoAlmacen: movimiento.id,
        indicadorPasos: 4,
      })

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        compra_id: compra.id,
        usuario_id: user.id,
        accion: 'RECEPCION_ALMACEN',
        estado_anterior: compra.estado,
        estado_nuevo: compra.estado,
        estado_recepcion_anterior: compra.estado_recepcion,
        estado_recepcion_nuevo: nuevoEstadoRecepcion,
        datos_nuevos: { movimiento_almacen_id: movimiento.id, items_recepcionados: lineasConFlete.length },
        motivo: observacion || 'Generación de ingreso a almacén desde compra',
        ip_origen: ipOrigen || null,
      })

      return { movimiento, estado_recepcion: nuevoEstadoRecepcion }
    })

    return resultado
  }

  /**
   * R75 / R86: Flujo inverso — vincula un movimiento_almacen ya 'Procesado' (ej. Guía 09) a una compra sin mover stock nuevamente.
   */
  async vincularMovimientoInverso({ branchId, compraId, movimientoAlmacenId }, user, ipOrigen) {
    return db.transaction(async (tx) => {
      const compra = await repo.obtenerCompraForUpdate(tx, compraId, branchId)
      if (!compra) throw createError(404, 'Compra no encontrada', 'COMPRA_NOT_FOUND')
      if (compra.estado === 'ANULADO') {
        throw createError(409, 'No se puede vincular un movimiento a una compra ANULADA (R75)', 'COMPRA_YA_ANULADA')
      }
      if (compra.estado !== 'ACEPTADO') {
        throw createError(409, 'Solo se puede vincular un movimiento a una compra en estado ACEPTADO (R75)', 'COMPRA_NO_ACEPTADA')
      }

      const mov = await repo.obtenerMovimientoAlmacenForUpdateTx(tx, movimientoAlmacenId, branchId)
      if (!mov) throw createError(404, 'Movimiento de almacén no encontrado', 'MOV_ALMACEN_NOT_FOUND')
      if (mov.id_compra) {
        throw createError(409, 'El movimiento de almacén ya se encuentra vinculado a otra compra (R75)', 'MOV_YA_VINCULADO')
      }

      // Verificar si el movimiento tenía una CxP independiente con pagos conflictivos
      const cxpMov = await repo.obtenerCxpPorMovimientoForUpdateTx(tx, mov.id)
      if (cxpMov && Number(cxpMov.monto_pagado) > 0) {
        throw createError(
          409,
          'El movimiento de almacén ya tiene pagos registrados en Cuentas por Pagar; consolide o extorne antes de vincular (R75)',
          'MOV_CXP_CONFLICTO'
        )
      }
      if (cxpMov && cxpMov.estado !== 'ANULADO') {
        await tx
          .update(schema.cuentas_por_pagar)
          .set({ estado: 'ANULADO', saldo_pendiente: 0, motivo_anulacion: `Consolidado en Compra ${compra.serie}-${compra.correlativo}`, updated_at: sql`now()` })
          .where(eq(schema.cuentas_por_pagar.id, cxpMov.id))
      }

      await tx
        .update(schema.movimiento_almacen)
        .set({ id_compra: compra.id, updated_at: sql`now()` })
        .where(eq(schema.movimiento_almacen.id, mov.id))

      await repo.actualizarCompraTx(tx, compra.id, { estado_recepcion: 'RECIBIDO' })
      await repo.registrarFlujoCompraTx(tx, {
        idCompra: compra.id,
        idMovimientoAlmacen: mov.id,
        indicadorPasos: 4,
      })

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        compra_id: compra.id,
        usuario_id: user.id,
        accion: 'RECEPCION_ALMACEN',
        estado_anterior: compra.estado,
        estado_nuevo: compra.estado,
        estado_recepcion_anterior: compra.estado_recepcion,
        estado_recepcion_nuevo: 'RECIBIDO',
        datos_nuevos: { movimiento_almacen_id: mov.id, flujo_inverso: true },
        motivo: 'Vinculación en flujo inverso (Guía previa sin re-mover stock - R75)',
        ip_origen: ipOrigen || null,
      })

      return { compra_id: compra.id, movimiento_almacen_id: mov.id, estado_recepcion: 'RECIBIDO' }
    })
  }

  /**
   * R41 / R69: Importación / sincronización de registros SIRE SUNAT y conciliación automática.
   */
  async listarSire(filtros) {
    const { factorPrecio } = await getFactores()
    const rows = await repo.listarSire(filtros)
    return rows.map((r) => ({
      ...r,
      monto_neto: toPrecioVisual(r.monto_neto, factorPrecio),
      monto_igv: toPrecioVisual(r.monto_igv, factorPrecio),
      monto_total: toPrecioVisual(r.monto_total, factorPrecio),
    }))
  }

  async importarRegistrosSire({ branchId, periodo, registros = [] }) {
    if (!periodo || !/^\d{6}$/.test(String(periodo))) {
      throw createError(400, 'El periodo SIRE debe tener formato YYYYMM (R41)', 'SIRE_PERIODO_INVALIDO')
    }
    if (!Array.isArray(registros) || registros.length === 0) {
      throw createError(400, 'Debe enviar al menos un registro SIRE', 'SIRE_SIN_REGISTROS')
    }

    const { factorPrecio } = await getFactores()
    const toleranciaInt = toPrecioInt(0.05, factorPrecio)

    return db.transaction(async (tx) => {
      let insertados = 0
      let conciliados = 0
      let discrepancias = 0

      for (const reg of registros) {
        const ruc = String(reg.proveedor_ruc || '').trim()
        const tipoComp = String(reg.tipo_comprobante || '01').trim()
        const serie = String(reg.serie || '').trim().toUpperCase()
        const correlativo = normalizarCorrelativo(reg.correlativo)
        if (!ruc || !serie || !correlativo) continue

        const existente = await repo.buscarSirePorComprobanteTx(tx, {
          branchId,
          ruc,
          tipoComprobante: tipoComp,
          serie,
          correlativo,
        })
        if (existente) continue

        const montoTotalInt = toPrecioInt(reg.monto_total ?? 0, factorPrecio)
        const sireRow = await repo.insertarSireTx(tx, {
          branch_id: branchId,
          proveedor_ruc: ruc,
          proveedor_nombre: String(reg.proveedor_nombre || 'PROVEEDOR SIRE').slice(0, 250),
          tipo_comprobante: tipoComp,
          serie,
          correlativo,
          fecha_emision: reg.fecha_emision,
          fecha_vencimiento: reg.fecha_vencimiento || null,
          monto_neto: toPrecioInt(reg.monto_neto ?? 0, factorPrecio),
          monto_igv: toPrecioInt(reg.monto_igv ?? 0, factorPrecio),
          monto_total: montoTotalInt,
          moneda: String(reg.moneda || 'PEN').toUpperCase(),
          estado_reconciliacion: 'PENDIENTE',
          periodo: String(periodo),
        })
        insertados += 1

        // Cruce automático contra compras ya registradas (R69)
        const [compraMatch] = await tx
          .select({
            id: schema.compra.id,
            total: schema.compra.total,
            id_moneda: schema.compra.id_moneda,
          })
          .from(schema.compra)
          .innerJoin(schema.proveedores, eq(schema.proveedores.id, schema.compra.id_proveedor))
          .where(
            sql`${schema.compra.branch_id} = ${branchId}
                AND ${schema.proveedores.ruc} = ${ruc}
                AND ${schema.compra.tipo_comprobante_id} = ${tipoComp}
                AND ${schema.compra.serie} = ${serie}
                AND ${schema.compra.correlativo} = ${correlativo}
                AND ${schema.compra.es_formal} = true
                AND ${schema.compra.estado} <> 'ANULADO'`
          )
          .limit(1)

        if (compraMatch) {
          const ev = evaluarConciliacionSire({
            compraTotalInt: compraMatch.total,
            compraMoneda: compraMatch.id_moneda,
            sireTotalInt: montoTotalInt,
            sireMoneda: sireRow.moneda,
            toleranciaInt,
          })
          if (ev.coincide) {
            await repo.actualizarSireTx(tx, sireRow.id, { estado_reconciliacion: 'CONCILIADO' })
            await repo.actualizarCompraTx(tx, compraMatch.id, {
              sire_id: sireRow.id,
              estado_sunat: 'CONCILIADO_SIRE',
            })
            conciliados += 1
          } else {
            await repo.actualizarSireTx(tx, sireRow.id, { estado_reconciliacion: 'DISCREPANCIA' })
            discrepancias += 1
          }
        }
      }

      return { periodo, insertados, conciliados, discrepancias }
    })
  }

  async conciliarSireConCompra({ branchId, sireId, compraId, forzar = false }, user, ipOrigen) {
    const { factorPrecio } = await getFactores()
    const toleranciaInt = toPrecioInt(0.05, factorPrecio)

    const res = await db.transaction(async (tx) => {
      const sire = await repo.obtenerSireForUpdateTx(tx, sireId, branchId)
      if (!sire) throw createError(404, 'Registro SIRE no encontrado', 'SIRE_NOT_FOUND')
      if (sire.estado_reconciliacion === 'CONCILIADO') {
        throw createError(409, 'Este registro SIRE ya fue conciliado previamente (R69)', 'SIRE_YA_CONCILIADO')
      }

      const compra = await repo.obtenerCompraForUpdate(tx, compraId, branchId)
      if (!compra) throw createError(404, 'Compra no encontrada', 'COMPRA_NOT_FOUND')
      if (compra.estado === 'ANULADO') {
        throw createError(409, 'No se puede conciliar SIRE con una compra ANULADA (R69)', 'COMPRA_YA_ANULADA')
      }
      if (compra.sire_id && compra.sire_id !== sire.id) {
        throw createError(409, 'La compra ya está conciliada con otro registro SIRE (R69)', 'COMPRA_YA_CONCILIADA_SIRE')
      }

      const ev = evaluarConciliacionSire({
        compraTotalInt: compra.total,
        compraMoneda: compra.id_moneda,
        sireTotalInt: sire.monto_total,
        sireMoneda: sire.moneda,
        toleranciaInt,
      })

      if (!ev.coincide && !forzar) {
        await repo.actualizarSireTx(tx, sire.id, { estado_reconciliacion: 'DISCREPANCIA' })
        return { discrepancia: true, motivo: ev.motivo }
      }

      await repo.actualizarSireTx(tx, sire.id, { estado_reconciliacion: 'CONCILIADO' })
      await repo.actualizarCompraTx(tx, compra.id, { sire_id: sire.id, estado_sunat: 'CONCILIADO_SIRE' })

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        compra_id: compra.id,
        usuario_id: user.id,
        accion: 'CONCILIACION_SIRE',
        estado_anterior: compra.estado,
        estado_nuevo: compra.estado,
        datos_nuevos: { sire_id: sire.id, forzado: Boolean(forzar) },
        motivo: forzar ? 'Conciliación SIRE forzada por usuario' : 'Conciliación SIRE confirmada',
        ip_origen: ipOrigen || null,
      })

      return { sire_id: sire.id, compra_id: compra.id, estado_reconciliacion: 'CONCILIADO' }
    })

    if (res?.discrepancia) {
      throw createError(409, res.motivo, 'SIRE_DISCREPANCIA')
    }
    return res
  }

  async listarAuditoria(filtros) {
    return repo.listarAuditoria(filtros)
  }

  async listarCodigosDetraccion() {
    return repo.listarCodigosDetraccion()
  }

  async listarHomologacionProveedor(arg) {
    const proveedorId = typeof arg === 'object' && arg !== null ? arg.proveedorId : arg
    const empresaId = typeof arg === 'object' && arg !== null ? arg.empresaId : null
    return repo.listarHomologacionPorProveedor(proveedorId, empresaId)
  }

  async obtenerCatalogos({ branchId }) {
    const [{ factorPrecio }, cat] = await Promise.all([
      getFactores(),
      repo.listarCatalogosCompra(branchId),
    ])
    return {
      ...cat,
      movimientos_sin_compra: (cat.movimientos_sin_compra || []).map((m) => ({
        ...m,
        total: toPrecioVisual(m.total, factorPrecio),
      })),
    }
  }
}

const service = new ComprasService()

module.exports = service
module.exports.validarMonedaYTipoCambio = validarMonedaYTipoCambio
module.exports.calcularTotalesCompra = calcularTotalesCompra
module.exports.calcularDetraccion = calcularDetraccion
module.exports.prorratearFlete = prorratearFlete
module.exports.evaluarConciliacionSire = evaluarConciliacionSire
module.exports.validarBloqueoCicloVida = validarBloqueoCicloVida
