'use strict'

const { eq, and, ne, gte, lte, desc, asc, sql, inArray } = require('drizzle-orm')
const { db } = require('../../../db')
const schema = require('../../../db/schema')

class CajaChicaRepository {
  async listarCajas({ branchId, soloActivas = true }) {
    const conditions = []
    if (branchId) {
      conditions.push(eq(schema.caja_chica.branch_id, branchId))
    }
    if (soloActivas) {
      conditions.push(eq(schema.caja_chica.activo, true))
    }

    const cajas = await db
      .select({
        id: schema.caja_chica.id,
        branch_id: schema.caja_chica.branch_id,
        sucursal_nombre: schema.sucursales.nombre_comercial,
        empresa_id: schema.sucursales.empresa_id,
        identificador_caja: schema.caja_chica.identificador_caja,
        nombre: schema.caja_chica.nombre,
        usuario_id: schema.caja_chica.usuario_id,
        responsable_nombre: schema.usuarios.nombre,
        moneda_id: schema.caja_chica.moneda_id,
        monto_fondo_fijo: schema.caja_chica.monto_fondo_fijo,
        monto_actual: schema.caja_chica.monto_actual,
        monto_maximo_gasto: schema.caja_chica.monto_maximo_gasto,
        monto_minimo_sustento: schema.caja_chica.monto_minimo_sustento,
        porcentaje_alerta_reposicion: schema.caja_chica.porcentaje_alerta_reposicion,
        activo: schema.caja_chica.activo,
        created_at: schema.caja_chica.created_at,
        updated_at: schema.caja_chica.updated_at,
      })
      .from(schema.caja_chica)
      .leftJoin(schema.sucursales, eq(schema.sucursales.id, schema.caja_chica.branch_id))
      .leftJoin(schema.usuarios, eq(schema.usuarios.id, schema.caja_chica.usuario_id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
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

    const sesionIdsAbiertas = sesionesAbiertas.map((s) => s.id)
    const [otrosIngresosMap, saldosMap] = await Promise.all([
      this.sumarOtrosIngresosPorSesiones(db, sesionIdsAbiertas),
      this.listarSaldosPorCajas(db, ids),
    ])
    const sesionPorCaja = new Map(
      sesionesAbiertas.map((s) => [
        s.caja_chica_id,
        { ...s, monto_otros_ingresos: otrosIngresosMap.get(s.id) || 0 },
      ])
    )

    return cajas.map((c) => ({
      ...c,
      saldos_por_metodo: saldosMap.get(c.id) || [],
      sesion_abierta: sesionPorCaja.get(c.id) || null,
    }))
  }

  async listarSaldosPorCajas(dbOrTx, cajaIds) {
    if (!cajaIds || cajaIds.length === 0) return new Map()
    const rows = await dbOrTx
      .select({
        id: schema.caja_chica_saldos.id,
        caja_chica_id: schema.caja_chica_saldos.caja_chica_id,
        metodo_pago_id: schema.caja_chica_saldos.metodo_pago_id,
        metodo_nombre: sql`COALESCE(${schema.tipo_metodo_pago.nombre}, CASE WHEN ${schema.caja_chica_saldos.metodo_pago_id} IN ('1', '01') THEN 'EFECTIVO' ELSE ${schema.caja_chica_saldos.metodo_pago_id} END)`,
        saldo_actual: schema.caja_chica_saldos.saldo_actual,
      })
      .from(schema.caja_chica_saldos)
      .leftJoin(
        schema.tipo_metodo_pago,
        sql`CAST(${schema.tipo_metodo_pago.id} AS text) = ${schema.caja_chica_saldos.metodo_pago_id}`
      )
      .where(inArray(schema.caja_chica_saldos.caja_chica_id, cajaIds))
      .orderBy(asc(schema.caja_chica_saldos.metodo_pago_id))

    const map = new Map()
    for (const r of rows) {
      const list = map.get(r.caja_chica_id) || []
      list.push(r)
      map.set(r.caja_chica_id, list)
    }
    return map
  }

  async obtenerSaldosCajaForUpdateTx(tx, cajaChicaId, fallbackMontoActual = 0) {
    let rows = await tx
      .select()
      .from(schema.caja_chica_saldos)
      .where(eq(schema.caja_chica_saldos.caja_chica_id, cajaChicaId))
      .for('update')
      .orderBy(asc(schema.caja_chica_saldos.metodo_pago_id))

    if (rows.length === 0) {
      const [inserted] = await tx
        .insert(schema.caja_chica_saldos)
        .values({
          caja_chica_id: cajaChicaId,
          metodo_pago_id: '1',
          saldo_actual: Number(fallbackMontoActual || 0),
        })
        .onConflictDoNothing()
        .returning()
      if (inserted) {
        rows = [inserted]
      } else {
        rows = await tx
          .select()
          .from(schema.caja_chica_saldos)
          .where(eq(schema.caja_chica_saldos.caja_chica_id, cajaChicaId))
          .for('update')
      }
    }
    return rows
  }

  async ajustarSaldoMetodoTx(tx, { cajaChicaId, metodoPagoId, deltaInt }) {
    const metodo = String(metodoPagoId || '1').trim()
    const [actual] = await tx
      .select()
      .from(schema.caja_chica_saldos)
      .where(
        and(
          eq(schema.caja_chica_saldos.caja_chica_id, cajaChicaId),
          eq(schema.caja_chica_saldos.metodo_pago_id, metodo)
        )
      )
      .for('update')
      .limit(1)

    const saldoPrevio = Number(actual?.saldo_actual || 0)
    const saldoNuevo = saldoPrevio + Number(deltaInt || 0)
    if (saldoNuevo < 0) {
      return { ok: false, saldo_actual: saldoPrevio, saldo_nuevo: saldoNuevo }
    }

    if (actual) {
      const [updated] = await tx
        .update(schema.caja_chica_saldos)
        .set({ saldo_actual: saldoNuevo, updated_at: sql`now()` })
        .where(eq(schema.caja_chica_saldos.id, actual.id))
        .returning()
      return { ok: true, row: updated, saldo_actual: saldoNuevo }
    }

    const [created] = await tx
      .insert(schema.caja_chica_saldos)
      .values({
        caja_chica_id: cajaChicaId,
        metodo_pago_id: metodo,
        saldo_actual: saldoNuevo,
      })
      .returning()
    return { ok: true, row: created, saldo_actual: saldoNuevo }
  }

  async reemplazarSaldoMetodoTx(tx, { cajaChicaId, metodoPagoId, nuevoSaldoInt }) {
    const metodo = String(metodoPagoId || '1').trim()
    const saldo = Math.max(0, Number(nuevoSaldoInt || 0))
    const [row] = await tx
      .insert(schema.caja_chica_saldos)
      .values({
        caja_chica_id: cajaChicaId,
        metodo_pago_id: metodo,
        saldo_actual: saldo,
      })
      .onConflictDoUpdate({
        target: [schema.caja_chica_saldos.caja_chica_id, schema.caja_chica_saldos.metodo_pago_id],
        set: { saldo_actual: saldo, updated_at: sql`now()` },
      })
      .returning()
    return row
  }

  async obtenerCajaPorId(dbOrTx, id, branchId) {
    const conditions = [eq(schema.caja_chica.id, id)]
    if (branchId) conditions.push(eq(schema.caja_chica.branch_id, branchId))
    const [row] = await dbOrTx
      .select()
      .from(schema.caja_chica)
      .where(and(...conditions))
      .limit(1)
    return row || null
  }

  async obtenerCajaPorIdentificadorTx(tx, branchId, identificadorCaja, excluirId = null) {
    const norm = String(identificadorCaja || '').trim().toUpperCase()
    if (!norm) return null
    const conditions = [
      eq(schema.caja_chica.branch_id, branchId),
      sql`UPPER(TRIM(${schema.caja_chica.identificador_caja})) = ${norm}`,
    ]
    if (excluirId) {
      conditions.push(sql`${schema.caja_chica.id} <> ${excluirId}`)
    }
    const [row] = await tx
      .select()
      .from(schema.caja_chica)
      .where(and(...conditions))
      .limit(1)
    return row || null
  }

  async obtenerCajaForUpdate(tx, id, branchId) {
    const conditions = [eq(schema.caja_chica.id, id)]
    if (branchId) conditions.push(eq(schema.caja_chica.branch_id, branchId))
    const [row] = await tx
      .select()
      .from(schema.caja_chica)
      .where(and(...conditions))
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
    const conditions = [eq(schema.caja_chica_sesiones.id, sesionId)]
    if (branchId) conditions.push(eq(schema.caja_chica_sesiones.branch_id, branchId))
    const [row] = await dbOrTx
      .select()
      .from(schema.caja_chica_sesiones)
      .where(and(...conditions))
      .limit(1)
    if (!row) return null
    const monto_otros_ingresos = await this.sumarOtrosIngresosSesionTx(dbOrTx, row.id)
    return { ...row, monto_otros_ingresos }
  }

  async obtenerSesionForUpdate(tx, sesionId, branchId) {
    const conditions = [eq(schema.caja_chica_sesiones.id, sesionId)]
    if (branchId) conditions.push(eq(schema.caja_chica_sesiones.branch_id, branchId))
    const [row] = await tx
      .select()
      .from(schema.caja_chica_sesiones)
      .where(and(...conditions))
      .for('update')
      .limit(1)
    return row || null
  }

  async obtenerSesionAbiertaPorBranch(dbOrTx, branchId) {
    const [row] = await dbOrTx
      .select()
      .from(schema.caja_chica_sesiones)
      .where(
        and(
          eq(schema.caja_chica_sesiones.branch_id, branchId),
          eq(schema.caja_chica_sesiones.estado, 'ABIERTA')
        )
      )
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
    const conditions = []
    if (branchId) conditions.push(eq(schema.caja_chica_sesiones.branch_id, branchId))
    if (cajaChicaId) conditions.push(eq(schema.caja_chica_sesiones.caja_chica_id, cajaChicaId))
    if (estado) conditions.push(eq(schema.caja_chica_sesiones.estado, String(estado).toUpperCase()))
    if (usuarioId) conditions.push(eq(schema.caja_chica_sesiones.usuario_id, usuarioId))
    if (fechaDesde) {
      conditions.push(sql`DATE((${schema.caja_chica_sesiones.fecha_apertura}) AT TIME ZONE 'America/Lima') >= ${fechaDesde}::date`)
    }
    if (fechaHasta) {
      conditions.push(sql`DATE((${schema.caja_chica_sesiones.fecha_apertura}) AT TIME ZONE 'America/Lima') <= ${fechaHasta}::date`)
    }

    const offset = (Math.max(1, Number(page)) - 1) * Math.min(100, Math.max(1, Number(limit)))
    const safeLimit = Math.min(100, Math.max(1, Number(limit)))

    const rows = await db
      .select({
        id: schema.caja_chica_sesiones.id,
        branch_id: schema.caja_chica_sesiones.branch_id,
        caja_chica_id: schema.caja_chica_sesiones.caja_chica_id,
        caja_nombre: schema.caja_chica.nombre,
        moneda_id: schema.caja_chica.moneda_id,
        monto_fondo_fijo: schema.caja_chica.monto_fondo_fijo,
        usuario_id: schema.caja_chica_sesiones.usuario_id,
        usuario_nombre: schema.usuarios.nombre,
        fecha_apertura: schema.caja_chica_sesiones.fecha_apertura,
        fecha_cierre: schema.caja_chica_sesiones.fecha_cierre,
        monto_inicial: schema.caja_chica_sesiones.monto_inicial,
        saldos_apertura: schema.caja_chica_sesiones.saldos_apertura,
        monto_gastado: schema.caja_chica_sesiones.monto_gastado,
        monto_reembolsado: schema.caja_chica_sesiones.monto_reembolsado,
        estado: schema.caja_chica_sesiones.estado,
        observacion: schema.caja_chica_sesiones.observacion,
        created_at: schema.caja_chica_sesiones.created_at,
      })
      .from(schema.caja_chica_sesiones)
      .innerJoin(schema.caja_chica, eq(schema.caja_chica.id, schema.caja_chica_sesiones.caja_chica_id))
      .leftJoin(schema.usuarios, eq(schema.usuarios.id, schema.caja_chica_sesiones.usuario_id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(schema.caja_chica_sesiones.fecha_apertura))
      .limit(safeLimit)
      .offset(offset)

    if (rows.length === 0) return []
    const otrosIngresosMap = await this.sumarOtrosIngresosPorSesiones(db, rows.map((r) => r.id))
    return rows.map((r) => ({ ...r, monto_otros_ingresos: otrosIngresosMap.get(r.id) || 0 }))
  }

  async insertarMovimientoTx(tx, values) {
    const [row] = await tx.insert(schema.caja_chica_movimientos).values(values).returning()
    return row
  }

  async obtenerMovimientoForUpdate(tx, movimientoId, branchId) {
    const conditions = [eq(schema.caja_chica_movimientos.id, movimientoId)]
    if (branchId) conditions.push(eq(schema.caja_chica_movimientos.branch_id, branchId))
    const [row] = await tx
      .select()
      .from(schema.caja_chica_movimientos)
      .where(and(...conditions))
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
    categoriaId,
    areaDestino,
    estadoRevision,
    estado,
    fechaDesde,
    fechaHasta,
    page = 1,
    limit = 50,
  }) {
    const conditions = []
    if (branchId) conditions.push(eq(schema.caja_chica_movimientos.branch_id, branchId))
    if (cajaChicaId) conditions.push(eq(schema.caja_chica_sesiones.caja_chica_id, cajaChicaId))
    if (sesionId) conditions.push(eq(schema.caja_chica_movimientos.caja_chica_sesion_id, sesionId))
    if (usuarioId) conditions.push(eq(schema.caja_chica_movimientos.usuario_id, usuarioId))
    if (tipoMovimiento) {
      conditions.push(eq(schema.caja_chica_movimientos.tipo_movimiento, String(tipoMovimiento).toUpperCase()))
    }
    if (proveedorId) conditions.push(eq(schema.caja_chica_movimientos.proveedor_id, proveedorId))
    if (categoriaId) conditions.push(eq(schema.caja_chica_movimientos.categoria_id, categoriaId))
    if (areaDestino) conditions.push(eq(schema.caja_chica_movimientos.area_destino, String(areaDestino).trim()))
    if (estadoRevision) {
      conditions.push(eq(schema.caja_chica_movimientos.estado_revision, String(estadoRevision).toUpperCase()))
    }
    if (estado) conditions.push(eq(schema.caja_chica_movimientos.estado, String(estado).toUpperCase()))
    if (fechaDesde) {
      conditions.push(sql`DATE((${schema.caja_chica_movimientos.created_at}) AT TIME ZONE 'America/Lima') >= ${fechaDesde}::date`)
    }
    if (fechaHasta) {
      conditions.push(sql`DATE((${schema.caja_chica_movimientos.created_at}) AT TIME ZONE 'America/Lima') <= ${fechaHasta}::date`)
    }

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
        usuario_nombre: schema.usuarios.nombre,
        tipo_movimiento: schema.caja_chica_movimientos.tipo_movimiento,
        comprobante_id: schema.caja_chica_movimientos.comprobante_id,
        tipo_comprobante_id: schema.caja_chica_movimientos.tipo_comprobante_id,
        serie: schema.caja_chica_movimientos.serie,
        correlativo: schema.caja_chica_movimientos.correlativo,
        metodo_pago_id: schema.caja_chica_movimientos.metodo_pago_id,
        metodo_pago_nombre: sql`COALESCE(${schema.tipo_metodo_pago.nombre}, CASE WHEN ${schema.caja_chica_movimientos.metodo_pago_id} IN ('1', '01') THEN 'EFECTIVO' ELSE ${schema.caja_chica_movimientos.metodo_pago_id} END)`,
        banco_id: schema.caja_chica_movimientos.banco_id,
        numero_operacion: schema.caja_chica_movimientos.numero_operacion,
        proveedor_id: schema.caja_chica_movimientos.proveedor_id,
        proveedor_ruc: sql`COALESCE(${schema.caja_chica_movimientos.proveedor_ruc}, ${schema.proveedores.ruc})`,
        proveedor_nombre: schema.caja_chica_movimientos.proveedor_nombre,
        categoria_id: schema.caja_chica_movimientos.categoria_id,
        categoria_nombre: schema.caja_chica_categorias.nombre,
        area_destino: schema.caja_chica_movimientos.area_destino,
        fecha_comprobante: schema.caja_chica_movimientos.fecha_comprobante,
        origen_reposicion: schema.caja_chica_movimientos.origen_reposicion,
        caja_movimiento_origen_id: schema.caja_chica_movimientos.caja_movimiento_origen_id,
        vale_id: schema.caja_chica_movimientos.vale_id,
        compra_id: schema.caja_chica_movimientos.compra_id,
        estado_revision: schema.caja_chica_movimientos.estado_revision,
        nota_revision: schema.caja_chica_movimientos.nota_revision,
        resolucion_diferencia: schema.caja_chica_movimientos.resolucion_diferencia,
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
      .leftJoin(schema.caja_chica_categorias, eq(schema.caja_chica_categorias.id, schema.caja_chica_movimientos.categoria_id))
      .leftJoin(
        schema.tipo_metodo_pago,
        sql`CAST(${schema.tipo_metodo_pago.id} AS text) = CASE WHEN ${schema.caja_chica_movimientos.metodo_pago_id} IN ('1', '01') THEN '1' ELSE ${schema.caja_chica_movimientos.metodo_pago_id} END`
      )
      .where(conditions.length > 0 ? and(...conditions) : undefined)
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

  async sumarOtrosIngresosSesionTx(dbOrTx, sesionId) {
    const [row] = await dbOrTx
      .select({
        total: sql`COALESCE(SUM(${schema.caja_chica_movimientos.total}), 0)::bigint`,
      })
      .from(schema.caja_chica_movimientos)
      .where(
        and(
          eq(schema.caja_chica_movimientos.caja_chica_sesion_id, sesionId),
          eq(schema.caja_chica_movimientos.estado, 'APROBADO'),
          inArray(schema.caja_chica_movimientos.tipo_movimiento, ['INGRESO', 'DEVOLUCION', 'EXTORNO']),
          sql`${schema.caja_chica_movimientos.vale_id} IS NULL`
        )
      )
    return Number(row?.total || 0)
  }

  async sumarOtrosIngresosPorSesiones(dbOrTx, sesionIds) {
    if (!sesionIds || sesionIds.length === 0) return new Map()
    const rows = await dbOrTx
      .select({
        sesion_id: schema.caja_chica_movimientos.caja_chica_sesion_id,
        total: sql`COALESCE(SUM(${schema.caja_chica_movimientos.total}), 0)::bigint`,
      })
      .from(schema.caja_chica_movimientos)
      .where(
        and(
          inArray(schema.caja_chica_movimientos.caja_chica_sesion_id, sesionIds),
          eq(schema.caja_chica_movimientos.estado, 'APROBADO'),
          inArray(schema.caja_chica_movimientos.tipo_movimiento, ['INGRESO', 'DEVOLUCION', 'EXTORNO']),
          sql`${schema.caja_chica_movimientos.vale_id} IS NULL`
        )
      )
      .groupBy(schema.caja_chica_movimientos.caja_chica_sesion_id)
    return new Map(rows.map((r) => [r.sesion_id, Number(r.total || 0)]))
  }

  async resumirMovimientosPorMetodoSesionTx(tx, sesionId) {
    const metodoExpr = sql`CASE WHEN ${schema.caja_chica_movimientos.metodo_pago_id} IN ('1', '01') THEN '1' ELSE ${schema.caja_chica_movimientos.metodo_pago_id} END`
    return tx
      .select({
        metodo_pago_id: metodoExpr,
        neto: sql`COALESCE(SUM(CASE WHEN ${schema.caja_chica_movimientos.tipo_movimiento} IN ('AJUSTE_FALTANTE', 'AJUSTE_SOBRANTE') THEN 0 WHEN ${schema.caja_chica_movimientos.tipo_movimiento} = 'DEVOLUCION' AND ${schema.caja_chica_movimientos.vale_id} IS NOT NULL THEN 0 WHEN ${schema.caja_chica_movimientos.tipo_movimiento} IN ('REEMBOLSO', 'INGRESO', 'DEVOLUCION', 'EXTORNO') THEN ${schema.caja_chica_movimientos.total} ELSE -${schema.caja_chica_movimientos.total} END), 0)::bigint`,
      })
      .from(schema.caja_chica_movimientos)
      .where(
        and(
          eq(schema.caja_chica_movimientos.caja_chica_sesion_id, sesionId),
          eq(schema.caja_chica_movimientos.estado, 'APROBADO')
        )
      )
      .groupBy(metodoExpr)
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
    const conditions = []
    if (branchId) conditions.push(eq(schema.auditoria_caja_chica.branch_id, branchId))
    if (cajaChicaId) conditions.push(eq(schema.auditoria_caja_chica.caja_chica_id, cajaChicaId))
    if (sesionId) conditions.push(eq(schema.auditoria_caja_chica.caja_chica_sesion_id, sesionId))
    if (accion) conditions.push(eq(schema.auditoria_caja_chica.accion, String(accion).toUpperCase()))
    if (fechaDesde) {
      conditions.push(sql`DATE((${schema.auditoria_caja_chica.created_at}) AT TIME ZONE 'America/Lima') >= ${fechaDesde}::date`)
    }
    if (fechaHasta) {
      conditions.push(sql`DATE((${schema.auditoria_caja_chica.created_at}) AT TIME ZONE 'America/Lima') <= ${fechaHasta}::date`)
    }

    const safeLimit = Math.min(1000, Math.max(1, Number(limit)))
    const offset = (Math.max(1, Number(page)) - 1) * safeLimit

    return db
      .select({
        id: schema.auditoria_caja_chica.id,
        branch_id: schema.auditoria_caja_chica.branch_id,
        caja_chica_id: schema.auditoria_caja_chica.caja_chica_id,
        identificador_caja: schema.caja_chica.identificador_caja,
        caja_nombre: schema.caja_chica.nombre,
        moneda_id: schema.caja_chica.moneda_id,
        caja_chica_sesion_id: schema.auditoria_caja_chica.caja_chica_sesion_id,
        sesion_estado: schema.caja_chica_sesiones.estado,
        movimiento_id: schema.auditoria_caja_chica.movimiento_id,
        usuario_id: schema.auditoria_caja_chica.usuario_id,
        usuario_nombre: schema.usuarios.nombre,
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
        mov_tipo_movimiento: schema.caja_chica_movimientos.tipo_movimiento,
        mov_fecha_comprobante: schema.caja_chica_movimientos.fecha_comprobante,
        mov_metodo_pago_id: schema.caja_chica_movimientos.metodo_pago_id,
        mov_metodo_pago_nombre: sql`COALESCE(${schema.tipo_metodo_pago.nombre}, CASE WHEN ${schema.caja_chica_movimientos.metodo_pago_id} IN ('1', '01') THEN 'EFECTIVO' ELSE ${schema.caja_chica_movimientos.metodo_pago_id} END)`,
        mov_origen_reposicion: schema.caja_chica_movimientos.origen_reposicion,
        mov_banco_nombre: schema.bancos.banco,
        mov_numero_operacion: schema.caja_chica_movimientos.numero_operacion,
        mov_categoria_nombre: schema.caja_chica_categorias.nombre,
        mov_area_destino: schema.caja_chica_movimientos.area_destino,
        mov_proveedor_ruc: sql`COALESCE(${schema.caja_chica_movimientos.proveedor_ruc}, ${schema.proveedores.ruc})`,
        mov_proveedor_nombre: sql`COALESCE(${schema.caja_chica_movimientos.proveedor_nombre}, ${schema.proveedores.razon_social})`,
        mov_tipo_comprobante_id: schema.caja_chica_movimientos.tipo_comprobante_id,
        mov_serie: schema.caja_chica_movimientos.serie,
        mov_correlativo: schema.caja_chica_movimientos.correlativo,
        mov_subtotal: schema.caja_chica_movimientos.subtotal,
        mov_igv: schema.caja_chica_movimientos.igv,
        mov_total: schema.caja_chica_movimientos.total,
        mov_estado: schema.caja_chica_movimientos.estado,
        mov_estado_revision: schema.caja_chica_movimientos.estado_revision,
        mov_nota_revision: schema.caja_chica_movimientos.nota_revision,
        mov_observacion: schema.caja_chica_movimientos.observacion,
        mov_tiene_sustento: sql`(${schema.caja_chica_movimientos.foto_comprobante} IS NOT NULL OR ${schema.caja_chica_movimientos.archivo_pdf} IS NOT NULL)`,
      })
      .from(schema.auditoria_caja_chica)
      .leftJoin(schema.usuarios, eq(schema.usuarios.id, schema.auditoria_caja_chica.usuario_id))
      .leftJoin(schema.caja_chica, eq(schema.caja_chica.id, schema.auditoria_caja_chica.caja_chica_id))
      .leftJoin(schema.caja_chica_sesiones, eq(schema.caja_chica_sesiones.id, schema.auditoria_caja_chica.caja_chica_sesion_id))
      .leftJoin(schema.caja_chica_movimientos, eq(schema.caja_chica_movimientos.id, schema.auditoria_caja_chica.movimiento_id))
      .leftJoin(schema.caja_chica_categorias, eq(schema.caja_chica_categorias.id, schema.caja_chica_movimientos.categoria_id))
      .leftJoin(schema.proveedores, eq(schema.proveedores.id, schema.caja_chica_movimientos.proveedor_id))
      .leftJoin(schema.bancos, eq(schema.bancos.id, schema.caja_chica_movimientos.banco_id))
      .leftJoin(
        schema.tipo_metodo_pago,
        sql`CAST(${schema.tipo_metodo_pago.id} AS text) = CASE WHEN ${schema.caja_chica_movimientos.metodo_pago_id} IN ('1', '01') THEN '1' ELSE ${schema.caja_chica_movimientos.metodo_pago_id} END`
      )
      .where(conditions.length > 0 ? and(...conditions) : undefined)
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

  async obtenerBancoActivoTx(tx, bancoId, branchId) {
    const conditions = [eq(schema.bancos.id, bancoId)]
    if (branchId) {
      conditions.push(sql`(${schema.bancos.branch_id} IS NULL OR ${schema.bancos.branch_id} = ${branchId})`)
    }
    const [row] = await tx
      .select()
      .from(schema.bancos)
      .where(and(...conditions))
      .limit(1)
    return row || null
  }

  async obtenerEmpresaIdPorBranch(dbOrTx, branchId) {
    if (!branchId) return null
    const [row] = await dbOrTx
      .select({ empresa_id: schema.sucursales.empresa_id })
      .from(schema.sucursales)
      .where(eq(schema.sucursales.id, branchId))
      .limit(1)
    return row?.empresa_id || null
  }

  async verificarConfiguracionEmpresa(dbOrTx, empresaId, codigoConfig) {
    if (!empresaId || !codigoConfig) return false
    const [row] = await dbOrTx
      .select({ id: schema.empresa_configuraciones.id })
      .from(schema.empresa_configuraciones)
      .innerJoin(schema.configuraciones, eq(schema.configuraciones.id, schema.empresa_configuraciones.configuracion_id))
      .where(
        and(
          eq(schema.empresa_configuraciones.empresa_id, empresaId),
          eq(schema.configuraciones.codigo, codigoConfig),
          eq(schema.configuraciones.activo, true)
        )
      )
      .limit(1)
    return Boolean(row)
  }

  // R197: Categorías operativas de gasto
  async listarCategorias({ empresaId, soloActivas = true }) {
    const conditions = []
    if (empresaId) {
      conditions.push(eq(schema.caja_chica_categorias.empresa_id, empresaId))
    }
    if (soloActivas) {
      conditions.push(eq(schema.caja_chica_categorias.activo, true))
    }
    return db
      .select({
        id: schema.caja_chica_categorias.id,
        empresa_id: schema.caja_chica_categorias.empresa_id,
        empresa_nombre: schema.empresas.razon_social,
        nombre: schema.caja_chica_categorias.nombre,
        descripcion: schema.caja_chica_categorias.descripcion,
        requiere_sustento: schema.caja_chica_categorias.requiere_sustento,
        orden: schema.caja_chica_categorias.orden,
        activo: schema.caja_chica_categorias.activo,
        created_at: schema.caja_chica_categorias.created_at,
        updated_at: schema.caja_chica_categorias.updated_at,
      })
      .from(schema.caja_chica_categorias)
      .leftJoin(schema.empresas, eq(schema.empresas.id, schema.caja_chica_categorias.empresa_id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(asc(schema.caja_chica_categorias.orden), asc(schema.caja_chica_categorias.nombre))
  }

  async obtenerCategoriaPorId(dbOrTx, id, empresaId) {
    const conditions = [eq(schema.caja_chica_categorias.id, id)]
    if (empresaId) conditions.push(eq(schema.caja_chica_categorias.empresa_id, empresaId))
    const [row] = await dbOrTx
      .select()
      .from(schema.caja_chica_categorias)
      .where(and(...conditions))
      .limit(1)
    return row || null
  }

  async obtenerCategoriaPorNombreTx(tx, empresaId, nombre, excluirId = null) {
    const norm = String(nombre || '').trim().toLowerCase()
    if (!norm) return null
    const conditions = [
      eq(schema.caja_chica_categorias.empresa_id, empresaId),
      eq(schema.caja_chica_categorias.activo, true),
      sql`LOWER(TRIM(${schema.caja_chica_categorias.nombre})) = ${norm}`,
    ]
    if (excluirId) {
      conditions.push(ne(schema.caja_chica_categorias.id, excluirId))
    }
    const [row] = await tx
      .select()
      .from(schema.caja_chica_categorias)
      .where(and(...conditions))
      .limit(1)
    return row || null
  }

  async crearCategoriaTx(tx, values) {
    const [row] = await tx.insert(schema.caja_chica_categorias).values(values).returning()
    return row
  }

  async actualizarCategoriaTx(tx, id, empresaId, values) {
    const conditions = [eq(schema.caja_chica_categorias.id, id)]
    if (empresaId) conditions.push(eq(schema.caja_chica_categorias.empresa_id, empresaId))
    const [row] = await tx
      .update(schema.caja_chica_categorias)
      .set({ ...values, updated_at: sql`now()` })
      .where(and(...conditions))
      .returning()
    return row || null
  }

  // R199: Validación anti-duplicidad global Caja Chica <-> Compras
  async buscarComprobanteDuplicadoEmpresaTx(tx, { empresaId, proveedorRuc, tipoComprobanteId, serie, correlativo }) {
    const rucNorm = String(proveedorRuc || '').trim()
    const tipoNorm = String(tipoComprobanteId || '').trim()
    const serieNorm = String(serie || '').trim().toUpperCase()
    const corrNorm = String(correlativo || '').trim()
    if (!empresaId || !rucNorm || !tipoNorm || !serieNorm || !corrNorm) return null

    const [dupMov] = await tx
      .select({ id: schema.caja_chica_movimientos.id })
      .from(schema.caja_chica_movimientos)
      .innerJoin(schema.sucursales, eq(schema.sucursales.id, schema.caja_chica_movimientos.branch_id))
      .leftJoin(schema.proveedores, eq(schema.proveedores.id, schema.caja_chica_movimientos.proveedor_id))
      .where(
        and(
          eq(schema.sucursales.empresa_id, empresaId),
          ne(schema.caja_chica_movimientos.estado, 'ANULADO'),
          eq(schema.caja_chica_movimientos.tipo_comprobante_id, tipoNorm),
          sql`UPPER(TRIM(${schema.caja_chica_movimientos.serie})) = ${serieNorm}`,
          sql`TRIM(${schema.caja_chica_movimientos.correlativo}) = ${corrNorm}`,
          sql`COALESCE(${schema.caja_chica_movimientos.proveedor_ruc}, ${schema.proveedores.ruc}) = ${rucNorm}`
        )
      )
      .limit(1)
    if (dupMov) return { origen: 'CAJA_CHICA', id: dupMov.id }

    const [dupCompra] = await tx
      .select({ id: schema.compra.id })
      .from(schema.compra)
      .innerJoin(schema.sucursales, eq(schema.sucursales.id, schema.compra.branch_id))
      .innerJoin(schema.proveedores, eq(schema.proveedores.id, schema.compra.id_proveedor))
      .where(
        and(
          eq(schema.sucursales.empresa_id, empresaId),
          ne(schema.compra.estado, 'ANULADO'),
          eq(schema.proveedores.ruc, rucNorm),
          eq(schema.compra.tipo_comprobante_id, tipoNorm),
          sql`UPPER(TRIM(${schema.compra.serie})) = ${serieNorm}`,
          sql`TRIM(${schema.compra.correlativo}) = ${corrNorm}`
        )
      )
      .limit(1)
    if (dupCompra) return { origen: 'COMPRA', id: dupCompra.id }

    return null
  }

  // R200: Vales provisionales / entregas a rendir
  async listarVales({ branchId, sesionId, cajaChicaId, estado, limit = 100 }) {
    const conditions = []
    if (branchId) conditions.push(eq(schema.caja_chica_vales.branch_id, branchId))
    if (sesionId) conditions.push(eq(schema.caja_chica_vales.caja_chica_sesion_id, sesionId))
    if (cajaChicaId) conditions.push(eq(schema.caja_chica_vales.caja_chica_id, cajaChicaId))
    if (estado) conditions.push(eq(schema.caja_chica_vales.estado, String(estado).toUpperCase()))

    return db
      .select({
        id: schema.caja_chica_vales.id,
        branch_id: schema.caja_chica_vales.branch_id,
        caja_chica_id: schema.caja_chica_vales.caja_chica_id,
        caja_nombre: schema.caja_chica.nombre,
        caja_chica_sesion_id: schema.caja_chica_vales.caja_chica_sesion_id,
        correlativo: schema.caja_chica_vales.correlativo,
        usuario_entrega_id: schema.caja_chica_vales.usuario_entrega_id,
        usuario_entrega_nombre: schema.usuarios.nombre,
        beneficiario_usuario_id: schema.caja_chica_vales.beneficiario_usuario_id,
        beneficiario_nombre: schema.caja_chica_vales.beneficiario_nombre,
        concepto: schema.caja_chica_vales.concepto,
        monto_entregado: schema.caja_chica_vales.monto_entregado,
        monto_rendido: schema.caja_chica_vales.monto_rendido,
        monto_vuelto: schema.caja_chica_vales.monto_vuelto,
        monto_reembolso_adicional: schema.caja_chica_vales.monto_reembolso_adicional,
        fecha_entrega: schema.caja_chica_vales.fecha_entrega,
        fecha_limite: schema.caja_chica_vales.fecha_limite,
        fecha_rendicion: schema.caja_chica_vales.fecha_rendicion,
        estado: schema.caja_chica_vales.estado,
        observacion: schema.caja_chica_vales.observacion,
        created_at: schema.caja_chica_vales.created_at,
      })
      .from(schema.caja_chica_vales)
      .innerJoin(schema.caja_chica, eq(schema.caja_chica.id, schema.caja_chica_vales.caja_chica_id))
      .leftJoin(schema.usuarios, eq(schema.usuarios.id, schema.caja_chica_vales.usuario_entrega_id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(schema.caja_chica_vales.created_at))
      .limit(Math.min(200, Math.max(1, Number(limit))))
  }

  async obtenerValeForUpdate(tx, valeId, branchId) {
    const [row] = await tx
      .select()
      .from(schema.caja_chica_vales)
      .where(and(eq(schema.caja_chica_vales.id, valeId), eq(schema.caja_chica_vales.branch_id, branchId)))
      .for('update')
      .limit(1)
    return row || null
  }

  async generarSiguienteCorrelativoValeTx(tx, branchId) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`cc_vale:${branchId}`}))`)
    const [row] = await tx
      .select({
        max_seq: sql`COALESCE(MAX(NULLIF(regexp_replace(${schema.caja_chica_vales.correlativo}, '[^0-9]', '', 'g'), '')::int), 0)::int`,
      })
      .from(schema.caja_chica_vales)
      .where(eq(schema.caja_chica_vales.branch_id, branchId))
    const next = Number(row?.max_seq || 0) + 1
    return `VALE-CC-${String(next).padStart(4, '0')}`
  }

  async contarValesPendientesSesionTx(dbOrTx, sesionId) {
    const [row] = await dbOrTx
      .select({ count: sql`COUNT(*)::int` })
      .from(schema.caja_chica_vales)
      .where(and(eq(schema.caja_chica_vales.caja_chica_sesion_id, sesionId), eq(schema.caja_chica_vales.estado, 'ENTREGADO')))
    return Number(row?.count || 0)
  }

  async sumarValesPendientesSesionTx(dbOrTx, sesionId) {
    const [row] = await dbOrTx
      .select({ total: sql`COALESCE(SUM(${schema.caja_chica_vales.monto_entregado}), 0)::bigint` })
      .from(schema.caja_chica_vales)
      .where(and(eq(schema.caja_chica_vales.caja_chica_sesion_id, sesionId), eq(schema.caja_chica_vales.estado, 'ENTREGADO')))
    return Number(row?.total || 0)
  }

  async crearValeTx(tx, values) {
    const [row] = await tx.insert(schema.caja_chica_vales).values(values).returning()
    return row
  }

  async actualizarValeTx(tx, valeId, values) {
    const [row] = await tx
      .update(schema.caja_chica_vales)
      .set({ ...values, updated_at: sql`now()` })
      .where(eq(schema.caja_chica_vales.id, valeId))
      .returning()
    return row || null
  }

  // R201 / R203: Revisión ligera y vínculo a compras
  async actualizarRevisionMovimientoTx(tx, movimientoId, values) {
    const [row] = await tx
      .update(schema.caja_chica_movimientos)
      .set({ ...values, updated_at: sql`now()` })
      .where(eq(schema.caja_chica_movimientos.id, movimientoId))
      .returning()
    return row || null
  }

  async actualizarVinculoCompraMovimientoTx(tx, movimientoId, { compra_id, comprobante_id }) {
    const [row] = await tx
      .update(schema.caja_chica_movimientos)
      .set({ compra_id, comprobante_id, updated_at: sql`now()` })
      .where(eq(schema.caja_chica_movimientos.id, movimientoId))
      .returning()
    return row || null
  }
}

module.exports = new CajaChicaRepository()
