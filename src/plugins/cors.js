'use strict'

const fp   = require('fastify-plugin')
const cors = require('@fastify/cors')

async function corsPlugin(fastify) {
  const isDev = process.env.NODE_ENV !== 'production'
  const origins = (process.env.CORS_ORIGINS || 'http://localhost:5175')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)

  await fastify.register(cors, {
    origin: (origin, cb) => {
      if (!origin || origins.includes(origin)) {
        return cb(null, true)
      }
      if (isDev && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
        return cb(null, true)
      }
      return cb(new Error('Origen no permitido por CORS'), false)
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-api-key', 'Idempotency-Key'],
    exposedHeaders: ['X-Idempotent-Replayed'],
    credentials: true,
  })
}

module.exports = fp(corsPlugin, { name: 'cors' })
