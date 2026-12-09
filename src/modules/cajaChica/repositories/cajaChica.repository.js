'use strict'

const { eq, and, gte, lte, desc, asc, sql, inArray } = require('drizzle-orm')
const { db } = require('../../../db')
const schema = require('../../../db/schema')

class CajaChicaRepository {
  async listarCajas({ branchId, soloActivas = true }) {
    const conditions = [eq(schema.caja_chica.branch_id, branchId)]
    if (soloActivas) {
      conditions.push(eq(schema.caja_chica.activo, true))
    }

    const cajas = await db
      .select({
        id: schema.caja_chica.id,
        branch_id: schema.caja_chica.branch_id,
        nombre: schema.caja_chica.nombre,
        usuario_id: schema.caja_chica.usuario_id,
        responsable_nombre: schema.usuarios.nombre_completo,
        monto_fondo_fijo: schema.caja_chica.monto_fondo_fijo,
        monto_actual: schema.caja_chica.monto_actual,
        activo: schema.caja_chica.activo,
        created_at: schema.caja_chica.created_at,
        updated_at: schema.caja_chica.updated_at,
      })
      .from(schema.caja_chica)
      .leftJoin(schema.usuarios, eq(schema.usuarios.id, schema.caja_chica.usuario_id))
      .where(and(...conditions))
      .orderBy(asc(schema.caja_chica.nombre))

    if (cajas.length === 0) return []

    const ids = cajas.map((c) => c.id)
    const sesionesAbiertas = await db
      .select()
      .from(schema.caja_chica_sesiones)
      .where(
        and(
          inArray(schema.caja_chica_sesiones.caja_chica_id, ids),
          eq(schema.caja_chica_sesiones.estado, 'ABIERTA')
        )
      )

    const sesionPorCaja = new Map(sesionesAbiertas.map((s) => [s.caja_chica_id, s]))

    return cajas.map((c) => ({
      ...c,
      sesion_abierta: sesionPorCaja.get(c.id) || null,
    }))
  }

  async obtenerCajaPorId(dbOrTx, id, branchId) {
    const [row] = await dbOrTx
      .select()
      .from(schema.caja_chica)
      .where(and(eq(schema.caja_chica.id, id), eq(schema.caja_chica.branch_id, branchId)))
      .limit(1)
    return row || null
  }

  async obtenerCajaForUpdate(tx, id, branchId) {
    const [row] = await tx
      .select()
      .from(schema.caja_chica)
      .where(and(eq(schema.caja_chica.id, id), eq(schema.caja_chica.branch_id, branchId)))
      .for('update')
      .limit(1)
    return row || null
  }

  async crearCajaTx(tx, values) {
    const [row] = await tx.insert(schema.caja_chica).values(values).returning()
    return row
  }

  async actualizarCajaTx(tx, id, values) {
    const [row] = await tx
      .update(schema.caja_chica)
      .set({ ...values, updated_at: sql`now()` })
      .where(eq(schema.caja_chica.id, id))
      .returning()
    return row || null
  }

  async obtenerSesionAbiertaPorCaja(dbOrTx, cajaChicaId) {
    const [row] = await dbOrTx
      .select()
      .from(schema.caja_chica_sesiones)
      .where(
        and(
          eq(schema.caja_chica_sesiones.caja_chica_id, cajaChicaId),
          eq(schema.caja_chica_sesiones.estado, 'ABIERTA')
        )
      )
      .limit(1)
    return row || null
  }

  async obtenerSesionPorId(dbOrTx, sesionId, branchId) {
    const [row] = await dbOrTx
      .select()
      .from(schema.caja_chica_sesiones)
      .where(
        and(
          eq(schema.caja_chica_sesiones.id, sesionId),
          eq(schema.caja_chica_sesiones.branch_id, branchId)
        )
      )
      .limit(1)
    return row || null
  }

  async obtenerSesionForUpdate(tx, sesionId, branchId) {
    const [row] = await tx
      .select()
      .from(schema.caja_chica_sesiones)
      .where(
        and(
          eq(schema.caja_chica_sesiones.id, sesionId),
          eq(schema.caja_chica_sesiones.branch_id, branchId)
        )
      )
      .for('update')
      .limit(1)
    return row || null
  }

  async crearSesionTx(tx, values) {
    const [row] = await tx.insert(schema.caja_chica_sesiones).values(values).returning()
    return row
  }

  async actualizarSesionTx(tx, sesionId, values) {
    const [row] = await tx
      .update(schema.caja_chica_sesiones)
      .set({ ...values, updated_at: sql`now()` })
      .where(eq(schema.caja_chica_sesiones.id, sesionId))
      .returning()
    return row || null
  }

  async cerrarSesionCondicionalTx(tx, sesionId, values) {
    const [row] = await tx
      .update(schema.caja_chica_sesiones)
      .set({
        ...values,
        estado: 'CERRADA',
        fecha_cierre: sql`now()`,
        updated_at: sql`now()`,
      })
      .where(
        and(
          eq(schema.caja_chica_sesiones.id, sesionId),
          eq(schema.caja_chica_sesiones.estado, 'ABIERTA')
        )
      )
      .returning()
    return row || null
  }

  async listarSesiones({ branchId, cajaChicaId, estado, usuarioId, fechaDesde, fechaHasta, page = 1, limit = 30 }) {
    const conditions = [eq(schema.caja_chica_sesiones.branch_id, branchId)]
    if (cajaChicaId) conditions.push(eq(schema.caja_chica_sesiones.caja_chica_id, cajaChicaId))
    if (estado) conditions.push(eq(schema.caja_chica_sesiones.estado, String(estado).toUpperCase()))
    if (usuarioId) conditions.push(eq(schema.caja_chica_sesiones.usuario_id, usuarioId))
    if (fechaDesde) conditions.push(gte(schema.caja_chica_sesiones.fecha_apertura, `${fechaDesde} 00:00:00`))
    if (fechaHasta) conditions.push(lte(schema.caja_chica_sesiones.fecha_apertura, `${fechaHasta} 23:59:59`))

    const offset = (Math.max(1, Number(page)) - 1) * Math.min(100, Math.max(1, Number(limit)))
    const safeLimit = Math.min(100, Math.max(1, Number(limit)))

    const rows = await db
      .select({
        id: schema.caja_chica_sesiones.id,
        branch_id: schema.caja_chica_sesiones.branch_id,
        caja_chica_id: schema.caja_chica_sesiones.caja_chica_id,
        caja_nombre: schema.caja_chica.nombre,
        monto_fondo_fijo: schema.caja_chica.monto_fondo_fijo,
        usuario_id: schema.caja_chica_sesiones.usuario_id,
        usuario_nombre: schema.usuarios.nombre_completo,
        fecha_apertura: schema.caja_chica_sesiones.fecha_apertura,
        fecha_cierre: schema.caja_chica_sesiones.fecha_cierre,
        monto_inicial: schema.caja_chica_sesiones.monto_inicial,
        monto_gastado: schema.caja_chica_sesiones.monto_gastado,
        monto_reembolsado: schema.caja_chica_sesiones.monto_reembolsado,
        estado: schema.caja_chica_sesiones.estado,
        observacion: schema.caja_chica_sesiones.observacion,
        created_at: schema.caja_chica_sesiones.created_at,
      })
      .from(schema.caja_chica_sesiones)
      .innerJoin(schema.caja_chica, eq(schema.caja_chica.id, schema.caja_chica_sesiones.caja_chica_id))
      .leftJoin(schema.usuarios, eq(schema.usuarios.id, schema.caja_chica_sesiones.usuario_id))
      .where(and(...conditions))
      .orderBy(desc(schema.caja_chica_sesiones.fecha_apertura))
      .limit(safeLimit)
      .offset(offset)

    return rows
  }

  async insertarMovimientoTx(tx, values) {
    const [row] = await tx.insert(schema.caja_chica_movimientos).values(values).returning()
    return row
  }

  async obtenerMovimientoForUpdate(tx, movimientoId, branchId) {
    const [row] = await tx
      .select()
      .from(schema.caja_chica_movimientos)
      .where(
        and(
          eq(schema.caja_chica_movimientos.id, movimientoId),
          eq(schema.caja_chica_movimientos.branch_id, branchId)
        )
      )
      .for('update')
      .limit(1)
    return row || null
  }

  async anularMovimientoCondicionalTx(tx, movimientoId, observacion) {
    const [row] = await tx
      .update(schema.caja_chica_movimientos)
      .set({
        estado: 'ANULADO',
        observacion,
        updated_at: sql`now()`,
      })
      .where(
        and(
          eq(schema.caja_chica_movimientos.id, movimientoId),
          eq(schema.caja_chica_movimientos.estado, 'APROBADO')
        )
      )
      .returning()
    return row || null
  }

  async listarMovimientos({
    branchId,
    cajaChicaId,
    sesionId,
    usuarioId,
    tipoMovimiento,
    proveedorId,
    estado,
    fechaDesde,
    fechaHasta,
    page = 1,
    limit = 50,
  }) {
    const conditions = [eq(schema.caja_chica_movimientos.branch_id, branchId)]
    if (cajaChicaId) conditions.push(eq(schema.caja_chica_sesiones.caja_chica_id, cajaChicaId))
    if (sesionId) conditions.push(eq(schema.caja_chica_movimientos.caja_chica_sesion_id, sesionId))
    if (usuarioId) conditions.push(eq(schema.caja_chica_movimientos.usuario_id, usuarioId))
    if (tipoMovimiento) {
      conditions.push(eq(schema.caja_chica_movimientos.tipo_movimiento, String(tipoMovimiento).toUpperCase()))
    }
    if (proveedorId) conditions.push(eq(schema.caja_chica_movimientos.proveedor_id, proveedorId))
    if (estado) conditions.push(eq(schema.caja_chica_movimientos.estado, String(estado).toUpperCase()))
    if (fechaDesde) conditions.push(gte(schema.caja_chica_movimientos.created_at, `${fechaDesde} 00:00:00`))
    if (fechaHasta) conditions.push(lte(schema.caja_chica_movimientos.created_at, `${fechaHasta} 23:59:59`))

    const safeLimit = Math.min(200, Math.max(1, Number(limit)))
    const offset = (Math.max(1, Number(page)) - 1) * safeLimit

    return db
      .select({
        id: schema.caja_chica_movimientos.id,
        branch_id: schema.caja_chica_movimientos.branch_id,
        caja_chica_sesion_id: schema.caja_chica_movimientos.caja_chica_sesion_id,
        caja_chica_id: schema.caja_chica_sesiones.caja_chica_id,
        caja_nombre: schema.caja_chica.nombre,
        usuario_id: schema.caja_chica_movimientos.usuario_id,
        usuario_nombre: schema.usuarios.nombre_completo,
        tipo_movimiento: schema.caja_chica_movimientos.tipo_movimiento,
        comprobante_id: schema.caja_chica_movimientos.comprobante_id,
        tipo_comprobante_id: schema.caja_chica_movimientos.tipo_comprobante_id,
        serie: schema.caja_chica_movimientos.serie,
        correlativo: schema.caja_chica_movimientos.correlativo,
        metodo_pago_id: schema.caja_chica_movimientos.metodo_pago_id,
        banco_id: schema.caja_chica_movimientos.banco_id,
        numero_operacion: schema.caja_chica_movimientos.numero_operacion,
        proveedor_id: schema.caja_chica_movimientos.proveedor_id,
        proveedor_nombre: schema.caja_chica_movimientos.proveedor_nombre,
        proveedor_ruc: schema.proveedores.ruc,
        subtotal: schema.caja_chica_movimientos.subtotal,
        igv: schema.caja_chica_movimientos.igv,
        total: schema.caja_chica_movimientos.total,
        concepto: schema.caja_chica_movimientos.concepto,
        foto_comprobante: schema.caja_chica_movimientos.foto_comprobante,
        archivo_pdf: schema.caja_chica_movimientos.archivo_pdf,
        observacion: schema.caja_chica_movimientos.observacion,
        estado: schema.caja_chica_movimientos.estado,
        created_at: schema.caja_chica_movimientos.created_at,
      })
      .from(schema.caja_chica_movimientos)
      .innerJoin(
        schema.caja_chica_sesiones,
        eq(schema.caja_chica_sesiones.id, schema.caja_chica_movimientos.caja_chica_sesion_id)
      )
      .innerJoin(schema.caja_chica, eq(schema.caja_chica.id, schema.caja_chica_sesiones.caja_chica_id))
      .leftJoin(schema.usuarios, eq(schema.usuarios.id, schema.caja_chica_movimientos.usuario_id))
      .leftJoin(schema.proveedores, eq(schema.proveedores.id, schema.caja_chica_movimientos.proveedor_id))
      .where(and(...conditions))
      .orderBy(desc(schema.caja_chica_movimientos.created_at))
      .limit(safeLimit)
      .offset(offset)
  }

  async insertarArqueosTx(tx, filas) {
    if (!filas || filas.length === 0) return []
    return tx.insert(schema.caja_chica_arqueos).values(filas).returning()
  }

  async listarArqueosPorSesion(dbOrTx, sesionId) {
    return dbOrTx
      .select()
      .from(schema.caja_chica_arqueos)
      .where(eq(schema.caja_chica_arqueos.caja_chica_sesion_id, sesionId))
      .orderBy(desc(schema.caja_chica_arqueos.denominacion))
  }

  async insertarTotalesTx(tx, filas) {
    if (!filas || filas.length === 0) return []
    return tx.insert(schema.caja_chica_totales).values(filas).returning()
  }

  async listarTotalesPorSesion(dbOrTx, sesionId) {
    return dbOrTx
      .select()
      .from(schema.caja_chica_totales)
      .where(eq(schema.caja_chica_totales.caja_chica_sesion_id, sesionId))
  }

  // R96: Auditoría inmutable (solo inserción y consulta)
  async insertarAuditoriaTx(tx, values) {
    const [row] = await tx.insert(schema.auditoria_caja_chica).values(values).returning()
    return row
  }

  async listarAuditoria({ branchId, cajaChicaId, sesionId, accion, fechaDesde, fechaHasta, page = 1, limit = 50 }) {
    const conditions = [eq(schema.auditoria_caja_chica.branch_id, branchId)]
    if (cajaChicaId) conditions.push(eq(schema.auditoria_caja_chica.caja_chica_id, cajaChicaId))
    if (sesionId) conditions.push(eq(schema.auditoria_caja_chica.caja_chica_sesion_id, sesionId))
    if (accion) conditions.push(eq(schema.auditoria_caja_chica.accion, String(accion).toUpperCase()))
    if (fechaDesde) conditions.push(gte(schema.auditoria_caja_chica.created_at, `${fechaDesde}T00:00:00Z`))
    if (fechaHasta) conditions.push(lte(schema.auditoria_caja_chica.created_at, `${fechaHasta}T23:59:59Z`))

    const safeLimit = Math.min(200, Math.max(1, Number(limit)))
    const offset = (Math.max(1, Number(page)) - 1) * safeLimit

    return db
      .select({
        id: schema.auditoria_caja_chica.id,
        branch_id: schema.auditoria_caja_chica.branch_id,
        caja_chica_id: schema.auditoria_caja_chica.caja_chica_id,
        caja_chica_sesion_id: schema.auditoria_caja_chica.caja_chica_sesion_id,
        movimiento_id: schema.auditoria_caja_chica.movimiento_id,
        usuario_id: schema.auditoria_caja_chica.usuario_id,
        usuario_nombre: schema.usuarios.nombre_completo,
        accion: schema.auditoria_caja_chica.accion,
        saldo_anterior: schema.auditoria_caja_chica.saldo_anterior,
        monto_afectado: schema.auditoria_caja_chica.monto_afectado,
        saldo_nuevo: schema.auditoria_caja_chica.saldo_nuevo,
        estado_anterior: schema.auditoria_caja_chica.estado_anterior,
        estado_nuevo: schema.auditoria_caja_chica.estado_nuevo,
        motivo: schema.auditoria_caja_chica.motivo,
        metadata: schema.auditoria_caja_chica.metadata,
        ip_origen: schema.auditoria_caja_chica.ip_origen,
        created_at: schema.auditoria_caja_chica.created_at,
      })
      .from(schema.auditoria_caja_chica)
      .leftJoin(schema.usuarios, eq(schema.usuarios.id, schema.auditoria_caja_chica.usuario_id))
      .where(and(...conditions))
      .orderBy(desc(schema.auditoria_caja_chica.created_at))
      .limit(safeLimit)
      .offset(offset)
  }

  async obtenerTotalesPorSesiones(sesionIds) {
    if (!sesionIds || sesionIds.length === 0) return []
    return db
      .select()
      .from(schema.caja_chica_totales)
      .where(inArray(schema.caja_chica_totales.caja_chica_sesion_id, sesionIds))
  }
}

module.exports = new CajaChicaRepository()
