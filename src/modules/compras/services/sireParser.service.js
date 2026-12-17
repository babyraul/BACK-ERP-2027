'use strict'

const AdmZip = require('adm-zip')

const DEFAULT_DETRACCION_RULES = [
  {
    id: 'TRANSPORTE',
    tipoAdquisicion: 'TRANSPORTE',
    montoMinimo: 400,
    tasa: 4,
    keywords: ['TRANSPORTE', 'FLETE', 'CARGA', 'LOGISTICA'],
  },
  {
    id: 'SERVICIOS',
    tipoAdquisicion: 'SERVICIOS',
    montoMinimo: 700,
    tasa: 10,
    keywords: ['SERVICIO', 'CONSULTORIA', 'MANTENIMIENTO', 'ASESORIA', 'SOPORTE'],
  },
]

function normalizeFechaSunat(fechaStr) {
  const raw = String(fechaStr || '').trim()
  if (!raw) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  const match = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  if (!match) return null
  const [, dd, mm, yyyy] = match
  return `${yyyy}-${mm}-${dd}`
}

/**
 * Descomprime ZIP en memoria y lee el primer archivo .txt.
 * Usa UTF-8 con fallback a Latin-1 si detecta caracteres de reemplazo (\uFFFD).
 */
function extraerTxtDesdeZip(zipBuffer) {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length === 0) {
    throw new Error('El archivo ZIP de SIRE está vacío o es inválido')
  }

  const zip = new AdmZip(zipBuffer)
  const entries = zip.getEntries()
  const txtEntry = entries.find((e) => !e.isDirectory && e.entryName.toLowerCase().endsWith('.txt'))
  if (!txtEntry) {
    throw new Error('No se encontró ningún archivo .txt dentro del ZIP de SIRE')
  }

  const rawBuf = txtEntry.getData()
  const utf8Text = rawBuf.toString('utf8')
  if (utf8Text.includes('\uFFFD')) {
    return rawBuf.toString('latin1')
  }
  return utf8Text
}

/**
 * Motor de detección de detracciones (SPOT):
 * - Prioridad 1: cols[30] (fecha constancia), cols[31] (nro constancia), o cols[37] en ['D', '1'].
 * - Prioridad 2: reglas configurables por monto y rubro sin hardcodear lógica fija en el core.
 */
function detectarDetraccion({ cols, montoTotal, proveedorNombre = '', reglas = DEFAULT_DETRACCION_RULES }) {
  const fechaConstancia = String(cols[30] || '').trim()
  const nroConstancia = String(cols[31] || '').trim()
  const indicadorSpot = String(cols[37] || '').trim().toUpperCase()

  if (fechaConstancia || nroConstancia || indicadorSpot === 'D' || indicadorSpot === '1') {
    const tasaDefault = 10
    const montoDet = Number(((montoTotal * tasaDefault) / 100).toFixed(4))
    return {
      aplica_detraccion: true,
      tasa_detraccion: tasaDefault,
      monto_detraccion: montoDet,
      tipo_adquisicion: 'SPOT_SUNAT',
    }
  }

  const textoEval = `${proveedorNombre} ${String(cols[29] || '')}`.toUpperCase()
  for (const regla of reglas || []) {
    const min = Number(regla.montoMinimo || 0)
    const tasa = Number(regla.tasa || 0)
    const kws = Array.isArray(regla.keywords) ? regla.keywords : []
    const matchKw = kws.length === 0 || kws.some((kw) => textoEval.includes(String(kw).toUpperCase()))

    if (matchKw && montoTotal > min && tasa > 0) {
      return {
        aplica_detraccion: true,
        tasa_detraccion: tasa,
        monto_detraccion: Number(((montoTotal * tasa) / 100).toFixed(4)),
        tipo_adquisicion: regla.tipoAdquisicion || regla.id || 'SERVICIOS',
      }
    }
  }

  return {
    aplica_detraccion: false,
    tasa_detraccion: 0,
    monto_detraccion: 0,
    tipo_adquisicion: 'MERCADERIA',
  }
}

/**
 * Parsea el contenido TXT delimitado por `|` de la Propuesta RCE SIRE.
 */
function parsearTxtPropuestaRce(txtContent, { periodo = null, reglasDetraccion = DEFAULT_DETRACCION_RULES } = {}) {
  const raw = String(txtContent || '').replace(/^\uFEFF/, '')
  if (!raw.trim()) return []

  const lines = raw.split(/\r?\n/)
  const registros = []

  for (const line of lines) {
    if (!line.trim()) continue
    const cols = line.split('|')
    if (cols.length < 20) continue

    const proveedorRuc = String(cols[12] || '').trim()
    if (!/^\d{11}$/.test(proveedorRuc)) continue

    const fechaEmision = normalizeFechaSunat(cols[4])
    if (!fechaEmision) continue

    const tipoComprobante = String(cols[6] || '').trim().padStart(2, '0')
    const serie = String(cols[7] || '').trim().toUpperCase()
    const correlativo = String(cols[9] || '').trim().replace(/^0+/, '') || '0'
    if (!serie) continue

    const proveedorNombre = String(cols[13] || 'PROVEEDOR SIRE').trim().toUpperCase().slice(0, 250)
    const montoNeto = parseFloat(cols[14]) || 0
    const montoIgv = parseFloat(cols[15]) || 0
    const montoTotal = parseFloat(cols[24]) || 0
    const moneda = String(cols[25] || '').trim().toUpperCase() || 'PEN'

    const periodoDerivado =
      periodo ||
      (String(cols[1] || '').trim().match(/^\d{6}$/) ? String(cols[1]).trim() : fechaEmision.slice(0, 7).replace('-', ''))

    const detraccion = detectarDetraccion({
      cols,
      montoTotal,
      proveedorNombre,
      reglas: reglasDetraccion,
    })

    registros.push({
      periodo: periodoDerivado,
      proveedor_ruc: proveedorRuc,
      proveedor_nombre: proveedorNombre,
      tipo_comprobante: tipoComprobante,
      serie,
      correlativo,
      fecha_emision: fechaEmision,
      fecha_vencimiento: normalizeFechaSunat(cols[5]),
      monto_neto: montoNeto,
      monto_igv: montoIgv,
      monto_total: montoTotal,
      moneda,
      aplica_detraccion: detraccion.aplica_detraccion,
      tasa_detraccion: detraccion.tasa_detraccion,
      monto_detraccion: detraccion.monto_detraccion,
      tipo_adquisicion: detraccion.tipo_adquisicion,
    })
  }

  return registros
}

module.exports = {
  DEFAULT_DETRACCION_RULES,
  normalizeFechaSunat,
  extraerTxtDesdeZip,
  detectarDetraccion,
  parsearTxtPropuestaRce,
}
