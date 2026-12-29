'use strict'

const productosProveedoresController = require('./controllers/productosProveedores.controller')

/**
 * Rutas para Catálogo y Análisis Proveedor – Producto
 * Prefijo: /api/productos-proveedores
 * Seguridad RBAC: fastify.authorize infiere automáticamente:
 *   GET -> productos_proveedores.ver
 *   POST -> productos_proveedores.crear
 *   PUT -> productos_proveedores.editar
 *   DELETE -> productos_proveedores.eliminar
 */
async function productosProveedoresRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authorize)

  fastify.get('/', productosProveedoresController.listar)
  fastify.get('/detalle', productosProveedoresController.obtenerDetalle)
  fastify.get('/por-proveedor/:proveedorId', productosProveedoresController.listarPorProveedor)
  fastify.get('/por-producto/:productoId', productosProveedoresController.listarPorProducto)
  fastify.post('/', productosProveedoresController.crear)
  fastify.put('/:id', productosProveedoresController.actualizar)
  fastify.delete('/:id', productosProveedoresController.eliminar)
}

module.exports = productosProveedoresRoutes
