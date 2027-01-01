'use strict'

const productosService = require('../services/productos.service')
const cargaMasivaProductosService = require('../services/cargaMasivaProductos.service')

/**
 * Controlador HTTP para el Módulo de Productos
 */
const productosController = {
  // GET /api/productos
  async listar(request, reply) {
    try {
      const { q, categoria_id, activo, page, limit, offset } = request.query
      const empresaId = request.user?.empresa_id || request.user?.branch_id
      const branchId = request.user?.branch_id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      const safeLimit = limit !== undefined ? Math.min(Math.max(1, Number(limit) || 50), 5000) : 200
      const safeOffset =
        page !== undefined && offset === undefined
          ? (Math.max(1, Number(page) || 1) - 1) * safeLimit
          : Math.max(0, Number(offset) || 0)

      const [data, total] = await Promise.all([
        productosService.listarProductos({
          q,
          categoriaId: categoria_id,
          activo,
          empresaId,
          branchId,
          esSuperAdmin,
          limit: safeLimit,
          offset: safeOffset
        }),
        productosService.contarProductos({
          q,
          categoriaId: categoria_id,
          activo,
          empresaId,
          esSuperAdmin
        })
      ])

      return reply.code(200).send({
        data,
        total,
        page: Math.floor(safeOffset / safeLimit) + 1,
        limit: safeLimit,
        offset: safeOffset,
        totalPages: Math.max(1, Math.ceil(total / safeLimit))
      })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({
        success: false,
        message: 'Error al listar productos: ' + error.message
      })
    }
  },

  // GET /api/productos/precios
  async listarPrecios(request, reply) {
    try {
      const { q, categoria_id, activo, limit, offset } = request.query
      const empresaId = request.user?.empresa_id || request.user?.branch_id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      const safeLimit = limit !== undefined ? Math.min(Math.max(1, Number(limit) || 500), 2000) : 500
      const safeOffset = offset !== undefined ? Math.max(0, Number(offset) || 0) : 0

      const data = await productosService.listarPreciosPresentaciones({
        q,
        categoriaId: categoria_id,
        activo,
        empresaId,
        esSuperAdmin,
        limit: safeLimit,
        offset: safeOffset
      })

      return reply.code(200).send({ data, total: data.length })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({
        success: false,
        message: 'Error al listar precios: ' + error.message
      })
    }
  },

  // GET /api/productos/:id
  async obtenerPorId(request, reply) {
    try {
      const { id } = request.params
      const branchId = request.user?.branch_id

      const data = await productosService.obtenerPorId(id, { branchId })
      return reply.code(200).send({ data })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({
        success: false,
        message: error.message
      })
    }
  },

  // GET /api/productos/:id/kardex
  async consultarKardex(request, reply) {
    try {
      const { id } = request.params
      const branchId = request.user?.branch_id

      const data = await productosService.consultarKardex(id, { branchId })
      return reply.code(200).send({ data })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({
        success: false,
        message: 'Error al consultar kárdex del producto: ' + error.message
      })
    }
  },

  // POST /api/productos
  async crear(request, reply) {
    try {
      const payload = request.body || {}
      const empresaId =
        payload.empresa_id || request.user?.empresa_id || payload.branch_id || request.user?.branch_id

      const data = await productosService.crearProducto(payload, { empresaId })
      return reply.code(201).send({ message: 'Producto creado exitosamente', data })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({
        message: 'Error al crear el producto',
        error: error.message
      })
    }
  },

  // PUT /api/productos/:id
  async actualizar(request, reply) {
    try {
      const { id } = request.params
      const payload = request.body || {}
      const empresaId = request.user?.empresa_id
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      const data = await productosService.actualizarProducto(id, payload, { empresaId, esSuperAdmin })
      return reply.code(200).send({ message: 'Producto actualizado exitosamente', data })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({
        message: 'Error al actualizar el producto',
        error: error.message
      })
    }
  },

  // DELETE /api/productos/:id (Inactivación visual / Soft delete)
  async eliminar(request, reply) {
    try {
      const { id } = request.params
      const producto = await productosService.eliminarProducto(id)
      return reply.code(200).send({ message: 'Producto dado de baja exitosamente', data: producto })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({
        message: 'Error al eliminar el producto',
        error: error.message
      })
    }
  },

  // GET /api/productos/carga-masiva/catalogos
  async obtenerCatalogosCargaMasiva(request, reply) {
    try {
      const empresaId = request.user?.empresa_id || request.user?.branch_id || null
      const branchId = request.user?.branch_id || null
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      const data = await cargaMasivaProductosService.obtenerCatalogos({
        empresaId,
        branchId,
        esSuperAdmin
      })

      return reply.code(200).send({ success: true, data })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({
        success: false,
        message: error.message
      })
    }
  },

  // POST /api/productos/carga-masiva/validar
  async validarCargaMasiva(request, reply) {
    try {
      const { rows = [], almacen_id = null } = request.body || {}
      const empresaId = request.user?.empresa_id || request.user?.branch_id || null
      const branchId = request.user?.branch_id || null
      const esSuperAdmin = Boolean(request.user?.es_super_admin)
      const permisos = request.user?.permisos || []

      const data = await cargaMasivaProductosService.validarLote({
        rows,
        almacenId: almacen_id,
        empresaId,
        branchId,
        esSuperAdmin,
        permisos
      })

      return reply.code(200).send({
        success: true,
        data: {
          resumen: data.resumen,
          almacen_resuelto: data.almacen_resuelto,
          rechazados: data.rechazados,
          detalle: data.detalle
        }
      })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({
        success: false,
        message: error.message
      })
    }
  },

  // POST /api/productos/carga-masiva
  async ejecutarCargaMasiva(request, reply) {
    try {
      const { rows = [], almacen_id = null } = request.body || {}
      const empresaId = request.user?.empresa_id || request.user?.branch_id || null
      const branchId = request.user?.branch_id || null
      const usuarioId = request.user?.id || null
      const esSuperAdmin = Boolean(request.user?.es_super_admin)
      const permisos = request.user?.permisos || []

      const data = await cargaMasivaProductosService.ejecutarCargaMasiva({
        rows,
        almacenId: almacen_id,
        branchId,
        usuarioId,
        empresaId,
        esSuperAdmin,
        permisos,
        ipOrigen: request.ip || null
      })

      return reply.code(201).send({
        success: true,
        message: `Carga masiva completada: ${data.resumen.creados} producto(s) creado(s) y ${data.resumen.rechazados} rechazado(s).`,
        data
      })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({
        success: false,
        message: error.message
      })
    }
  },

  // POST /api/productos/:id/presentaciones/:presentacionId/imagen
  async subirImagenPresentacion(request, reply) {
    try {
      const { id, presentacionId } = request.params
      const { imageBase64, mimeType } = request.body || {}
      const empresaId = request.user?.empresa_id || request.user?.branch_id || null
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      const data = await productosService.subirImagenPresentacion(
        id,
        presentacionId,
        { imageBase64, mimeType },
        { empresaId, esSuperAdmin }
      )

      return reply.code(200).send({
        success: true,
        message: 'Imagen de presentación actualizada correctamente.',
        data
      })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({
        success: false,
        message: error.message
      })
    }
  },

  // DELETE /api/productos/:id/presentaciones/:presentacionId/imagen
  async eliminarImagenPresentacion(request, reply) {
    try {
      const { id, presentacionId } = request.params
      const empresaId = request.user?.empresa_id || request.user?.branch_id || null
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      const data = await productosService.eliminarImagenPresentacion(
        id,
        presentacionId,
        { empresaId, esSuperAdmin }
      )

      return reply.code(200).send({
        success: true,
        message: 'Imagen de presentación eliminada correctamente.',
        data
      })
    } catch (error) {
      request.log.error(error)
      const statusCode = error.statusCode || 500
      return reply.code(statusCode).send({
        success: false,
        message: error.message
      })
    }
  }
}

module.exports = productosController
