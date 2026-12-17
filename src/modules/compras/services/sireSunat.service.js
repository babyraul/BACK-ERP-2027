'use strict'

const SUNAT_AUTH_BASE = 'https://api-seguridad.sunat.gob.pe/v1/clientessol'
const SUNAT_SIRE_BASE = 'https://api-sire.sunat.gob.pe/v1/contribuyente/migeigv/libros'

const DEFAULT_POLL_INTERVAL_MS = 6000
const DEFAULT_POLL_MAX_ATTEMPTS = 80
const TERMINAL_CODES = new Set(['03', '06', '99'])

function createSunatError(statusCode, message, code = 'SIRE_SUNAT_ERROR') {
  const err = new Error(message)
  err.statusCode = statusCode
  err.code = code
  return err
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function looksLikeHtml(text) {
  const trimmed = String(text || '').trim().toLowerCase()
  return trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html') || trimmed.includes('<body')
}

async function parseJsonOrThrowSunat(response, contextLabel) {
  const rawText = await response.text()

  if (response.status === 429) {
    throw createSunatError(
      429,
      `SUNAT rate limit (429 Too Many Requests) en ${contextLabel}. Reintente en unos minutos.`,
      'SUNAT_RATE_LIMIT'
    )
  }

  if (looksLikeHtml(rawText)) {
    throw createSunatError(
      502,
      `SUNAT devolvió una página HTML (posible caída o mantenimiento) en ${contextLabel} (HTTP ${response.status}).`,
      'SUNAT_HTML_UNAVAILABLE'
    )
  }

  let data = null
  if (rawText) {
    try {
      data = JSON.parse(rawText)
    } catch {
      if (!response.ok) {
        throw createSunatError(
          response.status >= 500 ? 502 : response.status,
          `Respuesta no JSON de SUNAT en ${contextLabel} (HTTP ${response.status}): ${rawText.slice(0, 200)}`,
          'SUNAT_INVALID_RESPONSE'
        )
      }
      throw createSunatError(502, `Respuesta JSON inválida de SUNAT en ${contextLabel}`, 'SUNAT_INVALID_JSON')
    }
  }

  if (!response.ok) {
    const msg = data?.msg || data?.message || data?.error_description || data?.error || `HTTP ${response.status}`
    throw createSunatError(
      response.status >= 500 ? 502 : response.status,
      `Error SUNAT en ${contextLabel}: ${msg}`,
      'SUNAT_API_ERROR'
    )
  }

  return data || {}
}

/**
 * Paso 1: OAuth2 Token SUNAT SIRE
 */
async function obtenerTokenOAuth2({
  ruc,
  usuarioSol,
  claveSol,
  clientId,
  clientSecret,
  scope = 'https://api-sire.sunat.gob.pe',
  fetchImpl = fetch,
}) {
  const url = `${SUNAT_AUTH_BASE}/${encodeURIComponent(clientId)}/oauth2/token/`
  const body = new URLSearchParams({
    grant_type: 'password',
    scope,
    client_id: clientId,
    client_secret: clientSecret,
    username: `${ruc}${usuarioSol}`,
    password: claveSol,
  })

  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })

  const data = await parseJsonOrThrowSunat(response, 'OAuth2 Token')
  if (!data.access_token) {
    throw createSunatError(502, 'SUNAT no devolvió access_token en OAuth2', 'SUNAT_TOKEN_MISSING')
  }
  return data.access_token
}

/**
 * Paso 2: Solicitar Exportación de Propuesta RCE
 */
async function solicitarExportacionPropuesta({ accessToken, periodo, fetchImpl = fetch }) {
  const url = `${SUNAT_SIRE_BASE}/rce/propuesta/web/propuesta/${encodeURIComponent(periodo)}/exportacioncomprobantepropuesta?codTipoArchivo=0&codOrigenEnvio=2`

  const response = await fetchImpl(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  })

  const data = await parseJsonOrThrowSunat(response, 'Exportación Propuesta RCE')
  const numTicket = data.numTicket || data?.data?.numTicket
  if (!numTicket) {
    throw createSunatError(502, 'SUNAT no devolvió numTicket al solicitar exportación RCE', 'SUNAT_TICKET_MISSING')
  }
  return String(numTicket)
}

/**
 * Paso 3a: Consultar estado del ticket
 */
async function consultarEstadoTicket({ accessToken, periodo, numTicket, fetchImpl = fetch }) {
  const params = new URLSearchParams({
    perIni: String(periodo),
    perFin: String(periodo),
    numTicket: String(numTicket),
    page: '1',
    perPage: '20',
  })
  const url = `${SUNAT_SIRE_BASE}/rvierce/gestionprocesosmasivos/web/masivo/consultaestadotickets?${params.toString()}`

  const response = await fetchImpl(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  })

  const data = await parseJsonOrThrowSunat(response, 'Consulta Estado Ticket')
  const registros = Array.isArray(data.registros) ? data.registros : []
  return registros[0] || data
}

function isTicketTerminado(ticketInfo) {
  if (!ticketInfo) return false
  const cod = String(ticketInfo.codEstadoProceso || '').trim()
  const des = String(ticketInfo.desEstadoProceso || '').toUpperCase()
  const archivos = Array.isArray(ticketInfo.archivoReporte) ? ticketInfo.archivoReporte : []
  return TERMINAL_CODES.has(cod) || des.includes('TERMINADO') || archivos.length > 0
}

/**
 * Paso 3b: Polling del ticket en background cada 6s (máx 80 intentos)
 */
async function esperarTicketConPolling({
  accessToken,
  periodo,
  numTicket,
  onProgress,
  intervalMs = DEFAULT_POLL_INTERVAL_MS,
  maxAttempts = DEFAULT_POLL_MAX_ATTEMPTS,
  fetchImpl = fetch,
}) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const ticketInfo = await consultarEstadoTicket({ accessToken, periodo, numTicket, fetchImpl })

    if (typeof onProgress === 'function') {
      await onProgress({ attempt, maxAttempts, ticketInfo })
    }

    if (isTicketTerminado(ticketInfo)) {
      const archivos = Array.isArray(ticketInfo.archivoReporte) ? ticketInfo.archivoReporte : []
      const reportInfo = archivos[0] || {}
      const nomArchivoReporte = reportInfo.nomArchivoReporte || ''
      // Soporta typo oficial de SUNAT: codTipoAchivoReporte
      const codTipoArchivoReporte = reportInfo.codTipoAchivoReporte || reportInfo.codTipoArchivoReporte || ''
      const codProceso = ticketInfo.codProceso || reportInfo.codProceso || ''

      if (!nomArchivoReporte) {
        throw createSunatError(
          502,
          `Ticket ${numTicket} terminó (${ticketInfo.desEstadoProceso || ticketInfo.codEstadoProceso}) pero sin archivoReporte.`,
          'SUNAT_REPORT_EMPTY'
        )
      }

      return {
        ticketInfo,
        nomArchivoReporte,
        codTipoArchivoReporte,
        codProceso,
      }
    }

    if (attempt < maxAttempts) {
      await sleep(intervalMs)
    }
  }

  throw createSunatError(
    504,
    `Timeout esperando ticket SUNAT ${numTicket} después de ${maxAttempts} intentos.`,
    'SUNAT_TICKET_TIMEOUT'
  )
}

/**
 * Paso 4: Descargar ZIP del reporte RCE
 */
async function descargarArchivoReporteZip({
  accessToken,
  nomArchivoReporte,
  codTipoArchivoReporte,
  periodo,
  codProceso,
  numTicket,
  fetchImpl = fetch,
}) {
  const params = new URLSearchParams({
    nomArchivoReporte: String(nomArchivoReporte || ''),
    codTipoArchivoReporte: String(codTipoArchivoReporte || ''),
    perTributario: String(periodo || ''),
    codProceso: String(codProceso || ''),
    numTicket: String(numTicket || ''),
  })
  const url = `${SUNAT_SIRE_BASE}/rvierce/gestionprocesosmasivos/web/masivo/archivoreporte?${params.toString()}`

  const response = await fetchImpl(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  })

  if (response.status === 429) {
    throw createSunatError(429, 'SUNAT rate limit (429) al descargar archivo ZIP.', 'SUNAT_RATE_LIMIT')
  }

  if (!response.ok) {
    const errText = await response.text()
    if (looksLikeHtml(errText)) {
      throw createSunatError(502, 'SUNAT devolvió HTML al descargar el ZIP.', 'SUNAT_HTML_UNAVAILABLE')
    }
    throw createSunatError(
      response.status >= 500 ? 502 : response.status,
      `Error al descargar ZIP SUNAT (HTTP ${response.status}): ${errText.slice(0, 200)}`,
      'SUNAT_DOWNLOAD_ERROR'
    )
  }

  const arrayBuffer = await response.arrayBuffer()
  return Buffer.from(arrayBuffer)
}

module.exports = {
  obtenerTokenOAuth2,
  solicitarExportacionPropuesta,
  consultarEstadoTicket,
  esperarTicketConPolling,
  descargarArchivoReporteZip,
  isTicketTerminado,
}
