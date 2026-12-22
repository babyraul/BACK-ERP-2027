'use strict'

const kardexTributarioController = require('./controllers/kardexTributario.controller')

/**
 * Rutas para el Módulo Independiente de Kárdex Tributario Valorizado — Formato 13.1 SUNAT (R97 - R112)
 * Prefijo: /api/kardex-tributario
 * Seguridad: Protegido por fastify.authorize (RBAC: kardex.*)
 */
async function kardexTributarioRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authorize)

  fastify.get(
    '/',
    { config: { permission: 'kardex.ver_valorizado' } },
    kardexTributarioController.listar
  )
  fastify.get(
    '/conciliacion',
    { config: { permission: ['kardex.conciliar', 'kardex.ver_valorizado'] } },
    kardexTributarioController.conciliacion
  )
  fastify.get(
    '/excepciones',
    { config: { permission: ['kardex.recalcular', 'kardex.ver_valorizado'] } },
    kardexTributarioController.listarExcepciones
  )
  fastify.post(
    '/excepciones/:outboxId/reprocesar',
    { config: { permission: 'kardex.recalcular' } },
    kardexTributarioController.reprocesarExcepcion
  )
  fastify.post(
    '/procesar-outbox',
    { config: { permission: 'kardex.recalcular' } },
    kardexTributarioController.procesarOutbox
  )
  fastify.get(
    '/periodos',
    { config: { permission: 'kardex.ver_valorizado' } },
    kardexTributarioController.listarPeriodos
  )
  fastify.post(
    '/periodos/metodo',
    { config: { permission: 'kardex.configurar_metodo' } },
    kardexTributarioController.configurarMetodo
  )
  fastify.post(
    '/periodos/cerrar',
    { config: { permission: 'kardex.cerrar_periodo' } },
    kardexTributarioController.cerrarPeriodo
  )
  fastify.get(
    '/exportar-ple',
    { config: { permission: 'kardex.exportar_sunat' } },
    kardexTributarioController.exportarPle131
  )
}

module.exports = kardexTributarioRoutes
