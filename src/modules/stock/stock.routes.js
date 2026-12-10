'use strict'

const stockController = require('./controllers/stock.controller')
const kardexTributarioController = require('./controllers/kardexTributario.controller')
const { createIdempotencyHook, registerIdempotencyOnSend } = require('../../core/idempotency.hook')

/**
 * Rutas para el Módulo de Control de Stock Actual y Kárdex Histórico
 * Prefijo: /api/stock
 * Arquitectura: Vertical Slice / Domain-Driven Design (Transporte HTTP puro)
 * Seguridad: Protegido por fastify.authorize (RBAC: stock.ver, stock.crear, stock.editar, kardexprod.ver)
 */
async function stockRoutes(fastify) {
  // Hook global de autorización RBAC + inyección de active_acceso (empresa_id, branch_id, rol_nivel)
  fastify.addHook('preHandler', fastify.authorize)
  registerIdempotencyOnSend(fastify)
  const idempotency = createIdempotencyHook({ required: false })

  // 1. GET /api/stock - Lista productos con sus presentaciones y saldo en stock_actual
  fastify.get(
    '/',
    {
      config: {
        permission: ['stock.ver', 'kardexprod.ver']
      }
    },
    stockController.getStock
  )

  // 2. GET /api/stock/kardex - Consulta Kárdex histórico por producto/presentación (Permiso especial stock.ver_kardex)
  fastify.get(
    '/kardex',
    {
      config: {
        permission: ['stock.ver_kardex', 'kardexprod.ver']
      }
    },
    stockController.getKardex
  )

  // 3. POST /api/stock/ajuste - Registra movimiento manual de stock (Entrada/Salida)
  fastify.post(
    '/ajuste',
    {
      preHandler: [idempotency],
      config: {
        permission: ['stock.crear', 'stock.editar', 'kardexprod.crear', 'kardexprod.editar']
      }
    },
    stockController.registrarAjuste
  )

  // 4. POST /api/stock/reiniciar-masivo - Reinicia a 0 stock_actual con compensación en kárdex
  fastify.post(
    '/reiniciar-masivo',
    {
      preHandler: [idempotency],
      config: {
        permission: ['stock.editar', 'kardexprod.editar']
      }
    },
    stockController.reiniciarMasivo
  )

  // 5. POST /api/stock/carga-masiva - Carga e inventario masivo en presentación principal
  fastify.post(
    '/carga-masiva',
    {
      preHandler: [idempotency],
      config: {
        permission: ['stock.crear', 'stock.editar', 'kardexprod.crear', 'kardexprod.editar']
      }
    },
    stockController.cargaMasiva
  )

  // ── Kárdex Tributario Valorizado — Formato 13.1 SUNAT (R97 - R112) ─────────
  fastify.get(
    '/tributario',
    { config: { permission: 'kardex.ver_valorizado' } },
    kardexTributarioController.listar
  )
  fastify.get(
    '/tributario/conciliacion',
    { config: { permission: ['kardex.conciliar', 'kardex.ver_valorizado'] } },
    kardexTributarioController.conciliacion
  )
  fastify.get(
    '/tributario/excepciones',
    { config: { permission: ['kardex.recalcular', 'kardex.ver_valorizado'] } },
    kardexTributarioController.listarExcepciones
  )
  fastify.post(
    '/tributario/excepciones/:outboxId/reprocesar',
    { config: { permission: 'kardex.recalcular' } },
    kardexTributarioController.reprocesarExcepcion
  )
  fastify.post(
    '/tributario/procesar-outbox',
    { config: { permission: 'kardex.recalcular' } },
    kardexTributarioController.procesarOutbox
  )
  fastify.get(
    '/tributario/periodos',
    { config: { permission: 'kardex.ver_valorizado' } },
    kardexTributarioController.listarPeriodos
  )
  fastify.post(
    '/tributario/periodos/metodo',
    { config: { permission: 'kardex.configurar_metodo' } },
    kardexTributarioController.configurarMetodo
  )
  fastify.post(
    '/tributario/periodos/cerrar',
    { config: { permission: 'kardex.cerrar_periodo' } },
    kardexTributarioController.cerrarPeriodo
  )
  fastify.get(
    '/tributario/exportar-ple',
    { config: { permission: 'kardex.exportar_sunat' } },
    kardexTributarioController.exportarPle131
  )
}

module.exports = stockRoutes
