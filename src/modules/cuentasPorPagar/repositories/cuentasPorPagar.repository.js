'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, asc, desc, sql, inArray } = require('drizzle-orm')

/**
 * Repositorio de Cuentas por Pagar Centralizadas (R64, R76 - R86)
 */
const cuentasPorPagarRepository = {
  async listar({ branchId, esSuperAdmin = false, estado, proveedorId, origen, desde, hasta, soloVencidas = false, limit = 100, offset = 0 }) {
    const conds = []
    if (!esSuperAdmin && branchId) conds.push(eq(schema.cuentas_por_pagar.branch_id, branchId))
    if (estado && estado !== 'TODAS') conds.push(eq(schema.cuentas_por_pagar.estado, String(estado).toUpperCase()))
    if (proveedorId) conds.push(eq(schema.cuentas_por_pagar.id_proveedor, proveedorId))
    if (origen) conds.push(eq(schema.cuentas_por_pagar.origen, String(origen).toUpperCase()))
    if (desde) conds.push(sql`${schema.cuentas_por_pagar.fecha_emision} >= ${desde}::date`)
    if (hasta) conds.push(sql`${schema.cuentas_por_pagar.fecha_emision} <= ${hasta}::date`)
    if (soloVencidas) {
      conds.push(inArray(schema.cuentas_por_pagar.estado, ['PENDIENTE', 'PARCIAL']))
      conds.push(sql`${schema.cuentas_por_pagar.fecha_vencimiento} < CURRENT_DATE`)
    }

    return db
      .select({
        cxp: schema.cuentas_por_pagar,
        proveedor_razon_social: schema.proveedores.razon_social,
        proveedor_ruc: schema.proveedores.ruc
      })
      .from(schema.cuentas_por_pagar)
      .leftJoin(schema.proveedores, eq(schema.cuentas_por_pagar.id_proveedor, schema.proveedores.id))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(schema.cuentas_por_pagar.created_at))
      .limit(limit)
      .offset(offset)
  },

  async obtenerPorId(id) {
    const [row] = await db
      .select({
        cxp: schema.cuentas_por_pagar,
        proveedor_razon_social: schema.proveedores.razon_social,
        proveedor_ruc: schema.proveedores.ruc
      })
      .from(schema.cuentas_por_pagar)
      .leftJoin(schema.proveedores, eq(schema.cuentas_por_pagar.id_proveedor, schema.proveedores.id))
      .where(eq(schema.cuentas_por_pagar.id, id))
      .limit(1)
    if (!row) return null

    const detalles = await db
      .select({
        det: schema.cuentas_por_pagar_detalle,
        banco_nombre: schema.bancos.banco,
        banco_cuenta: schema.bancos.numero_cuenta
      })
      .from(schema.cuentas_por_pagar_detalle)
      .leftJoin(schema.bancos, eq(schema.cuentas_por_pagar_detalle.banco_id, schema.bancos.id))
      .where(eq(schema.cuentas_por_pagar_detalle.cuenta_por_pagar_id, id))
      .orderBy(asc(schema.cuentas_por_pagar_detalle.numero_cuota), asc(schema.cuentas_por_pagar_detalle.subcuota))

    return {
      ...row.cxp,
      proveedor_razon_social: row.proveedor_razon_social || null,
      proveedor_ruc: row.proveedor_ruc || null,
      detalles: detalles.map((d) => ({
        ...d.det,
        banco_nombre: d.banco_nombre || null,
        banco_cuenta: d.banco_cuenta || null
      }))
    }
  },

  // R76: Bloqueo pesimista FOR UPDATE sobre cabecera para evitar pagos concurrentes duplicados
  async obtenerCuentaForUpdateTx(tx, id) {
    const [row] = await tx
      .select()
      .from(schema.cuentas_por_pagar)
      .where(eq(schema.cuentas_por_pagar.id, id))
      .for('update')
      .limit(1)
    return row || null
  },

  async obtenerDetallesPorCuentaTx(tx, cuentaId) {
    return tx
      .select()
      .from(schema.cuentas_por_pagar_detalle)
      .where(eq(schema.cuentas_por_pagar_detalle.cuenta_por_pagar_id, cuentaId))
      .orderBy(asc(schema.cuentas_por_pagar_detalle.numero_cuota), asc(schema.cuentas_por_pagar_detalle.subcuota))
  },

  async obtenerDetalleForUpdateTx(tx, detalleId) {
    const [row] = await tx
      .select()
      .from(schema.cuentas_por_pagar_detalle)
      .where(eq(schema.cuentas_por_pagar_detalle.id, detalleId))
      .for('update')
      .limit(1)
    return row || null
  },

  // R86: Auditoría inmutable de Cuentas por Pagar (solo INSERT y SELECT)
  async insertarAuditoriaTx(tx, data) {
    const [row] = await tx.insert(schema.auditoria_cuentas_por_pagar).values(data).returning()
    return row
  },

  async listarAuditoria(cuentaId) {
    return db
      .select({
        aud: schema.auditoria_cuentas_por_pagar,
        usuario_nombre: schema.usuarios.nombre
      })
      .from(schema.auditoria_cuentas_por_pagar)
      .leftJoin(schema.usuarios, eq(schema.auditoria_cuentas_por_pagar.usuario_id, schema.usuarios.id))
      .where(eq(schema.auditoria_cuentas_por_pagar.cuenta_por_pagar_id, cuentaId))
      .orderBy(desc(schema.auditoria_cuentas_por_pagar.created_at))
  },

  // R81: Reporte de antigüedad de saldos (Por vencer, 1-15d, 16-30d, +30d)
  async obtenerAntiguedadSaldos({ branchId, esSuperAdmin = false, proveedorId = null }) {
    const branchFilter = !esSuperAdmin && branchId ? sql`AND c.branch_id = ${branchId}` : sql``
    const provFilter = proveedorId ? sql`AND c.id_proveedor = ${proveedorId}` : sql``
    const rows = await db.execute(sql`
      SELECT
        c.id_proveedor,
        p.razon_social AS proveedor_razon_social,
        p.ruc AS proveedor_ruc,
        c.id_moneda,
        COALESCE(SUM(CASE WHEN d.fecha_programada >= CURRENT_DATE THEN (d.monto - d.monto_pagado) ELSE 0 END), 0)::bigint AS por_vencer,
        COALESCE(SUM(CASE WHEN d.fecha_programada < CURRENT_DATE AND (CURRENT_DATE - d.fecha_programada) BETWEEN 1 AND 15 THEN (d.monto - d.monto_pagado) ELSE 0 END), 0)::bigint AS vencido_1_15,
        COALESCE(SUM(CASE WHEN d.fecha_programada < CURRENT_DATE AND (CURRENT_DATE - d.fecha_programada) BETWEEN 16 AND 30 THEN (d.monto - d.monto_pagado) ELSE 0 END), 0)::bigint AS vencido_16_30,
        COALESCE(SUM(CASE WHEN d.fecha_programada < CURRENT_DATE AND (CURRENT_DATE - d.fecha_programada) > 30 THEN (d.monto - d.monto_pagado) ELSE 0 END), 0)::bigint AS vencido_mas_30,
        COALESCE(SUM(d.monto - d.monto_pagado), 0)::bigint AS total_pendiente
      FROM cuentas_por_pagar_detalle d
      INNER JOIN cuentas_por_pagar c ON c.id = d.cuenta_por_pagar_id
      LEFT JOIN proveedores p ON p.id = c.id_proveedor
      WHERE c.estado IN ('PENDIENTE', 'PARCIAL')
        AND d.estado IN ('PENDIENTE', 'PARCIAL')
        ${branchFilter}
        ${provFilter}
      GROUP BY c.id_proveedor, p.razon_social, p.ruc, c.id_moneda
      ORDER BY total_pendiente DESC
    `)
    return Array.from(rows)
  },

  // R84: Reporte detallado contable (cuota por cuota y abono por abono, incluyendo ANULADO)
  async obtenerReporteDetallado({ branchId, esSuperAdmin = false, desde, hasta, estado, proveedorId }) {
    const conds = []
    if (!esSuperAdmin && branchId) conds.push(eq(schema.cuentas_por_pagar.branch_id, branchId))
    if (estado && estado !== 'TODAS') conds.push(eq(schema.cuentas_por_pagar.estado, String(estado).toUpperCase()))
    if (proveedorId) conds.push(eq(schema.cuentas_por_pagar.id_proveedor, proveedorId))
    if (desde) conds.push(sql`${schema.cuentas_por_pagar.fecha_emision} >= ${desde}::date`)
    if (hasta) conds.push(sql`${schema.cuentas_por_pagar.fecha_emision} <= ${hasta}::date`)

    return db
      .select({
        cuenta_id: schema.cuentas_por_pagar.id,
        origen: schema.cuentas_por_pagar.origen,
        id_moneda: schema.cuentas_por_pagar.id_moneda,
        fecha_emision: schema.cuentas_por_pagar.fecha_emision,
        cuenta_estado: schema.cuentas_por_pagar.estado,
        proveedor_razon_social: schema.proveedores.razon_social,
        proveedor_ruc: schema.proveedores.ruc,
        detalle_id: schema.cuentas_por_pagar_detalle.id,
        numero_cuota: schema.cuentas_por_pagar_detalle.numero_cuota,
        subcuota: schema.cuentas_por_pagar_detalle.subcuota,
        monto: schema.cuentas_por_pagar_detalle.monto,
        monto_pagado: schema.cuentas_por_pagar_detalle.monto_pagado,
        fecha_programada: schema.cuentas_por_pagar_detalle.fecha_programada,
        fecha_pago: schema.cuentas_por_pagar_detalle.fecha_pago,
        origen_fondo: schema.cuentas_por_pagar_detalle.origen_fondo,
        banco_nombre: schema.bancos.banco,
        banco_cuenta: schema.bancos.numero_cuenta,
        numero_operacion: schema.cuentas_por_pagar_detalle.numero_operacion,
        detalle_estado: schema.cuentas_por_pagar_detalle.estado,
        motivo_anulacion: schema.cuentas_por_pagar_detalle.motivo_anulacion
      })
      .from(schema.cuentas_por_pagar_detalle)
      .innerJoin(schema.cuentas_por_pagar, eq(schema.cuentas_por_pagar_detalle.cuenta_por_pagar_id, schema.cuentas_por_pagar.id))
      .leftJoin(schema.proveedores, eq(schema.cuentas_por_pagar.id_proveedor, schema.proveedores.id))
      .leftJoin(schema.bancos, eq(schema.cuentas_por_pagar_detalle.banco_id, schema.bancos.id))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(schema.cuentas_por_pagar.fecha_emision), asc(schema.cuentas_por_pagar_detalle.numero_cuota), asc(schema.cuentas_por_pagar_detalle.subcuota))
  },

  // R85: Bancos activos de la sucursal (y alta rápida en línea desde modal de pago)
  async listarBancos(branchId) {
    const conds = [eq(schema.bancos.activo, true)]
    if (branchId) conds.push(eq(schema.bancos.branch_id, branchId))
    return db
      .select()
      .from(schema.bancos)
      .where(and(...conds))
      .orderBy(asc(schema.bancos.banco))
  },

  async crearBancoTx(tx, { branchId, banco, numeroCuenta, cci = null, tipoMoneda = 'PEN', esDetraccion = false }) {
    const [created] = await tx
      .insert(schema.bancos)
      .values({
        branch_id: branchId,
        banco: String(banco).trim(),
        numero_cuenta: String(numeroCuenta).trim(),
        cci: cci ? String(cci).trim() : null,
        tipo_moneda: String(tipoMoneda || 'PEN').toUpperCase(),
        es_detraccion: Boolean(esDetraccion)
      })
      .returning()
    return created
  }
}

module.exports = cuentasPorPagarRepository
