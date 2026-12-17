'use strict'

const crypto = require('crypto')

const MAX_PDF_BYTES = 10 * 1024 * 1024 // 10 MB
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash'
const GEMINI_TIMEOUT_MS = 45000
const DEFAULT_RETRY_DELAYS_MS = [2000] // Máximo 1 reintento solo para 503
const RETRYABLE_HTTP_STATUSES = new Set([503])
const PDF_CACHE_TTL_MS = 15 * 60 * 1000 // 15 min
const PDF_CACHE_MAX_ENTRIES = 100
const RATE_LIMIT_WINDOW_MS = 60 * 1000 // 1 min
const RATE_LIMIT_MAX_REQUESTS = 10

const pdfResultCache = new Map()
const inFlightRequests = new Map()
const branchRateLimits = new Map()

const PROMPT_SUNAT_PDF = `Eres un extractor experto de comprobantes de pago electrónicos y físicos de SUNAT Perú (Facturas, Boletas, Notas de Crédito, Notas de Débito).
Analiza el archivo PDF adjunto y devuelve EXCLUSIVAMENTE un objeto JSON válido con la siguiente estructura exacta (sin texto adicional ni markdown):
{
  "tipo_comprobante_id": "01",
  "serie": "F001",
  "correlativo": "123",
  "fecha_emision": "YYYY-MM-DD",
  "fecha_vencimiento": "YYYY-MM-DD",
  "id_moneda": "PEN",
  "total_declarado": 118.00,
  "proveedor_ruc": "20123456789",
  "proveedor_razon_social": "RAZON SOCIAL DEL EMISOR S.A.C.",
  "items": [
    {
      "descripcion_proveedor": "Descripción del producto o servicio",
      "codigo_sku_proveedor": "SKU o código si figura, sino vacío",
      "cantidad": 1,
      "precio_unitario": 118.00,
      "tipo_afectacion_igv_id": "10",
      "es_bonificacion": false
    }
  ]
}

Reglas estrictas de extracción:
1. "proveedor_ruc" y "proveedor_razon_social" corresponden al EMISOR / PROVEEDOR del comprobante (NO al cliente/adquirente). El RUC debe tener 11 dígitos sin espacios.
2. "tipo_comprobante_id": "01" = Factura, "03" = Boleta de Venta, "07" = Nota de Crédito, "08" = Nota de Débito, "00" = Otro.
3. "serie": en mayúsculas (ej. "F001", "B001", "E001"). "correlativo": número sin espacios.
4. "fecha_emision" y "fecha_vencimiento": en formato "YYYY-MM-DD". Si no figura fecha de vencimiento, usar la misma fecha de emisión o "".
5. "id_moneda": "PEN" para Soles (S/ o PEN), "USD" para Dólares ($ o USD).
6. "total_declarado": importe total final a pagar del comprobante como número decimal (o null si no es legible).
7. En "items":
   - "cantidad": número decimal positivo.
   - "tipo_afectacion_igv_id": "10" si el ítem está gravado con IGV (18%), "20" si es exonerado, "30" si es inafecto, "11" si es transferencia gratuita/bonificación.
   - "precio_unitario": MUY IMPORTANTE: debe ser el PRECIO UNITARIO FINAL CON IGV INCLUIDO si el ítem es gravado ("10").
     * NO multipliques por 1.18 si los precios de la tabla ya incluyen IGV.
     * Verifica siempre contra "total_declarado": si la suma de (cantidad * precio_de_tabla) ya coincide con "total_declarado", devuelve ese precio tal cual figura en el PDF; solo multiplica por 1.18 si la suma de (cantidad * valor_de_tabla) equivale al Subtotal / Op. Gravada sin IGV (es decir, suma * 1.18 ≈ total_declarado).
   - "es_bonificacion": true solo si el ítem es gratuito/bonificación; false en caso contrario.
   - Si el PDF no detalla ítems, devuelve "items": [].`

function createError(statusCode, message, code = 'PDF_GEMINI_ERROR') {
  const err = new Error(message)
  err.statusCode = statusCode
  err.code = code
  return err
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function leerDetalleErrorGemini(response) {
  try {
    const errBody = await response.json()
    return errBody?.error?.message || JSON.stringify(errBody)
  } catch {
    return response.text().catch(() => '')
  }
}

function mapearErrorGeminiSanitizado(status, detail) {
  console.error(`[pdfGeminiParser] Error Gemini HTTP ${status}: ${detail || 'Sin detalle'}`)
  if (status === 503) {
    return createError(
      503,
      'El servicio de lectura automática de PDF está temporalmente saturado. Intente nuevamente en unos segundos o importe el XML.',
      'GEMINI_OVERLOADED'
    )
  }
  if (status === 429) {
    return createError(
      429,
      'Se alcanzó el límite temporal de lecturas automáticas. Espere unos segundos e intente nuevamente.',
      'GEMINI_RATE_LIMIT'
    )
  }
  return createError(
    502,
    'No se pudo procesar el PDF en este momento. Intente nuevamente o importe el XML.',
    'GEMINI_HTTP_ERROR'
  )
}

function limpiarBase64Pdf(rawBase64) {
  const str = String(rawBase64 || '').trim()
  if (!str) return ''
  return str.replace(/^data:application\/pdf(?:;[^;,]+)*;base64,/i, '').replace(/\s+/g, '')
}

function extraerJsonDeTexto(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  return JSON.parse(cleaned)
}

function normalizarFechaIso(val) {
  const s = String(val || '').trim()
  if (!s) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const dmy = s.match(/^(\d{2})[/-](\d{2})[/-](\d{4})$/)
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`
  return ''
}

function normalizarNumero(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback
  const n = Number(String(val).replace(/,/g, '').trim())
  return Number.isFinite(n) ? n : fallback
}

function normalizarRespuestaGemini(raw) {
  const data = raw && typeof raw === 'object' ? raw : {}

  const tipoRaw = String(data.tipo_comprobante_id || '01').trim()
  const tipoNorm = /^\d+$/.test(tipoRaw) ? tipoRaw.padStart(2, '0') : tipoRaw.toUpperCase()

  const monedaRaw = String(data.id_moneda || 'PEN').trim().toUpperCase()
  const monedaNorm = monedaRaw === 'SOLES' || monedaRaw === 'S/' ? 'PEN' : monedaRaw === 'DOLARES' || monedaRaw === 'US$' ? 'USD' : monedaRaw

  const rucRaw = String(data.proveedor_ruc || '').replace(/\D/g, '')
  const totalNorm =
    data.total_declarado === null || data.total_declarado === undefined || data.total_declarado === ''
      ? null
      : normalizarNumero(data.total_declarado, null)

  const rawItems = Array.isArray(data.items) ? data.items : []
  const items = rawItems
    .map((it) => {
      if (!it || typeof it !== 'object') return null
      const esBonif = Boolean(it.es_bonificacion)
      const afectacionRaw = String(it.tipo_afectacion_igv_id || (esBonif ? '11' : '10')).trim()
      const cantidad = normalizarNumero(it.cantidad, 1)
      const precioUnitario = esBonif ? 0 : normalizarNumero(it.precio_unitario, 0)
      return {
        descripcion_proveedor: String(it.descripcion_proveedor || '').trim(),
        codigo_sku_proveedor: String(it.codigo_sku_proveedor || '').trim(),
        cantidad: cantidad > 0 ? cantidad : 1,
        precio_unitario: precioUnitario >= 0 ? precioUnitario : 0,
        tipo_afectacion_igv_id: afectacionRaw || '10',
        es_bonificacion: esBonif,
      }
    })
    .filter((it) => it && (it.descripcion_proveedor || it.codigo_sku_proveedor || it.precio_unitario > 0))

  // Corrección determinística ante doble IGV (ej. 7.77 -> 9.17) validando contra total_declarado
  if (totalNorm !== null && totalNorm > 0 && items.length > 0) {
    const tieneGravados = items.some((it) => !it.es_bonificacion && it.tipo_afectacion_igv_id === '10')
    const sumaActual = items.reduce(
      (acc, it) => acc + (it.es_bonificacion ? 0 : it.cantidad * it.precio_unitario),
      0
    )
    if (tieneGravados && sumaActual > 0) {
      const diffActual = Math.abs(sumaActual - totalNorm) / totalNorm
      const diffSinDobleIgv = Math.abs(sumaActual / 1.18 - totalNorm) / totalNorm
      if (diffActual > 0.1 && diffSinDobleIgv <= 0.02) {
        items.forEach((it) => {
          if (!it.es_bonificacion && it.tipo_afectacion_igv_id === '10') {
            it.precio_unitario = Number((it.precio_unitario / 1.18).toFixed(2))
          }
        })
      }
    }
  }

  return {
    tipo_comprobante_id: tipoNorm || '01',
    serie: String(data.serie || '').trim().toUpperCase(),
    correlativo: String(data.correlativo || '').trim().replace(/^0+(?=\d)/, ''),
    fecha_emision: normalizarFechaIso(data.fecha_emision),
    fecha_vencimiento: normalizarFechaIso(data.fecha_vencimiento),
    id_moneda: monedaNorm || 'PEN',
    total_declarado: totalNorm,
    proveedor_ruc: rucRaw.length === 11 ? rucRaw : '',
    proveedor_razon_social: String(data.proveedor_razon_social || '').trim().toUpperCase(),
    items,
  }
}

function limpiarCachePdf() {
  pdfResultCache.clear()
  inFlightRequests.clear()
  branchRateLimits.clear()
}

function obtenerDeCache(hash) {
  const entry = pdfResultCache.get(hash)
  if (!entry) return null
  if (Date.now() > entry.expiresAt) {
    pdfResultCache.delete(hash)
    return null
  }
  return structuredClone(entry.data)
}

function guardarEnCache(hash, data) {
  if (pdfResultCache.size >= PDF_CACHE_MAX_ENTRIES) {
    const oldestKey = pdfResultCache.keys().next().value
    if (oldestKey) pdfResultCache.delete(oldestKey)
  }
  pdfResultCache.set(hash, {
    data: structuredClone(data),
    expiresAt: Date.now() + PDF_CACHE_TTL_MS,
  })
}

function verificarRateLimitSucursal(branchId) {
  const key = String(branchId || 'default')
  const now = Date.now()
  const recent = (branchRateLimits.get(key) || []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS)
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    throw createError(
      429,
      'Demasiadas lecturas de PDF en poco tiempo. Espere un minuto e intente nuevamente.',
      'GEMINI_LOCAL_RATE_LIMIT'
    )
  }
  recent.push(now)
  branchRateLimits.set(key, recent)
}

/**
 * Envía un comprobante PDF en base64 a Google Gemini para extraer cabecera e ítems
 * con el mismo contrato que `parseSunatXmlUbl` en frontend.
 */
async function parsearComprobantePdf({
  pdfBase64,
  filename = 'comprobante.pdf',
  branchId = 'default',
  retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
} = {}) {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim()
  if (!apiKey) {
    throw createError(
      500,
      'GEMINI_API_KEY no está configurada en el servidor (.env)',
      'GEMINI_API_KEY_MISSING'
    )
  }

  const cleanBase64 = limpiarBase64Pdf(pdfBase64)
  if (!cleanBase64) {
    throw createError(400, 'El archivo PDF está vacío o no es válido', 'PDF_VACIO')
  }

  const buffer = Buffer.from(cleanBase64, 'base64')
  if (!buffer.length) {
    throw createError(400, 'No se pudo decodificar el contenido base64 del PDF', 'PDF_BASE64_INVALIDO')
  }
  if (buffer.length > MAX_PDF_BYTES) {
    throw createError(400, 'El PDF supera el tamaño máximo permitido de 10 MB', 'PDF_MUY_GRANDE')
  }

  const pdfHash = crypto.createHash('sha256').update(buffer).digest('hex')
  const cached = obtenerDeCache(pdfHash)
  if (cached) {
    return cached
  }

  if (inFlightRequests.has(pdfHash)) {
    const sharedResult = await inFlightRequests.get(pdfHash)
    return structuredClone(sharedResult)
  }

  verificarRateLimitSucursal(branchId)

  const ejecucion = (async () => {
    const model = String(process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`

    const delays = Array.isArray(retryDelaysMs) ? retryDelaysMs : DEFAULT_RETRY_DELAYS_MS
    const requestBody = JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            { text: `${PROMPT_SUNAT_PDF}\nNombre del archivo: ${String(filename || 'comprobante.pdf')}` },
            {
              inline_data: {
                mime_type: 'application/pdf',
                data: cleanBase64,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0,
        responseMimeType: 'application/json',
      },
    })

    let response
    for (let intento = 0; intento <= delays.length; intento += 1) {
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
          body: requestBody,
        })
      } catch (err) {
        if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
          console.error(`[pdfGeminiParser] Timeout tras ${GEMINI_TIMEOUT_MS}ms para ${filename}`)
          throw createError(
            504,
            'El análisis del PDF tardó más de lo esperado. Intente nuevamente.',
            'GEMINI_TIMEOUT'
          )
        }
        console.error(`[pdfGeminiParser] Error de red con Gemini: ${err.message}`)
        throw createError(
          502,
          'No se pudo procesar el PDF en este momento. Intente nuevamente o importe el XML.',
          'GEMINI_NETWORK_ERROR'
        )
      }

      if (response.ok) break

      const detail = await leerDetalleErrorGemini(response)
      const puedeReintentar = RETRYABLE_HTTP_STATUSES.has(response.status) && intento < delays.length
      if (puedeReintentar) {
        const waitMs = Number(delays[intento]) || 0
        console.warn(
          `[pdfGeminiParser] Gemini HTTP ${response.status} en intento ${intento + 1}/${delays.length + 1}. Reintentando en ${waitMs}ms... (${detail || 'sin detalle'})`
        )
        if (waitMs > 0) await sleep(waitMs)
        continue
      }

      throw mapearErrorGeminiSanitizado(response.status, detail)
    }

    const payload = await response.json()
    const rawText = payload?.candidates?.[0]?.content?.parts
      ?.map((p) => p?.text || '')
      .join('')
      .trim()

    if (!rawText) {
      throw createError(
        502,
        'Gemini no devolvió contenido estructurado para este PDF',
        'GEMINI_EMPTY_RESPONSE'
      )
    }

    let parsedJson
    try {
      parsedJson = extraerJsonDeTexto(rawText)
    } catch {
      throw createError(
        502,
        'La respuesta de Gemini no tuvo un formato JSON válido',
        'GEMINI_INVALID_JSON'
      )
    }

    const normalized = normalizarRespuestaGemini(parsedJson)
    guardarEnCache(pdfHash, normalized)
    return normalized
  })()

  inFlightRequests.set(pdfHash, ejecucion)
  try {
    return await ejecucion
  } finally {
    inFlightRequests.delete(pdfHash)
  }
}

module.exports = {
  parsearComprobantePdf,
  normalizarRespuestaGemini,
  limpiarBase64Pdf,
  limpiarCachePdf,
  MAX_PDF_BYTES,
}
