'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, or, desc, asc, sql, inArray, isNull } = require('drizzle-orm')
const { puedeAvanzarEstado } = require('../services/evolutionClient.service')

/**
 * Repositorio de Comunicaciones WhatsApp Evolution API (R149 - R156)
 * Opera exclusivamente sobre `conf_envio_whatsapp` y `notificaciones` (cero tablas nuevas).
 */
const whatsappRepository = {
  // ── Configuración Evolution API (conf_envio_whatsapp) ───────────────────────

  async listarConfiguraciones({ empresaId, branchId, esSuperAdmin = false }) {
    const conds = []
    if (!esSuperAdmin && empresaId) {
      conds.push(or(eq(schema.conf_envio_whatsapp.empresa_id, empresaId), isNull(schema.conf_envio_whatsapp.empresa_id)))
    }
    if (!esSuperAdmin && branchId) {
      conds.push(or(eq(schema.conf_envio_whatsapp.branch_id, branchId), isNull(schema.conf_envio_whatsapp.branch_id)))
    }
    return db
      .select()
      .from(schema.conf_envio_whatsapp)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(schema.conf_envio_whatsapp.updated_at))
  },

  async obtenerConfiguracionPorId(id) {
    const [row] = await db.select().from(schema.conf_envio_whatsapp).where(eq(schema.conf_envio_whatsapp.id, id)).limit(1)
    return row || null
  },

  // R149: Cascada Explícita (configId) -> Sucursal -> Empresa -> Global (NULL/NULL) -> Fallback SuperAdmin
  async resolverConfiguracionActiva({ empresaId = null, branchId = null, configId = null, esSuperAdmin = false }) {
    if (configId) {
      const conds = [eq(schema.conf_envio_whatsapp.id, configId), eq(schema.conf_envio_whatsapp.activo, true)]
      if (!esSuperAdmin && empresaId) {
        conds.push(or(eq(schema.conf_envio_whatsapp.empresa_id, empresaId), isNull(schema.conf_envio_whatsapp.empresa_id)))
      }
      const [explicitConf] = await db
        .select()
        .from(schema.conf_envio_whatsapp)
        .where(and(...conds))
        .limit(1)
      if (explicitConf) return explicitConf
    }
    if (branchId) {
      const [suc] = await db
        .select()
        .from(schema.conf_envio_whatsapp)
        .where(and(eq(schema.conf_envio_whatsapp.branch_id, branchId), eq(schema.conf_envio_whatsapp.activo, true)))
        .orderBy(desc(schema.conf_envio_whatsapp.updated_at))
        .limit(1)
      if (suc) return suc
    }
    if (empresaId) {
      const [emp] = await db
        .select()
        .from(schema.conf_envio_whatsapp)
        .where(
          and(
            eq(schema.conf_envio_whatsapp.empresa_id, empresaId),
            isNull(schema.conf_envio_whatsapp.branch_id),
            eq(schema.conf_envio_whatsapp.activo, true)
          )
        )
        .orderBy(desc(schema.conf_envio_whatsapp.updated_at))
        .limit(1)
      if (emp) return emp
    }
    const [globalConf] = await db
      .select()
      .from(schema.conf_envio_whatsapp)
      .where(
        and(
          isNull(schema.conf_envio_whatsapp.empresa_id),
          isNull(schema.conf_envio_whatsapp.branch_id),
          eq(schema.conf_envio_whatsapp.activo, true)
        )
      )
      .orderBy(desc(schema.conf_envio_whatsapp.updated_at))
      .limit(1)
    if (globalConf) return globalConf

    if (esSuperAdmin && !empresaId && !branchId) {
      const [anyActive] = await db
        .select()
        .from(schema.conf_envio_whatsapp)
        .where(eq(schema.conf_envio_whatsapp.activo, true))
        .orderBy(desc(schema.conf_envio_whatsapp.updated_at))
        .limit(1)
      if (anyActive) return anyActive
    }
    return null
  },

  async crearConfiguracion(data) {
    const [row] = await db.insert(schema.conf_envio_whatsapp).values(data).returning()
    return row
  },

  async actualizarConfiguracion(id, data) {
    const [row] = await db
      .update(schema.conf_envio_whatsapp)
      .set({ ...data, updated_at: new Date().toISOString() })
      .where(eq(schema.conf_envio_whatsapp.id, id))
      .returning()
    return row || null
  },

  async inactivarConfiguracion(id) {
    const [row] = await db
      .update(schema.conf_envio_whatsapp)
      .set({ activo: false, updated_at: new Date().toISOString() })
      .where(eq(schema.conf_envio_whatsapp.id, id))
      .returning()
    return row || null
  },

  // R156: Verificar si un apikey existe en alguna instancia activa de BD
  async existeApiKeyActiva(apikey) {
    if (!apikey) return false
    const [row] = await db
      .select({ id: schema.conf_envio_whatsapp.id })
      .from(schema.conf_envio_whatsapp)
      .where(and(eq(schema.conf_envio_whatsapp.apikey, String(apikey)), eq(schema.conf_envio_whatsapp.activo, true)))
      .limit(1)
    return Boolean(row)
  },

  // ── Envíos WhatsApp en `notificaciones` ─────────────────────────────────────

  async listarEnvios({ empresaId, branchId, esSuperAdmin = false, estadoEnvio, fechaDesde, fechaHasta, search, entidadId, limit = 100, offset = 0 }) {
    const conds = [inArray(schema.notificaciones.canal, ['WHATSAPP', 'AMBOS'])]

    if (!esSuperAdmin && branchId) conds.push(eq(schema.notificaciones.branch_id, branchId))
    if (!esSuperAdmin && empresaId) conds.push(eq(schema.notificaciones.empresa_id, empresaId))
    if (estadoEnvio) conds.push(eq(schema.notificaciones.estado_envio, String(estadoEnvio).toUpperCase()))
    if (entidadId) conds.push(eq(schema.notificaciones.entidad_id, entidadId))
    if (fechaDesde) conds.push(sql`${schema.notificaciones.created_at} >= ${fechaDesde}::timestamptz`)
    if (fechaHasta) conds.push(sql`${schema.notificaciones.created_at} <= (${fechaHasta}::date + interval '1 day' - interval '1 millisecond')`)
    if (search && String(search).trim()) {
      const q = `%${String(search).trim()}%`
      conds.push(
        or(
          sql`${schema.notificaciones.destinatario_whatsapp} ILIKE ${q}`,
          sql`${schema.notificaciones.titulo} ILIKE ${q}`,
          sql`${schema.notificaciones.mensaje} ILIKE ${q}`
        )
      )
    }

    return db
      .select()
      .from(schema.notificaciones)
      .where(and(...conds))
      .orderBy(desc(schema.notificaciones.created_at))
      .limit(limit)
      .offset(offset)
  },

  async resumenEnvios({ empresaId, branchId, esSuperAdmin = false, fechaDesde, fechaHasta }) {
    const conds = [inArray(schema.notificaciones.canal, ['WHATSAPP', 'AMBOS'])]
    if (!esSuperAdmin && branchId) conds.push(eq(schema.notificaciones.branch_id, branchId))
    if (!esSuperAdmin && empresaId) conds.push(eq(schema.notificaciones.empresa_id, empresaId))
    if (fechaDesde) conds.push(sql`${schema.notificaciones.created_at} >= ${fechaDesde}::timestamptz`)
    if (fechaHasta) conds.push(sql`${schema.notificaciones.created_at} <= (${fechaHasta}::date + interval '1 day' - interval '1 millisecond')`)

    const rows = await db
      .select({
        estado_envio: schema.notificaciones.estado_envio,
        total: sql`COUNT(*)::int`
      })
      .from(schema.notificaciones)
      .where(and(...conds))
      .groupBy(schema.notificaciones.estado_envio)

    const resumen = { PENDIENTE: 0, PROCESANDO: 0, ENVIADO: 0, ENTREGADO: 0, LEIDO: 0, FALLIDO: 0, CANCELADO: 0 }
    for (const r of rows) {
      if (r.estado_envio && r.estado_envio in resumen) {
        resumen[r.estado_envio] = Number(r.total || 0)
      }
    }
    return resumen
  },

  async insertarEnvio(row) {
    const [created] = await db.insert(schema.notificaciones).values(row).returning()
    return created
  },

  // R150: Transacción corta con FOR UPDATE SKIP LOCKED antes del HTTP call externo
  async adquirirEnvioParaProcesar(envioId) {
    return db.transaction(async (tx) => {
      const rows = await tx.execute(sql`
        SELECT *
        FROM notificaciones
        WHERE id = ${envioId}
          AND canal IN ('WHATSAPP', 'AMBOS')
        FOR UPDATE SKIP LOCKED
      `)
      const envio = Array.from(rows)[0]
      if (!envio) return null

      if (['ENVIADO', 'ENTREGADO', 'LEIDO', 'CANCELADO', 'PROCESANDO'].includes(envio.estado_envio)) {
        return null
      }

      const nextIntento = envio.estado_envio === 'FALLIDO' ? Number(envio.numero_intento || 0) + 1 : Math.max(1, Number(envio.numero_intento || 0))
      const [locked] = await tx
        .update(schema.notificaciones)
        .set({
          estado_envio: 'PROCESANDO',
          numero_intento: nextIntento,
          error_codigo: null,
          error_resumen: null,
          updated_at: new Date().toISOString()
        })
        .where(eq(schema.notificaciones.id, envioId))
        .returning()

      return locked || null
    })
  },

  async actualizarResultadoEnvio(envioId, patch) {
    const [updated] = await db
      .update(schema.notificaciones)
      .set({ ...patch, updated_at: new Date().toISOString() })
      .where(eq(schema.notificaciones.id, envioId))
      .returning()
    return updated || null
  },

  // R150: Cancelación atómica sin race condition
  async cancelarEnvioAtomico(envioId, { branchId, esSuperAdmin = false }) {
    const conds = [eq(schema.notificaciones.id, envioId), eq(schema.notificaciones.estado_envio, 'PENDIENTE')]
    if (!esSuperAdmin && branchId) conds.push(eq(schema.notificaciones.branch_id, branchId))

    const [updated] = await db
      .update(schema.notificaciones)
      .set({ estado_envio: 'CANCELADO', updated_at: new Date().toISOString() })
      .where(and(...conds))
      .returning()
    return updated || null
  },

  async obtenerPendientesCola({ branchId, esSuperAdmin = false, limite = 15 }) {
    const safeLimit = Math.min(Math.max(1, Number(limite) || 15), 50)
    const conds = [
      inArray(schema.notificaciones.canal, ['WHATSAPP', 'AMBOS']),
      eq(schema.notificaciones.estado_envio, 'PENDIENTE'),
      or(isNull(schema.notificaciones.programado_para), sql`${schema.notificaciones.programado_para} <= NOW()`)
    ]
    if (!esSuperAdmin && branchId) conds.push(eq(schema.notificaciones.branch_id, branchId))

    return db
      .select({ id: schema.notificaciones.id })
      .from(schema.notificaciones)
      .where(and(...conds))
      .orderBy(asc(schema.notificaciones.created_at))
      .limit(safeLimit)
  },

  // R153: Envíos ENVIADO/ENTREGADO de las últimas 48h (máx. 25) para sincronización de ticks
  async obtenerParaSincronizarTicks({ branchId = null, esSuperAdmin = false, limite = 25 }) {
    const conds = [
      inArray(schema.notificaciones.canal, ['WHATSAPP', 'AMBOS']),
      inArray(schema.notificaciones.estado_envio, ['ENVIADO', 'ENTREGADO']),
      sql`${schema.notificaciones.proveedor_referencia} IS NOT NULL`,
      sql`${schema.notificaciones.created_at} >= NOW() - interval '48 hours'`
    ]
    if (!esSuperAdmin && branchId) conds.push(eq(schema.notificaciones.branch_id, branchId))

    return db
      .select()
      .from(schema.notificaciones)
      .where(and(...conds))
      .orderBy(desc(schema.notificaciones.fecha_envio))
      .limit(Math.min(Math.max(1, Number(limite) || 25), 25))
  },

  async obtenerEnvioPorId(id) {
    const [row] = await db.select().from(schema.notificaciones).where(eq(schema.notificaciones.id, id)).limit(1)
    return row || null
  },

  async buscarPorProveedorReferencia(ref) {
    if (!ref) return null
    const [row] = await db
      .select()
      .from(schema.notificaciones)
      .where(eq(schema.notificaciones.proveedor_referencia, String(ref)))
      .limit(1)
    return row || null
  },

  // R153: Actualización estrictamente monotónica (nunca degrada ticks)
  async actualizarEstadoMonotonico(envio, estadoNuevo) {
    if (!envio || !puedeAvanzarEstado(envio.estado_envio, estadoNuevo)) {
      return { updated: false, envio }
    }
    const nowIso = new Date().toISOString()
    const patch = { estado_envio: estadoNuevo, updated_at: nowIso }
    if (estadoNuevo === 'ENTREGADO' && !envio.fecha_entrega) {
      patch.fecha_entrega = nowIso
    }
    if (estadoNuevo === 'LEIDO') {
      if (!envio.fecha_entrega) patch.fecha_entrega = nowIso
      if (!envio.fecha_lectura) patch.fecha_lectura = nowIso
    }

    const [updated] = await db
      .update(schema.notificaciones)
      .set(patch)
      .where(eq(schema.notificaciones.id, envio.id))
      .returning()

    return { updated: Boolean(updated), envio: updated || envio }
  },

  // R154: Ventana anti-spam configurable (default 48h)
  async existeEnvioEnVentanaAntiSpam({ entidadTipo, entidadId, destinatario, ventanaHoras = 48 }) {
    if (!entidadTipo || !entidadId) return false
    const conds = [
      eq(schema.notificaciones.entidad_tipo, entidadTipo),
      eq(schema.notificaciones.entidad_id, entidadId),
      inArray(schema.notificaciones.canal, ['WHATSAPP', 'AMBOS']),
      inArray(schema.notificaciones.estado_envio, ['PENDIENTE', 'ENVIADO', 'ENTREGADO', 'LEIDO']),
      sql`${schema.notificaciones.created_at} >= NOW() - (${ventanaHoras} || ' hours')::interval`
    ]
    if (destinatario) conds.push(eq(schema.notificaciones.destinatario_whatsapp, destinatario))

    const [row] = await db
      .select({ id: schema.notificaciones.id })
      .from(schema.notificaciones)
      .where(and(...conds))
      .limit(1)
    return Boolean(row)
  },

  // R152: Verificar si una venta vinculada fue anulada antes de despachar
  async verificarDocumentoAnulado({ entidadTipo, entidadId }) {
    if (!entidadTipo || !entidadId) return false
    if (entidadTipo === 'venta') {
      const [v] = await db
        .select({ estado: schema.ventas.estado })
        .from(schema.ventas)
        .where(eq(schema.ventas.id, entidadId))
        .limit(1)
      return Boolean(v && String(v.estado).toUpperCase() === 'ANULADO')
    }
    if (entidadTipo === 'movimiento_almacen') {
      const [m] = await db
        .select({ estado: schema.movimiento_almacen.estado })
        .from(schema.movimiento_almacen)
        .where(eq(schema.movimiento_almacen.id, entidadId))
        .limit(1)
      return Boolean(m && String(m.estado).toUpperCase() === 'ANULADO')
    }
    return false
  }
}

module.exports = whatsappRepository
