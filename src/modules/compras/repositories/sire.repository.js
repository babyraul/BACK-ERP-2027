'use strict'

const { eq, and, desc, sql } = require('drizzle-orm')
const { db } = require('../../../db')
const schema = require('../../../db/schema')

class SireRepository {
  async obtenerCredencialesSucursal(branchId) {
    const [row] = await db
      .select({
        id: schema.sucursales.id,
        sire_ruc: schema.sucursales.sire_ruc,
        sire_usuario_sol: schema.sucursales.sire_usuario_sol,
        sire_clave_sol: schema.sucursales.sire_clave_sol,
        sire_client_id: schema.sucursales.sire_client_id,
        sire_client_secret: schema.sucursales.sire_client_secret,
        sire_ultimo_sync: schema.sucursales.sire_ultimo_sync,
      })
      .from(schema.sucursales)
      .where(eq(schema.sucursales.id, branchId))
      .limit(1)
    return row || null
  }

  async actualizarUltimoSync(branchId) {
    const [row] = await db
      .update(schema.sucursales)
      .set({
        sire_ultimo_sync: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .where(eq(schema.sucursales.id, branchId))
      .returning({ sire_ultimo_sync: schema.sucursales.sire_ultimo_sync })
    return row || null
  }

  async obtenerUltimoSync(branchId) {
    const [row] = await db
      .select({ sire_ultimo_sync: schema.sucursales.sire_ultimo_sync })
      .from(schema.sucursales)
      .where(eq(schema.sucursales.id, branchId))
      .limit(1)
    return row?.sire_ultimo_sync || null
  }

  async crearSyncJob({ branchId, periodo }) {
    const [job] = await db
      .insert(schema.sire_sync_jobs)
      .values({
        branch_id: branchId,
        periodo: String(periodo),
        estado: 'EN_COLA',
      })
      .returning()
    return job
  }

  async actualizarSyncJob(jobId, data) {
    const [job] = await db
      .update(schema.sire_sync_jobs)
      .set({
        ...data,
        updated_at: new Date().toISOString(),
      })
      .where(eq(schema.sire_sync_jobs.id, jobId))
      .returning()
    return job || null
  }

  async obtenerSyncJob(jobId, branchId) {
    const [job] = await db
      .select()
      .from(schema.sire_sync_jobs)
      .where(and(eq(schema.sire_sync_jobs.id, jobId), eq(schema.sire_sync_jobs.branch_id, branchId)))
      .limit(1)
    return job || null
  }

  async listarComprasSire({ branchId, periodo, estado }) {
    const conds = [eq(schema.compras_sire.branch_id, branchId)]
    if (periodo) conds.push(eq(schema.compras_sire.periodo, String(periodo)))
    if (estado && estado !== 'TODOS') {
      conds.push(eq(schema.compras_sire.estado_reconciliacion, String(estado).toUpperCase()))
    }

    const rows = await db
      .select()
      .from(schema.compras_sire)
      .where(and(...conds))
      .orderBy(desc(schema.compras_sire.fecha_emision), desc(schema.compras_sire.created_at))

    const sireUltimoSync = await this.obtenerUltimoSync(branchId)
    return { rows, sire_ultimo_sync: sireUltimoSync }
  }

  /**
   * UPSERT transaccional por (branch_id, proveedor_ruc, tipo_comprobante, serie, correlativo).
   * Actualiza montos y metadatos SIN sobrescribir estado_reconciliacion, orden_compra_id,
   * archivo_pdf ni archivo_xml.
   */
  async upsertComprasSireTx(tx, rows) {
    if (!Array.isArray(rows) || rows.length === 0) {
      return { ingresados: 0, actualizados: 0, records: [] }
    }

    let ingresados = 0
    let actualizados = 0
    const records = []

    for (const r of rows) {
      const result = await tx.execute(sql`
        INSERT INTO compras_sire (
          branch_id,
          periodo,
          proveedor_ruc,
          proveedor_nombre,
          tipo_comprobante,
          serie,
          correlativo,
          fecha_emision,
          fecha_vencimiento,
          monto_neto,
          monto_igv,
          monto_total,
          moneda,
          aplica_detraccion,
          tasa_detraccion,
          monto_detraccion,
          tipo_adquisicion,
          estado_reconciliacion,
          estado_descarga_archivos
        ) VALUES (
          ${r.branch_id},
          ${r.periodo},
          ${r.proveedor_ruc},
          ${r.proveedor_nombre},
          ${r.tipo_comprobante},
          ${r.serie},
          ${r.correlativo},
          ${r.fecha_emision},
          ${r.fecha_vencimiento},
          ${r.monto_neto},
          ${r.monto_igv},
          ${r.monto_total},
          ${r.moneda},
          ${r.aplica_detraccion},
          ${r.tasa_detraccion},
          ${r.monto_detraccion},
          ${r.tipo_adquisicion},
          'PENDIENTE',
          'PENDIENTE'
        )
        ON CONFLICT (branch_id, proveedor_ruc, tipo_comprobante, serie, correlativo)
        DO UPDATE SET
          periodo = EXCLUDED.periodo,
          proveedor_nombre = EXCLUDED.proveedor_nombre,
          fecha_emision = EXCLUDED.fecha_emision,
          fecha_vencimiento = EXCLUDED.fecha_vencimiento,
          monto_neto = EXCLUDED.monto_neto,
          monto_igv = EXCLUDED.monto_igv,
          monto_total = EXCLUDED.monto_total,
          moneda = EXCLUDED.moneda,
          aplica_detraccion = EXCLUDED.aplica_detraccion,
          tasa_detraccion = EXCLUDED.tasa_detraccion,
          monto_detraccion = EXCLUDED.monto_detraccion,
          tipo_adquisicion = EXCLUDED.tipo_adquisicion,
          updated_at = NOW()
        RETURNING *, (xmax = 0) AS inserted
      `)

      const row = Array.isArray(result) ? result[0] : result?.rows?.[0]
      if (row) {
        if (row.inserted) ingresados += 1
        else actualizados += 1
        records.push(row)
      }
    }

    return { ingresados, actualizados, records }
  }

  async obtenerCompraSirePorId(id, branchId) {
    const [row] = await db
      .select()
      .from(schema.compras_sire)
      .where(and(eq(schema.compras_sire.id, id), eq(schema.compras_sire.branch_id, branchId)))
      .limit(1)
    return row || null
  }

  async actualizarEstadoArchivos(id, branchId, { archivo_pdf, archivo_xml, estado_descarga_archivos }) {
    const patch = {
      estado_descarga_archivos,
      updated_at: new Date().toISOString(),
    }
    if (archivo_pdf !== undefined) patch.archivo_pdf = archivo_pdf
    if (archivo_xml !== undefined) patch.archivo_xml = archivo_xml

    const [row] = await db
      .update(schema.compras_sire)
      .set(patch)
      .where(and(eq(schema.compras_sire.id, id), eq(schema.compras_sire.branch_id, branchId)))
      .returning()
    return row || null
  }

  async tryAcquireSyncLock(lockKey) {
    const res = await db.execute(sql`SELECT pg_try_advisory_lock(hashtext(${lockKey})) AS acquired`)
    const row = Array.from(res)[0]
    return Boolean(row?.acquired)
  }

  async releaseSyncLock(lockKey) {
    const res = await db.execute(sql`SELECT pg_advisory_unlock(hashtext(${lockKey})) AS released`)
    const row = Array.from(res)[0]
    return Boolean(row?.released)
  }
}

module.exports = new SireRepository()
module.exports.SireRepository = SireRepository
