'use strict'

const service = require('../services/guias.service')

function getBranchId(request) {
  if (request.user?.es_super_admin) {
    return request.query?.branch_id || request.body?.branch_id || request.headers['x-branch-id'] || request.user?.branch_id
  }
  return request.user?.branch_id
}

function getIp(request) {
  const fwd = request.headers['x-forwarded-for']
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim()
  return request.ip || null
}

function handleError(reply, err) {
  const status = err.statusCode || 500
  return reply.code(status).send({
    ok: false,
    code: err.code || 'GUIAS_ERROR',
    message: err.message || 'Error interno en Guías de Remisión',
  })
}

class GuiasController {
  async listar(request, reply) {
    try {
      const branchId = getBranchId(request)
      const q = request.query || {}
      const data = await service.listarGuias({
        branchId,
        fechaDesde: q.fecha_desde,
        fechaHasta: q.fecha_hasta,
        tipoComprobanteId: q.tipo_comprobante_id,
        estado: q.estado,
        estadoSunat: q.estado_sunat,
        q: q.q,
        page: q.page,
        limit: q.limit,
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async obtenerPorId(request, reply) {
    try {
      const branchId = getBranchId(request)
      const data = await service.obtenerGuiaPorId({ branchId, guiaId: request.params.id })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async obtenerCatalogos(request, reply) {
    try {
      const branchId = getBranchId(request)
      const empresaId = request.user?.empresa_id || null
      const data = await service.obtenerCatalogos({ branchId, empresaId })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async buscarUbigeo(request, reply) {
    try {
      const data = await service.buscarUbigeo(request.query?.q)
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async obtenerVentaParaGuia(request, reply) {
    try {
      const branchId = getBranchId(request)
      const data = await service.obtenerVentaParaHidratar({ branchId, ventaId: request.params.ventaId })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async emitir(request, reply) {
    try {
      const branchId = getBranchId(request)
      const b = request.body || {}
      const data = await service.emitirGuia(
        {
          ...b,
          branchId,
          idempotencyKey: request.headers['idempotency-key'] || b.idempotency_key || null,
        },
        request.user,
        getIp(request)
      )
      return reply.code(201).send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async actualizarEstado(request, reply) {
    try {
      const branchId = getBranchId(request)
      const b = request.body || {}
      const data = await service.actualizarEstadoSunat(
        request.params.id,
        {
          estado_sunat: b.estado_sunat,
          observacion: b.observacion,
          xml_url: b.xml_url,
          cdr_url: b.cdr_url,
          pdf_url: b.pdf_url,
          branchId,
        },
        request.user,
        getIp(request)
      )
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async anular(request, reply) {
    try {
      const branchId = getBranchId(request)
      const data = await service.anularGuia(
        request.params.id,
        { motivo: request.body?.motivo, branchId },
        request.user,
        getIp(request)
      )
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async listarAuditoria(request, reply) {
    try {
      const branchId = getBranchId(request)
      const data = await service.listarAuditoria({
        branchId,
        guiaId: request.params.id || request.query?.guia_id,
        limit: request.query?.limit,
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async listarConductores(request, reply) {
    try {
      const branchId = getBranchId(request)
      const data = await service.listarConductores({ branchId })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async crearConductor(request, reply) {
    try {
      const branchId = getBranchId(request)
      const data = await service.crearConductor(request.body || {}, branchId)
      return reply.code(201).send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async listarVehiculos(request, reply) {
    try {
      const empresaId = request.user?.empresa_id || null
      const data = await service.listarVehiculos({ empresaId })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async crearVehiculo(request, reply) {
    try {
      const empresaId = request.user?.empresa_id || null
      const data = await service.crearVehiculo(request.body || {}, empresaId)
      return reply.code(201).send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async listarTransportistas(request, reply) {
    try {
      const branchId = getBranchId(request)
      const data = await service.listarTransportistas({ branchId })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async crearTransportista(request, reply) {
    try {
      const branchId = getBranchId(request)
      const data = await service.crearTransportista(request.body || {}, branchId)
      return reply.code(201).send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }
}

module.exports = new GuiasController()
