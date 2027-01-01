'use strict'

const productosProveedoresService = require('../services/productosProveedores.service')

/**
 * Controlador HTTP para el módulo Catálogo y Análisis Proveedor – Producto.
 * Extrae empresa_id exclusivamente del JWT firmado (R02).
 */
const productosProveedoresController = {
  async listar(request, reply) {
    try {
      const empresaId = request.user?.empresa_id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      const result = await productosProveedoresService.listar(request.query || {}, {
        empresaId,
        esSuperAdmin
      })

      return reply.code(200).send({
        success: true,
        data: result.items,
        kpis: result.kpis,
        total: result.items.length
      })
    } catch (error) {
      request.log.error(error)
      return reply.code(error.statusCode || 500).send({
        success: false,
        message: error.message || 'Error al consultar catálogo proveedor-producto'
      })
    }
  },

  async listarPorProveedor(request, reply) {
    try {
      const { proveedorId } = request.params
      const empresaId = request.user?.empresa_id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      const result = await productosProveedoresService.listar(
        { ...(request.query || {}), proveedor_id: proveedorId },
        { empresaId, esSuperAdmin }
      )

      return reply.code(200).send({
        success: true,
        data: result.items,
        kpis: result.kpis,
        total: result.items.length
      })
    } catch (error) {
      request.log.error(error)
      return reply.code(error.statusCode || 500).send({
        success: false,
        message: error.message || 'Error al consultar productos del proveedor'
      })
    }
  },

  async listarPorProducto(request, reply) {
    try {
      const { productoId } = request.params
      const empresaId = request.user?.empresa_id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      const result = await productosProveedoresService.listar(
        { ...(request.query || {}), producto_id: productoId },
        { empresaId, esSuperAdmin }
      )

      return reply.code(200).send({
        success: true,
        data: result.items,
        kpis: result.kpis,
        total: result.items.length
      })
    } catch (error) {
      request.log.error(error)
      return reply.code(error.statusCode || 500).send({
        success: false,
        message: error.message || 'Error al consultar proveedores del producto'
      })
    }
  },

  async obtenerDetalle(request, reply) {
    try {
      const { proveedor_id, producto_id } = request.query || {}
      const empresaId = request.user?.empresa_id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      const data = await productosProveedoresService.obtenerDetalle(
        { proveedorId: proveedor_id, productoId: producto_id },
        { empresaId, esSuperAdmin }
      )

      return reply.code(200).send({
        success: true,
        data
      })
    } catch (error) {
      request.log.error(error)
      return reply.code(error.statusCode || 500).send({
        success: false,
        message: error.message || 'Error al obtener detalle proveedor-producto'
      })
    }
  },

  async crear(request, reply) {
    try {
      const empresaId = request.user?.empresa_id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      const created = await productosProveedoresService.crear(request.body || {}, {
        empresaId,
        esSuperAdmin
      })

      return reply.code(201).send({
        success: true,
        message: 'Vínculo proveedor-producto creado exitosamente',
        data: created
      })
    } catch (error) {
      request.log.error(error)
      return reply.code(error.statusCode || 500).send({
        success: false,
        message: error.message || 'Error al crear vínculo proveedor-producto'
      })
    }
  },

  async actualizar(request, reply) {
    try {
      const { id } = request.params
      const empresaId = request.user?.empresa_id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      const updated = await productosProveedoresService.actualizar(id, request.body || {}, {
        empresaId,
        esSuperAdmin
      })

      return reply.code(200).send({
        success: true,
        message: 'Vínculo actualizado exitosamente',
        data: updated
      })
    } catch (error) {
      request.log.error(error)
      return reply.code(error.statusCode || 500).send({
        success: false,
        message: error.message || 'Error al actualizar vínculo proveedor-producto'
      })
    }
  },

  async eliminar(request, reply) {
    try {
      const { id } = request.params
      const empresaId = request.user?.empresa_id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      await productosProveedoresService.eliminar(id, { empresaId, esSuperAdmin })

      return reply.code(200).send({
        success: true,
        message: 'Vínculo proveedor-producto eliminado correctamente'
      })
    } catch (error) {
      request.log.error(error)
      return reply.code(error.statusCode || 500).send({
        success: false,
        message: error.message || 'Error al eliminar vínculo proveedor-producto'
      })
    }
  }
}

module.exports = productosProveedoresController
