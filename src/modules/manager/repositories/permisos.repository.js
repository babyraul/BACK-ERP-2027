'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, sql, asc } = require('drizzle-orm')
const authService = require('../../../services/auth_service')

const permisosRepository = {
  async listarConModulos() {
    const rows = await db.execute(sql`
      SELECT
        p.id,
        p.modulo_id,
        p.codigo,
        p.nombre,
        p.descripcion,
        p.created_at,
        p.updated_at,
        m.codigo AS modulo_codigo,
        m.nombre AS modulo_nombre,
        COALESCE(rc.total_roles, 0)::int AS roles_asignados
      FROM permisos p
      LEFT JOIN modulos m ON m.id = p.modulo_id
      LEFT JOIN (
        SELECT permiso_id, COUNT(*)::int AS total_roles
        FROM rol_permisos
        GROUP BY permiso_id
      ) rc ON rc.permiso_id = p.id
      ORDER BY COALESCE(m.codigo, ''), p.codigo ASC
    `)
    return Array.from(rows)
  },

  async obtenerPorId(id) {
    const [permiso] = await db
      .select()
      .from(schema.permisos)
      .where(eq(schema.permisos.id, id))
      .limit(1)
    return permiso || null
  },

  async obtenerPorCodigo(codigo) {
    const [permiso] = await db
      .select()
      .from(schema.permisos)
      .where(eq(schema.permisos.codigo, codigo))
      .limit(1)
    return permiso || null
  },

  async obtenerModuloPorId(moduloId) {
    const [modulo] = await db
      .select()
      .from(schema.modulos)
      .where(eq(schema.modulos.id, moduloId))
      .limit(1)
    return modulo || null
  },

  async obtenerModulosTodos() {
    return db.select().from(schema.modulos).orderBy(asc(schema.modulos.orden))
  },

  async crear(payload) {
    const [created] = await db
      .insert(schema.permisos)
      .values(payload)
      .returning()
    return created
  },

  async actualizar(id, payload) {
    const [updated] = await db
      .update(schema.permisos)
      .set({ ...payload, updated_at: sql`now()` })
      .where(eq(schema.permisos.id, id))
      .returning()
    if (updated) authService.invalidatePermissionsCache()
    return updated || null
  },

  async eliminarConReferencias(id) {
    const deleted = await db.transaction(async (tx) => {
      await tx.delete(schema.rol_permisos).where(eq(schema.rol_permisos.permiso_id, id))
      await tx.delete(schema.usuario_permisos).where(eq(schema.usuario_permisos.permiso_id, id))
      const [row] = await tx
        .delete(schema.permisos)
        .where(eq(schema.permisos.id, id))
        .returning()
      return row || null
    })
    if (deleted) authService.invalidatePermissionsCache()
    return deleted
  }
}

module.exports = permisosRepository
