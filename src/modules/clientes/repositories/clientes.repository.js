'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, or, isNull, ilike, desc, sql } = require('drizzle-orm')

/**
 * Repositorio de Clientes (Persistencia Drizzle ORM)
 */
const clientesRepository = {
  // Obtener empresa_id real a partir de branch_id (nunca confundir branch_id con empresa_id)
  async getEmpresaIdByBranch(branchId) {
    if (!branchId) return null
    const [row] = await db
      .select({ empresa_id: schema.sucursales.empresa_id })
      .from(schema.sucursales)
      .where(eq(schema.sucursales.id, branchId))
      .limit(1)
    return row?.empresa_id || null
  },

  // Obtener listado de clientes con filtros, búsqueda y RLS
  async getClientes({ q, tipoDocumentoId, estadoCredito, soloActivos = true, empresaId, esSuperAdmin = false, limit, offset }) {
    const conditions = []

    // RLS por empresa si el usuario no es superadmin
    if (!esSuperAdmin && empresaId) {
      conditions.push(or(eq(schema.clientes.empresa_id, empresaId), sql`${schema.clientes.empresa_id} IS NULL`))
    }

    // Inactivación operativa: por defecto excluir clientes suspendidos (activo = false)
    if (soloActivos) {
      conditions.push(eq(schema.clientes.activo, true))
    }

    if (tipoDocumentoId && tipoDocumentoId.trim() !== '') {
      conditions.push(eq(schema.clientes.tipo_documento_id, tipoDocumentoId.trim()))
    }

    if (estadoCredito && estadoCredito.trim() !== '') {
      conditions.push(eq(schema.clientes.estado_credito, estadoCredito.trim()))
    }

    if (q && q.trim() !== '') {
      const search = `%${q.trim()}%`
      conditions.push(
        or(
          ilike(schema.clientes.numero_documento, search),
          ilike(schema.clientes.nombre_razon_social, search),
          ilike(schema.clientes.email_1, search),
          ilike(schema.clientes.telefono_1, search),
          ilike(schema.clientes.direccion_1, search)
        )
      )
    }

    let query = db
      .select({
        id: schema.clientes.id,
        tipo_documento_id: schema.clientes.tipo_documento_id,
        tipo_documento_abreviatura: schema.tipo_documento.abreviatura,
        tipo_documento_descripcion: schema.tipo_documento.descripcion,
        numero_documento: schema.clientes.numero_documento,
        nombre_razon_social: schema.clientes.nombre_razon_social,
        direccion_1: schema.clientes.direccion_1,
        direccion_2: schema.clientes.direccion_2,
        direccion_3: schema.clientes.direccion_3,
        email_1: schema.clientes.email_1,
        email_2: schema.clientes.email_2,
        email_3: schema.clientes.email_3,
        telefono_1: schema.clientes.telefono_1,
        telefono_2: schema.clientes.telefono_2,
        telefono_3: schema.clientes.telefono_3,
        empresa_id: schema.clientes.empresa_id,
        limite_credito_int: schema.clientes.limite_credito_int,
        saldo_utilizado_int: schema.clientes.saldo_utilizado_int,
        dias_credito_pactado: schema.clientes.dias_credito_pactado,
        cantidad_cuotas: schema.clientes.cantidad_cuotas,
        estado_credito: schema.clientes.estado_credito,
        descuento_porcentaje: schema.clientes.descuento_porcentaje,
        activo: schema.clientes.activo,
        dias_credito_max: schema.clientes.dias_credito_max,
        cuotas_max: schema.clientes.cuotas_max,
        bloquear_con_vencidos: schema.clientes.bloquear_con_vencidos,
        dias_gracia_mora: schema.clientes.dias_gracia_mora,
        sincronizado: schema.clientes.sincronizado,
        created_at: schema.clientes.created_at,
        updated_at: schema.clientes.updated_at
      })
      .from(schema.clientes)
      .leftJoin(schema.tipo_documento, eq(schema.clientes.tipo_documento_id, schema.tipo_documento.id))

    if (conditions.length > 0) {
      query = query.where(and(...conditions))
    }

    query = query.orderBy(desc(schema.clientes.created_at))

    if (limit) {
      query = query.limit(limit)
    }
    if (offset) {
      query = query.offset(offset)
    }

    return query
  },

  // Obtener cliente por ID con validación RLS
  async getClienteById(id, { empresaId, esSuperAdmin = false }) {
    const conditions = [eq(schema.clientes.id, id)]
    if (!esSuperAdmin && empresaId) {
      conditions.push(or(eq(schema.clientes.empresa_id, empresaId), sql`${schema.clientes.empresa_id} IS NULL`))
    }

    const [cliente] = await db
      .select({
        id: schema.clientes.id,
        tipo_documento_id: schema.clientes.tipo_documento_id,
        tipo_documento_abreviatura: schema.tipo_documento.abreviatura,
        tipo_documento_descripcion: schema.tipo_documento.descripcion,
        numero_documento: schema.clientes.numero_documento,
        nombre_razon_social: schema.clientes.nombre_razon_social,
        direccion_1: schema.clientes.direccion_1,
        direccion_2: schema.clientes.direccion_2,
        direccion_3: schema.clientes.direccion_3,
        email_1: schema.clientes.email_1,
        email_2: schema.clientes.email_2,
        email_3: schema.clientes.email_3,
        telefono_1: schema.clientes.telefono_1,
        telefono_2: schema.clientes.telefono_2,
        telefono_3: schema.clientes.telefono_3,
        empresa_id: schema.clientes.empresa_id,
        limite_credito_int: schema.clientes.limite_credito_int,
        saldo_utilizado_int: schema.clientes.saldo_utilizado_int,
        dias_credito_pactado: schema.clientes.dias_credito_pactado,
        cantidad_cuotas: schema.clientes.cantidad_cuotas,
        estado_credito: schema.clientes.estado_credito,
        descuento_porcentaje: schema.clientes.descuento_porcentaje,
        activo: schema.clientes.activo,
        dias_credito_max: schema.clientes.dias_credito_max,
        cuotas_max: schema.clientes.cuotas_max,
        bloquear_con_vencidos: schema.clientes.bloquear_con_vencidos,
        dias_gracia_mora: schema.clientes.dias_gracia_mora,
        sincronizado: schema.clientes.sincronizado,
        created_at: schema.clientes.created_at,
        updated_at: schema.clientes.updated_at
      })
      .from(schema.clientes)
      .leftJoin(schema.tipo_documento, eq(schema.clientes.tipo_documento_id, schema.tipo_documento.id))
      .where(and(...conditions))
      .limit(1)

    return cliente || null
  },

  // Buscar cliente por tipo y número de documento aislado por empresa (unicidad uq_clientes_empresa_tipo_dni_num)
  async findByDocumento(tipoDoc, numDoc, optionsOrExcludeId = null) {
    const opts = typeof optionsOrExcludeId === 'string'
      ? { excludeId: optionsOrExcludeId }
      : (optionsOrExcludeId || {})
    const { empresaId = null, excludeId = null } = opts

    const conditions = [
      eq(schema.clientes.tipo_documento_id, tipoDoc),
      eq(schema.clientes.numero_documento, numDoc)
    ]
    if (empresaId) {
      conditions.push(or(eq(schema.clientes.empresa_id, empresaId), isNull(schema.clientes.empresa_id)))
    }
    if (excludeId) {
      conditions.push(sql`${schema.clientes.id} != ${excludeId}`)
    }

    const [cliente] = await db
      .select({
        id: schema.clientes.id,
        activo: schema.clientes.activo,
        estado_credito: schema.clientes.estado_credito
      })
      .from(schema.clientes)
      .where(and(...conditions))
      .limit(1)

    return cliente || null
  },

  // Insertar nuevo cliente
  async insertCliente(payload) {
    const [nuevo] = await db.insert(schema.clientes).values(payload).returning()
    return nuevo
  },

  // Actualizar cliente
  async updateCliente(id, payload) {
    const [updated] = await db
      .update(schema.clientes)
      .set({
        ...payload,
        updated_at: sql`NOW()`
      })
      .where(eq(schema.clientes.id, id))
      .returning()

    return updated || null
  },

  // Inactivación operativa (Soft Delete) - preserva estado_credito independiente
  async inactivateCliente(id) {
    const [inactivado] = await db
      .update(schema.clientes)
      .set({
        activo: false,
        updated_at: sql`NOW()`
      })
      .where(eq(schema.clientes.id, id))
      .returning()

    return inactivado || null
  },

  // Reactivar cliente previamente suspendido - preserva estado_credito independiente
  async reactivateCliente(id) {
    const [reactivado] = await db
      .update(schema.clientes)
      .set({
        activo: true,
        updated_at: sql`NOW()`
      })
      .where(eq(schema.clientes.id, id))
      .returning()

    return reactivado || null
  }
}

module.exports = clientesRepository
