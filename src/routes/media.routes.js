'use strict'

const fs = require('fs')
const path = require('path')
const { STORAGE_BASE } = require('../services/mediaStorage.service')

const EXT_TO_MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

const SAFE_EMPRESA_RE = /^[a-zA-Z0-9_-]+$/
const SAFE_FILENAME_RE = /^[a-zA-Z0-9_.-]+$/

/**
 * Rutas públicas para servir imágenes locales respaldadas en BACK/storage/productos
 * Prefijo: /api/media
 */
async function mediaRoutes(fastify) {
  fastify.get('/productos/:empresaId/by-presentacion/:presentacionId', async (request, reply) => {
    const { empresaId, presentacionId } = request.params

    if (!SAFE_EMPRESA_RE.test(empresaId) || !SAFE_EMPRESA_RE.test(presentacionId)) {
      return reply.code(400).send({ message: 'Parámetros de archivo inválidos' })
    }

    const empresaDir = path.resolve(STORAGE_BASE, empresaId)
    const expectedBase = path.resolve(STORAGE_BASE) + path.sep
    if (!empresaDir.startsWith(expectedBase) || !fs.existsSync(empresaDir)) {
      return reply.code(404).send({ message: 'Imagen no encontrada' })
    }

    const prefix = `${presentacionId}.`
    const entries = fs.readdirSync(empresaDir)
    const match = entries.find((name) => {
      if (!name.startsWith(prefix)) return false
      const ext = path.extname(name).toLowerCase()
      return Boolean(EXT_TO_MIME[ext])
    })

    if (!match) {
      return reply.code(404).send({ message: 'Imagen no encontrada' })
    }

    const filePath = path.resolve(empresaDir, match)
    const ext = path.extname(match).toLowerCase()
    const contentType = EXT_TO_MIME[ext] || 'application/octet-stream'

    reply
      .header('Content-Type', contentType)
      .header('Cache-Control', 'public, max-age=3600')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cross-Origin-Resource-Policy', 'cross-origin')

    return reply.send(fs.createReadStream(filePath))
  })

  fastify.get('/productos/:empresaId/:filename', async (request, reply) => {
    const { empresaId, filename } = request.params

    if (
      !SAFE_EMPRESA_RE.test(empresaId) ||
      !SAFE_FILENAME_RE.test(filename) ||
      filename.includes('..')
    ) {
      return reply.code(400).send({ message: 'Parámetros de archivo inválidos' })
    }

    const filePath = path.resolve(STORAGE_BASE, empresaId, filename)
    const expectedPrefix = path.resolve(STORAGE_BASE, empresaId) + path.sep
    if (!filePath.startsWith(expectedPrefix)) {
      return reply.code(400).send({ message: 'Ruta de archivo inválida' })
    }

    if (!fs.existsSync(filePath)) {
      return reply.code(404).send({ message: 'Imagen no encontrada' })
    }

    const ext = path.extname(filename).toLowerCase()
    const contentType = EXT_TO_MIME[ext] || 'application/octet-stream'

    reply
      .header('Content-Type', contentType)
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cross-Origin-Resource-Policy', 'cross-origin')

    return reply.send(fs.createReadStream(filePath))
  })
}

module.exports = mediaRoutes
