'use strict'

const buildCrudRoutes = require('../core/crud.factory')
const schema = require('../db/schema')

const empresasRoutes = require('../modules/manager/empresas.routes')

/**
 * Archivo centralizado para todos los catálogos y tablas de Gestión Administrativa
 */
async function gestionRoutes(fastify) {
  // Configuración para Empresas (Creación en cascada y CRUD)
  fastify.register(empresasRoutes, { prefix: '/empresas' })

  // Configuración para Sucursales (Solo Super Admin)
  const sucursalesRoutes = require('../modules/manager/sucursales.routes')
  fastify.register(sucursalesRoutes, { prefix: '/sucursales' })

  // Configuración para Almacenes (Solo Super Admin)
  fastify.register(buildCrudRoutes(schema.almacenes, { requireAdmin: true }), { prefix: '/almacenes' })

  // Gestión de Bancos y Cuentas Bancarias
  const bancosRoutes = require('../modules/manager/bancos.routes')
  fastify.register(bancosRoutes, { prefix: '/bancos' })

  // Configuración de Módulos (Incluye autogeneración de permisos)
  const modulosRoutes = require('../modules/manager/modulos.routes')
  fastify.register(modulosRoutes, { prefix: '/modulos' })

  // Cajas y Turnos
  const cajasRoutes = require('../modules/caja/cajas.routes')
  fastify.register(cajasRoutes, { prefix: '/cajas' })

  // Categorías y Subcategorías
  fastify.register(buildCrudRoutes(schema.categorias, { publicRead: true }), { prefix: '/categorias' })
  fastify.register(buildCrudRoutes(schema.subcategoria, { publicRead: true }), { prefix: '/subcategorias' })

  // Roles y Permisos
  const rolesRoutes = require('../modules/manager/roles.routes')
  fastify.register(rolesRoutes, { prefix: '/roles' })

  // Catálogo y Gestión de Permisos Especiales (R10B)
  const permisosRoutes = require('../modules/manager/permisos.routes')
  fastify.register(permisosRoutes, { prefix: '/permisos' })

  // Catálogo Maestro de Configuraciones / Flags de Empresa
  fastify.register(buildCrudRoutes(schema.configuraciones, {
    permissionOverride: {
      read: 'empresas.ver',
      create: 'empresas.editar',
      update: 'empresas.editar',
      delete: 'empresas.eliminar'
    }
  }), { prefix: '/configuraciones' })
}

module.exports = gestionRoutes

