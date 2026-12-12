'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, asc, desc, sql, inArray } = require('drizzle-orm')

/**
 * Repositorio de Kárdex Tributario Valorizado — Formato 13.1 SUNAT (R97 - R112)
 */
const kardexTributarioRepository = {
  // R98: Encolado atómico dentro de la misma db.transaction del POS / Almacén
  async encolarOutboxTx(tx, row) {
    const inserted = await tx
      .insert(schema.kardex_tributario_outbox)
      .values(row)
      .onConflictDoNothing()
      .returning({ id: schema.kardex_tributario_outbox.id })
    return inserted[0] || null
  },

  // Encolado masivo en outbox dentro de transacción (para cargas masivas de alto volumen)
  async encolarOutboxBulkTx(tx, rows = []) {
    if (!rows.length) return []
    return tx
      .insert(schema.kardex_tributario_outbox)
      .values(rows)
      .onConflictDoNothing()
      .returning({ id: schema.kardex_tributario_outbox.id })
  },

  // R99: Tomar micro-lotes con FOR UPDATE SKIP LOCKED (escalado horizontal PM2 sin colisiones)
  async tomarLoteOutboxForUpdateTx(tx, limite = 200) {
    const safeLimit = Math.min(Math.max(1, Number(limite) || 200), 500)
    const rows = await tx.execute(sql`
      SELECT *
      FROM kardex_tributario_outbox
      WHERE estado = 'PENDIENTE'
      ORDER BY fecha_documento ASC, id ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${safeLimit}
    `)
    return Array.from(rows)
  },

  // R101 / R106: Obtener o inicializar periodo contable (heredando método del ejercicio fiscal)
  async obtenerOCrearPeriodoTx(tx, { empresaId, branchId, fechaDocumento }) {
    const dt = new Date(fechaDocumento)
    const anio = dt.getUTCFullYear()
    const mes = dt.getUTCMonth() + 1
    const periodoSunat = `${anio}${String(mes).padStart(2, '0')}00`

    const [existente] = await tx
      .select()
      .from(schema.kardex_periodos)
      .where(
        and(
          eq(schema.kardex_periodos.empresa_id, empresaId),
          eq(schema.kardex_periodos.branch_id, branchId),
          eq(schema.kardex_periodos.ejercicio_anio, anio),
          eq(schema.kardex_periodos.periodo_mes, mes)
        )
      )
      .limit(1)

    if (existente) return existente

    // Heredar método del mismo ejercicio si ya existe otro mes del mismo año (Art. 62 LIR, R101)
    const [otroMesMismoAnio] = await tx
      .select({ metodo_valuacion: schema.kardex_periodos.metodo_valuacion })
      .from(schema.kardex_periodos)
      .where(and(eq(schema.kardex_periodos.empresa_id, empresaId), eq(schema.kardex_periodos.ejercicio_anio, anio)))
      .limit(1)

    const metodo = otroMesMismoAnio?.metodo_valuacion || 'PROMEDIO_PONDERADO'
    const [creado] = await tx
      .insert(schema.kardex_periodos)
      .values({
        empresa_id: empresaId,
        branch_id: branchId,
        ejercicio_anio: anio,
        periodo_mes: mes,
        periodo_sunat: periodoSunat,
        metodo_valuacion: metodo,
        estado: 'ABIERTO'
      })
      .returning()

    return creado
  },

  // R99 / R102: Bloquear snapshot O(1) de saldo tributario por (branch_id, almacen_id, producto_id)
  async obtenerOCrearSaldoForUpdateTx(tx, { empresaId, branchId, almacenId, productoId }) {
    const rows = await tx
      .select()
      .from(schema.kardex_tributario_saldo)
      .where(
        and(
          eq(schema.kardex_tributario_saldo.branch_id, branchId),
          eq(schema.kardex_tributario_saldo.almacen_id, almacenId),
          eq(schema.kardex_tributario_saldo.producto_id, productoId)
        )
      )
      .for('update')
      .limit(1)

    if (rows[0]) return rows[0]

    const [nuevo] = await tx
      .insert(schema.kardex_tributario_saldo)
      .values({
        empresa_id: empresaId,
        branch_id: branchId,
        almacen_id: almacenId,
        producto_id: productoId,
        saldo_fisico_tributario: 0,
        costo_promedio_actual: 0,
        costo_total_actual: 0,
        ultima_secuencia_kardex: 0,
        requiere_recalculo: false
      })
      .returning()

    return nuevo
  },

  // R103: Capas PEPS/FIFO activas en orden cronológico estricto (índice parcial WHERE estado = 'ACTIVA')
  async obtenerCapasActivasFifoForUpdateTx(tx, { branchId, almacenId, productoId }) {
    return tx
      .select()
      .from(schema.kardex_capas_fifo)
      .where(
        and(
          eq(schema.kardex_capas_fifo.branch_id, branchId),
          eq(schema.kardex_capas_fifo.almacen_id, almacenId),
          eq(schema.kardex_capas_fifo.producto_id, productoId),
          eq(schema.kardex_capas_fifo.estado, 'ACTIVA')
        )
      )
      .orderBy(asc(schema.kardex_capas_fifo.fecha_ingreso), asc(schema.kardex_capas_fifo.secuencia_kardex), asc(schema.kardex_capas_fifo.id))
      .for('update')
  },

  // R104 / R110: Buscar movimiento original en kardex_tributario para heredar costo histórico exacto
  async buscarAsientoOrigenTx(tx, { documentoId, productoId, stockOperativoId = null }) {
    const conds = [eq(schema.kardex_tributario.producto_id, productoId), eq(schema.kardex_tributario.tipo_mov, 2)]
    if (stockOperativoId) {
      conds.push(eq(schema.kardex_tributario.stock_operativo_id, stockOperativoId))
    } else if (documentoId) {
      conds.push(eq(schema.kardex_tributario.documento_id, documentoId))
    } else {
      return null
    }

    const [row] = await tx
      .select()
      .from(schema.kardex_tributario)
      .where(and(...conds))
      .orderBy(desc(schema.kardex_tributario.secuencia_kardex))
      .limit(1)
    return row || null
  },

  async obtenerConsumoCapasSalidaTx(tx, kardexSalidaId) {
    return tx
      .select()
      .from(schema.kardex_consumo_capas)
      .where(eq(schema.kardex_consumo_capas.kardex_salida_id, kardexSalidaId))
  },

  // ── Consultas de Reportes, Excepciones y Conciliación ──────────────────────

  async listarKardexValorizado({ branchId, almacenId, productoId, fechaDesde, fechaHasta, limit = 200, offset = 0 }) {
    const conds = [eq(schema.kardex_tributario.branch_id, branchId)]
    if (almacenId) conds.push(eq(schema.kardex_tributario.almacen_id, almacenId))
    if (productoId) conds.push(eq(schema.kardex_tributario.producto_id, productoId))
    if (fechaDesde) conds.push(sql`${schema.kardex_tributario.fecha_documento} >= ${fechaDesde}::timestamp`)
    if (fechaHasta) conds.push(sql`${schema.kardex_tributario.fecha_documento} <= (${fechaHasta}::date + interval '1 day' - interval '1 millisecond')`)

    return db
      .select({
        kt: schema.kardex_tributario,
        producto_codigo: schema.productos.codigo,
        producto_nombre: schema.productos.nombre,
        tipo_existencia: schema.productos.tipo_existencia,
        unidad_medida_id: schema.productos.unidad_medida_id
      })
      .from(schema.kardex_tributario)
      .innerJoin(schema.productos, eq(schema.kardex_tributario.producto_id, schema.productos.id))
      .where(and(...conds))
      .orderBy(asc(schema.kardex_tributario.fecha_documento), asc(schema.kardex_tributario.secuencia_kardex))
      .limit(limit)
      .offset(offset)
  },

  // R110: Bandeja de excepciones contables (outbox en estado ERROR)
  async listarExcepcionesOutbox({ branchId, esSuperAdmin = false, limit = 100 }) {
    const conds = [eq(schema.kardex_tributario_outbox.estado, 'ERROR')]
    if (!esSuperAdmin && branchId) conds.push(eq(schema.kardex_tributario_outbox.branch_id, branchId))

    return db
      .select({
        outbox: schema.kardex_tributario_outbox,
        producto_nombre: schema.productos.nombre,
        producto_codigo: schema.productos.codigo
      })
      .from(schema.kardex_tributario_outbox)
      .leftJoin(schema.productos, eq(schema.kardex_tributario_outbox.producto_id, schema.productos.id))
      .where(and(...conds))
      .orderBy(desc(schema.kardex_tributario_outbox.created_at))
      .limit(limit)
  },

  async reencolarExcepcion(outboxId, { branchId, esSuperAdmin = false }) {
    const conds = [eq(schema.kardex_tributario_outbox.id, Number(outboxId)), eq(schema.kardex_tributario_outbox.estado, 'ERROR')]
    if (!esSuperAdmin && branchId) conds.push(eq(schema.kardex_tributario_outbox.branch_id, branchId))

    const [updated] = await db
      .update(schema.kardex_tributario_outbox)
      .set({ estado: 'PENDIENTE', ultimo_error: null, intentos: 0 })
      .where(and(...conds))
      .returning()
    return updated || null
  },

  // R97 / R112: Conciliación Operativo (stock_actual) vs Tributario (kardex_tributario_saldo)
  async obtenerConciliacionFisicoVsTributario({ branchId, almacenId = null }) {
    const almFilterOp = almacenId ? sql`AND sa.almacen_id = ${almacenId}` : sql``
    const almFilterTr = almacenId ? sql`AND kts.almacen_id = ${almacenId}` : sql``
    const rows = await db.execute(sql`
      WITH operativo AS (
        SELECT sa.almacen_id, sa.producto_id, COALESCE(SUM(sa.saldo_actual), 0)::bigint AS saldo_fisico_operativo
        FROM stock_actual sa
        WHERE sa.branch_id = ${branchId} ${almFilterOp}
        GROUP BY sa.almacen_id, sa.producto_id
      ),
      tributario AS (
        SELECT kts.almacen_id, kts.producto_id, kts.saldo_fisico_tributario, kts.costo_promedio_actual, kts.costo_total_actual, kts.requiere_recalculo
        FROM kardex_tributario_saldo kts
        WHERE kts.branch_id = ${branchId} ${almFilterTr}
      )
      SELECT
        COALESCE(o.almacen_id, t.almacen_id) AS almacen_id,
        COALESCE(o.producto_id, t.producto_id) AS producto_id,
        p.codigo AS producto_codigo,
        p.nombre AS producto_nombre,
        p.unidad_medida_id,
        COALESCE(o.saldo_fisico_operativo, 0)::bigint AS saldo_fisico_operativo,
        COALESCE(t.saldo_fisico_tributario, 0)::bigint AS saldo_fisico_tributario,
        (COALESCE(o.saldo_fisico_operativo, 0) - COALESCE(t.saldo_fisico_tributario, 0))::bigint AS brecha_base,
        COALESCE(t.costo_promedio_actual, 0)::bigint AS costo_promedio_actual,
        COALESCE(t.costo_total_actual, 0)::bigint AS costo_total_actual,
        COALESCE(t.requiere_recalculo, false) AS requiere_recalculo
      FROM operativo o
      FULL OUTER JOIN tributario t ON o.almacen_id = t.almacen_id AND o.producto_id = t.producto_id
      INNER JOIN productos p ON p.id = COALESCE(o.producto_id, t.producto_id)
      WHERE p.es_combo = false
      ORDER BY ABS(COALESCE(o.saldo_fisico_operativo, 0) - COALESCE(t.saldo_fisico_tributario, 0)) DESC, p.nombre ASC
    `)
    return Array.from(rows)
  },

  async listarPeriodos({ empresaId, branchId }) {
    return db
      .select()
      .from(schema.kardex_periodos)
      .where(and(eq(schema.kardex_periodos.empresa_id, empresaId), eq(schema.kardex_periodos.branch_id, branchId)))
      .orderBy(desc(schema.kardex_periodos.ejercicio_anio), desc(schema.kardex_periodos.periodo_mes))
  },

  // R107: Lectura por bloques de 5,000 filas para streaming PLE 13.1 sin saturar RAM
  async obtenerBloqueFormato131({ branchId, almacenId = null, fechaInicio, fechaFin, afterSeq = 0, limit = 5000 }) {
    const conds = [
      eq(schema.kardex_tributario.branch_id, branchId),
      sql`${schema.kardex_tributario.fecha_documento} >= ${fechaInicio}::timestamp`,
      sql`${schema.kardex_tributario.fecha_documento} < ${fechaFin}::timestamp`,
      sql`${schema.kardex_tributario.secuencia_kardex} > ${afterSeq}`
    ]
    if (almacenId) conds.push(eq(schema.kardex_tributario.almacen_id, almacenId))

    return db
      .select({
        secuencia_kardex: schema.kardex_tributario.secuencia_kardex,
        producto_id: schema.kardex_tributario.producto_id,
        producto_codigo: schema.productos.codigo,
        codigo_sunat: schema.productos.codigo_sunat,
        producto_nombre: schema.productos.nombre,
        tipo_existencia: schema.productos.tipo_existencia,
        unidad_medida_id: schema.productos.unidad_medida_id,
        fecha_documento: schema.kardex_tributario.fecha_documento,
        tipo_comprobante_id: schema.kardex_tributario.tipo_comprobante_id,
        serie_documento: schema.kardex_tributario.serie_documento,
        numero_documento: schema.kardex_tributario.numero_documento,
        codigo_operacion_sunat: schema.kardex_tributario.codigo_operacion_sunat,
        tipo_mov: schema.kardex_tributario.tipo_mov,
        metodo_valuacion: schema.kardex_tributario.metodo_valuacion,
        cantidad_base: schema.kardex_tributario.cantidad_base,
        costo_unitario_base: schema.kardex_tributario.costo_unitario_base,
        costo_total: schema.kardex_tributario.costo_total,
        saldo_fisico_tributario: schema.kardex_tributario.saldo_fisico_tributario,
        saldo_costo_unitario: schema.kardex_tributario.saldo_costo_unitario,
        saldo_costo_total: schema.kardex_tributario.saldo_costo_total
      })
      .from(schema.kardex_tributario)
      .innerJoin(schema.productos, eq(schema.kardex_tributario.producto_id, schema.productos.id))
      .where(and(...conds))
      .orderBy(asc(schema.kardex_tributario.secuencia_kardex))
      .limit(limit)
  }
}

module.exports = kardexTributarioRepository
