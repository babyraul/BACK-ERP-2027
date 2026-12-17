'use strict'

const controller = require('./controllers/sire.controller')

/**
 * Rutas de Compras SIRE RCE (Sincronización SUNAT, Importación TXT, Descarga PDF/XML)
 * Prefijo: /api/compras-sire
 * Seguridad: fastify.authorize (RBAC dinámico)
 */
async function sireRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authorize)

  const PERM_VER = ['listcompras.ver', 'compras.ver']
  const PERM_SIRE = ['listcompras.sire_sync', 'compras.sire_sync']

  fastify.get('/', { config: { permission: PERM_VER } }, controller.listar)
  fastify.post('/sunat-descargar', { config: { permission: PERM_SIRE } }, controller.sunatDescargar)
  fastify.get('/sync-jobs/:jobId', { config: { permission: PERM_VER } }, controller.obtenerSyncJob)
  fastify.post('/importar', { config: { permission: PERM_SIRE } }, controller.importar)
  fastify.post('/descargar-archivos', { config: { permission: PERM_SIRE } }, controller.descargarArchivos)
  fastify.get('/:id/archivo', { config: { permission: PERM_VER } }, controller.obtenerArchivo)
}

module.exports = sireRoutes
