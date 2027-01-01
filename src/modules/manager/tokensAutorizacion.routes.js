'use strict'

const crypto = require('node:crypto')
const { db } = require('../../db')
const { sql } = require('drizzle-orm')

const isUUID = (str) =>
  Boolean(str && typeof str === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str))

const generarCodigoHex = () => crypto.randomBytes(4).toString('hex').toUpperCase()

const generarCodigoHexUnico = async (runner = db) => {
  for (let i = 0; i < 5; i++) {
    const candidate = generarCodigoHex()
    const existsRes = await runner.execute(sql`
      SELECT 1 FROM tokens_autorizacion
      WHERE UPPER(token) = ${candidate} AND activo = true
      LIMIT 1
    `)
    const rows = Array.isArray(existsRes) ? existsRes : (existsRes?.rows || [])
    if (rows.length === 0) return candidate
  }
  return generarCodigoHex()
}

const sincronizarTokensVencidos = async (runner = db) => {
  await runner.execute(sql`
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

      const validationOutcome = await db.transaction(async (tx) => {
        await tx.execute(sql`
          UPDATE tokens_autorizacion
          SET estado = 'VENCIDO',
              activo = false,
              updated_at = NOW()
          WHERE (activo = true OR estado = 'ACTIVO')
            AND fecha_expiracion IS NOT NULL
            AND fecha_expiracion <= NOW()
        `)

        const result = await tx.execute(sql`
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
          FOR UPDATE OF t
        `)

        const rows = Array.isArray(result) ? result : (result?.rows || [])
        const row = rows[0]

        if (!row) {
          return { status: 403, message: 'Código de autorización inválido o inactivo.' }
        }

        if (String(row.estado || '').toUpperCase() === 'USADO' && !row.es_fijo) {
          return { status: 403, message: 'Este código ya fue utilizado.' }
        }

        if (row.fecha_expiracion && new Date(row.fecha_expiracion) < new Date()) {
          return { status: 403, message: 'El código de autorización ha expirado.' }
        }

        if (row.max_usos !== null && row.max_usos !== undefined && Number(row.usos_actuales || 0) >= Number(row.max_usos)) {
          return { status: 403, message: 'El código alcanzó su límite máximo de usos.' }
        }

        const tokenTipo = String(row.tipo_uso || '').toUpperCase()
        if (tokenTipo !== 'TODOS' && tokenTipo !== tipoUso) {
          return { status: 403, message: `El código no está habilitado para ${tipoUso}.` }
        }

        if (
          row.usuario_dirigido_id &&
          solicitanteActualId &&
          row.usuario_dirigido_id !== solicitanteActualId &&
          row.usuario_autorizador_id !== solicitanteActualId
        ) {
          return { status: 403, message: 'Este código está dirigido a otro usuario.' }
        }

        const nuevosUsos = Number(row.usos_actuales || 0) + 1
        const agotarToken = !row.es_fijo || (row.max_usos !== null && row.max_usos !== undefined && nuevosUsos >= Number(row.max_usos))

        await tx.execute(sql`
          UPDATE tokens_autorizacion
          SET usos_actuales = ${nuevosUsos},
              usuario_solicitante_id = ${solicitanteActualId || row.usuario_solicitante_id},
              estado = ${agotarToken ? 'USADO' : row.estado},
              activo = ${agotarToken ? false : true},
              used_at = NOW(),
              updated_at = NOW()
          WHERE id = ${row.id}
        `)

        return {
          status: 200,
          data: {
            token_id: row.id,
            token: row.token,
            usuario_autorizador_id: row.usuario_autorizador_id,
            autorizador_nombre: row.autorizador_nombre || row.autorizador_email || 'Supervisor',
            es_fijo: Boolean(row.es_fijo),
            tipo_uso: tokenTipo
          }
        }
      })

      if (validationOutcome.status !== 200) {
        return reply.code(validationOutcome.status).send({ success: false, message: validationOutcome.message })
      }

      return reply.code(200).send({ success: true, data: validationOutcome.data })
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
        if (expDate <= new Date()) {
          return reply.code(400).send({
            success: false,
            message: 'La fecha de expiración debe ser posterior a la fecha actual.'
          })
        }
        expClean = expDate.toISOString()
      }
      const nuevoToken = await generarCodigoHexUnico()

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

      const toggleOutcome = await db.transaction(async (tx) => {
        await sincronizarTokensVencidos(tx)

        const currentRes = await tx.execute(sql`
          SELECT id, estado, activo, fecha_expiracion
          FROM tokens_autorizacion
          WHERE id = ${id}
            AND (${esSuperAdmin} = true OR ${empresaId}::uuid IS NULL OR empresa_id = ${empresaId}::uuid OR empresa_id IS NULL)
          LIMIT 1
          FOR UPDATE
        `)
        const currentRows = Array.isArray(currentRes) ? currentRes : (currentRes?.rows || [])
        const current = currentRows[0]
        if (!current) {
          return { status: 404, message: 'Token no encontrado.' }
        }

        if (current.activo) {
          const result = await tx.execute(sql`
            UPDATE tokens_autorizacion
            SET activo = false, estado = 'CANCELADO', updated_at = NOW()
            WHERE id = ${id}
            RETURNING *
          `)
          const rows = Array.isArray(result) ? result : (result?.rows || [])
          return { status: 200, data: rows[0] }
        }

        const estadoUpper = String(current.estado || '').toUpperCase()
        if (estadoUpper === 'USADO') {
          return {
            status: 400,
            message: 'No se puede reactivar un token ya usado. Genere un nuevo token.'
          }
        }
        if (estadoUpper === 'VENCIDO' || (current.fecha_expiracion && new Date(current.fecha_expiracion) <= new Date())) {
          return {
            status: 400,
            message: 'No se puede reactivar un token vencido. Genere un nuevo token.'
          }
        }

        const result = await tx.execute(sql`
          UPDATE tokens_autorizacion
          SET activo = true, estado = 'ACTIVO', updated_at = NOW()
          WHERE id = ${id}
          RETURNING *
        `)
        const rows = Array.isArray(result) ? result : (result?.rows || [])
        return { status: 200, data: rows[0] }
      })

      if (toggleOutcome.status !== 200) {
        return reply.code(toggleOutcome.status).send({ success: false, message: toggleOutcome.message })
      }
      return reply.code(200).send({ success: true, data: toggleOutcome.data })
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

      const regenOutcome = await db.transaction(async (tx) => {
        await sincronizarTokensVencidos(tx)

        const currentRes = await tx.execute(sql`
          SELECT id, estado, activo, es_fijo, fecha_expiracion
          FROM tokens_autorizacion
          WHERE id = ${id}
            AND (${esSuperAdmin} = true OR ${empresaId}::uuid IS NULL OR empresa_id = ${empresaId}::uuid OR empresa_id IS NULL)
          LIMIT 1
          FOR UPDATE
        `)
        const currentRows = Array.isArray(currentRes) ? currentRes : (currentRes?.rows || [])
        const current = currentRows[0]
        if (!current) {
          return { status: 404, message: 'Token no encontrado.' }
        }

        if (
          !current.activo ||
          String(current.estado || '').toUpperCase() !== 'ACTIVO' ||
          (current.fecha_expiracion && new Date(current.fecha_expiracion) <= new Date())
        ) {
          return {
            status: 400,
            message: 'Solo se puede regenerar el código de tokens en estado ACTIVO.'
          }
        }

        const nuevoToken = await generarCodigoHexUnico(tx)
        const result = await tx.execute(sql`
          UPDATE tokens_autorizacion
          SET token = ${nuevoToken},
              updated_at = NOW()
          WHERE id = ${id}
          RETURNING *
        `)

        const rows = Array.isArray(result) ? result : (result?.rows || [])
        return { status: 200, data: rows[0] }
      })

      if (regenOutcome.status !== 200) {
        return reply.code(regenOutcome.status).send({ success: false, message: regenOutcome.message })
      }
      return reply.code(200).send({ success: true, data: regenOutcome.data })
    } catch (error) {
      request.log.error(error)
      return reply.code(500).send({ success: false, message: 'Error al regenerar token.' })
    }
  })
}

module.exports = tokensAutorizacionRoutes
