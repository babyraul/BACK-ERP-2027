'use strict'

const whatsappService = require('../services/whatsapp.service')

function getCtx(request) {
  return {
    usuarioId: request.user?.id || null,
    empresaId: request.user?.active_acceso?.empresa_id || request.user?.empresa_id || null,
    branchId: request.user?.active_acceso?.branch_id || request.user?.branch_id || null,
    esSuperAdmin: Boolean(request.user?.es_super_admin)
  }
}

function handleErr(request, reply, error) {
  request.log.error(error)
  return reply.code(error.statusCode || 500).send({
    success: false,
    code: error.code || undefined,
    message: error.message
  })
}

/**
 * Controlador HTTP para Comunicaciones WhatsApp Evolution API (R149 - R156)
 */
const whatsappController = {
  // GET /api/notificaciones/envios
  async listarEnvios(request, reply) {
    try {
      const ctx = getCtx(request)
      const { estado, fecha_desde, fecha_hasta, search, entidad_id, limit, offset } = request.query || {}
      const data = await whatsappService.listarEnvios({
        ...ctx,
        estadoEnvio: estado,
        fechaDesde: fecha_desde,
        fechaHasta: fecha_hasta,
        search,
        entidadId: entidad_id,
        limit: limit ? Math.min(200, Math.max(1, Number(limit))) : 100,
        offset: offset ? Math.max(0, Number(offset)) : 0
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  // GET /api/notificaciones/envios/resumen
  async resumenEnvios(request, reply) {
    try {
      const ctx = getCtx(request)
      const { fecha_desde, fecha_hasta } = request.query || {}
      const data = await whatsappService.resumenEnvios({
        ...ctx,
        fechaDesde: fecha_desde,
        fechaHasta: fecha_hasta
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  // POST /api/notificaciones/envios/:id/reintentar
  async reintentarEnvio(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await whatsappService.reintentarEnvio(request.params.id, ctx)
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  // POST /api/notificaciones/envios/:id/cancelar
  async cancelarEnvio(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await whatsappService.cancelarEnvio(request.params.id, ctx)
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  // POST /api/notificaciones/envios/procesar-cola
  async procesarCola(request, reply) {
    try {
      const ctx = getCtx(request)
      const limite = request.body?.limite || 15
      const data = await whatsappService.procesarCola({ ...ctx, limite })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  // POST /api/notificaciones/envios/:id/sincronizar-estado
  async sincronizarEstado(request, reply) {
    try {
      const data = await whatsappService.sincronizarEstadoEnvio(request.params.id)
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  // POST /api/notificaciones/envios/sincronizar-pendientes
  async sincronizarPendientes(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await whatsappService.sincronizarPendientes(ctx)
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  // POST /api/notificaciones/whatsapp/enviar-texto
  async enviarTexto(request, reply) {
    try {
      const ctx = getCtx(request)
      const { numero, texto, config_id } = request.body || {}
      if (!numero || !texto) {
        return reply.code(400).send({ success: false, message: 'numero y texto son obligatorios.' })
      }
      const data = await whatsappService.enviarTextoDirecto({
        numero,
        texto,
        configId: config_id || null,
        ...ctx
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  // CRUD /api/notificaciones/configuracion-whatsapp
  async listarConfiguraciones(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await whatsappService.listarConfiguraciones(ctx)
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async crearConfiguracion(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await whatsappService.crearConfiguracion(request.body || {}, ctx)
      return reply.code(201).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async actualizarConfiguracion(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await whatsappService.actualizarConfiguracion(request.params.id, request.body || {}, ctx)
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async eliminarConfiguracion(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await whatsappService.eliminarConfiguracion(request.params.id, ctx)
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  // POST /api/notificaciones/webhook/evolution (Público, autenticado por apikey en tiempo constante, R156)
  async webhookEvolution(request, reply) {
    try {
      const apikey =
        request.headers['apikey'] ||
        request.headers['x-api-key'] ||
        request.query?.apikey ||
        request.body?.apikey ||
        ''
      const data = await whatsappService.procesarWebhookEvolution({ apikey, payload: request.body || {} })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  }
}

module.exports = whatsappController
