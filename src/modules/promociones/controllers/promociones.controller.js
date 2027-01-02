'use strict'

const service = require('../services/promociones.service')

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

const promocionesController = {
  async listar(request, reply) {
    try {
      const ctx = getCtx(request)
      const q = request.query || {}
      const data = await service.listarPromociones({
        q: q.q,
        estado: q.estado,
        tipo_calculo: q.tipo_calculo,
        branch_id: q.branch_id,
        cliente_id: q.cliente_id,
        limit: q.limit ? Math.min(500, Math.max(1, Number(q.limit))) : 200,
        offset: q.offset ? Math.max(0, Number(q.offset)) : 0
      }, ctx)
      return reply.code(200).send({ success: true, data, total: data.length })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async buscarPresentaciones(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.buscarPresentaciones(request.query?.q || '', ctx)
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async crear(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.crearPromocion(request.body || {}, ctx)
      return reply.code(201).send({ success: true, data, message: 'Promoción creada correctamente.' })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async actualizar(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.actualizarPromocion(request.params.id, request.body || {}, ctx)
      return reply.code(200).send({ success: true, data, message: 'Promoción actualizada correctamente.' })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async cambiarEstado(request, reply) {
    try {
      const ctx = getCtx(request)
      const activo = Boolean(request.body?.activo)
      const data = await service.cambiarEstadoPromocion(request.params.id, activo, ctx)
      return reply.code(200).send({
        success: true,
        data,
        message: activo ? 'Promoción activada correctamente.' : 'Promoción desactivada correctamente.'
      })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async listarClientes(request, reply) {
    try {
      const ctx = getCtx(request)
      const q = request.query || {}
      const data = await service.listarClientesDescuento({
        q: q.q,
        solo_con_descuento: q.solo_con_descuento === 'true' || q.solo_con_descuento === true,
        limit: q.limit ? Math.min(500, Math.max(1, Number(q.limit))) : 300,
        offset: q.offset ? Math.max(0, Number(q.offset)) : 0
      }, ctx)
      return reply.code(200).send({ success: true, data, total: data.length })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async actualizarDescuentoCliente(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.actualizarDescuentoCliente(request.params.clienteId, request.body || {}, ctx)
      return reply.code(200).send({ success: true, data, message: 'Descuento del cliente actualizado.' })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async obtenerPolitica(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.obtenerPoliticaEmpresa(ctx)
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async actualizarPolitica(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.actualizarPoliticaEmpresa(request.body || {}, ctx)
      return reply.code(200).send({ success: true, data, message: 'Política de descuento libre actualizada.' })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async listarAuditoria(request, reply) {
    try {
      const ctx = getCtx(request)
      const q = request.query || {}
      const data = await service.listarAuditoriaDescuentos({
        desde: q.desde,
        hasta: q.hasta,
        origen: q.origen,
        q: q.q,
        limit: q.limit ? Math.min(500, Math.max(1, Number(q.limit))) : 200,
        offset: q.offset ? Math.max(0, Number(q.offset)) : 0
      }, ctx)
      return reply.code(200).send({ success: true, data, total: data.length })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  }
}

module.exports = promocionesController
