'use strict'

const crypto = require('crypto')

/**
 * Middleware de Idempotencia (R30, R113)
 * - Sin tablas genéricas adicionales: usa caché en memoria con TTL para respuestas recientes
 *   y propaga `request.idempotencyKey` para restricción única parcial en PostgreSQL
 *   (`ventas`, `movimiento_almacen`, `stock`).
 * - Si se envía cabecera `Idempotency-Key`:
 *   - Misma llave en ejecución -> HTTP 425 Too Early
 *   - Misma llave + distinto SHA-256 del body -> HTTP 409 Conflict
 *   - Misma llave + mismo hash completada -> Replay con `X-Idempotent-Replayed: true`
 */
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000 // 24h
const store = new Map()

function computeRequestHash(body) {
  const normalized = JSON.stringify(body === undefined ? null : body)
  return crypto.createHash('sha256').update(normalized).digest('hex')
}

function cleanupExpired(now) {
  if (store.size < 2000) return
  for (const [k, entry] of store.entries()) {
    if (entry.expiresAt <= now) store.delete(k)
  }
}

function createIdempotencyHook({ required = false, ttlMs = DEFAULT_TTL_MS } = {}) {
  return async function idempotencyPreHandler(request, reply) {
    const rawKey = request.headers['idempotency-key']
    const key = typeof rawKey === 'string' ? rawKey.trim() : ''

    if (!key) {
      if (required) {
        return reply.code(400).send({
          success: false,
          message: 'La cabecera HTTP Idempotency-Key es obligatoria para esta operación crítica (R113).'
        })
      }
      request.idempotencyKey = null
      return
    }

    if (key.length > 128) {
      return reply.code(400).send({
        success: false,
        message: 'Idempotency-Key no puede superar los 128 caracteres.'
      })
    }

    const now = Date.now()
    cleanupExpired(now)

    const tenantScope = request.user?.empresa_id || request.user?.branch_id || 'global'
    const routeKey = `${request.method}:${request.routeOptions?.url || request.url}`
    const cacheKey = `${tenantScope}|${routeKey}|${key}`
    const requestHash = computeRequestHash(request.body)

    const existing = store.get(cacheKey)
    if (existing && existing.expiresAt > now) {
      if (existing.requestHash !== requestHash) {
        return reply.code(409).send({
          success: false,
          message: 'Conflicto de idempotencia: Idempotency-Key reutilizada con un payload distinto (R113).'
        })
      }
      if (existing.status === 'EN_PROCESO') {
        return reply.code(425).send({
          success: false,
          message: 'Operación en curso con la misma Idempotency-Key. Espere unos segundos (R113).'
        })
      }
      if (existing.status === 'COMPLETADO') {
        reply.header('X-Idempotent-Replayed', 'true')
        return reply.code(existing.statusCode).send(existing.payload)
      }
    }

    store.set(cacheKey, {
      status: 'EN_PROCESO',
      requestHash,
      expiresAt: now + ttlMs
    })

    request.idempotencyKey = key
    request._idempotencyCacheKey = cacheKey
    request._idempotencyHash = requestHash
    request._idempotencyTtlMs = ttlMs
  }
}

function registerIdempotencyOnSend(fastify) {
  fastify.addHook('onSend', async (request, reply, payload) => {
    const cacheKey = request._idempotencyCacheKey
    if (!cacheKey) return payload

    const statusCode = reply.statusCode
    if (statusCode >= 200 && statusCode < 300) {
      let parsed = payload
      if (typeof payload === 'string') {
        try { parsed = JSON.parse(payload) } catch { parsed = payload }
      }
      store.set(cacheKey, {
        status: 'COMPLETADO',
        requestHash: request._idempotencyHash,
        statusCode,
        payload: parsed,
        expiresAt: Date.now() + (request._idempotencyTtlMs || DEFAULT_TTL_MS)
      })
    } else {
      store.delete(cacheKey)
    }
    return payload
  })
}

function clearIdempotencyStore() {
  store.clear()
}

module.exports = {
  createIdempotencyHook,
  registerIdempotencyOnSend,
  computeRequestHash,
  clearIdempotencyStore
}
