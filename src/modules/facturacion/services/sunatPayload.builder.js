'use strict'

const { normalizeVolumenInt } = require('../../../utils/factores')

function centimosASoles(val) {
  return Number((Number(val || 0) / 100).toFixed(2))
}

function normalizarCantidad(val, factorVolumen = 1000000) {
  const num = Number(val || 0)
  if (!Number.isFinite(num) || num === 0) return 0
  const norm = normalizeVolumenInt(num, factorVolumen)
  return Number((norm / factorVolumen).toFixed(3))
}

function asegurarHttps(url, apiUrl = 'https://sunatmfp.mifacturaperu.com') {
  if (!url || typeof url !== 'string') return null
  const trimmed = url.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('http://')) {
    return `https://${trimmed.slice('http://'.length)}`
  }
  if (trimmed.startsWith('https://')) {
    return trimmed
  }
  const base = String(apiUrl || 'https://sunatmfp.mifacturaperu.com').replace(/\/+$/, '')
  const rel = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  return `${base}${rel}`
}

function normalizarCdrUrl(cdrUrl, xmlUrl, apiUrl) {
  let target = cdrUrl ? String(cdrUrl).trim() : ''
  if (target && target.includes('/cdr/')) {
    target = target.replace('/cdr/', '/xml/')
  }
  if (!target && xmlUrl) {
    const cleanXml = String(xmlUrl).trim()
    const idx = cleanXml.lastIndexOf('/')
    if (idx !== -1) {
      const dir = cleanXml.slice(0, idx)
      const file = cleanXml.slice(idx + 1).replace(/\.xml$/i, '')
      target = `${dir}/R-${file}.zip`
    }
  }
  return asegurarHttps(target, apiUrl)
}

function analizarRechazoEnRespuestaOk(data = {}) {
  const estadoCdr = data.estadoCdr && typeof data.estadoCdr === 'object' ? data.estadoCdr : {}
  const observacionesArr = Array.isArray(estadoCdr.observaciones)
    ? estadoCdr.observaciones
    : Array.isArray(data.observaciones)
      ? data.observaciones
      : []

  const codigoRaw = String(estadoCdr.codigo ?? data.codRespuesta ?? data.codigo ?? '').trim()
  const estadoRaw = String(estadoCdr.estado ?? data.estado ?? '').trim().toUpperCase()
  const mensajeRaw = String(
    estadoCdr.mensaje ||
    data.mensaje ||
    data.error ||
    observacionesArr.join(' | ') ||
    ''
  ).trim()

  const textoCompleto = `${codigoRaw} ${mensajeRaw} ${observacionesArr.join(' ')}`

  // Recuperación automática código 1033 ("registrado previamente")
  if (codigoRaw === '1033' || /1033|registrado previamente/i.test(textoCompleto)) {
    return {
      estadoSunat: 'ACEPTADO',
      recuperado1033: true,
      codigo: '1033',
      mensaje: mensajeRaw || 'Comprobante registrado previamente en SUNAT (1033).'
    }
  }

  const codigo4DigitosMatch = textoCompleto.match(/\b([0-4]\d{3})\b/)
  const codigo4 = codigo4DigitosMatch ? codigo4DigitosMatch[1] : null

  const esRechazoExplicito = ['RECHAZADO', 'ERROR', 'EXCEPCION'].includes(estadoRaw)
  const tieneObsRechazo = observacionesArr.length > 0 && !['OBSERVADO', 'ACEPTADO'].includes(estadoRaw)
  const tieneCodigoRechazo = Boolean(
    (codigoRaw && /^[0-4]\d{3}$/.test(codigoRaw) && codigoRaw !== '1033') ||
    (codigo4 && codigo4 !== '1033' && codigo4 !== '0000')
  )

  if (esRechazoExplicito || tieneObsRechazo || tieneCodigoRechazo) {
    return {
      estadoSunat: 'RECHAZADO',
      recuperado1033: false,
      codigo: codigoRaw || codigo4 || 'RECHAZADO',
      mensaje: mensajeRaw || 'Comprobante rechazado por SUNAT/OSE.'
    }
  }

  if (estadoRaw === 'OBSERVADO') {
    return {
      estadoSunat: 'OBSERVADO',
      recuperado1033: false,
      codigo: codigoRaw || '0',
      mensaje: mensajeRaw || 'Comprobante aceptado con observaciones.'
    }
  }

  return {
    estadoSunat: 'ACEPTADO',
    recuperado1033: false,
    codigo: codigoRaw || '0',
    mensaje: mensajeRaw || 'Comprobante aceptado por SUNAT.'
  }
}

function resolverEmisorPayload({ empresa = {}, sucursal = {}, perfilDevops = {} } = {}) {
  if (perfilDevops && perfilDevops.activo) {
    return {
      ruc: perfilDevops.ruc,
      ubigeo: perfilDevops.ubigeo,
      direccion: perfilDevops.direccion,
      distrito: String(perfilDevops.distrito || '').toUpperCase(),
      codAnexo: perfilDevops.anexo || '0000'
    }
  }

  return {
    ruc: String(sucursal.ruc || empresa.ruc || '').trim(),
    ubigeo: String(sucursal.ubigeo || empresa.ubigeo || '').trim(),
    direccion: String(sucursal.direccion || empresa.direccion || '').trim(),
    distrito: String(empresa.distrito || 'LIMA').trim().toUpperCase(),
    codAnexo: String(sucursal.codigo_anexo || empresa.codigo_anexo || '0000').trim() || '0000'
  }
}

function resolverClientePayload(cliente = null, tipoDocObjetivo = '03') {
  if (!cliente) {
    return {
      tipoDoc: tipoDocObjetivo === '01' ? '6' : '1',
      numDoc: tipoDocObjetivo === '01' ? '00000000000' : '99999999',
      razonSocial: 'CLIENTES VARIOS',
      direccion: ''
    }
  }

  let tipoDoc = String(cliente.tipo_documento_id || '').trim()
  const numDoc = String(cliente.numero_documento || '').trim() || '99999999'
  if (!tipoDoc || tipoDoc === '0' || tipoDoc === '-') {
    tipoDoc = '1'
  }

  if (tipoDocObjetivo === '01') {
    tipoDoc = '6'
  } else if (tipoDocObjetivo === '03' && tipoDoc === '6' && numDoc.length !== 11) {
    tipoDoc = '1'
  }

  return {
    tipoDoc,
    numDoc,
    razonSocial: String(cliente.nombre_razon_social || 'CLIENTES VARIOS').trim(),
    direccion: String(cliente.direccion_1 || '').trim()
  }
}

function formatearFechaHoraLocal(fechaInput) {
  const d = fechaInput ? new Date(fechaInput) : new Date()
  if (Number.isNaN(d.getTime())) return formatearFechaHoraLocal(new Date())
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`
}

function formatearFechaCorta(fechaInput) {
  const d = fechaInput ? new Date(fechaInput) : new Date()
  if (Number.isNaN(d.getTime())) return formatearFechaCorta(new Date())
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

function calcularDiasDesdeEmision(fechaEmision, ahora = new Date()) {
  const em = new Date(fechaEmision)
  if (Number.isNaN(em.getTime())) return 999
  const emDay = new Date(em.getFullYear(), em.getMonth(), em.getDate())
  const nowDay = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate())
  return Math.floor((nowDay.getTime() - emDay.getTime()) / (1000 * 60 * 60 * 24))
}

function construirDetVentas(detalles = [], { factorVolumen = 1000000, esNota = false } = {}) {
  return detalles.map((det) => {
    const cantidad = normalizarCantidad(det.cantidad, factorVolumen) || 1
    const afectacion = String(det.tipo_afectacion_igv || '10')
    const afectNum = parseInt(afectacion, 10) || 10
    const esGravado18 = afectNum === 10
    const esIvap = afectNum === 17
    const esGratuito =
      (afectNum >= 11 && afectNum <= 16) ||
      afectNum === 21 ||
      (afectNum >= 31 && afectNum <= 37)

    const porcentajeIgv = esGravado18 ? 18 : esIvap ? 4 : 0
    const igvItem = esGratuito ? 0 : centimosASoles(det.igv)
    const precioUnit = centimosASoles(det.precio_unitario)
    const valorVenta = esGratuito
      ? Number((cantidad * precioUnit).toFixed(2))
      : centimosASoles(det.subtotal)
    const totalItem = esGratuito ? 0 : centimosASoles(det.total)
    const valorUnit = esGratuito
      ? 0
      : esGravado18
        ? Number((precioUnit / 1.18).toFixed(4))
        : esIvap
          ? Number((precioUnit / 1.04).toFixed(4))
          : precioUnit
    const descuentoItem = esGratuito ? 0 : centimosASoles(det.descuento)

    const item = {
      codigoProd: String(det.codigo_producto || 'SERV0001').trim(),
      codigoProdSunat: '',
      unidadMedida: String(det.unidad_medida_id || 'NIU').trim(),
      descripcion: String(det.descripcion || det.producto_nombre || 'PRODUCTO').trim().slice(0, 250),
      cantidad,
      valorUnitario: valorUnit,
      montoPrecioUnitario: esGratuito ? 0 : precioUnit,
      montoValorVenta: valorVenta,
      montoBaseIgv: valorVenta,
      porcentajeIgv,
      igv: igvItem,
      totalImpuestos: igvItem,
      tipoAfeIgv: afectacion
    }

    if (esGratuito) {
      item.montoValorGratuito = precioUnit
    }

    if (!esNota) {
      item.montoTotal = totalItem
    }

    if (!esGratuito && descuentoItem > 0) {
      item.descuentos = [{
        codTipo: '00',
        monto: descuentoItem,
        montoBase: Number((valorVenta + descuentoItem).toFixed(2)),
        factor: Number((descuentoItem / Math.max(0.01, valorVenta + descuentoItem)).toFixed(4))
      }]
    }

    return item
  })
}

function construirPayloadComprobante({
  venta,
  detalles = [],
  empresa = {},
  sucursal = {},
  cliente = null,
  bancoDetraccion = null,
  perfilDevops = {},
  factorVolumen = 1000000
}) {
  const tipoDoc = String(venta.tipo_comprobante_id || '03')
  const emisor = resolverEmisorPayload({ empresa, sucursal, perfilDevops })
  const clientePayload = resolverClientePayload(cliente, tipoDoc)

  const gravadas = centimosASoles(venta.gravadas)
  const exoneradas = centimosASoles(venta.exoneradas)
  const inafectas = centimosASoles(venta.inafectas)
  const gratuitas = centimosASoles(venta.gratuitas)
  const igv = centimosASoles(venta.igv)
  const total = centimosASoles(venta.total_venta)
  const descuento = centimosASoles(venta.descuento)
  const valorVenta = Number((gravadas + exoneradas + inafectas).toFixed(2))

  const detInfo = venta.detraccion_info && typeof venta.detraccion_info === 'object'
    ? venta.detraccion_info
    : null
  const tieneDetraccion = Boolean(detInfo && (detInfo.codigo_detraccion || detInfo.monto_detraccion))

  const ventaPayload = {
    tipoOperacion: tieneDetraccion ? '1001' : '0101',
    tipoDoc,
    serie: String(venta.serie || '').trim(),
    correlativo: String(Number(venta.correlativo || 0)),
    fechaEmision: formatearFechaHoraLocal(venta.fecha_emision),
    moneda: String(venta.moneda || 'PEN').toUpperCase(),
    totalOpGravadas: gravadas,
    mtoIgv: igv,
    totalImpuestos: igv,
    valorVenta,
    subTotal: total,
    montoImporteVenta: total,
    montoTotal: total
  }

  if (exoneradas > 0) ventaPayload.totalOpExoneradas = exoneradas
  if (inafectas > 0) ventaPayload.totalInafectas = inafectas
  if (gratuitas > 0) ventaPayload.totalOpGratuitas = gratuitas

  const esCredito = String(venta.tipo_pago_id || '1') === '2'
  const montoDetraccionSoles = tieneDetraccion ? centimosASoles(detInfo.monto_detraccion) : 0
  const montoCredito = esCredito ? Number(Math.max(0, total - montoDetraccionSoles).toFixed(2)) : total

  ventaPayload.formaPago = {
    tipo: esCredito ? 'credito' : 'contado',
    montoTotal: montoCredito
  }

  if (esCredito && venta.fecha_vencimiento) {
    ventaPayload.formaPago.cuotas = [{
      monto: montoCredito,
      fechaPago: formatearFechaCorta(venta.fecha_vencimiento)
    }]
  }

  const payload = {
    empresa: emisor,
    cliente: clientePayload,
    venta: ventaPayload,
    detVentas: construirDetVentas(detalles, { factorVolumen, esNota: false })
  }

  if (descuento > 0) {
    ventaPayload.totalDescuentos = descuento
    const sumaDescuentosItems = Number(
      detalles.reduce((acc, d) => acc + centimosASoles(d.descuento), 0).toFixed(2)
    )
    const descuentoGlobal = Number(Math.max(0, descuento - sumaDescuentosItems).toFixed(2))
    if (descuentoGlobal > 0.01) {
      const montoBaseDesc = Number((valorVenta + descuentoGlobal).toFixed(2))
      payload.descuentos = [{
        codTipo: '00',
        factor: Number((descuentoGlobal / Math.max(0.01, montoBaseDesc)).toFixed(4)),
        monto: descuentoGlobal,
        montoDescuento: descuentoGlobal,
        montoBase: montoBaseDesc,
        igv,
        totalImpuestos: igv,
        tipoAfeIgv: '10',
        porcentajeIgv: 18
      }]
    }
  }

  if (tieneDetraccion) {
    ventaPayload.detraccion = {
      monto: montoDetraccionSoles,
      porcentaje: Number(detInfo.porcentaje_detraccion || 0),
      ctaBanco: String(detInfo.cuenta_bancaria || bancoDetraccion?.numero_cuenta || '').trim(),
      codMedioPago: String(detInfo.cod_medio_pago || '001'),
      codBienDetraccion: String(detInfo.codigo_detraccion || '').trim()
    }
    payload.leyendas = [{
      codigo: '2006',
      valor: 'Operación sujeta a detracción'
    }]
  }

  return payload
}

function construirPayloadNota({
  nota,
  detalles = [],
  ventaReferencia = null,
  empresa = {},
  sucursal = {},
  cliente = null,
  perfilDevops = {},
  factorVolumen = 1000000
}) {
  if (!ventaReferencia) {
    const err = new Error('La Nota de Crédito/Débito requiere un comprobante de referencia.')
    err.code = 'NOTA_SIN_REFERENCIA'
    err.statusCode = 400
    throw err
  }

  const tipoDocAfectado = String(ventaReferencia.tipo_comprobante_id || '01')
  const emisor = resolverEmisorPayload({ empresa, sucursal, perfilDevops })
  const clientePayload = resolverClientePayload(cliente, tipoDocAfectado)

  const gravadas = centimosASoles(nota.gravadas)
  const exoneradas = centimosASoles(nota.exoneradas)
  const inafectas = centimosASoles(nota.inafectas)
  const igv = centimosASoles(nota.igv)
  const total = centimosASoles(nota.total)

  const notaPayload = {
    tipoDoc: String(nota.tipo_comprobante_id || '07'),
    serie: String(nota.serie || '').trim(),
    correlativo: String(Number(nota.correlativo || 0)),
    fechaEmision: formatearFechaCorta(nota.fecha_emision),
    tipoDocAfectado,
    numDocAfectado: `${String(ventaReferencia.serie || '').trim()}-${String(ventaReferencia.correlativo || 0).padStart(8, '0')}`,
    codMotivo: String(nota.tipo_nota_credito_id || '01').padStart(2, '0'),
    descMotivo: String(nota.sustento || 'Anulación de la operación').trim().slice(0, 250),
    moneda: String(nota.moneda || 'PEN').toUpperCase(),
    mtoIgv: Number(igv.toFixed(2)),
    totalImpuestos: Number(igv.toFixed(2)),
    montoImporteVenta: Number(total.toFixed(2)),
    montoTotal: Number(total.toFixed(2)),
    totalOpGravadas: Number(gravadas.toFixed(2))
  }

  if (exoneradas > 0) notaPayload.totalOpExoneradas = Number(exoneradas.toFixed(2))
  if (inafectas > 0) notaPayload.totalInafectas = Number(inafectas.toFixed(2))

  return {
    empresa: emisor,
    cliente: clientePayload,
    nota: notaPayload,
    detVentas: construirDetVentas(detalles, { factorVolumen, esNota: true })
  }
}

function construirPayloadBaja({
  venta,
  empresa = {},
  sucursal = {},
  cliente = null,
  motivo = '',
  correlativoDiario = 1,
  perfilDevops = {}
}) {
  const emisor = resolverEmisorPayload({ empresa, sucursal, perfilDevops })
  const tipoDoc = String(venta.tipo_comprobante_id || '')
  const serie = String(venta.serie || '').trim()
  const esBoleta = tipoDoc === '03' || serie.toUpperCase().startsWith('B')
  const fechaHoy = formatearFechaCorta(new Date())
  const fechaEmision = formatearFechaCorta(venta.fecha_emision)

  if (esBoleta) {
    const clientePayload = resolverClientePayload(cliente, '03')
    return {
      esResumenDiario: true,
      endpointKey: 'resumen',
      payload: {
        empresa: emisor,
        resumen: {
          correlativo: String(correlativoDiario),
          fechaGeneracion: fechaHoy,
          fechaResumen: fechaEmision
        },
        detalles: [{
          tipoDocumento: '03',
          numeroSerie: `${serie}-${String(Number(venta.correlativo || 0))}`,
          tipoDocCliente: clientePayload.tipoDoc,
          numDocCliente: clientePayload.numDoc,
          totalGravadas: centimosASoles(venta.gravadas),
          totalIgv: centimosASoles(venta.igv),
          totalImpVenta: centimosASoles(venta.total_venta),
          estado: '3'
        }]
      }
    }
  }

  return {
    esResumenDiario: false,
    endpointKey: 'baja',
    payload: {
      empresa: emisor,
      docBaja: {
        correlativo: String(correlativoDiario),
        fechaGeneracion: fechaHoy,
        fechaComunicacion: fechaEmision,
        tipoDoc: 'RA'
      },
      detDocBaja: [{
        serie,
        correlativo: String(Number(venta.correlativo || 0)),
        descMotivoBaja: String(motivo || 'Error de emisión').trim().slice(0, 250),
        tipoDoc: tipoDoc || '01'
      }]
    }
  }
}

module.exports = {
  centimosASoles,
  normalizarCantidad,
  asegurarHttps,
  normalizarCdrUrl,
  analizarRechazoEnRespuestaOk,
  resolverEmisorPayload,
  resolverClientePayload,
  calcularDiasDesdeEmision,
  construirPayloadComprobante,
  construirPayloadNota,
  construirPayloadBaja
}
