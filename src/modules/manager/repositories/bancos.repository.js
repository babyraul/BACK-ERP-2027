'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, ne, asc, desc, isNull, sql } = require('drizzle-orm')

/**
 * Repositorio de Bancos y Cuentas Bancarias (Persistencia Drizzle ORM)
 */
const bancosRepository = {
  async listar({ branchId, esSuperAdmin = false, soloActivos = false } = {}) {
    const conditions = []

    if (!esSuperAdmin) {
      if (!branchId) return []
      conditions.push(eq(schema.bancos.branch_id, branchId))
    }

    if (soloActivos) {
      conditions.push(eq(schema.bancos.activo, true))
    }

    let query = db
      .select({
        bancoRow: schema.bancos,
        sucursalNombre: schema.sucursales.sucursal_nombre,
        sucursalRazonSocial: schema.sucursales.razon_social
      })
      .from(schema.bancos)
      .leftJoin(schema.sucursales, eq(schema.bancos.branch_id, schema.sucursales.id))

    if (conditions.length > 0) {
      query = query.where(and(...conditions))
    }

    const rows = await query.orderBy(
      desc(schema.bancos.activo),
      asc(schema.bancos.banco),
      asc(schema.bancos.numero_cuenta)
    )

    return rows.map(({ bancoRow, sucursalNombre, sucursalRazonSocial }) => ({
      ...bancoRow,
      sucursal_nombre: sucursalNombre || sucursalRazonSocial || null
    }))
  },

  async obtenerPorId(id, { branchId, esSuperAdmin = false } = {}) {
    const conditions = [eq(schema.bancos.id, id)]

    if (!esSuperAdmin && branchId) {
      conditions.push(eq(schema.bancos.branch_id, branchId))
    }

    const [row] = await db
      .select()
      .from(schema.bancos)
      .where(and(...conditions))
      .limit(1)

    return row || null
  },

  async buscarDuplicado({ branchId, banco, numeroCuenta, excludeId } = {}) {
    const conditions = [
      sql`UPPER(TRIM(${schema.bancos.banco})) = UPPER(TRIM(${banco}))`,
      sql`UPPER(TRIM(${schema.bancos.numero_cuenta})) = UPPER(TRIM(${numeroCuenta}))`,
      branchId ? eq(schema.bancos.branch_id, branchId) : isNull(schema.bancos.branch_id)
    ]

    if (excludeId) {
      conditions.push(ne(schema.bancos.id, excludeId))
    }

    const [row] = await db
      .select({ id: schema.bancos.id })
      .from(schema.bancos)
      .where(and(...conditions))
      .limit(1)

    return row || null
  },

  async crear(data) {
    const [created] = await db.insert(schema.bancos).values(data).returning()
    return created
  },

  async actualizar(id, data) {
    const [updated] = await db
      .update(schema.bancos)
      .set({
        ...data,
        updated_at: new Date().toISOString()
      })
      .where(eq(schema.bancos.id, id))
      .returning()

    return updated || null
  },

  async suspender(id) {
    const [suspended] = await db
      .update(schema.bancos)
      .set({
        activo: false,
        updated_at: new Date().toISOString()
      })
      .where(eq(schema.bancos.id, id))
      .returning()

    return suspended || null
  }
}

module.exports = bancosRepository
