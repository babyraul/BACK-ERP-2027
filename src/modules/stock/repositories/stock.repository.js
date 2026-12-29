'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, or, ilike, desc, inArray, sql } = require('drizzle-orm')
const crypto = require('crypto')
const { normalizeVolumenInt, toVolumenVisual } = require('../../../utils/factores')

/**
 * Adquiere un bloqueo consultivo a nivel de transacción (pg_advisory_xact_lock)
 * para la combinación (almacen_id, producto_id).
 */
async function acquireProductStockLock(tx, almacenId, productoId) {
  const hash = crypto.createHash('sha256').update(`${almacenId}:${productoId}`).digest()
  const key1 = hash.readInt32BE(0)
  const key2 = hash.readInt32BE(4)
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${key1}, ${key2})`)
}

/**
 * Repositorio de Stock y Almacenes para operaciones de base de datos con Drizzle ORM
 */
const stockRepository = {
  acquireProductStockLock,

  // Obtener almacenes activos según sucursal
  async getAlmacenes(branchId, esSuperAdmin = false) {
    const almacenConds = [eq(schema.almacenes.activo, true)]
    if (!esSuperAdmin && branchId) {
      almacenConds.push(eq(schema.almacenes.branch_id, branchId))
    }
    return db
      .select()
      .from(schema.almacenes)
      .where(and(...almacenConds))
      .orderBy(desc(schema.almacenes.es_principal))
  },

  // Validar o resolver almacén dentro de una transacción
  async getOrResolveAlmacenTx(tx, { almacenId, branchId }) {
    if (almacenId) {
      const [almValido] = await tx
        .select({ id: schema.almacenes.id })
        .from(schema.almacenes)
        .where(
          and(
            eq(schema.almacenes.id, almacenId),
            eq(schema.almacenes.branch_id, branchId),
            eq(schema.almacenes.activo, true)
          )
        )
        .limit(1)

      if (!almValido) {
        const error = new Error('El almacén especificado no existe, está inactivo o no pertenece a la sucursal activa.')
        error.statusCode = 400
        throw error
      }
      return almacenId
    }

    const [alm] = await tx
      .select({ id: schema.almacenes.id })
      .from(schema.almacenes)
      .where(and(eq(schema.almacenes.branch_id, branchId), eq(schema.almacenes.activo, true)))
      .orderBy(desc(schema.almacenes.es_principal))
      .limit(1)

    if (alm) {
      return alm.id
    }

    const [nuevoAlm] = await tx
      .insert(schema.almacenes)
      .values({
        branch_id: branchId,
        nombre: 'ALMACÉN PRINCIPAL',
        codigo: 'ALM-01',
        es_principal: true,
        activo: true
      })
      .returning({ id: schema.almacenes.id })

    return nuevoAlm.id
  },

  // Construir condiciones WHERE compartidas para productos filtrados
  buildProductosWhere({ empresaId, categoriaId, q, activo, esSuperAdmin = false }) {
    const prodConds = []
    if (activo !== undefined && activo !== 'todos' && activo !== '') {
      prodConds.push(eq(schema.productos.activo, activo === 'true' || activo === true))
    }
    if (!esSuperAdmin && empresaId) {
      prodConds.push(
        or(eq(schema.productos.empresa_id, empresaId), sql`${schema.productos.empresa_id} IS NULL`)
      )
    }
    if (categoriaId) {
      prodConds.push(eq(schema.productos.categoria, categoriaId))
    }
    if (q && q.trim() !== '') {
      const search = `%${q.trim()}%`
      prodConds.push(
        or(
          ilike(schema.productos.nombre, search),
          ilike(schema.productos.codigo, search),
          ilike(schema.productos.codigo_barra, search),
          ilike(schema.productos.palabra_clave, search)
        )
      )
    }
    return prodConds.length > 0 ? and(...prodConds) : undefined
  },

  // Contar total de productos filtrados (para paginación real en servidor)
  async countProductosFiltrados({ empresaId, categoriaId, q, activo, esSuperAdmin = false }) {
    const whereClause = this.buildProductosWhere({ empresaId, categoriaId, q, activo, esSuperAdmin })
    const [row] = await db
      .select({ total: sql`COUNT(*)::int` })
      .from(schema.productos)
      .where(whereClause)
    return Number(row?.total || 0)
  },

  // Obtener catálogo de productos filtrados
  async getProductosFiltrados({ empresaId, categoriaId, q, activo, esSuperAdmin = false, limit, offset }) {
    const whereClause = this.buildProductosWhere({ empresaId, categoriaId, q, activo, esSuperAdmin })

    let query = db
      .select({
        id: schema.productos.id,
        codigo: schema.productos.codigo,
        nombre: schema.productos.nombre,
        descripcion: schema.productos.descripcion,
        codigo_barra: schema.productos.codigo_barra,
        unidad_medida_id: schema.productos.unidad_medida_id,
        stock_minimo: schema.productos.stock_minimo,
        es_facturable: schema.productos.es_facturable,
        activo: schema.productos.activo,
        es_combo: schema.productos.es_combo,
        categoria_id: schema.productos.categoria,
        categoria_nombre: schema.categorias.nombre,
        sub_categoria_nombre: schema.subcategoria.Nombre,
        empresa_id: schema.productos.empresa_id
      })
      .from(schema.productos)
      .leftJoin(schema.categorias, eq(schema.productos.categoria, schema.categorias.id))
      .leftJoin(schema.subcategoria, eq(schema.productos.sub_categoria, schema.subcategoria.id))
      .where(whereClause)
      .orderBy(
        desc(schema.productos.created_at),
        desc(sql`CASE WHEN ${schema.productos.codigo} ~ '^P[0-9]+$' THEN CAST(SUBSTRING(${schema.productos.codigo} FROM 2) AS BIGINT) ELSE 0 END`),
        desc(schema.productos.codigo),
        desc(schema.productos.id)
      )

    if (limit) {
      query = query.limit(limit)
    }
    if (offset) {
      query = query.offset(offset)
    }

    return query
  },

  // Obtener presentaciones de una lista de productos
  async getPresentacionesByProdIds(prodIds = []) {
    if (!prodIds.length) return []
    return db
      .select()
      .from(schema.presentaciones)
      .where(inArray(schema.presentaciones.producto_uuid, prodIds))
  },

  // Obtener stock actual de una lista de productos
  async getStockActualByProdIds({ prodIds = [], branchId, almacenId, esSuperAdmin = false }) {
    if (!prodIds.length) return []
    const stockConds = [inArray(schema.stock_actual.producto_id, prodIds)]
    if (!esSuperAdmin && branchId) {
      stockConds.push(eq(schema.stock_actual.branch_id, branchId))
    }
    if (almacenId) {
      stockConds.push(eq(schema.stock_actual.almacen_id, almacenId))
    }

    return db
      .select({
        id: schema.stock_actual.id,
        branch_id: schema.stock_actual.branch_id,
        almacen_id: schema.stock_actual.almacen_id,
        almacen_nombre: schema.almacenes.nombre,
        producto_id: schema.stock_actual.producto_id,
        presentacion_id: schema.stock_actual.presentacion_id,
        lotes_id: schema.stock_actual.lotes_id,
        saldo_actual: schema.stock_actual.saldo_actual,
        updated_at: schema.stock_actual.updated_at
      })
      .from(schema.stock_actual)
      .leftJoin(schema.almacenes, eq(schema.stock_actual.almacen_id, schema.almacenes.id))
      .where(and(...stockConds))
  },

  // Validar pertenencia del producto a la empresa
  async validarProductoEmpresaTx(tx, { productoId, empresaId, esSuperAdmin = false }) {
    const prodConds = [eq(schema.productos.id, productoId)]
    if (!esSuperAdmin && empresaId) {
      prodConds.push(
        or(eq(schema.productos.empresa_id, empresaId), sql`${schema.productos.empresa_id} IS NULL`)
      )
    }

    const [productoValido] = await tx
      .select({
        id: schema.productos.id,
        maneja_lotes: schema.productos.maneja_lotes,
        maneja_series: schema.productos.maneja_series
      })
      .from(schema.productos)
      .where(and(...prodConds))
      .limit(1)

    if (!productoValido) {
      const error = new Error(`El producto ${productoId} no existe o no pertenece a la empresa autorizada.`)
      error.statusCode = 400
      throw error
    }
    return productoValido
  },

  // Validar pertenencia de la presentación al producto
  async validarPresentacionProductoTx(tx, { presentacionId, productoId }) {
    const [pres] = await tx
      .select({
        id: schema.presentaciones.id,
        multiplica_por: schema.presentaciones.multiplica_por
      })
      .from(schema.presentaciones)
      .where(
        and(
          eq(schema.presentaciones.id, presentacionId),
          eq(schema.presentaciones.producto_uuid, productoId)
        )
      )
      .limit(1)

    if (!pres) {
      const error = new Error('La presentación especificada no pertenece al producto seleccionado o no existe.')
      error.statusCode = 400
      throw error
    }
    return pres
  },

  // Bloquear filas de stock_actual por producto y almacén
  async getStockActualProductoForUpdateTx(tx, { branchId, almacenId, productoId }) {
    return tx
      .select()
      .from(schema.stock_actual)
      .where(
        and(
          eq(schema.stock_actual.branch_id, branchId),
          eq(schema.stock_actual.almacen_id, almacenId),
          eq(schema.stock_actual.producto_id, productoId)
        )
      )
      .for('update')
  },

  // Actualizar fila de stock_actual
  async updateStockActualTx(tx, { id, saldoActual }) {
    return tx
      .update(schema.stock_actual)
      .set({
        saldo_actual: saldoActual,
        updated_at: sql`NOW()`
      })
      .where(eq(schema.stock_actual.id, id))
  },

  // Insertar nueva fila en stock_actual
  async insertStockActualTx(tx, { branchId, almacenId, productoId, presentacionId, saldoActual, lotesId = null }) {
    return tx.insert(schema.stock_actual).values({
      branch_id: branchId,
      almacen_id: almacenId,
      producto_id: productoId,
      presentacion_id: presentacionId,
      lotes_id: lotesId,
      saldo_actual: saldoActual,
      updated_at: sql`NOW()`
    })
  },

  /**
   * Descuenta stock unificado en unidad base entre las filas bloqueadas de stock_actual
   * del producto en (branch_id, almacen_id). Cuando permitirStockNegativo es false,
   * garantiza que ninguna fila quede con saldo < 0; cuando es true, permite saldo negativo.
   */
  async descontarStockActualTx(tx, {
    stockRows = [],
    cantidadBaseInt,
    presentacionId = null,
    loteId = null,
    factorVolumen = 1000000,
    nombreProducto = 'producto',
    mensajeInsuficiente = null,
    permitirStockNegativo = false,
    branchId = null,
    almacenId = null,
    productoId = null
  }) {
    const tieneLoteExplicito = loteId !== null && loteId !== undefined
    const filasCandidatas = tieneLoteExplicito
      ? stockRows.filter((r) => (r.lotes_id || null) === loteId)
      : stockRows

    const saldoTotalProductoAnteriorInt = stockRows.reduce(
      (acc, r) => acc + normalizeVolumenInt(r.saldo_actual, factorVolumen),
      0
    )
    const saldoCandidatoInt = filasCandidatas.reduce(
      (acc, r) => acc + normalizeVolumenInt(r.saldo_actual, factorVolumen),
      0
    )

    if (!permitirStockNegativo && cantidadBaseInt > saldoCandidatoInt) {
      const error = new Error(
        mensajeInsuficiente ||
          `Stock insuficiente para "${nombreProducto}". Requerido: ${toVolumenVisual(cantidadBaseInt, factorVolumen)} un. base, Disponible: ${toVolumenVisual(saldoCandidatoInt, factorVolumen)} un. base.`
      )
      error.statusCode = 409
      throw error
    }

    if (cantidadBaseInt <= 0) {
      return {
        saldoAnteriorInt: saldoTotalProductoAnteriorInt,
        nuevoSaldoTotalInt: saldoTotalProductoAnteriorInt
      }
    }

    const filasOrdenadas = filasCandidatas
      .map((r) => ({ row: r, saldoInt: normalizeVolumenInt(r.saldo_actual, factorVolumen) }))
      .filter((entry) => entry.saldoInt > 0)
      .sort((a, b) => {
        const aMismaPres = a.row.presentacion_id === presentacionId ? 0 : 1
        const bMismaPres = b.row.presentacion_id === presentacionId ? 0 : 1
        if (aMismaPres !== bMismaPres) return aMismaPres - bMismaPres

        if (!tieneLoteExplicito) {
          const aSinLote = a.row.lotes_id == null ? 0 : 1
          const bSinLote = b.row.lotes_id == null ? 0 : 1
          if (aSinLote !== bSinLote) return aSinLote - bSinLote
        }

        if (b.saldoInt !== a.saldoInt) return b.saldoInt - a.saldoInt
        return String(a.row.id || '').localeCompare(String(b.row.id || ''))
      })

    const drainedIds = new Set()
    let restanteInt = cantidadBaseInt
    for (const entry of filasOrdenadas) {
      if (restanteInt <= 0) break
      const aDescontar = Math.min(entry.saldoInt, restanteInt)
      const nuevoSaldoFilaInt = entry.saldoInt - aDescontar
      await stockRepository.updateStockActualTx(tx, {
        id: entry.row.id,
        saldoActual: nuevoSaldoFilaInt
      })
      if (nuevoSaldoFilaInt === 0) {
        drainedIds.add(entry.row.id)
      }
      restanteInt -= aDescontar
    }

    if (restanteInt > 0 && permitirStockNegativo) {
      if (filasCandidatas.length > 0) {
        const targetRow =
          filasCandidatas.find((r) => r.presentacion_id === presentacionId && (!tieneLoteExplicito ? r.lotes_id == null : true)) ||
          filasCandidatas.find((r) => r.presentacion_id === presentacionId) ||
          (!tieneLoteExplicito ? filasCandidatas.find((r) => r.lotes_id == null) : null) ||
          filasCandidatas[0]

        const saldoTargetActual = drainedIds.has(targetRow.id)
          ? 0
          : normalizeVolumenInt(targetRow.saldo_actual, factorVolumen)

        await stockRepository.updateStockActualTx(tx, {
          id: targetRow.id,
          saldoActual: saldoTargetActual - restanteInt
        })
      } else if (branchId && almacenId && productoId && presentacionId) {
        await stockRepository.insertStockActualTx(tx, {
          branchId,
          almacenId,
          productoId,
          presentacionId,
          saldoActual: -restanteInt,
          lotesId: loteId ?? null
        })
      }
    }

    return {
      saldoAnteriorInt: saldoTotalProductoAnteriorInt,
      nuevoSaldoTotalInt: saldoTotalProductoAnteriorInt - cantidadBaseInt
    }
  }
}

module.exports = stockRepository
