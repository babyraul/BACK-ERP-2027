'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, ne, desc, sql, inArray, gt, isNotNull } = require('drizzle-orm')

const SEVERIDAD_ORDER_SQL = sql`CASE ${schema.notificaciones.severidad} WHEN 'CRITICAL' THEN 1 WHEN 'WARNING' THEN 2 ELSE 3 END`

/**
 * Repositorio Enterprise de Notificaciones In-App (R142 - R148)
 */
const notificacionesRepository = {
  // R142 / R148: Aislamiento estricto por usuario_id y branch_id del active_acceso
  _buildScopeCondition({ userId, branchId, soloNoLeidas = false, tipo = null, categoria = null, severidad = null, estado = 'ACTIVA' }) {
    const conditions = []

    if (userId) {
      conditions.push(eq(schema.notificaciones.usuario_id, userId))
    }
    if (branchId) {
      conditions.push(eq(schema.notificaciones.branch_id, branchId))
    }
    if (estado && estado !== 'TODAS') {
      conditions.push(eq(schema.notificaciones.estado, String(estado).toUpperCase()))
    }
    if (soloNoLeidas) {
      conditions.push(eq(schema.notificaciones.leido, false))
    }
    if (tipo) {
      conditions.push(eq(schema.notificaciones.tipo, String(tipo).toLowerCase()))
    }
    if (categoria) {
      conditions.push(eq(schema.notificaciones.categoria, String(categoria).toUpperCase()))
    }
    if (severidad) {
      conditions.push(eq(schema.notificaciones.severidad, String(severidad).toUpperCase()))
    }

    return conditions.length > 0 ? and(...conditions) : undefined
  },

  async listar({ userId, branchId, leido, tipo, categoria, severidad, estado = 'ACTIVA', limit = 50, offset = 0 }) {
    const soloNoLeidas = leido === false || leido === 'false'
    const baseCond = this._buildScopeCondition({ userId, branchId, soloNoLeidas, tipo, categoria, severidad, estado })
    const whereClause =
      leido === true || leido === 'true'
        ? and(baseCond, eq(schema.notificaciones.leido, true))
        : baseCond

    return db
      .select()
      .from(schema.notificaciones)
      .where(whereClause)
      .orderBy(SEVERIDAD_ORDER_SQL, desc(schema.notificaciones.created_at))
      .limit(limit)
      .offset(offset)
  },

  // R147: Polling O(1) usando índice parcial idx_notificaciones_activas_usuario
  async contarNoLeidas({ userId, branchId }) {
    const whereClause = this._buildScopeCondition({ userId, branchId, soloNoLeidas: true, estado: 'ACTIVA' })
    const [row] = await db
      .select({ total: sql`COUNT(*)::int` })
      .from(schema.notificaciones)
      .where(whereClause)

    return Number(row?.total || 0)
  },

  // R145: Prioridad CRITICAL > WARNING > INFO, luego created_at DESC
  async obtenerUltimas({ userId, branchId, limit = 10 }) {
    const whereClause = this._buildScopeCondition({ userId, branchId, estado: 'ACTIVA' })
    return db
      .select()
      .from(schema.notificaciones)
      .where(whereClause)
      .orderBy(SEVERIDAD_ORDER_SQL, desc(schema.notificaciones.created_at))
      .limit(limit)
  },

  async marcarLeida(id, { userId, branchId }) {
    const scope = this._buildScopeCondition({ userId, branchId, estado: 'TODAS' })
    const whereClause = scope ? and(eq(schema.notificaciones.id, id), scope) : eq(schema.notificaciones.id, id)

    const [updated] = await db
      .update(schema.notificaciones)
      .set({ leido: true, leido_at: new Date().toISOString() })
      .where(whereClause)
      .returning()

    return updated || null
  },

  async marcarTodasLeidas({ userId, branchId }) {
    const whereClause = this._buildScopeCondition({ userId, branchId, soloNoLeidas: true, estado: 'ACTIVA' })
    const updated = await db
      .update(schema.notificaciones)
      .set({ leido: true, leido_at: new Date().toISOString() })
      .where(whereClause)
      .returning({ id: schema.notificaciones.id })

    return updated.length
  },

  async crear(data) {
    const [created] = await db
      .insert(schema.notificaciones)
      .values(data)
      .returning()

    return created
  },

  // R143: Inserción masiva idempotente respetando uq_notificaciones_dedup_activa
  async emitirIdempotente(rows = []) {
    if (!Array.isArray(rows) || rows.length === 0) return []
    return db
      .insert(schema.notificaciones)
      .values(rows)
      .onConflictDoNothing()
      .returning({ id: schema.notificaciones.id, usuario_id: schema.notificaciones.usuario_id })
  },

  // R142: Resolver destinatarios activos en una sucursal con al menos uno de los permisos requeridos
  async obtenerUsuariosPorPermisoBranch({ branchId, permisos = [] }) {
    if (!branchId) return []

    const accesos = await db
      .select({
        acceso_id: schema.usuario_accesos.id,
        usuario_id: schema.usuario_accesos.usuario_id,
        rol_id: schema.usuario_accesos.rol_id,
        es_super_admin: schema.usuarios.es_super_admin
      })
      .from(schema.usuario_accesos)
      .innerJoin(schema.usuarios, eq(schema.usuario_accesos.usuario_id, schema.usuarios.id))
      .where(
        and(
          eq(schema.usuario_accesos.branch_id, branchId),
          eq(schema.usuario_accesos.activo, true),
          eq(schema.usuarios.activo, true)
        )
      )

    if (accesos.length === 0) return []
    if (!Array.isArray(permisos) || permisos.length === 0) {
      return Array.from(new Set(accesos.map((a) => a.usuario_id)))
    }

    const permisosRows = await db
      .select({ id: schema.permisos.id, codigo: schema.permisos.codigo })
      .from(schema.permisos)
      .where(and(inArray(schema.permisos.codigo, permisos), eq(schema.permisos.activo, true)))
    const permIds = permisosRows.map((p) => p.id)

    const destinatarios = new Set()
    for (const acc of accesos) {
      if (acc.es_super_admin) destinatarios.add(acc.usuario_id)
    }

    if (permIds.length === 0) return Array.from(destinatarios)

    const rolIds = Array.from(new Set(accesos.map((a) => a.rol_id)))
    const accesoIds = accesos.map((a) => a.acceso_id)

    const [rolPerms, userOverrides] = await Promise.all([
      db
        .select({ rol_id: schema.rol_permisos.rol_id, permiso_id: schema.rol_permisos.permiso_id })
        .from(schema.rol_permisos)
        .where(and(inArray(schema.rol_permisos.rol_id, rolIds), inArray(schema.rol_permisos.permiso_id, permIds))),
      db
        .select({
          acceso_id: schema.usuario_permisos.acceso_id,
          permiso_id: schema.usuario_permisos.permiso_id,
          permitido: schema.usuario_permisos.permitido
        })
        .from(schema.usuario_permisos)
        .where(and(inArray(schema.usuario_permisos.acceso_id, accesoIds), inArray(schema.usuario_permisos.permiso_id, permIds)))
    ])

    const rolMap = new Map()
    for (const rp of rolPerms) {
      if (!rolMap.has(rp.rol_id)) rolMap.set(rp.rol_id, new Set())
      rolMap.get(rp.rol_id).add(rp.permiso_id)
    }

    const overrideMap = new Map()
    for (const uo of userOverrides) {
      if (!overrideMap.has(uo.acceso_id)) overrideMap.set(uo.acceso_id, new Map())
      overrideMap.get(uo.acceso_id).set(uo.permiso_id, Boolean(uo.permitido))
    }

    for (const acc of accesos) {
      if (destinatarios.has(acc.usuario_id)) continue
      const baseSet = rolMap.get(acc.rol_id) || new Set()
      const overrides = overrideMap.get(acc.acceso_id) || new Map()
      for (const pid of permIds) {
        const efectivo = overrides.has(pid) ? overrides.get(pid) : baseSet.has(pid)
        if (efectivo) {
          destinatarios.add(acc.usuario_id)
          break
        }
      }
    }

    return Array.from(destinatarios)
  },

  // R143: Cerrar tramos anteriores de un lote al escalar a un tramo superior
  async cerrarTramosPreviosLote({ loteId, claveActual }) {
    if (!loteId || !claveActual) return 0
    const rows = await db
      .update(schema.notificaciones)
      .set({ estado: 'ATENDIDA', leido: true, atendida_at: new Date().toISOString() })
      .where(
        and(
          eq(schema.notificaciones.entidad_tipo, 'lote'),
          eq(schema.notificaciones.entidad_id, loteId),
          eq(schema.notificaciones.categoria, 'VENCIMIENTO_LOTE'),
          eq(schema.notificaciones.estado, 'ACTIVA'),
          ne(schema.notificaciones.clave_deduplicacion, claveActual)
        )
      )
      .returning({ id: schema.notificaciones.id })
    return rows.length
  },

  // R144: Auto-resolución de alertas por entidad (Self-Healing)
  async autoResolverPorEntidad({ entidadTipo, entidadId, categoria = null }) {
    if (!entidadTipo || !entidadId) return 0
    const conds = [
      eq(schema.notificaciones.entidad_tipo, entidadTipo),
      eq(schema.notificaciones.entidad_id, entidadId),
      eq(schema.notificaciones.estado, 'ACTIVA')
    ]
    if (categoria) {
      conds.push(eq(schema.notificaciones.categoria, categoria))
    }
    const rows = await db
      .update(schema.notificaciones)
      .set({ estado: 'ATENDIDA', leido: true, atendida_at: new Date().toISOString() })
      .where(and(...conds))
      .returning({ id: schema.notificaciones.id })
    return rows.length
  },

  // R144: Auto-resolver alertas de lotes ya agotados (cantidad_disponible <= 0)
  async autoResolverLotesAgotados() {
    const res = await db.execute(sql`
      UPDATE notificaciones n
      SET estado = 'ATENDIDA', leido = true, atendida_at = NOW()
      FROM lotes l
      WHERE n.entidad_tipo = 'lote'
        AND n.entidad_id = l.id
        AND n.estado = 'ACTIVA'
        AND l.cantidad_disponible <= 0
    `)
    return res.count || 0
  },

  // R143: Consultar lotes activos con fecha de vencimiento para evaluación
  async obtenerLotesConVencimiento({ branchId = null } = {}) {
    const conds = [
      gt(schema.lotes.cantidad_disponible, 0),
      isNotNull(schema.lotes.fecha_vencimiento),
      eq(schema.productos.activo, true)
    ]
    if (branchId) {
      conds.push(eq(schema.lotes.branch_id, branchId))
    }

    return db
      .select({
        lote_id: schema.lotes.id,
        empresa_id: schema.lotes.empresa_id,
        branch_id: schema.lotes.branch_id,
        almacen_id: schema.lotes.almacen_id,
        producto_id: schema.lotes.producto_id,
        codigo_lote: schema.lotes.codigo_lote,
        fecha_vencimiento: schema.lotes.fecha_vencimiento,
        cantidad_disponible: schema.lotes.cantidad_disponible,
        producto_nombre: schema.productos.nombre,
        dias_alerta_vencimiento: schema.productos.dias_alerta_vencimiento
      })
      .from(schema.lotes)
      .innerJoin(schema.productos, eq(schema.lotes.producto_id, schema.productos.id))
      .where(and(...conds))
  },

  // R119: Consultar productos activos con stock_minimo > 0 y su saldo consolidado por almacén
  async obtenerProductosConStockMinimo({ branchId = null } = {}) {
    const branchFilter = branchId ? sql`AND sa.branch_id = ${branchId}` : sql``
    const rows = await db.execute(sql`
      SELECT
        sa.branch_id,
        sa.almacen_id,
        p.empresa_id,
        p.id AS producto_id,
        p.nombre AS producto_nombre,
        p.stock_minimo,
        COALESCE(SUM(sa.saldo_actual), 0)::bigint AS saldo_total_base
      FROM stock_actual sa
      INNER JOIN productos p ON p.id = sa.producto_id
      WHERE p.activo = true
        AND p.es_combo = false
        AND COALESCE(p.stock_minimo, 0) > 0
        ${branchFilter}
      GROUP BY sa.branch_id, sa.almacen_id, p.empresa_id, p.id, p.nombre, p.stock_minimo
    `)
    return Array.from(rows)
  },

  // R147: Purga periódica de notificaciones antiguas (>90 días) o expiradas
  async purgarAntiguas({ diasRetencion = 90 } = {}) {
    const res = await db.execute(sql`
      DELETE FROM notificaciones
      WHERE (
        (estado IN ('ATENDIDA', 'EXPIRADA') OR leido = true)
        AND created_at < NOW() - (${diasRetencion} || ' days')::interval
      )
      OR (expires_at IS NOT NULL AND expires_at < NOW())
    `)
    return res.count || 0
  },

  // R146: Advisory lock de PostgreSQL para exclusividad en clúster PM2
  async tryAcquireWorkerLock(lockKey = 9146001) {
    const res = await db.execute(sql`SELECT pg_try_advisory_lock(${lockKey}) AS acquired`)
    const row = Array.from(res)[0]
    return Boolean(row?.acquired)
  },

  async releaseWorkerLock(lockKey = 9146001) {
    await db.execute(sql`SELECT pg_advisory_unlock(${lockKey})`)
  },

  // R200: Consultar vales provisionales de Caja Chica vencidos sin rendir
  async obtenerValesVencidosCajaChica({ branchId = null, hoyStr }) {
    const branchFilter = branchId ? sql`AND v.branch_id = ${branchId}` : sql``
    const rows = await db.execute(sql`
      SELECT
        v.id AS vale_id,
        v.branch_id,
        s.empresa_id,
        v.caja_chica_id,
        v.caja_chica_sesion_id,
        v.correlativo,
        v.beneficiario_nombre,
        v.monto_entregado,
        v.fecha_limite,
        cc.nombre AS caja_nombre
      FROM caja_chica_vales v
      INNER JOIN caja_chica cc ON cc.id = v.caja_chica_id
      INNER JOIN sucursales s ON s.id = v.branch_id
      WHERE v.estado = 'ENTREGADO'
        AND v.fecha_limite < ${hoyStr}::date
        ${branchFilter}
    `)
    return Array.from(rows)
  }
}

module.exports = notificacionesRepository
