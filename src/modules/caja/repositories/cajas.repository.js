'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, or, ne, desc, sql, inArray } = require('drizzle-orm')

/**
 * Repositorio de Cajas, Turnos, Movimientos y Arqueos (Persistencia Drizzle ORM)
 */
const cajasRepository = {
  // ── 1. SERIES Y CORRELATIVOS DE CAJA ──────────────────────────────────
  async getSeriesCaja({ branchId, esSuperAdmin = false }) {
    const conditions = []
    if (!esSuperAdmin && branchId) {
      conditions.push(or(eq(schema.caja_serie_correlativo.branch_id, branchId), sql`${schema.caja_serie_correlativo.branch_id} IS NULL`))
    }

    return db
      .select({
        id: schema.caja_serie_correlativo.id,
        identificador_caja: schema.caja_serie_correlativo.identificador_caja,
        nombre: schema.caja_serie_correlativo.nombre,
        serie: schema.caja_serie_correlativo.serie,
        correlativo: schema.caja_serie_correlativo.correlativo,
        branch_id: schema.caja_serie_correlativo.branch_id,
        tipo_comprobante_id: schema.caja_serie_correlativo.tipo_comprobante_id,
        tipo_comprobante_descripcion: schema.tipo_comprobante.descripcion,
        tipo_caja: schema.caja_serie_correlativo.tipo_caja,
        usuario_id: schema.caja_serie_correlativo.usuario_id,
        usuarios_asignados: schema.caja_serie_correlativo.usuarios_asignados,
        activo: schema.caja_serie_correlativo.activo,
        created_at: schema.caja_serie_correlativo.created_at,
        updated_at: schema.caja_serie_correlativo.updated_at
      })
      .from(schema.caja_serie_correlativo)
      .leftJoin(schema.tipo_comprobante, eq(schema.caja_serie_correlativo.tipo_comprobante_id, schema.tipo_comprobante.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(schema.caja_serie_correlativo.created_at))
  },

  async getCajasConfiguradas({ branchId, userId, esSuperAdmin = false }) {
    const conditions = [eq(schema.caja_serie_correlativo.activo, true)]

    if (!esSuperAdmin && branchId) {
      conditions.push(or(eq(schema.caja_serie_correlativo.branch_id, branchId), sql`${schema.caja_serie_correlativo.branch_id} IS NULL`))
    }

    const rows = await db
      .select({
        id: schema.caja_serie_correlativo.id,
        identificador_caja: schema.caja_serie_correlativo.identificador_caja,
        nombre: schema.caja_serie_correlativo.nombre,
        serie: schema.caja_serie_correlativo.serie,
        correlativo: schema.caja_serie_correlativo.correlativo,
        branch_id: schema.caja_serie_correlativo.branch_id,
        tipo_comprobante_id: schema.caja_serie_correlativo.tipo_comprobante_id,
        tipo_comprobante_descripcion: schema.tipo_comprobante.descripcion,
        tipo_caja: schema.caja_serie_correlativo.tipo_caja,
        usuario_id: schema.caja_serie_correlativo.usuario_id,
        usuarios_asignados: schema.caja_serie_correlativo.usuarios_asignados,
        activo: schema.caja_serie_correlativo.activo
      })
      .from(schema.caja_serie_correlativo)
      .leftJoin(schema.tipo_comprobante, eq(schema.caja_serie_correlativo.tipo_comprobante_id, schema.tipo_comprobante.id))
      .where(and(...conditions))
      .orderBy(schema.caja_serie_correlativo.identificador_caja)

    if (!esSuperAdmin && userId) {
      const uid = String(userId)
      const getAssignedSet = (row) => {
        const set = new Set()
        if (Array.isArray(row.usuarios_asignados)) {
          row.usuarios_asignados.filter(Boolean).forEach((id) => set.add(String(id)))
        }
        if (row.usuario_id) set.add(String(row.usuario_id))
        return set
      }

      const asignadasAlUsuario = rows.filter((row) => getAssignedSet(row).has(uid))
      if (asignadasAlUsuario.length > 0) {
        return asignadasAlUsuario
      }
      return rows.filter((row) => getAssignedSet(row).size === 0)
    }

    return rows
  },

  // Obtener turnos actualmente ABIERTOS en la sucursal para determinar disponibilidad de cada caja física
  async getTurnosAbiertosSucursal({ branchId, esSuperAdmin = false }) {
    const conditions = [eq(schema.caja_turnos.estado, 'ABIERTA')]
    if (!esSuperAdmin && branchId) {
      conditions.push(eq(schema.caja_turnos.branch_id, branchId))
    }

    return db
      .select({
        id: schema.caja_turnos.id,
        identificador_caja: schema.caja_turnos.identificador_caja,
        branch_id: schema.caja_turnos.branch_id,
        usuario_id: schema.caja_turnos.usuario_id,
        usuario_nombre: schema.usuarios.nombre,
        usuario: schema.usuarios.usuario,
        fecha_apertura: schema.caja_turnos.fecha_apertura
      })
      .from(schema.caja_turnos)
      .leftJoin(schema.usuarios, eq(schema.caja_turnos.usuario_id, schema.usuarios.id))
      .where(and(...conditions))
  },

  async getSucursalById(branchId) {
    if (!branchId) return null
    const [row] = await db
      .select({
        id: schema.sucursales.id,
        empresa_id: schema.sucursales.empresa_id,
        sucursal_nombre: schema.sucursales.sucursal_nombre,
        razon_social: schema.sucursales.razon_social
      })
      .from(schema.sucursales)
      .where(eq(schema.sucursales.id, branchId))
      .limit(1)
    return row || null
  },

  async getSerieById(id) {
    if (!id) return null
    const [row] = await db
      .select()
      .from(schema.caja_serie_correlativo)
      .where(eq(schema.caja_serie_correlativo.id, id))
      .limit(1)
    return row || null
  },

  async findIdentificadorDuplicadoEmpresa({ empresaId, branchId, identificadorCaja, allowSameBranch = false }) {
    const idenNorm = String(identificadorCaja || '').trim().toUpperCase()
    if (!idenNorm) return null

    const conditions = [
      sql`UPPER(TRIM(${schema.caja_serie_correlativo.identificador_caja})) = ${idenNorm}`
    ]

    if (allowSameBranch && branchId) {
      conditions.push(ne(schema.caja_serie_correlativo.branch_id, branchId))
    }

    if (empresaId) {
      conditions.push(eq(schema.sucursales.empresa_id, empresaId))
      const [row] = await db
        .select({
          id: schema.caja_serie_correlativo.id,
          identificador_caja: schema.caja_serie_correlativo.identificador_caja,
          nombre: schema.caja_serie_correlativo.nombre,
          branch_id: schema.caja_serie_correlativo.branch_id,
          sucursal_nombre: schema.sucursales.sucursal_nombre
        })
        .from(schema.caja_serie_correlativo)
        .innerJoin(schema.sucursales, eq(schema.caja_serie_correlativo.branch_id, schema.sucursales.id))
        .where(and(...conditions))
        .limit(1)
      return row || null
    }

    if (branchId && !allowSameBranch) {
      conditions.push(eq(schema.caja_serie_correlativo.branch_id, branchId))
      const [row] = await db
        .select({
          id: schema.caja_serie_correlativo.id,
          identificador_caja: schema.caja_serie_correlativo.identificador_caja,
          nombre: schema.caja_serie_correlativo.nombre,
          branch_id: schema.caja_serie_correlativo.branch_id,
          sucursal_nombre: schema.sucursales.sucursal_nombre
        })
        .from(schema.caja_serie_correlativo)
        .leftJoin(schema.sucursales, eq(schema.caja_serie_correlativo.branch_id, schema.sucursales.id))
        .where(and(...conditions))
        .limit(1)
      return row || null
    }

    return null
  },

  async findSerieDuplicadaEmpresa({ empresaId, branchId, serie, tipoComprobanteId, excludeId = null }) {
    const serieNorm = String(serie || '').trim().toUpperCase()
    const tipoNorm = String(tipoComprobanteId || '').trim()
    if (!serieNorm || !tipoNorm) return null

    const conditions = [
      sql`UPPER(TRIM(${schema.caja_serie_correlativo.serie})) = ${serieNorm}`,
      eq(schema.caja_serie_correlativo.tipo_comprobante_id, tipoNorm)
    ]

    if (excludeId) {
      conditions.push(ne(schema.caja_serie_correlativo.id, excludeId))
    }

    if (empresaId) {
      conditions.push(eq(schema.sucursales.empresa_id, empresaId))
      const [row] = await db
        .select({
          id: schema.caja_serie_correlativo.id,
          serie: schema.caja_serie_correlativo.serie,
          tipo_comprobante_id: schema.caja_serie_correlativo.tipo_comprobante_id,
          branch_id: schema.caja_serie_correlativo.branch_id,
          identificador_caja: schema.caja_serie_correlativo.identificador_caja,
          nombre: schema.caja_serie_correlativo.nombre,
          activo: schema.caja_serie_correlativo.activo,
          sucursal_nombre: schema.sucursales.sucursal_nombre
        })
        .from(schema.caja_serie_correlativo)
        .innerJoin(schema.sucursales, eq(schema.caja_serie_correlativo.branch_id, schema.sucursales.id))
        .where(and(...conditions))
        .limit(1)
      return row || null
    }

    if (branchId) {
      conditions.push(eq(schema.caja_serie_correlativo.branch_id, branchId))
      const [row] = await db
        .select({
          id: schema.caja_serie_correlativo.id,
          serie: schema.caja_serie_correlativo.serie,
          tipo_comprobante_id: schema.caja_serie_correlativo.tipo_comprobante_id,
          branch_id: schema.caja_serie_correlativo.branch_id,
          identificador_caja: schema.caja_serie_correlativo.identificador_caja,
          nombre: schema.caja_serie_correlativo.nombre,
          activo: schema.caja_serie_correlativo.activo,
          sucursal_nombre: schema.sucursales.sucursal_nombre
        })
        .from(schema.caja_serie_correlativo)
        .leftJoin(schema.sucursales, eq(schema.caja_serie_correlativo.branch_id, schema.sucursales.id))
        .where(and(...conditions))
        .limit(1)
      return row || null
    }

    return null
  },

  async createSerieCaja(payload) {
    const [nueva] = await db.insert(schema.caja_serie_correlativo).values(payload).returning()
    return nueva
  },

  async updateSerieCaja(id, payload) {
    const [updated] = await db
      .update(schema.caja_serie_correlativo)
      .set({ ...payload, updated_at: sql`now()` })
      .where(eq(schema.caja_serie_correlativo.id, id))
      .returning()
    return updated || null
  },

  async deleteSerieCaja(id) {
    const [inactivado] = await db
      .update(schema.caja_serie_correlativo)
      .set({ activo: false, updated_at: sql`now()` })
      .where(eq(schema.caja_serie_correlativo.id, id))
      .returning()
    return inactivado || null
  },

  async hasTurnoAbiertoCaja({ branchId, identificadorCaja }) {
    if (!identificadorCaja) return null
    const conditions = [
      eq(schema.caja_turnos.estado, 'ABIERTA'),
      eq(schema.caja_turnos.identificador_caja, identificadorCaja)
    ]
    if (branchId) {
      conditions.push(eq(schema.caja_turnos.branch_id, branchId))
    }
    const [turno] = await db
      .select({
        id: schema.caja_turnos.id,
        identificador_caja: schema.caja_turnos.identificador_caja,
        branch_id: schema.caja_turnos.branch_id
      })
      .from(schema.caja_turnos)
      .where(and(...conditions))
      .limit(1)
    return turno || null
  },

  async updateEstadoGrupoCaja({ branchId, identificadorCaja, seriesIds = [], activo }) {
    const conditions = []
    if (branchId) {
      conditions.push(eq(schema.caja_serie_correlativo.branch_id, branchId))
    }
    if (identificadorCaja && identificadorCaja !== 'S/N') {
      conditions.push(eq(schema.caja_serie_correlativo.identificador_caja, identificadorCaja))
    } else if (Array.isArray(seriesIds) && seriesIds.length > 0) {
      conditions.push(inArray(schema.caja_serie_correlativo.id, seriesIds))
    } else {
      return []
    }

    return db
      .update(schema.caja_serie_correlativo)
      .set({ activo: Boolean(activo), updated_at: sql`now()` })
      .where(and(...conditions))
      .returning()
  },

  // ── 2. GESTIÓN DE TURNOS ──────────────────────────────────────────────
  async getTurnos({ estado, fecha, usuarioId, identificadorCaja, branchId, esSuperAdmin = false, limit, offset }) {
    const conditions = []
    if (!esSuperAdmin && branchId) {
      conditions.push(eq(schema.caja_turnos.branch_id, branchId))
    }
    if (estado) conditions.push(eq(schema.caja_turnos.estado, estado))
    if (usuarioId) conditions.push(eq(schema.caja_turnos.usuario_id, usuarioId))
    if (identificadorCaja) conditions.push(eq(schema.caja_turnos.identificador_caja, identificadorCaja))
    if (fecha) conditions.push(sql`DATE(${schema.caja_turnos.fecha_apertura}) = ${fecha}`)

    let query = db
      .select({
        id: schema.caja_turnos.id,
        usuario_id: schema.caja_turnos.usuario_id,
        usuario_nombre: schema.usuarios.nombre,
        identificador_caja: schema.caja_turnos.identificador_caja,
        branch_id: schema.caja_turnos.branch_id,
        monto_apertura: schema.caja_turnos_resumen.monto_apertura,
        fecha_apertura: schema.caja_turnos.fecha_apertura,
        fecha_cierre_f: schema.caja_turnos.fecha_cierre_f,
        estado: schema.caja_turnos.estado,
        created_at: schema.caja_turnos.created_at,
        updated_at: schema.caja_turnos.updated_at
      })
      .from(schema.caja_turnos)
      .leftJoin(schema.usuarios, eq(schema.caja_turnos.usuario_id, schema.usuarios.id))
      .leftJoin(schema.caja_turnos_resumen, eq(schema.caja_turnos.id, schema.caja_turnos_resumen.caja_turno_id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(schema.caja_turnos.fecha_apertura))

    if (limit) {
      query = query.limit(limit)
    }
    if (offset) {
      query = query.offset(offset)
    }

    return query
  },

  async getTurnoActivo({ branchId, userId }) {
    const conditions = [eq(schema.caja_turnos.estado, 'ABIERTA')]
    if (branchId) conditions.push(eq(schema.caja_turnos.branch_id, branchId))
    if (userId) conditions.push(eq(schema.caja_turnos.usuario_id, userId))

    const [turno] = await db
      .select({
        id: schema.caja_turnos.id,
        usuario_id: schema.caja_turnos.usuario_id,
        usuario_nombre: schema.usuarios.nombre,
        identificador_caja: schema.caja_turnos.identificador_caja,
        branch_id: schema.caja_turnos.branch_id,
        monto_apertura: schema.caja_turnos_resumen.monto_apertura,
        fecha_apertura: schema.caja_turnos.fecha_apertura,
        fecha_cierre_f: schema.caja_turnos.fecha_cierre_f,
        estado: schema.caja_turnos.estado,
        created_at: schema.caja_turnos.created_at
      })
      .from(schema.caja_turnos)
      .leftJoin(schema.usuarios, eq(schema.caja_turnos.usuario_id, schema.usuarios.id))
      .leftJoin(schema.caja_turnos_resumen, eq(schema.caja_turnos.id, schema.caja_turnos_resumen.caja_turno_id))
      .where(and(...conditions))
      .orderBy(desc(schema.caja_turnos.fecha_apertura))

    return turno || null
  },

  async getTurnoById(id) {
    const [turno] = await db
      .select({
        id: schema.caja_turnos.id,
        usuario_id: schema.caja_turnos.usuario_id,
        usuario_nombre: schema.usuarios.nombre,
        identificador_caja: schema.caja_turnos.identificador_caja,
        branch_id: schema.caja_turnos.branch_id,
        fecha_apertura: schema.caja_turnos.fecha_apertura,
        fecha_cierre_f: schema.caja_turnos.fecha_cierre_f,
        estado: schema.caja_turnos.estado,
        created_at: schema.caja_turnos.created_at,
        updated_at: schema.caja_turnos.updated_at
      })
      .from(schema.caja_turnos)
      .leftJoin(schema.usuarios, eq(schema.caja_turnos.usuario_id, schema.usuarios.id))
      .where(eq(schema.caja_turnos.id, id))

    return turno || null
  },

  async getPagosMetodosTurno(cajaTurnoId) {
    return db
      .select({
        id: schema.caja_turno_pagos.id,
        caja_turno_id: schema.caja_turno_pagos.caja_turno_id,
        metodo_pago_id: schema.caja_turno_pagos.metodo_pago_id,
        metodo_pago_nombre: schema.tipo_metodo_pago.nombre,
        monto_sistema: schema.caja_turno_pagos.monto_sistema,
        monto_declarado: schema.caja_turno_pagos.monto_declarado,
        diferencia: schema.caja_turno_pagos.diferencia,
        observacion: schema.caja_turno_pagos.observacion
      })
      .from(schema.caja_turno_pagos)
      .leftJoin(schema.tipo_metodo_pago, eq(schema.caja_turno_pagos.metodo_pago_id, schema.tipo_metodo_pago.id))
      .where(eq(schema.caja_turno_pagos.caja_turno_id, cajaTurnoId))
  },

  async getResumenTurno(cajaTurnoId, executor = db) {
    const [resumen] = await executor
      .select()
      .from(schema.caja_turnos_resumen)
      .where(eq(schema.caja_turnos_resumen.caja_turno_id, cajaTurnoId))
    return resumen || null
  },

  async getVentasTurno(cajaTurnoId, executor = db) {
    return executor
      .select({
        id: schema.ventas.id,
        serie: schema.ventas.serie,
        correlativo: schema.ventas.correlativo,
        total_venta: schema.ventas.total_venta,
        descuento: schema.ventas.descuento,
        igv: schema.ventas.igv,
        gravadas: schema.ventas.gravadas,
        exoneradas: schema.ventas.exoneradas,
        inafectas: schema.ventas.inafectas,
        facturado: schema.ventas.facturado,
        tipo_comprobante_id: schema.ventas.tipo_comprobante_id,
        tipo_comprobante_nombre: schema.tipo_comprobante.descripcion,
        tipo_pago_id: schema.ventas.tipo_pago_id,
        estado: schema.ventas.estado,
        fecha_emision: schema.ventas.fecha_emision
      })
      .from(schema.ventas)
      .leftJoin(schema.tipo_comprobante, eq(schema.ventas.tipo_comprobante_id, schema.tipo_comprobante.id))
      .where(eq(schema.ventas.caja_turno_id, cajaTurnoId))
  },

  async getTotalesPagosVentasTurno(cajaTurnoId, executor = db) {
    return executor
      .select({
        metodo_pago_id: schema.ventas_pagos.metodo_pago_id,
        total: sql`COALESCE(SUM(${schema.ventas_pagos.monto}), 0)`
      })
      .from(schema.ventas_pagos)
      .innerJoin(schema.ventas, eq(schema.ventas_pagos.venta_id, schema.ventas.id))
      .where(
        and(
          eq(schema.ventas.caja_turno_id, cajaTurnoId),
          eq(schema.ventas_pagos.estado, 'PAGADO'),
          or(eq(schema.ventas.estado, 'EMITIDO'), sql`${schema.ventas.estado} IS NULL`)
        )
      )
      .groupBy(schema.ventas_pagos.metodo_pago_id)
  },

  async getResumenVentasCreditoTurno(cajaTurnoId) {
    const rows = await db
      .select({
        cantidad: sql`COUNT(*)::int`,
        total: sql`COALESCE(SUM(${schema.ventas.total_venta}), 0)`
      })
      .from(schema.ventas)
      .where(
        and(
          eq(schema.ventas.caja_turno_id, cajaTurnoId),
          or(eq(schema.ventas.tipo_pago_id, '2'), sql`UPPER(${schema.ventas.tipo_pago_id}) = 'CREDITO'`),
          or(eq(schema.ventas.estado, 'EMITIDO'), sql`${schema.ventas.estado} IS NULL`)
        )
      )
    return rows[0] || { cantidad: 0, total: 0 }
  },

  async getTotalesMovimientosCaja(cajaTurnoId, executor = db) {
    return executor
      .select({
        tipo: schema.caja_movimientos.tipo_movimiento,
        total: sql`COALESCE(SUM(${schema.caja_movimientos.monto_total}), 0)`
      })
      .from(schema.caja_movimientos)
      .where(
        and(
          eq(schema.caja_movimientos.caja_turno_id, cajaTurnoId),
          eq(schema.caja_movimientos.estado, 'APROBADO')
        )
      )
      .groupBy(schema.caja_movimientos.tipo_movimiento)
  },

  async getMovimientosTurno(cajaTurnoId) {
    return db
      .select({
        id: schema.caja_movimientos.id,
        caja_turno_id: schema.caja_movimientos.caja_turno_id,
        tipo_movimiento: schema.caja_movimientos.tipo_movimiento,
        metodo_pago_id: schema.caja_movimientos.metodo_pago_id,
        concepto: schema.caja_movimientos.concepto,
        monto_total: schema.caja_movimientos.monto_total,
        observacion: schema.caja_movimientos.observacion,
        estado: schema.caja_movimientos.estado,
        motivo_anulacion: schema.caja_movimientos.motivo_anulacion,
        anulado_por: schema.caja_movimientos.anulado_por,
        anulado_at: schema.caja_movimientos.anulado_at,
        usuario_id: schema.caja_movimientos.usuario_id,
        usuario_nombre: schema.usuarios.nombre,
        created_at: schema.caja_movimientos.created_at
      })
      .from(schema.caja_movimientos)
      .leftJoin(schema.usuarios, eq(schema.caja_movimientos.usuario_id, schema.usuarios.id))
      .where(eq(schema.caja_movimientos.caja_turno_id, cajaTurnoId))
      .orderBy(desc(schema.caja_movimientos.created_at))
  },

  async getArqueoByMovimientoId(movimientoId) {
    const [arqueo] = await db
      .select()
      .from(schema.caja_arqueos)
      .where(eq(schema.caja_arqueos.caja_movimiento_id, movimientoId))
    return arqueo || null
  },

  async getArqueosByTurnoId(cajaTurnoId) {
    return db
      .select()
      .from(schema.caja_arqueos)
      .where(eq(schema.caja_arqueos.caja_turno_id, cajaTurnoId))
      .orderBy(desc(schema.caja_arqueos.created_at))
  },

  async getAuditoriaByTurnoId(cajaTurnoId) {
    return db
      .select({
        id: schema.auditoria_caja_turnos.id,
        branch_id: schema.auditoria_caja_turnos.branch_id,
        caja_turno_id: schema.auditoria_caja_turnos.caja_turno_id,
        movimiento_id: schema.auditoria_caja_turnos.movimiento_id,
        usuario_id: schema.auditoria_caja_turnos.usuario_id,
        usuario_nombre: schema.usuarios.nombre,
        accion: schema.auditoria_caja_turnos.accion,
        saldo_anterior: schema.auditoria_caja_turnos.saldo_anterior,
        monto_afectado: schema.auditoria_caja_turnos.monto_afectado,
        saldo_nuevo: schema.auditoria_caja_turnos.saldo_nuevo,
        estado_anterior: schema.auditoria_caja_turnos.estado_anterior,
        estado_nuevo: schema.auditoria_caja_turnos.estado_nuevo,
        motivo: schema.auditoria_caja_turnos.motivo,
        metadata: schema.auditoria_caja_turnos.metadata,
        ip_origen: schema.auditoria_caja_turnos.ip_origen,
        created_at: schema.auditoria_caja_turnos.created_at
      })
      .from(schema.auditoria_caja_turnos)
      .leftJoin(schema.usuarios, eq(schema.auditoria_caja_turnos.usuario_id, schema.usuarios.id))
      .where(eq(schema.auditoria_caja_turnos.caja_turno_id, cajaTurnoId))
      .orderBy(desc(schema.auditoria_caja_turnos.created_at))
  }
}

module.exports = cajasRepository
