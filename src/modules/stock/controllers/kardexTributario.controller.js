'use strict'

const kardexTributarioService = require('../services/kardexTributario.service')

function getCtx(request) {
  return {
    usuarioId: request.user?.id || null,
    empresaId: request.user?.active_acceso?.empresa_id || request.user?.empresa_id || null,
    branchId: request.user?.active_acceso?.branch_id || request.user?.branch_id || null,
    esSuperAdmin: Boolean(request.user?.es_super_admin)
  }
}

function handleErr(request, reply, error) {
  request.log.error(error)
  return reply.code(error.statusCode || 500).send({
    success: false,
    message: error.message
  })
}

/**
 * Controlador HTTP para Kárdex Tributario Valorizado — Formato 13.1 SUNAT (R97 - R112)
 */
const kardexTributarioController = {
  // GET /api/stock/tributario
  async listar(request, reply) {
    try {
      const ctx = getCtx(request)
      const { almacen_id, producto_id, fecha_desde, fecha_hasta, limit, offset } = request.query || {}
      const data = await kardexTributarioService.listarKardexValorizado({
        branchId: ctx.branchId,
        almacenId: almacen_id || null,
        productoId: producto_id || null,
        fechaDesde: fecha_desde || null,
        fechaHasta: fecha_hasta || null,
        limit: limit ? Math.min(500, Math.max(1, Number(limit))) : 200,
        offset: offset ? Math.max(0, Number(offset)) : 0
      })
      return reply.code(200).send({ success: true, data, total: data.length })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  // GET /api/stock/tributario/conciliacion
  async conciliacion(request, reply) {
    try {
      const ctx = getCtx(request)
      const { almacen_id } = request.query || {}
      const data = await kardexTributarioService.obtenerConciliacion({
        branchId: ctx.branchId,
        almacenId: almacen_id || null
      })
      return reply.code(200).send({ success: true, data, total: data.length })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  // GET /api/stock/tributario/excepciones
  async listarExcepciones(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await kardexTributarioService.listarExcepciones({
        branchId: ctx.branchId,
        esSuperAdmin: ctx.esSuperAdmin
      })
      return reply.code(200).send({ success: true, data, total: data.length })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  // POST /api/stock/tributario/excepciones/:outboxId/reprocesar
  async reprocesarExcepcion(request, reply) {
    try {
      const ctx = getCtx(request)
      const updated = await kardexTributarioService.reencolarExcepcion(request.params.outboxId, ctx)
      const resultado = await kardexTributarioService.procesarLoteOutbox({ limite: 50, logger: request.log })
      return reply.code(200).send({ success: true, data: updated, procesamiento: resultado })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  // POST /api/stock/tributario/procesar-outbox
  async procesarOutbox(request, reply) {
    try {
      const limite = request.body?.limite || 200
      const data = await kardexTributarioService.procesarLoteOutbox({ limite, logger: request.log })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  // GET /api/stock/tributario/periodos
  async listarPeriodos(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await kardexTributarioService.listarPeriodos(ctx)
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  // POST /api/stock/tributario/periodos/metodo
  async configurarMetodo(request, reply) {
    try {
      const ctx = getCtx(request)
      const { ejercicio_anio, metodo_valuacion } = request.body || {}
      const data = await kardexTributarioService.configurarMetodoEjercicio({
        ...ctx,
        ejercicioAnio: ejercicio_anio,
        metodoValuacion: metodo_valuacion
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  // POST /api/stock/tributario/periodos/cerrar
  async cerrarPeriodo(request, reply) {
    try {
      const ctx = getCtx(request)
      const { ejercicio_anio, periodo_mes } = request.body || {}
      if (!ejercicio_anio || !periodo_mes) {
        return reply.code(400).send({ success: false, message: 'ejercicio_anio y periodo_mes son obligatorios.' })
      }
      const data = await kardexTributarioService.cerrarPeriodoMensual({
        ...ctx,
        ejercicioAnio: ejercicio_anio,
        periodoMes: periodo_mes
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  // GET /api/stock/tributario/exportar-ple?ejercicio_anio=2026&periodo_mes=12
  async exportarPle131(request, reply) {
    try {
      const ctx = getCtx(request)
      const { ejercicio_anio, periodo_mes, almacen_id } = request.query || {}
      if (!ejercicio_anio || !periodo_mes) {
        return reply.code(400).send({ success: false, message: 'ejercicio_anio y periodo_mes son obligatorios.' })
      }
      const { fileName, stream } = await kardexTributarioService.crearStreamPle131({
        ...ctx,
        ejercicioAnio: ejercicio_anio,
        periodoMes: periodo_mes,
        almacenId: almacen_id || null
      })

      reply.header('Content-Type', 'text/plain; charset=utf-8')
      reply.header('Content-Disposition', `attachment; filename="${fileName}"`)
      return reply.send(stream)
    } catch (error) {
      return handleErr(request, reply, error)
    }
  }
}

module.exports = kardexTributarioController
