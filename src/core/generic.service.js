'use strict'

const { db } = require('../db')
const { eq, and, desc, sql } = require('drizzle-orm')

class GenericService {
  constructor(table) {
    this.table = table
  }

  _buildScopeConditions(scope = {}) {
    const conditions = []
    for (const [key, value] of Object.entries(scope)) {
      if (this.table[key] && value !== undefined) {
        conditions.push(eq(this.table[key], value))
      }
    }
    return conditions
  }

  _buildIdWhere(id, scope = {}) {
    return and(eq(this.table.id, id), ...this._buildScopeConditions(scope))
  }

  async getAll(query = {}) {
    let q = db.select().from(this.table)

    // Filtro dinámico basado en querystrings que hagan match con columnas de la tabla
    const conditions = this._buildScopeConditions(query)

    if (conditions.length > 0) {
      q = q.where(and(...conditions))
    }

    // Default sorting by created_at DESC if the column exists
    if (this.table.created_at) {
      q = q.orderBy(desc(this.table.created_at))
    }

    return q
  }

  async getById(id, scope = {}) {
    const [record] = await db
      .select()
      .from(this.table)
      .where(this._buildIdWhere(id, scope))
    return record
  }

  async create(data) {
    const [record] = await db.insert(this.table).values(data).returning()
    return record
  }

  async update(id, data, scope = {}) {
    const updateData = { ...data }
    if (this.table.updated_at) {
      updateData.updated_at = sql`now()`
    }

    const [record] = await db
      .update(this.table)
      .set(updateData)
      .where(this._buildIdWhere(id, scope))
      .returning()
    return record
  }

  async remove(id, scope = {}) {
    // Si la tabla tiene columna "activo", hacemos soft delete (baja lógica).
    // De lo contrario hacemos hard delete.
    if (this.table.activo) {
      const updateData = { activo: false }
      if (this.table.updated_at) {
        updateData.updated_at = sql`now()`
      }
      const [record] = await db
        .update(this.table)
        .set(updateData)
        .where(this._buildIdWhere(id, scope))
        .returning()
      return record
    } else {
      const [record] = await db
        .delete(this.table)
        .where(this._buildIdWhere(id, scope))
        .returning()
      return record
    }
  }
}

module.exports = GenericService
