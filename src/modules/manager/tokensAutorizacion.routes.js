'use strict'

const crypto = require('node:crypto')
const { db } = require('../../db')
const { sql } = require('drizzle-orm')

const isUUID = (str) =>
  Boolean(str && typeof str === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str))

const generarCodigoHex = () => crypto.randomBytes(4).toString('hex').toUpperCase()

const sincronizarTokensVencidos = async () => {
  await db.execute(sql`
    UPDATE tokens_autorizacion
    SET estado = 'VENCIDO',
        activo = false,
        updated_at = NOW()
    WHERE (activo = true OR estado = 'ACTIVO')
      AND fecha_expiracion IS NOT NULL
      AND fecha_expiracion <= NOW()
  `)
}

/**
 * Rutas para gestión y validación de Tokens de Autorización de Supervisor (R244)
 * Prefijo: /api/tokens-autorizacion
 */
async function tokensAutorizacionRoutes(fastify) {
  // POST /api/tokens-autorizacion/validar (cualquier usuario autenticado puede validar un código de supervisor)
  fastify.post('/validar', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    try {
      const tokenRaw = String(request.body?.token || '').trim().toUpperCase()
      const tipoUso = String(request.body?.tipo_uso || 'DESCUENTO').trim().toUpperCase()
      const empresaId = request.user?.empresa_id || null
      const solicitanteActualId = request.user?.id || null

      if (!tokenRaw) {
        return reply.code(400).send({ success: false, message: 'Debe ingresar un código de autorización.' })
      }

      await sincronizarTokensVencidos()

      const result = await db.execute(sql`
        SELECT
          t.id,
          t.empresa_id,
          t.branch_id,
          t.token,
          t.tipo_uso,
          t.usuario_autorizador_id,
          t.usuario_dirigido_id,
          t.usuario_solicitante_id,
          t.es_fijo,
          t.max_usos,
          t.usos_actuales,
          t.estado,
          t.fecha_expiracion,
          t.activo,
          u.nombre AS autorizador_nombre,
          u.usuario AS autorizador_email
        FROM tokens_autorizacion t
        LEFT JOIN usuarios u ON u.id = t.usuario_autorizador_id
        WHERE UPPER(t.token) = ${tokenRaw}
          AND t.activo = true
          AND (${empresaId}::uuid IS NULL OR t.empresa_id IS NULL OR t.empresa_id = ${empresaId}::uuid)
        ORDER BY t.created_at DESC
        LIMIT 1
      `)

      const rows = Array.isArray(result) ? result : (result?.rows || [])
      const row = rows[0]

      if (!row) {
        return reply.code(403).send({ success: false, message: 'Código de autorización inválido o inactivo.' })
      }

      if (String(row.estado || '').toUpperCase() === 'USADO' && !row.es_fijo) {
        return reply.code(403).send({ success: false, message: 'Este código ya fue utilizado.' })
      }

      if (row.fecha_expiracion && new Date(row.fecha_expiracion) < new Date()) {
        return reply.code(403).send({ success: false, message: 'El código de autorización ha expirado.' })
      }

      if (row.max_usos !== null && row.max_usos !== undefined && Number(row.usos_actuales || 0) >= Number(row.max_usos)) {
        return reply.code(403).send({ success: false, message: 'El código alcanzó su límite máximo de usos.' })
      }

      const tokenTipo = String(row.tipo_uso || '').toUpperCase()
      if (tokenTipo !== 'TODOS' && tokenTipo !== tipoUso) {
        return reply.code(403).send({ success: false, message: `El código no está habilitado para ${tipoUso}.` })
      }

      if (
        row.usuario_dirigido_id &&
        solicitanteActualId &&
        row.usuario_dirigido_id !== solicitanteActualId &&
        row.usuario_autorizador_id !== solicitanteActualId
      ) {
        return reply.code(403).send({ success: false, message: 'Este código está dirigido a otro usuario.' })
      }

      return reply.code(200).send({
        success: true,
        data: {
          token_id: row.id,
          token: row.token,
          usuario_autorizador_id: row.usuario_autorizador_id,
          autorizador_nombre: row.autorizador_nombre || row.autorizador_email || 'Supervisor',
          es_fijo: Boolean(row.es_fijo),
          tipo_uso: tokenTipo
        }
      })
    } catch (error) {
      request.log.error(error)
      return reply.code(500).send({ success: false, message: 'Error al validar código de autorización.' })
    }
  })

  // GET /api/tokens-autorizacion (listar tokens de la empresa)
  fastify.get('/', {
    preHandler: [fastify.authorize],
    config: { permission: ['tokens_autorizacion.ver'] }
  }, async (request, reply) => {
    try {
      const empresaId = request.user?.empresa_id || null
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      await sincronizarTokensVencidos()

      const result = await db.execute(sql`
        SELECT
          t.id,
          t.empresa_id,
          t.branch_id,
          t.token,
          t.tipo_uso,
          t.usuario_autorizador_id,
          t.usuario_dirigido_id,
          t.usuario_solicitante_id,
          t.es_fijo,
          t.max_usos,
          t.usos_actuales,
          t.estado,
          t.fecha_expiracion,
          t.activo,
          t.created_at,
          t.updated_at,
          t.used_at,
          u.nombre AS autorizador_nombre,
          u.usuario AS autorizador_email,
          u_dir.nombre AS dirigido_nombre,
          u_dir.usuario AS dirigido_usuario,
          u_sol.nombre AS solicitante_nombre,
          u_sol.usuario AS solicitante_usuario
        FROM tokens_autorizacion t
        LEFT JOIN usuarios u ON u.id = t.usuario_autorizador_id
        LEFT JOIN usuarios u_dir ON u_dir.id = t.usuario_dirigido_id
        LEFT JOIN usuarios u_sol ON u_sol.id = t.usuario_solicitante_id
        WHERE (${esSuperAdmin} = true OR ${empresaId}::uuid IS NULL OR t.empresa_id = ${empresaId}::uuid OR t.empresa_id IS NULL)
        ORDER BY t.activo DESC, t.created_at DESC
        LIMIT 200
      `)

      const rows = Array.isArray(result) ? result : (result?.rows || [])
      return reply.code(200).send({ success: true, data: rows })
    } catch (error) {
      request.log.error(error)
      return reply.code(500).send({ success: false, message: 'Error al listar tokens de autorización.' })
    }
  })

  // POST /api/tokens-autorizacion (crear token hexadecimal autogenerado)
  fastify.post('/', {
    preHandler: [fastify.authorize],
    config: { permission: ['tokens_autorizacion.crear'] }
  }, async (request, reply) => {
    try {
      const {
        usuario_dirigido_id = null,
        tipo_uso = 'DESCUENTO',
        es_fijo = true,
        fecha_expiracion = null,
        max_usos = null
      } = request.body || {}

      const autorizadorId = request.user?.id
      if (!isUUID(autorizadorId)) {
        return reply.code(401).send({ success: false, message: 'Usuario autenticado inválido.' })
      }
      const dirigidoId = isUUID(usuario_dirigido_id) ? usuario_dirigido_id : null

      const empresaId = request.user?.empresa_id || null
      const branchId = request.user?.branch_id || null
      const tipoUsoClean = ['DESCUENTO', 'TODOS'].includes(String(tipo_uso).toUpperCase())
        ? String(tipo_uso).toUpperCase()
        : 'DESCUENTO'
      const esFijoBool = Boolean(es_fijo)
      const maxUsosClean = esFijoBool
        ? (max_usos ? Math.max(1, Number(max_usos)) : null)
        : 1

      if (!esFijoBool && !fecha_expiracion) {
        return reply.code(400).send({
          success: false,
          message: 'La fecha de expiración es obligatoria para tokens de un solo uso.'
        })
      }

      let expClean = null
      if (fecha_expiracion) {
        const expDate = new Date(fecha_expiracion)
        if (Number.isNaN(expDate.getTime())) {
          return reply.code(400).send({ success: false, message: 'Fecha de expiración inválida.' })
        }
        if (!esFijoBool && expDate <= new Date()) {
          return reply.code(400).send({
            success: false,
            message: 'La fecha de expiración debe ser posterior a la fecha actual.'
          })
        }
        expClean = expDate.toISOString()
      }
      const nuevoToken = generarCodigoHex()

      const result = await db.execute(sql`
        INSERT INTO tokens_autorizacion (
          empresa_id,
          branch_id,
          token,
          tipo_uso,
          usuario_autorizador_id,
          usuario_dirigido_id,
          usuario_solicitante_id,
          estado,
          fecha_expiracion,
          es_fijo,
          max_usos,
          usos_actuales,
          activo
        ) VALUES (
          ${empresaId},
          ${branchId},
          ${nuevoToken},
          ${tipoUsoClean},
          ${autorizadorId},
          ${dirigidoId},
          ${null},
          'ACTIVO',
          ${expClean},
          ${esFijoBool},
          ${maxUsosClean},
          0,
          true
        )
        RETURNING *
      `)

      const rows = Array.isArray(result) ? result : (result?.rows || [])
      return reply.code(201).send({ success: true, data: rows[0] })
    } catch (error) {
      request.log.error(error)
      return reply.code(500).send({ success: false, message: 'Error al generar token de autorización.' })
    }
  })

  // PATCH /api/tokens-autorizacion/:id/toggle (Cancelar / Reactivar)
  fastify.patch('/:id/toggle', {
    preHandler: [fastify.authorize],
    config: { permission: ['tokens_autorizacion.editar', 'tokens_autorizacion.eliminar'] }
  }, async (request, reply) => {
    try {
      const { id } = request.params
      if (!isUUID(id)) {
        return reply.code(400).send({ success: false, message: 'ID inválido.' })
      }
      const empresaId = request.user?.empresa_id || null
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      await sincronizarTokensVencidos()

      const currentRes = await db.execute(sql`
        SELECT id, estado, activo, fecha_expiracion
        FROM tokens_autorizacion
        WHERE id = ${id}
          AND (${esSuperAdmin} = true OR ${empresaId}::uuid IS NULL OR empresa_id = ${empresaId}::uuid OR empresa_id IS NULL)
        LIMIT 1
      `)
      const currentRows = Array.isArray(currentRes) ? currentRes : (currentRes?.rows || [])
      const current = currentRows[0]
      if (!current) {
        return reply.code(404).send({ success: false, message: 'Token no encontrado.' })
      }

      if (current.activo) {
        const result = await db.execute(sql`
          UPDATE tokens_autorizacion
          SET activo = false, estado = 'CANCELADO', updated_at = NOW()
          WHERE id = ${id}
          RETURNING *
        `)
        const rows = Array.isArray(result) ? result : (result?.rows || [])
        return reply.code(200).send({ success: true, data: rows[0] })
      }

      const estadoUpper = String(current.estado || '').toUpperCase()
      if (estadoUpper === 'USADO') {
        return reply.code(400).send({
          success: false,
          message: 'No se puede reactivar un token ya usado. Regenere el código si desea reutilizarlo.'
        })
      }
      if (estadoUpper === 'VENCIDO' || (current.fecha_expiracion && new Date(current.fecha_expiracion) <= new Date())) {
        return reply.code(400).send({
          success: false,
          message: 'No se puede reactivar un token vencido. Regenere el código.'
        })
      }

      const result = await db.execute(sql`
        UPDATE tokens_autorizacion
        SET activo = true, estado = 'ACTIVO', updated_at = NOW()
        WHERE id = ${id}
        RETURNING *
      `)
      const rows = Array.isArray(result) ? result : (result?.rows || [])
      return reply.code(200).send({ success: true, data: rows[0] })
    } catch (error) {
      request.log.error(error)
      return reply.code(500).send({ success: false, message: 'Error al actualizar estado del token.' })
    }
  })

  // POST /api/tokens-autorizacion/:id/regenerar
  fastify.post('/:id/regenerar', {
    preHandler: [fastify.authorize],
    config: { permission: ['tokens_autorizacion.editar'] }
  }, async (request, reply) => {
    try {
      const { id } = request.params
      if (!isUUID(id)) {
        return reply.code(400).send({ success: false, message: 'ID inválido.' })
      }
      const empresaId = request.user?.empresa_id || null
      const esSuperAdmin = Boolean(request.user?.es_super_admin)

      const currentRes = await db.execute(sql`
        SELECT id, es_fijo, fecha_expiracion
        FROM tokens_autorizacion
        WHERE id = ${id}
          AND (${esSuperAdmin} = true OR ${empresaId}::uuid IS NULL OR empresa_id = ${empresaId}::uuid OR empresa_id IS NULL)
        LIMIT 1
      `)
      const currentRows = Array.isArray(currentRes) ? currentRes : (currentRes?.rows || [])
      const current = currentRows[0]
      if (!current) {
        return reply.code(404).send({ success: false, message: 'Token no encontrado.' })
      }

      const expirada = current.fecha_expiracion && new Date(current.fecha_expiracion) <= new Date()
      let nuevaExp = current.fecha_expiracion ? new Date(current.fecha_expiracion).toISOString() : null
      if (expirada || (!current.es_fijo && !current.fecha_expiracion)) {
        nuevaExp = current.es_fijo ? null : new Date(Date.now() + 5 * 60 * 1000).toISOString()
      }

      const nuevoToken = generarCodigoHex()
      const result = await db.execute(sql`
        UPDATE tokens_autorizacion
        SET token = ${nuevoToken},
            activo = true,
            estado = 'ACTIVO',
            usos_actuales = 0,
            used_at = NULL,
            usuario_solicitante_id = NULL,
            fecha_expiracion = ${nuevaExp},
            updated_at = NOW()
        WHERE id = ${id}
        RETURNING *
      `)

      const rows = Array.isArray(result) ? result : (result?.rows || [])
      return reply.code(200).send({ success: true, data: rows[0] })
    } catch (error) {
      request.log.error(error)
      return reply.code(500).send({ success: false, message: 'Error al regenerar token.' })
    }
  })
}

module.exports = tokensAutorizacionRoutes
