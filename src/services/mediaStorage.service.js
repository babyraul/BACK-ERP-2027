'use strict'

const fs = require('fs')
const path = require('path')

const STORAGE_BASE = process.env.MEDIA_STORAGE_DIR
  ? path.resolve(process.env.MEDIA_STORAGE_DIR)
  : path.resolve(__dirname, '../../storage/productos')
const MAX_IMAGE_BYTES = 5 * 1024 * 1024 // 5 MB

const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

function createBadRequestError(message) {
  const err = new Error(message)
  err.statusCode = 400
  return err
}

function sanitizeSegment(value, fallback = 'item') {
  const cleaned = String(value || '').replace(/[^a-zA-Z0-9_-]/g, '')
  return cleaned || fallback
}

function hasValidMagicBytes(buffer, mime) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false
  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
  }
  if (mime === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    )
  }
  if (mime === 'image/gif') {
    return buffer.subarray(0, 4).toString('ascii') === 'GIF8'
  }
  if (mime === 'image/webp') {
    return (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    )
  }
  return false
}

function parseImagePayload(imageBase64, mimeType) {
  if (!imageBase64 || typeof imageBase64 !== 'string') {
    throw createBadRequestError('Debe proporcionar la imagen en formato base64')
  }

  let resolvedMime = mimeType ? String(mimeType).toLowerCase().trim() : ''
  let rawBase64 = imageBase64.trim()

  const dataUrlMatch = rawBase64.match(/^data:([^;]+);base64,(.+)$/i)
  if (dataUrlMatch) {
    resolvedMime = dataUrlMatch[1].toLowerCase().trim()
    rawBase64 = dataUrlMatch[2].trim()
  }

  const ext = MIME_TO_EXT[resolvedMime]
  if (!ext) {
    throw createBadRequestError(
      'Formato de imagen no permitido. Use JPG, PNG, WEBP o GIF.'
    )
  }

  const buffer = Buffer.from(rawBase64, 'base64')
  if (!buffer || buffer.length === 0) {
    throw createBadRequestError('La imagen proporcionada está vacía o es inválida')
  }

  if (buffer.length > MAX_IMAGE_BYTES) {
    throw createBadRequestError('La imagen supera el tamaño máximo permitido de 5 MB')
  }

  if (!hasValidMagicBytes(buffer, resolvedMime)) {
    throw createBadRequestError('El contenido del archivo no corresponde a una imagen válida.')
  }

  return { buffer, mime: resolvedMime, ext }
}

function removeExistingLocalVariants(empresaDir, safePres) {
  if (!fs.existsSync(empresaDir)) return
  const entries = fs.readdirSync(empresaDir)
  const exactPrefix = `${safePres}.`
  const legacySuffix = `-${safePres}.`
  for (const entry of entries) {
    if (entry.startsWith(exactPrefix) || entry.includes(legacySuffix)) {
      const target = path.join(empresaDir, entry)
      try {
        fs.unlinkSync(target)
      } catch {
        // Ignorar errores puntuales al limpiar variantes previas
      }
    }
  }
}

/**
 * Guarda la imagen de una presentación con estrategia dual:
 * 1) Siempre guarda respaldo local en BACK/storage/productos/<empresaId>/<codigo>-<presentacionId>.<ext>
 * 2) Si ENDPOINT_IMAGENES está configurado, sube también al servicio externo y retorna su URL;
 *    si no está configurado o falla, hace fallback automático a la URL local.
 */
async function savePresentacionImage({
  empresaId,
  empresaRuc,
  codigoProducto,
  presentacionId,
  imageBase64,
  mimeType,
}) {
  const { buffer, mime, ext } = parseImagePayload(imageBase64, mimeType)

  const safeEmpresa = sanitizeSegment(empresaId, 'default')
  const safeCode = sanitizeSegment(codigoProducto, 'PROD')
  const safePres = sanitizeSegment(presentacionId, 'pres')
  const externalBaseName = `${safeCode}-${safePres}`

  const empresaDir = path.join(STORAGE_BASE, safeEmpresa)
  fs.mkdirSync(empresaDir, { recursive: true })
  removeExistingLocalVariants(empresaDir, safePres)

  const localFilename = `${safePres}.${ext}`
  const localFilePath = path.join(empresaDir, localFilename)
  fs.writeFileSync(localFilePath, buffer)

  const version = Date.now()
  const localUrl = `/api/media/productos/${safeEmpresa}/${localFilename}?v=${version}`

  const rawEndpoint = process.env.ENDPOINT_IMAGENES
  const endpoint = rawEndpoint ? rawEndpoint.trim().replace(/\/+$/, '') : ''

  if (!endpoint) {
    return {
      url: localUrl,
      local_backup_url: localUrl,
      storage: 'local',
    }
  }

  try {
    const empresaFolder = sanitizeSegment(empresaRuc || safeEmpresa, safeEmpresa)
    const formData = new FormData()
    formData.append('file', new Blob([buffer], { type: mime }), `${externalBaseName}.${ext}`)
    formData.append('filename', externalBaseName)
    formData.append('empresa', empresaFolder)

    const response = await fetch(`${endpoint}/api/upload`, {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(15000),
    })

    if (!response.ok) {
      const errorText = await response.text().catch(() => `HTTP ${response.status}`)
      throw new Error(errorText || `HTTP ${response.status}`)
    }

    return {
      url: `${endpoint}/media/${empresaFolder}/${externalBaseName}.webp?v=${version}`,
      local_backup_url: localUrl,
      storage: 'external+local',
    }
  } catch (err) {
    return {
      url: localUrl,
      local_backup_url: localUrl,
      storage: 'local',
      external_error: err.message,
    }
  }
}

/**
 * Elimina el respaldo local de la imagen de una presentación y, si ENDPOINT_IMAGENES
 * está configurado, intenta eliminarla también del servidor externo (best-effort).
 */
async function deletePresentacionImage({
  empresaId,
  empresaRuc,
  codigoProducto,
  presentacionId,
}) {
  const safeEmpresa = sanitizeSegment(empresaId, 'default')
  const safeCode = sanitizeSegment(codigoProducto, 'PROD')
  const safePres = sanitizeSegment(presentacionId, 'pres')
  const empresaDir = path.join(STORAGE_BASE, safeEmpresa)

  removeExistingLocalVariants(empresaDir, safePres)

  const rawEndpoint = process.env.ENDPOINT_IMAGENES
  const endpoint = rawEndpoint ? rawEndpoint.trim().replace(/\/+$/, '') : ''

  if (!endpoint) {
    return { local_deleted: true, external_deleted: false }
  }

  const rawDeletePath = process.env.ENDPOINT_IMAGENES_DELETE_PATH || '/api/delete'
  const deletePath = rawDeletePath.startsWith('/') ? rawDeletePath : `/${rawDeletePath}`
  const empresaFolder = sanitizeSegment(empresaRuc || safeEmpresa, safeEmpresa)
  const externalBaseName = `${safeCode}-${safePres}`

  try {
    const response = await fetch(`${endpoint}${deletePath}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: externalBaseName,
        empresa: empresaFolder,
      }),
      signal: AbortSignal.timeout(8000),
    })

    if (!response.ok) {
      const errorText = await response.text().catch(() => `HTTP ${response.status}`)
      return {
        local_deleted: true,
        external_deleted: false,
        external_error: errorText || `HTTP ${response.status}`,
      }
    }

    return { local_deleted: true, external_deleted: true }
  } catch (err) {
    return {
      local_deleted: true,
      external_deleted: false,
      external_error: err.message,
    }
  }
}

module.exports = {
  STORAGE_BASE,
  MAX_IMAGE_BYTES,
  savePresentacionImage,
  deletePresentacionImage,
}
