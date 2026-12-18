'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, or, sql } = require('drizzle-orm')
const { getFactores } = require('../../../utils/factores')
const cajasRepository = require('../repositories/cajas.repository')

/**
 * Caso de Uso Especializado: Apertura de Turno de Caja
 */
const aperturaTurnoService = {
  async aperturarTurno({ identificadorCaja, montoApertura, observacion, branchId, userId, esSuperAdmin, idempotencyKey = null, ipOrigen = null }) {
    if (!identificadorCaja || identificadorCaja.trim() === '') {
      const error = new Error('El identificador de caja es requerido.')
      error.statusCode = 400
      throw error
    }

    if (!branchId) {
      const error = new Error('Se requiere una sucursal activa en la sesión.')
      error.statusCode = 400
      throw error
    }

    const montoAperturaNum = Number(montoApertura ?? 0)
    if (!Number.isFinite(montoAperturaNum) || montoAperturaNum < 0) {
      const error = new Error('El monto de apertura debe ser un número mayor o igual a cero.')
      error.statusCode = 400
      throw error
    }

    const idenLimpio = identificadorCaja.trim()

    // 1. Validar que la caja física exista y esté activa para esta sucursal
    const seriesCaja = await db
      .select({
        id: schema.caja_serie_correlativo.id,
        identificador_caja: schema.caja_serie_correlativo.identificador_caja,
        nombre: schema.caja_serie_correlativo.nombre,
        tipo_caja: schema.caja_serie_correlativo.tipo_caja,
        usuario_id: schema.caja_serie_correlativo.usuario_id,
        usuarios_asignados: schema.caja_serie_correlativo.usuarios_asignados,
        activo: schema.caja_serie_correlativo.activo,
        branch_id: schema.caja_serie_correlativo.branch_id
      })
      .from(schema.caja_serie_correlativo)
      .where(
        and(
          eq(schema.caja_serie_correlativo.identificador_caja, idenLimpio),
          eq(schema.caja_serie_correlativo.activo, true),
          or(eq(schema.caja_serie_correlativo.branch_id, branchId), sql`${schema.caja_serie_correlativo.branch_id} IS NULL`)
        )
      )

    if (!seriesCaja || seriesCaja.length === 0) {
      const error = new Error(`La caja "${idenLimpio}" no existe o no tiene series activas configuradas para esta sucursal.`)
      error.statusCode = 400
      throw error
    }

    // 2. Validar asignación a usuarios si aplica (R232)
    const usuariosAutorizados = new Set()
    seriesCaja.forEach((s) => {
      if (Array.isArray(s.usuarios_asignados)) {
        s.usuarios_asignados.filter(Boolean).forEach((uid) => usuariosAutorizados.add(String(uid)))
      }
      if (s.usuario_id) {
        usuariosAutorizados.add(String(s.usuario_id))
      }
    })
    if (!esSuperAdmin) {
      if (usuariosAutorizados.size > 0 && !usuariosAutorizados.has(String(userId))) {
        const error = new Error(`La caja "${idenLimpio}" está asignada a otros usuarios.`)
        error.statusCode = 403
        throw error
      }
      if (usuariosAutorizados.size === 0) {
        const permitidas = await cajasRepository.getCajasConfiguradas({
          branchId,
          userId,
          esSuperAdmin: false
        })
        const estaPermitida = permitidas.some(
          (c) => String(c.identificador_caja || '').trim().toUpperCase() === idenLimpio.toUpperCase()
        )
        if (!estaPermitida) {
          const error = new Error(`Tienes cajas específicas asignadas y no puedes aperturar la caja libre "${idenLimpio}".`)
          error.statusCode = 403
          throw error
        }
      }
    }

    // 3. Validar que el usuario no tenga ya un turno abierto
    const [turnoUsuarioAbierto] = await db
      .select({ id: schema.caja_turnos.id, identificador_caja: schema.caja_turnos.identificador_caja })
      .from(schema.caja_turnos)
      .where(
        and(
          eq(schema.caja_turnos.branch_id, branchId),
          eq(schema.caja_turnos.usuario_id, userId),
          eq(schema.caja_turnos.estado, 'ABIERTA')
        )
      )

    if (turnoUsuarioAbierto) {
      const error = new Error(`Ya tienes un turno abierto en la caja "${turnoUsuarioAbierto.identificador_caja}". Debes cerrarlo antes de aperturar uno nuevo.`)
      error.statusCode = 400
      throw error
    }

    // 4. Validar que la caja física no esté siendo operada por otro cajero
    const [cajaEnUso] = await db
      .select({
        id: schema.caja_turnos.id,
        usuario_id: schema.caja_turnos.usuario_id,
        usuario_nombre: schema.usuarios.nombre
      })
      .from(schema.caja_turnos)
      .leftJoin(schema.usuarios, eq(schema.caja_turnos.usuario_id, schema.usuarios.id))
      .where(
        and(
          eq(schema.caja_turnos.branch_id, branchId),
          eq(schema.caja_turnos.identificador_caja, idenLimpio),
          eq(schema.caja_turnos.estado, 'ABIERTA')
        )
      )

    if (cajaEnUso) {
      const error = new Error(`La caja "${idenLimpio}" ya se encuentra ABIERTA y en operación por el usuario ${cajaEnUso.usuario_nombre || 'otro cajero'}.`)
      error.statusCode = 400
      throw error
    }

    const metodosExistentes = await db
      .select({ id: schema.tipo_metodo_pago.id, nombre: schema.tipo_metodo_pago.nombre })
      .from(schema.tipo_metodo_pago)

    // 5. Transacción atómica de apertura (R211 / R215)
    try {
      return await db.transaction(async (tx) => {
        const { factorPrecio } = await getFactores()
        const montoEfectivoCentimos = Math.round(montoAperturaNum * factorPrecio)

        const [nuevoTurno] = await tx
          .insert(schema.caja_turnos)
          .values({
            usuario_id: userId,
            identificador_caja: idenLimpio,
            branch_id: branchId,
            fecha_apertura: sql`NOW()`,
            estado: 'ABIERTA',
            observacion_apertura: observacion ? String(observacion).trim() : null,
            idempotency_key: idempotencyKey || null,
            sincronizado: false,
            created_at: sql`NOW()`,
            updated_at: sql`NOW()`
          })
          .returning()

        await tx.insert(schema.caja_turnos_resumen).values({
          caja_turno_id: nuevoTurno.id,
          monto_apertura: montoEfectivoCentimos,
          desglose_metodos_pago_jsonb: [],
          desglose_tipos_pago_jsonb: [],
          desglose_anulaciones_jsonb: [],
          created_at: sql`NOW()`,
          updated_at: sql`NOW()`
        })

        const listaMetodos =
          metodosExistentes.length > 0
            ? metodosExistentes
            : [
                { id: '1', nombre: 'EFECTIVO' },
                { id: '2', nombre: 'YAPE' },
                { id: '3', nombre: 'TRANSFERENCIA' },
                { id: '4', nombre: 'CREDITO' }
              ]

        const registrosTotales = listaMetodos.map((m) => ({
          caja_turno_id: nuevoTurno.id,
          metodo_pago_id: String(m.id),
          monto_sistema: 0,
          monto_declarado: 0,
          diferencia: 0,
          observacion: observacion || `Inicialización ${m.nombre}`,
          sincronizado: false,
          created_at: sql`NOW()`,
          updated_at: sql`NOW()`
        }))

        await tx.insert(schema.caja_turno_pagos).values(registrosTotales)

        await tx.insert(schema.auditoria_caja_turnos).values({
          branch_id: branchId,
          caja_turno_id: nuevoTurno.id,
          usuario_id: userId,
          accion: 'APERTURA_TURNO',
          saldo_anterior: 0,
          monto_afectado: montoEfectivoCentimos,
          saldo_nuevo: montoEfectivoCentimos,
          estado_anterior: 'CERRADA',
          estado_nuevo: 'ABIERTA',
          motivo: observacion ? String(observacion).trim() : `Apertura de turno en ${idenLimpio}`,
          metadata: { identificador_caja: idenLimpio },
          ip_origen: ipOrigen || null
        })

        return {
          ...nuevoTurno,
          monto_apertura: montoEfectivoCentimos
        }
      })
    } catch (err) {
      if (err?.code === '23505') {
        const error = new Error(`La caja "${idenLimpio}" o el usuario ya tiene un turno ABIERTA concurrentemente (R32/R211).`)
        error.statusCode = 400
        throw error
      }
      throw err
    }
  }
}

module.exports = aperturaTurnoService
