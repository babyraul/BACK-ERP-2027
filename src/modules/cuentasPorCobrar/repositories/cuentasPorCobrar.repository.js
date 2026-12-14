'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, asc, desc, sql, inArray } = require('drizzle-orm')

/**
 * Repositorio de Cuentas por Cobrar (R170 - R173)
 */
const cuentasPorCobrarRepository = {
  async listar({ branchId, esSuperAdmin = false, estado, clienteId, desde, hasta, soloVencidas = false, limit = 100, offset = 0 }) {
    const conds = []
    if (!esSuperAdmin && branchId) conds.push(eq(schema.cuentas_por_cobrar.branch_id, branchId))
    if (estado && estado !== 'TODAS') conds.push(eq(schema.cuentas_por_cobrar.estado, String(estado).toUpperCase()))
    if (clienteId) conds.push(eq(schema.cuentas_por_cobrar.cliente_id, clienteId))
    if (desde) conds.push(sql`${schema.cuentas_por_cobrar.fecha_emision} >= ${desde}::date`)
    if (hasta) conds.push(sql`${schema.cuentas_por_cobrar.fecha_emision} <= ${hasta}::date`)
    if (soloVencidas) {
      conds.push(inArray(schema.cuentas_por_cobrar.estado, ['PENDIENTE', 'PARCIAL']))
      conds.push(sql`${schema.cuentas_por_cobrar.fecha_vencimiento} < CURRENT_DATE`)
    }

    return db
      .select({
        cxc: schema.cuentas_por_cobrar,
        cliente_nombre: schema.clientes.nombre_razon_social,
        cliente_documento: schema.clientes.numero_documento,
        venta_serie: schema.ventas.serie,
        venta_correlativo: schema.ventas.correlativo,
        venta_tipo_comprobante_id: schema.ventas.tipo_comprobante_id
      })
      .from(schema.cuentas_por_cobrar)
      .leftJoin(schema.clientes, eq(schema.cuentas_por_cobrar.cliente_id, schema.clientes.id))
      .leftJoin(schema.ventas, eq(schema.cuentas_por_cobrar.venta_id, schema.ventas.id))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(schema.cuentas_por_cobrar.created_at))
      .limit(limit)
      .offset(offset)
  },

  async obtenerPorId(id) {
    const [row] = await db
      .select({
        cxc: schema.cuentas_por_cobrar,
        cliente_nombre: schema.clientes.nombre_razon_social,
        cliente_documento: schema.clientes.numero_documento,
        venta_serie: schema.ventas.serie,
        venta_correlativo: schema.ventas.correlativo,
        venta_tipo_comprobante_id: schema.ventas.tipo_comprobante_id
      })
      .from(schema.cuentas_por_cobrar)
      .leftJoin(schema.clientes, eq(schema.cuentas_por_cobrar.cliente_id, schema.clientes.id))
      .leftJoin(schema.ventas, eq(schema.cuentas_por_cobrar.venta_id, schema.ventas.id))
      .where(eq(schema.cuentas_por_cobrar.id, id))
      .limit(1)
    if (!row) return null

    const detalles = await db
      .select({
        det: schema.cuentas_por_cobrar_detalle,
        banco_nombre: schema.bancos.banco,
        banco_cuenta: schema.bancos.numero_cuenta
      })
      .from(schema.cuentas_por_cobrar_detalle)
      .leftJoin(schema.bancos, eq(schema.cuentas_por_cobrar_detalle.banco_id, schema.bancos.id))
      .where(eq(schema.cuentas_por_cobrar_detalle.cuenta_por_cobrar_id, id))
      .orderBy(asc(schema.cuentas_por_cobrar_detalle.numero_cuota), asc(schema.cuentas_por_cobrar_detalle.subcuota))

    return {
      ...row.cxc,
      cliente_nombre: row.cliente_nombre || null,
      cliente_documento: row.cliente_documento || null,
      venta_numero: row.venta_serie
        ? `${row.venta_serie}-${String(row.venta_correlativo || 0).padStart(8, '0')}`
        : null,
      venta_tipo_comprobante_id: row.venta_tipo_comprobante_id || null,
      detalles: detalles.map((d) => ({
        ...d.det,
        banco_nombre: d.banco_nombre || null,
        banco_cuenta: d.banco_cuenta || null
      }))
    }
  },

  async obtenerCuentaForUpdateTx(tx, id) {
    const [row] = await tx
      .select()
      .from(schema.cuentas_por_cobrar)
      .where(eq(schema.cuentas_por_cobrar.id, id))
      .for('update')
      .limit(1)
    return row || null
  },

  async obtenerCuentaPorVentaForUpdateTx(tx, ventaId) {
    const [row] = await tx
      .select()
      .from(schema.cuentas_por_cobrar)
      .where(eq(schema.cuentas_por_cobrar.venta_id, ventaId))
      .for('update')
      .limit(1)
    return row || null
  },

  async obtenerDetallesPorCuentaTx(tx, cuentaId) {
    return tx
      .select()
      .from(schema.cuentas_por_cobrar_detalle)
      .where(eq(schema.cuentas_por_cobrar_detalle.cuenta_por_cobrar_id, cuentaId))
      .orderBy(asc(schema.cuentas_por_cobrar_detalle.numero_cuota), asc(schema.cuentas_por_cobrar_detalle.subcuota))
  },

  async obtenerDetalleForUpdateTx(tx, detalleId) {
    const [row] = await tx
      .select()
      .from(schema.cuentas_por_cobrar_detalle)
      .where(eq(schema.cuentas_por_cobrar_detalle.id, detalleId))
      .for('update')
      .limit(1)
    return row || null
  },

  async insertarAuditoriaTx(tx, data) {
    const [row] = await tx.insert(schema.auditoria_cuentas_por_cobrar).values(data).returning()
    return row
  },

  async listarAuditoria(cuentaId) {
    return db
      .select({
        aud: schema.auditoria_cuentas_por_cobrar,
        usuario_nombre: schema.usuarios.nombre
      })
      .from(schema.auditoria_cuentas_por_cobrar)
      .leftJoin(schema.usuarios, eq(schema.auditoria_cuentas_por_cobrar.usuario_id, schema.usuarios.id))
      .where(eq(schema.auditoria_cuentas_por_cobrar.cuenta_por_cobrar_id, cuentaId))
      .orderBy(desc(schema.auditoria_cuentas_por_cobrar.created_at))
  },

  async obtenerAntiguedadSaldos({ branchId, esSuperAdmin = false, clienteId = null }) {
    const branchFilter = !esSuperAdmin && branchId ? sql`AND c.branch_id = ${branchId}` : sql``
    const cliFilter = clienteId ? sql`AND c.cliente_id = ${clienteId}` : sql``
    const rows = await db.execute(sql`
      SELECT
        c.cliente_id,
        cl.nombre_razon_social AS cliente_nombre,
        cl.numero_documento AS cliente_documento,
        c.moneda,
        COALESCE(SUM(CASE WHEN d.fecha_programada >= CURRENT_DATE THEN (d.monto - d.monto_cobrado) ELSE 0 END), 0)::bigint AS por_vencer,
        COALESCE(SUM(CASE WHEN d.fecha_programada < CURRENT_DATE AND (CURRENT_DATE - d.fecha_programada) BETWEEN 1 AND 15 THEN (d.monto - d.monto_cobrado) ELSE 0 END), 0)::bigint AS vencido_1_15,
        COALESCE(SUM(CASE WHEN d.fecha_programada < CURRENT_DATE AND (CURRENT_DATE - d.fecha_programada) BETWEEN 16 AND 30 THEN (d.monto - d.monto_cobrado) ELSE 0 END), 0)::bigint AS vencido_16_30,
        COALESCE(SUM(CASE WHEN d.fecha_programada < CURRENT_DATE AND (CURRENT_DATE - d.fecha_programada) > 30 THEN (d.monto - d.monto_cobrado) ELSE 0 END), 0)::bigint AS vencido_mas_30,
        COALESCE(SUM(d.monto - d.monto_cobrado), 0)::bigint AS total_pendiente
      FROM cuentas_por_cobrar_detalle d
      INNER JOIN cuentas_por_cobrar c ON c.id = d.cuenta_por_cobrar_id
      LEFT JOIN clientes cl ON cl.id = c.cliente_id
      WHERE c.estado IN ('PENDIENTE', 'PARCIAL')
        AND d.estado IN ('PENDIENTE', 'PARCIAL')
        ${branchFilter}
        ${cliFilter}
      GROUP BY c.cliente_id, cl.nombre_razon_social, cl.numero_documento, c.moneda
      ORDER BY total_pendiente DESC
    `)
    return Array.from(rows)
  },

  async obtenerReporteDetallado({ branchId, esSuperAdmin = false, desde, hasta, estado, clienteId }) {
    const conds = []
    if (!esSuperAdmin && branchId) conds.push(eq(schema.cuentas_por_cobrar.branch_id, branchId))
    if (estado && estado !== 'TODAS') conds.push(eq(schema.cuentas_por_cobrar.estado, String(estado).toUpperCase()))
    if (clienteId) conds.push(eq(schema.cuentas_por_cobrar.cliente_id, clienteId))
    if (desde) conds.push(sql`${schema.cuentas_por_cobrar.fecha_emision} >= ${desde}::date`)
    if (hasta) conds.push(sql`${schema.cuentas_por_cobrar.fecha_emision} <= ${hasta}::date`)

    return db
      .select({
        cuenta_id: schema.cuentas_por_cobrar.id,
        venta_id: schema.cuentas_por_cobrar.venta_id,
        venta_serie: schema.ventas.serie,
        venta_correlativo: schema.ventas.correlativo,
        moneda: schema.cuentas_por_cobrar.moneda,
        fecha_emision: schema.cuentas_por_cobrar.fecha_emision,
        cuenta_estado: schema.cuentas_por_cobrar.estado,
        cliente_nombre: schema.clientes.nombre_razon_social,
        cliente_documento: schema.clientes.numero_documento,
        detalle_id: schema.cuentas_por_cobrar_detalle.id,
        numero_cuota: schema.cuentas_por_cobrar_detalle.numero_cuota,
        subcuota: schema.cuentas_por_cobrar_detalle.subcuota,
        monto: schema.cuentas_por_cobrar_detalle.monto,
        monto_cobrado: schema.cuentas_por_cobrar_detalle.monto_cobrado,
        fecha_programada: schema.cuentas_por_cobrar_detalle.fecha_programada,
        fecha_pago: schema.cuentas_por_cobrar_detalle.fecha_pago,
        destino_fondo: schema.cuentas_por_cobrar_detalle.destino_fondo,
        banco_nombre: schema.bancos.banco,
        banco_cuenta: schema.bancos.numero_cuenta,
        numero_operacion: schema.cuentas_por_cobrar_detalle.numero_operacion,
        detalle_estado: schema.cuentas_por_cobrar_detalle.estado,
        motivo_anulacion: schema.cuentas_por_cobrar_detalle.motivo_anulacion
      })
      .from(schema.cuentas_por_cobrar_detalle)
      .innerJoin(schema.cuentas_por_cobrar, eq(schema.cuentas_por_cobrar_detalle.cuenta_por_cobrar_id, schema.cuentas_por_cobrar.id))
      .leftJoin(schema.clientes, eq(schema.cuentas_por_cobrar.cliente_id, schema.clientes.id))
      .leftJoin(schema.ventas, eq(schema.cuentas_por_cobrar.venta_id, schema.ventas.id))
      .leftJoin(schema.bancos, eq(schema.cuentas_por_cobrar_detalle.banco_id, schema.bancos.id))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(schema.cuentas_por_cobrar.fecha_emision), asc(schema.cuentas_por_cobrar_detalle.numero_cuota), asc(schema.cuentas_por_cobrar_detalle.subcuota))
  },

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

module.exports = cuentasPorCobrarRepository
