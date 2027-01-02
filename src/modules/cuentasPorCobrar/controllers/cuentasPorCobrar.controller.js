'use strict'

const service = require('../services/cuentasPorCobrar.service')

function getCtx(request) {
  return {
    userId: request.user?.id || null,
    branchId: request.user?.active_acceso?.branch_id || request.user?.branch_id || null,
    empresaId: request.user?.active_acceso?.empresa_id || request.user?.empresa_id || null,
    permisos: request.user?.permisos || [],
    esSuperAdmin: Boolean(request.user?.es_super_admin),
    ipOrigen: request.ip || null,
    idempotencyKey: request.idempotencyKey || null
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
 * Controlador HTTP para Cuentas por Cobrar (R170 - R173)
 */
const cuentasPorCobrarController = {
  async listar(request, reply) {
    try {
      const ctx = getCtx(request)
      const { estado, cliente_id, desde, hasta, solo_vencidas, limit, offset } = request.query || {}
      const data = await service.listar({
        branchId: ctx.branchId,
        esSuperAdmin: ctx.esSuperAdmin,
        estado,
        clienteId: cliente_id,
        desde,
        hasta,
        soloVencidas: solo_vencidas === 'true' || solo_vencidas === true,
        limit: limit ? Math.min(500, Math.max(1, Number(limit))) : 100,
        offset: offset ? Math.max(0, Number(offset)) : 0
      })
      return reply.code(200).send({ success: true, data, total: data.length })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async obtenerPorId(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.obtenerPorId(request.params.id, {
        branchId: ctx.branchId,
        esSuperAdmin: ctx.esSuperAdmin
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async antiguedad(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.obtenerAntiguedadSaldos({
        branchId: ctx.branchId,
        esSuperAdmin: ctx.esSuperAdmin,
        clienteId: request.query?.cliente_id || null
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async reporteDetallado(request, reply) {
    try {
      const ctx = getCtx(request)
      const { desde, hasta, estado, cliente_id } = request.query || {}
      const data = await service.obtenerReporteDetallado({
        branchId: ctx.branchId,
        esSuperAdmin: ctx.esSuperAdmin,
        desde,
        hasta,
        estado,
        clienteId: cliente_id
      })
      return reply.code(200).send({ success: true, data, total: data.length })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async listarBancos(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.listarBancos(ctx.branchId)
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async listarAuditoria(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.listarAuditoria(request.params.id, {
        branchId: ctx.branchId,
        esSuperAdmin: ctx.esSuperAdmin
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async cobrarCuota(request, reply) {
    try {
      const ctx = getCtx(request)
      const body = request.body || {}
      const data = await service.registrarCobroCuota({
        cuentaId: request.params.id,
        detalleId: request.params.detalleId,
        monto: body.monto,
        metodoPagoId: body.metodo_pago_id,
        destinoFondo: body.destino_fondo || 'BANCO',
        cajaChicaId: body.caja_chica_id || null,
        bancoId: body.banco_id || null,
        nuevoBanco: body.nuevo_banco || null,
        numeroOperacion: body.numero_operacion || null,
        nuevaFechaProgramada: body.nueva_fecha_programada || null,
        observacion: body.observacion || null,
        ...ctx
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async cobroMasivo(request, reply) {
    try {
      const ctx = getCtx(request)
      const body = request.body || {}
      const data = await service.registrarCobroMasivo({
        items: body.items || [],
        metodoPagoId: body.metodo_pago_id,
        destinoFondo: body.destino_fondo || 'BANCO',
        cajaChicaId: body.caja_chica_id || null,
        bancoId: body.banco_id || null,
        nuevoBanco: body.nuevo_banco || null,
        numeroOperacion: body.numero_operacion || null,
        observacion: body.observacion || null,
        ctx
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async reprogramar(request, reply) {
    try {
      const ctx = getCtx(request)
      const body = request.body || {}
      const data = await service.reprogramarCuotas({
        cuentaId: request.params.id,
        cuotas: body.cuotas || [],
        motivo: body.motivo || null,
        ...ctx
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async extornar(request, reply) {
    try {
      const ctx = getCtx(request)
      const body = request.body || {}
      const data = await service.extornarCobro({
        cuentaId: request.params.id,
        detalleId: request.params.detalleId,
        motivoAnulacion: body.motivo_anulacion || body.motivo,
        ...ctx
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async listarLineasCredito(request, reply) {
    try {
      const ctx = getCtx(request)
      const { q, estado_credito, solo_con_tope, solo_con_vencidos, limit, offset } = request.query || {}
      const data = await service.listarLineasCredito({
        empresaId: ctx.empresaId,
        branchId: ctx.branchId,
        esSuperAdmin: ctx.esSuperAdmin,
        q: q || null,
        estadoCredito: estado_credito || null,
        soloConTope: solo_con_tope === 'true' || solo_con_tope === true,
        soloConVencidos: solo_con_vencidos === 'true' || solo_con_vencidos === true,
        limit: limit ? Math.min(500, Math.max(1, Number(limit))) : 300,
        offset: offset ? Math.max(0, Number(offset)) : 0
      })
      return reply.code(200).send({ success: true, data, total: data.length })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async actualizarLineaCredito(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.actualizarLineaCredito({
        clienteId: request.params.clienteId,
        payload: request.body || {},
        userId: ctx.userId,
        empresaId: ctx.empresaId,
        branchId: ctx.branchId,
        esSuperAdmin: ctx.esSuperAdmin,
        ipOrigen: ctx.ipOrigen
      })
      return reply.code(200).send({ success: true, data, message: 'Línea de crédito actualizada correctamente.' })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  },

  async listarAuditoriaLineaCredito(request, reply) {
    try {
      const ctx = getCtx(request)
      const data = await service.listarAuditoriaLineaCredito(request.params.clienteId, {
        empresaId: ctx.empresaId,
        branchId: ctx.branchId,
        esSuperAdmin: ctx.esSuperAdmin
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleErr(request, reply, error)
    }
  }
}

module.exports = cuentasPorCobrarController
