'use strict'

const service = require('../services/cajaChica.service')

function getBranchId(request) {
  return request.user?.branch_id || request.headers['x-branch-id'] || request.query?.branch_id || request.body?.branch_id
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
    code: err.code || 'CAJA_CHICA_ERROR',
    message: err.message || 'Error interno en Caja Chica',
  })
}

class CajaChicaController {
  async listarCajas(request, reply) {
    try {
      const branchId = getBranchId(request)
      const soloActivas = request.query?.solo_activas !== 'false'
      const data = await service.listarCajas({ branchId, soloActivas })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async crearCaja(request, reply) {
    try {
      const branchId = getBranchId(request)
      const body = request.body || {}
      const data = await service.crearCajaChica(
        {
          branchId,
          nombre: body.nombre,
          usuarioResponsableId: body.usuario_id || body.usuario_responsable_id,
          montoFondoFijo: body.monto_fondo_fijo,
          montoInicial: body.monto_inicial,
        },
        request.user,
        getIp(request)
      )
      return reply.code(201).send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async ajustarFondoFijo(request, reply) {
    try {
      const branchId = getBranchId(request)
      const body = request.body || {}
      const data = await service.ajustarFondoFijo(
        {
          branchId,
          cajaChicaId: request.params.id,
          nombre: body.nombre,
          montoFondoFijo: body.monto_fondo_fijo,
          usuarioResponsableId: body.usuario_id || body.usuario_responsable_id,
          activo: body.activo,
          motivo: body.motivo,
        },
        request.user,
        getIp(request)
      )
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async aperturarSesion(request, reply) {
    try {
      const branchId = getBranchId(request)
      const body = request.body || {}
      const data = await service.aperturarSesion(
        {
          branchId,
          cajaChicaId: request.params.id,
          observacion: body.observacion,
        },
        request.user,
        getIp(request)
      )
      return reply.code(201).send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async listarSesiones(request, reply) {
    try {
      const branchId = getBranchId(request)
      const q = request.query || {}
      const data = await service.listarSesiones({
        branchId,
        cajaChicaId: q.caja_chica_id,
        estado: q.estado,
        usuarioId: q.usuario_id,
        fechaDesde: q.fecha_desde,
        fechaHasta: q.fecha_hasta,
        page: q.page,
        limit: q.limit,
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async obtenerDetalleSesion(request, reply) {
    try {
      const branchId = getBranchId(request)
      const data = await service.obtenerDetalleSesion({
        branchId,
        sesionId: request.params.sesionId,
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async registrarEgreso(request, reply) {
    try {
      const branchId = getBranchId(request)
      const body = request.body || {}
      const data = await service.registrarEgreso(
        {
          branchId,
          sesionId: request.params.sesionId,
          total: body.total,
          subtotal: body.subtotal,
          igv: body.igv,
          concepto: body.concepto,
          tipoComprobanteId: body.tipo_comprobante_id,
          serie: body.serie,
          correlativo: body.correlativo,
          metodoPagoId: body.metodo_pago_id,
          proveedorId: body.proveedor_id,
          proveedorNombre: body.proveedor_nombre,
          fotoComprobante: body.foto_comprobante,
          archivoPdf: body.archivo_pdf,
          observacion: body.observacion,
          montoMinimoSustento: body.monto_minimo_sustento,
          idempotencyKey: request.headers['idempotency-key'] || body.idempotency_key || null,
        },
        request.user,
        getIp(request)
      )
      return reply.code(201).send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async registrarIngreso(request, reply) {
    try {
      const branchId = getBranchId(request)
      const body = request.body || {}
      const data = await service.registrarIngreso(
        {
          branchId,
          sesionId: request.params.sesionId,
          tipoMovimiento: body.tipo_movimiento || 'REEMBOLSO',
          total: body.total,
          concepto: body.concepto,
          metodoPagoId: body.metodo_pago_id,
          bancoId: body.banco_id,
          numeroOperacion: body.numero_operacion,
          observacion: body.observacion,
          idempotencyKey: request.headers['idempotency-key'] || body.idempotency_key || null,
        },
        request.user,
        getIp(request)
      )
      return reply.code(201).send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async anularMovimiento(request, reply) {
    try {
      const branchId = getBranchId(request)
      const body = request.body || {}
      const data = await service.anularMovimiento(
        {
          branchId,
          movimientoId: request.params.movimientoId,
          motivo: body.motivo,
        },
        request.user,
        getIp(request)
      )
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async cerrarSesion(request, reply) {
    try {
      const branchId = getBranchId(request)
      const body = request.body || {}
      const data = await service.cerrarSesion(
        {
          branchId,
          sesionId: request.params.sesionId,
          arqueos: body.arqueos,
          montoDeclarado: body.monto_declarado,
          metodoPagoId: body.metodo_pago_id,
          observacion: body.observacion,
        },
        request.user,
        getIp(request)
      )
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async listarMovimientos(request, reply) {
    try {
      const branchId = getBranchId(request)
      const q = request.query || {}
      const data = await service.listarMovimientos({
        branchId,
        cajaChicaId: q.caja_chica_id,
        sesionId: q.sesion_id,
        usuarioId: q.usuario_id,
        tipoMovimiento: q.tipo_movimiento,
        proveedorId: q.proveedor_id,
        estado: q.estado,
        fechaDesde: q.fecha_desde,
        fechaHasta: q.fecha_hasta,
        page: q.page,
        limit: q.limit,
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async reporteResumen(request, reply) {
    try {
      const branchId = getBranchId(request)
      const q = request.query || {}
      const data = await service.obtenerReporteResumen({
        branchId,
        cajaChicaId: q.caja_chica_id,
        sesionId: q.sesion_id,
        usuarioId: q.usuario_id,
        fechaDesde: q.fecha_desde,
        fechaHasta: q.fecha_hasta,
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async reporteDetallado(request, reply) {
    try {
      const branchId = getBranchId(request)
      const q = request.query || {}
      const data = await service.obtenerReporteDetallado({
        branchId,
        cajaChicaId: q.caja_chica_id,
        sesionId: q.sesion_id,
        usuarioId: q.usuario_id,
        tipoMovimiento: q.tipo_movimiento,
        proveedorId: q.proveedor_id,
        estado: q.estado,
        fechaDesde: q.fecha_desde,
        fechaHasta: q.fecha_hasta,
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async listarAuditoria(request, reply) {
    try {
      const branchId = getBranchId(request)
      const q = request.query || {}
      const data = await service.listarAuditoria({
        branchId,
        cajaChicaId: q.caja_chica_id,
        sesionId: q.sesion_id,
        accion: q.accion,
        fechaDesde: q.fecha_desde,
        fechaHasta: q.fecha_hasta,
        page: q.page,
        limit: q.limit,
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }
}

module.exports = new CajaChicaController()
