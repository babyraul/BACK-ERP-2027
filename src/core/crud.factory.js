'use strict'

const GenericService = require('./generic.service')
const requirePermission = require('./permissions.hook')

/**
 * Resuelve el ámbito de aislamiento multi-tenant (RLS) para un usuario.
 * - SuperAdmin obtiene acceso global ({}).
 * - Usuarios tenant deben poseer empresa_id / branch_id si la tabla tiene dichas columnas (fail-closed).
 */
function resolveTenantScope(fastify, table, user) {
  if (user?.es_super_admin) {
    return {}
  }

  const scope = {}
  if (table.empresa_id) {
    if (!user?.empresa_id) {
      throw fastify.httpErrors.forbidden('Contexto de empresa requerido para acceder a este recurso.')
    }
    scope.empresa_id = user.empresa_id
  }
  if (table.branch_id) {
    if (!user?.branch_id) {
      throw fastify.httpErrors.forbidden('Contexto de sucursal requerido para acceder a este recurso.')
    }
    scope.branch_id = user.branch_id
  }

  return scope
}

/**
 * Construye dinámicamente rutas CRUD para cualquier tabla de Drizzle ORM
 * @param {Object} table Objeto del Schema (ej: schema.empresas)
 * @param {Object} options Configuración de seguridad y esquemas 
 *                         (ej: { requireAdmin: true, requireSuperAdmin: true, permissions: { create: 'CREAR_EMP' }, schemas: { create: {...} } })
 */
function buildCrudRoutes(table, options = {}) {
  const service = new GenericService(table)

  return async function (fastify) {
    // Asegurar JWT en todas las rutas generadas
    fastify.addHook('preHandler', fastify.authenticate)

    // Middleware Global para todas las rutas generadas en este CRUD
    // Validará automáticamente los permisos infiriéndolos de la URL e inyectará empresa_id/branch_id/rol_nivel
    fastify.addHook('preHandler', fastify.authorize)

    if (options.requireSuperAdmin) {
      fastify.addHook('preHandler', async (request, reply) => {
        if (!request.user?.es_super_admin) {
          return reply.code(403).send({ message: 'Acceso restringido a super administradores.' })
        }
      })
    } else if (options.requireAdmin) {
      fastify.addHook('preHandler', async (request, reply) => {
        const isSuperAdmin = Boolean(request.user?.es_super_admin)
        const rolNivel = request.user?.rol_nivel
        const isAdmin = rolNivel !== null && rolNivel !== undefined && Number(rolNivel) <= 50
        if (!isSuperAdmin && !isAdmin) {
          return reply.code(403).send({ message: 'Acceso restringido a administradores.' })
        }
      })
    }

    // Helper para generar el arreglo de preHandlers adicionales (opcional)
    const getPreHandlers = (action) => {
      const handlers = []
      // Validación RBAC granular por código de permiso (si se requiere forzar uno específico)
      if (options.permissions && options.permissions[action]) {
        handlers.push(requirePermission(options.permissions[action]))
      }
      return handlers
    }

    const schemas = options.schemas || {}
    const permissionOverride = options.permissionOverride || {}

    // Resuelve la configuración de seguridad por acción (read, create, update, delete)
    const getActionConfig = (action) => {
      if (options.public) return { public: true }
      if (action === 'read' && options.publicRead) return { public: true }

      const override = permissionOverride[action]
        || (action === 'read' ? permissionOverride.GET : undefined)
        || (action === 'create' ? permissionOverride.POST : undefined)
        || (action === 'update' ? (permissionOverride.PUT || permissionOverride.PATCH) : undefined)
        || (action === 'delete' ? permissionOverride.DELETE : undefined)

      if (override === true || override === 'public') {
        return { public: true }
      }
      if (typeof override === 'string') {
        return { permission: override }
      }
      return {}
    }

    // GET /
    fastify.get('/', { preHandler: getPreHandlers('read'), schema: schemas.read, config: getActionConfig('read') }, async (request, reply) => {
      const scope = resolveTenantScope(fastify, table, request.user)
      // ...scope sobreescribe siempre cualquier empresa_id/branch_id enviado por querystring
      const query = { ...request.query, ...scope }

      const data = await service.getAll(query)
      return reply.code(200).send({ data })
    })

    // GET /:id
    fastify.get('/:id', { preHandler: getPreHandlers('read'), schema: schemas.read, config: getActionConfig('read') }, async (request, reply) => {
      const { id } = request.params
      const scope = resolveTenantScope(fastify, table, request.user)
      const data = await service.getById(id, scope)
      if (!data) throw fastify.httpErrors.notFound('Registro no encontrado')
      return reply.code(200).send({ data })
    })

    // POST /
    fastify.post('/', { preHandler: getPreHandlers('create'), schema: schemas.create, config: getActionConfig('create') }, async (request, reply) => {
      const scope = resolveTenantScope(fastify, table, request.user)
      // ...scope sobreescribe siempre empresa_id/branch_id del body para usuarios no super-admin
      const payload = { ...request.body, ...scope }

      const data = await service.create(payload)
      return reply.code(201).send({ message: 'Registro creado exitosamente', data })
    })

    // PUT /:id
    fastify.put('/:id', { preHandler: getPreHandlers('update'), schema: schemas.update, config: getActionConfig('update') }, async (request, reply) => {
      const { id } = request.params
      const scope = resolveTenantScope(fastify, table, request.user)
      const updateData = { ...request.body }
      if (!request.user?.es_super_admin) {
        delete updateData.empresa_id
        delete updateData.branch_id
      }

      const data = await service.update(id, updateData, scope)
      if (!data) throw fastify.httpErrors.notFound('Registro no encontrado')
      return reply.code(200).send({ message: 'Registro actualizado', data })
    })

    // DELETE /:id
    fastify.delete('/:id', { preHandler: getPreHandlers('delete'), schema: schemas.delete, config: getActionConfig('delete') }, async (request, reply) => {
      const { id } = request.params
      const scope = resolveTenantScope(fastify, table, request.user)

      const data = await service.remove(id, scope)
      if (!data) throw fastify.httpErrors.notFound('Registro no encontrado')
      return reply.code(200).send({ message: 'Registro eliminado/dado de baja', data })
    })
  }
}

module.exports = buildCrudRoutes

