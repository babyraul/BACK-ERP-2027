'use strict'

const permisosService = require('../services/permisos.service')

function handleErr(request, reply, error) {
  request.log.error(error)
  return reply.code(error.statusCode || 500).send({
    success: false,
    message: error.message || 'Error interno al gestionar permisos'
  })
}

const permisosController = {
  async listar(request, reply) {
    try {
      const data = await permisosService.listar(request.query || {})
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async obtenerPorId(request, reply) {
    try {
      const data = await permisosService.obtenerPorId(request.params.id)
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async crear(request, reply) {
    try {
      const data = await permisosService.crear(request.body || {})
      return reply.code(201).send({
        success: true,
        message: 'Permiso especial registrado exitosamente',
        data
      })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async actualizar(request, reply) {
    try {
      const data = await permisosService.actualizar(request.params.id, request.body || {})
      return reply.code(200).send({
        success: true,
        message: 'Permiso actualizado correctamente',
        data
      })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async eliminar(request, reply) {
    try {
      const data = await permisosService.eliminar(request.params.id)
      return reply.code(200).send({
        success: true,
        message: 'Permiso especial eliminado correctamente',
        data
      })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async sincronizarEspeciales(request, reply) {
    try {
      const data = await permisosService.sincronizarCatalogoEspeciales()
      return reply.code(200).send({
        success: true,
        message: `Catálogo sincronizado (${data.insertados} permisos nuevos añadidos)`,
        data
      })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  }
}

module.exports = permisosController
