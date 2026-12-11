'use strict'

const notificacionesController = require('./controllers/notificaciones.controller')
const whatsappController = require('./controllers/whatsapp.controller')

/**
 * Rutas Unificadas de Notificaciones In-App + Comunicaciones WhatsApp Evolution API (R142 - R156)
 * Prefijo: /api/notificaciones
 */
async function notificacionesRoutes(fastify) {
  // 1. Webhook público de Evolution API (autenticado por apikey con timingSafeEqual, R156)
  fastify.post('/webhook/evolution', whatsappController.webhookEvolution)

  // 2. Rutas autenticadas con JWT
  fastify.register(async function authenticatedRoutes(scoped) {
    scoped.addHook('preHandler', scoped.authenticate)

    // ── Bandeja In-App (R142 - R148) ─────────────────────────────────────────
    scoped.get('/', notificacionesController.listar)
    scoped.get('/resumen', notificacionesController.resumen)
    scoped.post('/marcar-todas-leidas', notificacionesController.marcarTodasLeidas)
    scoped.post('/:id/marcar-leida', notificacionesController.marcarLeida)
    scoped.post(
      '/evaluar-inventario',
      { preHandler: [scoped.authorize], config: { permission: ['stock.ver', 'movalmacen.ver'] } },
      notificacionesController.evaluarInventario
    )

    // ── Monitor y Cola de Envíos WhatsApp (R150 - R155) ──────────────────────
    scoped.get('/envios', whatsappController.listarEnvios)
    scoped.get('/envios/resumen', whatsappController.resumenEnvios)
    scoped.post('/envios/procesar-cola', whatsappController.procesarCola)
    scoped.post('/envios/sincronizar-pendientes', whatsappController.sincronizarPendientes)
    scoped.post('/envios/:id/reintentar', whatsappController.reintentarEnvio)
    scoped.post('/envios/:id/cancelar', whatsappController.cancelarEnvio)
    scoped.post('/envios/:id/sincronizar-estado', whatsappController.sincronizarEstado)

    // ── Envío directo de texto ───────────────────────────────────────────────
    scoped.post('/whatsapp/enviar-texto', whatsappController.enviarTexto)

    // ── Configuración Evolution API y Plantillas (R149, R156) ────────────────
    scoped.get('/configuracion-whatsapp', whatsappController.listarConfiguraciones)
    scoped.post(
      '/configuracion-whatsapp',
      { preHandler: [scoped.authorize], config: { permission: ['comunicaciones.configurar', 'comunicaciones.crear', 'empresas.editar', 'configuracion.editar'] } },
      whatsappController.crearConfiguracion
    )
    scoped.put(
      '/configuracion-whatsapp/:id',
      { preHandler: [scoped.authorize], config: { permission: ['comunicaciones.configurar', 'comunicaciones.editar', 'empresas.editar', 'configuracion.editar'] } },
      whatsappController.actualizarConfiguracion
    )
    scoped.patch(
      '/configuracion-whatsapp/:id',
      { preHandler: [scoped.authorize], config: { permission: ['comunicaciones.configurar', 'comunicaciones.editar', 'empresas.editar', 'configuracion.editar'] } },
      whatsappController.actualizarConfiguracion
    )
    scoped.delete(
      '/configuracion-whatsapp/:id',
      { preHandler: [scoped.authorize], config: { permission: ['comunicaciones.configurar', 'comunicaciones.eliminar', 'empresas.editar', 'configuracion.editar'] } },
      whatsappController.eliminarConfiguracion
    )
  })
}

module.exports = notificacionesRoutes
