'use strict'

const service = require('../services/cotizaciones.service')

function getCtx(request) {
  return {
    userId: request.user?.id || null,
    branchId: request.user?.active_acceso?.branch_id || request.user?.branch_id || null,
    empresaId: request.user?.active_acceso?.empresa_id || request.user?.empresa_id || null,
    permisos: request.user?.permisos || [],
    esSuperAdmin: Boolean(request.user?.es_super_admin)
  }
}

function handleErr(request, reply, error) {
  request.log.error(error)
  return reply.code(error.statusCode || 500).send({
    success: false,
    message: error.message
  })
}

const cotizacionesController = {
  async listar(request, reply) {
    try {
      const ctx = getCtx(request)
      const q = request.query || {}
      const data = await service.listar({
        desde: q.desde,
        hasta: q.hasta,
        estado: q.estado,
        cliente_id: q.cliente_id,
        q: q.q,
        limit: q.limit ? Math.min(500, Math.max(1, Number(q.limit))) : 200,
        offset: q.offset ? Math.max(0, Number(q.offset)) : 0
      }, ctx)
      return reply.code(200).send({ success: true, data, total: data.length })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async obtenerPorId(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.obtenerPorId(request.params.id, ctx)
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async crear(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.crear(request.body || {}, ctx)
      return reply.code(201).send({ success: true, data, message: `Cotización ${data.numero} registrada correctamente.` })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async actualizar(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.actualizar(request.params.id, request.body || {}, ctx)
      return reply.code(200).send({ success: true, data, message: `Cotización ${data.numero} actualizada correctamente.` })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async cambiarEstado(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.cambiarEstado(request.params.id, request.body || {}, ctx)
      return reply.code(200).send({ success: true, data, message: `Estado actualizado a ${data.estado}.` })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async duplicar(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.duplicar(request.params.id, request.body || {}, ctx)
      return reply.code(201).send({ success: true, data, message: `Cotización duplicada como ${data.numero}.` })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async enviarCorreo(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.enviarPorCorreo(request.params.id, request.body || {}, ctx)
      return reply.code(200).send({ success: true, data, message: data.message || 'Correo enviado correctamente.' })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async enviarWhatsApp(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.enviarPorWhatsApp(request.params.id, request.body || {}, ctx)
      return reply.code(200).send({ success: true, data, message: 'Cotización enviada por WhatsApp.' })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  }
}

module.exports = cotizacionesController
