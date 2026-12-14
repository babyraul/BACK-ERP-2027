'use strict'

const bancosService = require('../services/bancos.service')

/**
 * Controlador HTTP para Gestión de Bancos y Cuentas Bancarias
 */
const bancosController = {
  async listar(request, reply) {
    try {
      const branchId = request.user?.branch_id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)
      const soloActivos = request.query?.activos === 'true' || request.query?.activos === '1'

      const data = await bancosService.listarBancos({ branchId, esSuperAdmin, soloActivos })
      return reply.code(200).send({ data })
    } catch (error) {
      request.log.error(error)
      return reply.code(error.statusCode || 500).send({ message: error.message })
    }
  },

  async obtenerPorId(request, reply) {
    try {
      const branchId = request.user?.branch_id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)
      const data = await bancosService.obtenerPorId(request.params.id, { branchId, esSuperAdmin })
      return reply.code(200).send({ data })
    } catch (error) {
      request.log.error(error)
      return reply.code(error.statusCode || 500).send({ message: error.message })
    }
  },

  async crear(request, reply) {
    try {
      const data = await bancosService.crearBanco(request.body, request.user)
      return reply.code(201).send({ message: 'Cuenta bancaria registrada exitosamente', data })
    } catch (error) {
      request.log.error(error)
      return reply.code(error.statusCode || 500).send({ message: error.message })
    }
  },

  async actualizar(request, reply) {
    try {
      const data = await bancosService.actualizarBanco(request.params.id, request.body, request.user)
      return reply.code(200).send({ message: 'Cuenta bancaria actualizada', data })
    } catch (error) {
      request.log.error(error)
      return reply.code(error.statusCode || 500).send({ message: error.message })
    }
  },

  async eliminar(request, reply) {
    try {
      const data = await bancosService.eliminarBanco(request.params.id, request.user)
      return reply.code(200).send({ message: 'Cuenta bancaria suspendida', data })
    } catch (error) {
      request.log.error(error)
      return reply.code(error.statusCode || 500).send({ message: error.message })
    }
  }
}

module.exports = bancosController
