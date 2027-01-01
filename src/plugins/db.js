'use strict'

/**
 * Plugin: Base de datos
 *
 * Reutiliza el pool único de PostgreSQL 18 e instancia Drizzle ORM
 * exportados por src/db/index.js (evita pools duplicados por proceso).
 * Decora fastify.sql y fastify.db.
 */

const fp = require('fastify-plugin')
const { db, queryClient, closeDb } = require('../db')

async function dbPlugin(fastify) {
  const connectionString = process.env.DATABASE_URL

  if (!connectionString) {
    fastify.log.warn('⚠️ DATABASE_URL no está definida en el archivo .env. Modo sin DB activo.')
    fastify.decorate('sql', null)
    fastify.decorate('db', db)
    return
  }

  // ── Verificar conexión al arrancar ────────────────────────────────────────
  try {
    await queryClient`SELECT 1`
    fastify.log.info('✅ Conectado a PostgreSQL 18')
  } catch (err) {
    fastify.log.warn({ err: err.message }, '⚠️ No se pudo conectar con PostgreSQL 18 al iniciar (verificar credenciales o servicio)')
  }

  // ── Decorar instancia Fastify con el singleton compartido ─────────────────
  fastify.decorate('sql', queryClient)
  fastify.decorate('db', db)

  // ── Cerrar pool al apagar el servidor (fuera de suites Vitest) ────────────
  fastify.addHook('onClose', async () => {
    if (process.env.VITEST) return
    await closeDb()
    fastify.log.info('🔌 Pool PostgreSQL cerrado')
  })
}

module.exports = fp(dbPlugin, { name: 'db' })
