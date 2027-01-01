'use strict'

const productosController = require('./controllers/productos.controller')
const { createIdempotencyHook, registerIdempotencyOnSend } = require('../../core/idempotency.hook')

/**
 * Rutas CRUD de Productos con Drizzle ORM
 * Prefijo: /api/productos
 * Arquitectura: Vertical Slice / Domain-Driven Design
 * Seguridad: Protegido por fastify.authorize (RBAC: productos.ver, productos.crear, productos.editar, productos.eliminar)
 */
async function productosRoutes(fastify) {
  // Verificación de autenticación y autorización RBAC automática (productos.ver, etc.)
  fastify.addHook('preHandler', fastify.authorize)
  registerIdempotencyOnSend(fastify)
  const idempotency = createIdempotencyHook({ required: false })

  // 1. GET /api/productos - Listar catálogo con presentaciones y stock
  fastify.get('/', productosController.listar)

  // 1.1 GET /api/productos/precios - Listar precios por presentación para consultador de precios
  fastify.get('/precios', { config: { permission: ['precios.ver', 'productos.ver'] } }, productosController.listarPrecios)

  // 1.2 Rutas de Carga Masiva de Productos (Permiso especial productos.carga_masiva)
  fastify.get(
    '/carga-masiva/catalogos',
    { config: { permission: 'productos.carga_masiva' } },
    productosController.obtenerCatalogosCargaMasiva
  )

  fastify.post(
    '/carga-masiva/validar',
    {
      config: { permission: 'productos.carga_masiva' },
      bodyLimit: 25 * 1024 * 1024,
      schema: {
        body: {
          type: 'object',
          required: ['rows'],
          properties: {
            almacen_id: { type: ['string', 'null'] },
            rows: { type: 'array', minItems: 1 }
          }
        }
      }
    },
    productosController.validarCargaMasiva
  )

  fastify.post(
    '/carga-masiva',
    {
      preHandler: [idempotency],
      config: { permission: 'productos.carga_masiva' },
      bodyLimit: 25 * 1024 * 1024,
      schema: {
        body: {
          type: 'object',
          required: ['rows'],
          properties: {
            almacen_id: { type: ['string', 'null'] },
            rows: { type: 'array', minItems: 1 }
          }
        }
      }
    },
    productosController.ejecutarCargaMasiva
  )

  // 2. GET /api/productos/:id - Detalle de producto y presentaciones
  fastify.get('/:id', productosController.obtenerPorId)

  // 3. GET /api/productos/:id/kardex - Consulta kárdex histórico de movimientos
  fastify.get('/:id/kardex', productosController.consultarKardex)

  // 4. POST /api/productos - Crear producto y presentaciones
  fastify.post('/', productosController.crear)

  // 5. PUT /api/productos/:id - Actualizar producto y sincronizar presentaciones
  fastify.put('/:id', productosController.actualizar)

  // 6. DELETE /api/productos/:id - Inactivación visual (Soft delete: activo = false)
  fastify.delete('/:id', productosController.eliminar)

  // 7. POST /api/productos/:id/presentaciones/:presentacionId/imagen - Subir imagen de presentación
  fastify.post(
    '/:id/presentaciones/:presentacionId/imagen',
    {
      config: { permission: 'productos.editar' },
      bodyLimit: 10 * 1024 * 1024,
      schema: {
        body: {
          type: 'object',
          required: ['imageBase64'],
          properties: {
            imageBase64: { type: 'string' },
            mimeType: { type: 'string' }
          }
        }
      }
    },
    productosController.subirImagenPresentacion
  )

  // 8. DELETE /api/productos/:id/presentaciones/:presentacionId/imagen - Eliminar imagen de presentación
  fastify.delete(
    '/:id/presentaciones/:presentacionId/imagen',
    { config: { permission: 'productos.editar' } },
    productosController.eliminarImagenPresentacion
  )
}

module.exports = productosRoutes
