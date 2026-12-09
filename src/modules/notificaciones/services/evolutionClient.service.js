'use strict'

const crypto = require('crypto')

/**
 * Jerarquía Monotónica de Estados de Envío WhatsApp (R153)
 * Nunca se permite degradar un estado superior a uno inferior.
 */
const ESTADO_ENVIO_PRECEDENCIA = {
  PENDIENTE: 0,
  PROCESANDO: 1,
  FALLIDO: 1,
  ENVIADO: 2,
  ENTREGADO: 3,
  LEIDO: 4
}

/**
 * R152: Normalización estricta de teléfonos (Perú 9 dígitos -> 51XXXXXXXXX, rango final 10-15 dígitos).
 */
function normalizarTelefono(raw) {
  const digits = String(raw || '').replace(/\D/g, '')
  const normalized = digits.length === 9 ? `51${digits}` : digits
  if (normalized.length < 10 || normalized.length > 15) {
    const err = new Error(`Teléfono inválido: "${raw}". Debe tener entre 10 y 15 dígitos tras normalizar (R152).`)
    err.statusCode = 400
    err.code = 'TELEFONO_INVALIDO'
    throw err
  }
  return normalized
}

/**
 * R152: Limpia URL base de Evolution API eliminando espacios, barras finales y sufijos pegados por error.
 */
function limpiarUrlBase(rawUrl) {
  let url = String(rawUrl || '').trim()
  if (!url) return ''
  url = url.replace(/\/(message\/sendText|message\/sendMedia|chat\/findStatusMessage)(\/.*)?$/i, '')
  url = url.replace(/\/+$/, '')
  return url
}

/**
 * R156: Enmascara API Key para respuestas GET (nunca exponer apikey en claro).
 */
function enmascararApiKey(key) {
  const s = String(key || '')
  if (!s) return ''
  if (s.length <= 8) return '****'
  return `${s.slice(0, 4)}...${s.slice(-4)}`
}

/**
 * R156: Comparación en tiempo constante para autenticación de webhooks.
 */
function safeCompareSecret(a, b) {
  if (!a || !b) return false
  const bufA = Buffer.from(String(a))
  const bufB = Buffer.from(String(b))
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

/**
 * R153: Extrae message ID tolerando estructuras de Evolution API v1 y v2.
 */
function extraerMessageId(res) {
  if (!res || typeof res !== 'object') return null
  return res.key?.id || res.id || res.data?.key?.id || res.data?.id || null
}

/**
 * R153: Mapea estados de Evolution API (v1/v2) a estado interno monotónico.
 */
function mapearEstadoEvolution(rawStatus) {
  if (rawStatus === undefined || rawStatus === null) return null
  const val = String(rawStatus).trim().toUpperCase()
  if (['PENDING', 'SERVER_ACK', 'SENT', '2'].includes(val)) return 'ENVIADO'
  if (['DELIVERY_ACK', 'DELIVERED', '3'].includes(val)) return 'ENTREGADO'
  if (['READ', 'PLAYED', '4', '5'].includes(val)) return 'LEIDO'
  return null
}

/**
 * R153: Verifica si se puede avanzar de estadoActual -> estadoNuevo sin degradar ticks.
 */
function puedeAvanzarEstado(estadoActual, estadoNuevo) {
  if (!estadoNuevo || !(estadoNuevo in ESTADO_ENVIO_PRECEDENCIA)) return false
  if (!estadoActual || estadoActual === 'CANCELADO') return false
  const curRank = ESTADO_ENVIO_PRECEDENCIA[estadoActual] ?? 0
  const nextRank = ESTADO_ENVIO_PRECEDENCIA[estadoNuevo]
  return nextRank > curRank
}

/**
 * R149: Renderizado de plantillas dinámicas {{variable}}.
 */
function renderPlantilla(contenido, variables = {}) {
  return String(contenido || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    const val = variables[key]
    return val !== undefined && val !== null ? String(val) : ''
  })
}

/**
 * R151: Determina si un error es transitorio (reintentable con backoff) o definitivo.
 */
function esErrorTransitorio(err) {
  const code = String(err?.code || '').toUpperCase()
  const status = Number(err?.httpStatus || err?.statusCode || 0)
  if (['TELEFONO_INVALIDO', 'COMPROBANTE_ANULADO', 'EVOLUTION_SIN_CREDENCIALES'].includes(code)) return false
  if (status >= 400 && status < 500 && status !== 429 && status !== 408) return false
  if (status === 429 || status === 408 || status >= 500) return true
  if (code === 'TIMEOUT' || err?.name === 'TimeoutError' || err?.name === 'AbortError') return true
  const msg = String(err?.message || '').toLowerCase()
  return msg.includes('timeout') || msg.includes('fetch failed') || msg.includes('econnrefused') || msg.includes('econnreset')
}

async function callEvolution({ url, apikey, path, body, timeoutMs = 20000 }) {
  const baseUrl = limpiarUrlBase(url)
  const endpoint = `${baseUrl}${path}`

  let response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: String(apikey)
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs)
    })
  } catch (err) {
    const wrapped = new Error(`Error de conexión con Evolution API: ${err.message}`)
    wrapped.code = err.name === 'TimeoutError' || err.name === 'AbortError' ? 'TIMEOUT' : 'CONNECTION_ERROR'
    throw wrapped
  }

  const text = await response.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = { raw: text }
  }

  if (!response.ok) {
    const err = new Error(data?.message || data?.error || `Evolution API HTTP ${response.status}`)
    err.httpStatus = response.status
    err.code = response.status === 429 ? 'HTTP_429' : `HTTP_${response.status}`
    throw err
  }

  return data
}

const evolutionClient = {
  ESTADO_ENVIO_PRECEDENCIA,
  normalizarTelefono,
  limpiarUrlBase,
  enmascararApiKey,
  safeCompareSecret,
  extraerMessageId,
  mapearEstadoEvolution,
  puedeAvanzarEstado,
  renderPlantilla,
  esErrorTransitorio,

  async sendText({ url, apikey, instancia, number, text }) {
    const data = await callEvolution({
      url,
      apikey,
      path: `/message/sendText/${encodeURIComponent(instancia)}`,
      body: { number, text }
    })
    return { data, messageId: extraerMessageId(data) }
  },

  async sendMedia({ url, apikey, instancia, number, mediaBase64, mimetype = 'application/pdf', caption = '', fileName = 'documento.pdf', delay = 1200 }) {
    const cleanBase64 = String(mediaBase64 || '').replace(/^data:[^;]+;base64,/i, '').trim()
    const data = await callEvolution({
      url,
      apikey,
      path: `/message/sendMedia/${encodeURIComponent(instancia)}`,
      body: {
        number,
        mediatype: 'document',
        mimetype,
        caption,
        media: cleanBase64,
        fileName,
        delay
      }
    })
    return { data, messageId: extraerMessageId(data) }
  },

  async findStatusMessage({ url, apikey, instancia, messageId }) {
    return callEvolution({
      url,
      apikey,
      path: `/chat/findStatusMessage/${encodeURIComponent(instancia)}`,
      body: { where: { id: messageId } }
    })
  }
}

module.exports = evolutionClient
