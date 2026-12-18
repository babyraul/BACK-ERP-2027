'use strict'

const service = require('../services/compras.service')
const pdfGeminiParser = require('../services/pdfGeminiParser.service')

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
    code: err.code || 'COMPRAS_ERROR',
    message: err.message || 'Error interno en Compras',
  })
}

class ComprasController {
  async listar(request, reply) {
    try {
      const branchId = getBranchId(request)
      const q = request.query || {}
      const data = await service.listarCompras({
        branchId,
        proveedorId: q.id_proveedor || q.proveedor_id,
        estado: q.estado,
        estadoPago: q.estado_pago,
        estadoRecepcion: q.estado_recepcion,
        esFormal: q.es_formal === 'true' ? true : q.es_formal === 'false' ? false : undefined,
        tipoOrigen: q.tipo_origen,
        periodo: q.periodo,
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

  async obtenerPorId(request, reply) {
    try {
      const branchId = getBranchId(request)
      const data = await service.obtenerCompraPorId({ branchId, compraId: request.params.id })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async crear(request, reply) {
    try {
      const branchId = getBranchId(request)
      const b = request.body || {}
      const data = await service.crearCompra(
        {
          branchId,
          idOrdenCompra: b.id_orden_compra,
          proveedorId: b.id_proveedor || b.proveedor_id,
          tipoComprobanteId: b.tipo_comprobante_id,
          serie: b.serie,
          correlativo: b.correlativo,
          idMoneda: b.id_moneda,
          tipoCambio: b.tipo_cambio,
          fechaEmision: b.fecha_emision,
          fechaVencimiento: b.fecha_vencimiento,
          montoFlete: b.monto_flete,
          totalDeclarado: b.total_declarado,
          toleranciaRedondeo: b.tolerancia_redondeo,
          tipoPago: b.tipo_pago,
          metodoPagoId: b.metodo_pago_id,
          origenFondo: b.origen_fondo,
          bancoId: b.banco_id,
          nuevoBanco: b.nuevo_banco || null,
          numeroOperacion: b.numero_operacion,
          cantCuotas: b.cant_cuotas,
          cantDias: b.cant_dias,
          aplicaDetraccion: b.aplica_detraccion,
          codigoDetraccion: b.codigo_detraccion,
          montoDetraccion: b.monto_detraccion,
          esFormal: b.es_formal,
          tipoOrigen: b.tipo_origen,
          archivoXml: b.archivo_xml,
          archivoCdr: b.archivo_cdr,
          archivoPdf: b.archivo_pdf,
          observacion: b.observacion,
          sireId: b.sire_id,
          idempotencyKey: request.headers['idempotency-key'] || b.idempotency_key || null,
          items: b.items || b.detalles || [],
        },
        request.user,
        getIp(request)
      )
      return reply.code(201).send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async editar(request, reply) {
    try {
      const branchId = getBranchId(request)
      const b = request.body || {}
      const data = await service.editarCompra(
        request.params.id,
        {
          branchId,
          idOrdenCompra: b.id_orden_compra,
          proveedorId: b.id_proveedor || b.proveedor_id,
          tipoComprobanteId: b.tipo_comprobante_id,
          serie: b.serie,
          correlativo: b.correlativo,
          idMoneda: b.id_moneda,
          tipoCambio: b.tipo_cambio,
          fechaEmision: b.fecha_emision,
          fechaVencimiento: b.fecha_vencimiento,
          montoFlete: b.monto_flete,
          totalDeclarado: b.total_declarado,
          toleranciaRedondeo: b.tolerancia_redondeo,
          tipoPago: b.tipo_pago,
          metodoPagoId: b.metodo_pago_id,
          origenFondo: b.origen_fondo,
          bancoId: b.banco_id,
          nuevoBanco: b.nuevo_banco || null,
          numeroOperacion: b.numero_operacion,
          cantCuotas: b.cant_cuotas,
          cantDias: b.cant_dias,
          aplicaDetraccion: b.aplica_detraccion,
          codigoDetraccion: b.codigo_detraccion,
          montoDetraccion: b.monto_detraccion,
          esFormal: b.es_formal,
          archivoXml: b.archivo_xml,
          archivoCdr: b.archivo_cdr,
          archivoPdf: b.archivo_pdf,
          observacion: b.observacion,
          items: b.items || b.detalles || [],
        },
        request.user,
        getIp(request)
      )
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async procesar(request, reply) {
    try {
      const branchId = getBranchId(request)
      const b = request.body || {}
      const data = await service.procesarCompra(
        request.params.id,
        {
          branchId,
          tipoPago: b.tipo_pago,
          metodoPagoId: b.metodo_pago_id,
          origenFondo: b.origen_fondo,
          bancoId: b.banco_id,
          nuevoBanco: b.nuevo_banco || null,
          numeroOperacion: b.numero_operacion,
          cantCuotas: b.cant_cuotas,
          cantDias: b.cant_dias,
          observacion: b.observacion,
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
      const b = request.body || {}
      const data = await service.anularCompra(
        { branchId, compraId: request.params.id, motivo: b.motivo },
        request.user,
        getIp(request)
      )
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async registrarNotaCredito(request, reply) {
    try {
      const branchId = getBranchId(request)
      const b = request.body || {}
      const data = await service.registrarNotaCreditoCompra(
        {
          branchId,
          compraReferenciaId: request.params.id || b.compra_referencia_id,
          serie: b.serie,
          correlativo: b.correlativo,
          fechaEmision: b.fecha_emision,
          motivo: b.motivo,
          items: b.items || b.detalles || [],
          totalDeclarado: b.total_declarado,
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

  async generarRecepcion(request, reply) {
    try {
      const branchId = getBranchId(request)
      const b = request.body || {}
      const data = await service.generarRecepcionAlmacen(
        {
          branchId,
          compraId: request.params.id,
          almacenDestinoId: b.id_almacen_destino || b.almacen_destino_id,
          items: b.items,
          modoProrrateo: b.modo_prorrateo,
          permitirExcedente: Boolean(b.permitir_excedente),
          observacion: b.observacion,
        },
        request.user,
        getIp(request)
      )
      return reply.code(201).send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async vincularMovimientoInverso(request, reply) {
    try {
      const branchId = getBranchId(request)
      const b = request.body || {}
      const data = await service.vincularMovimientoInverso(
        {
          branchId,
          compraId: request.params.id,
          movimientoAlmacenId: b.movimiento_almacen_id || b.id_movimiento_almacen,
        },
        request.user,
        getIp(request)
      )
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async listarSire(request, reply) {
    try {
      const branchId = getBranchId(request)
      const q = request.query || {}
      const data = await service.listarSire({
        branchId,
        periodo: q.periodo,
        estadoReconciliacion: q.estado_reconciliacion,
        ruc: q.ruc,
        page: q.page,
        limit: q.limit,
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async importarSire(request, reply) {
    try {
      const branchId = getBranchId(request)
      const b = request.body || {}
      const data = await service.importarRegistrosSire({
        branchId,
        periodo: b.periodo,
        registros: b.registros || [],
      })
      return reply.code(201).send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async conciliarSire(request, reply) {
    try {
      const branchId = getBranchId(request)
      const b = request.body || {}
      const data = await service.conciliarSireConCompra(
        {
          branchId,
          sireId: request.params.sireId,
          compraId: b.compra_id,
          forzar: Boolean(b.forzar),
        },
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
      const q = request.query || {}
      const data = await service.listarAuditoria({
        branchId,
        compraId: request.params.id || q.compra_id,
        accion: q.accion,
        page: q.page,
        limit: q.limit,
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async listarCodigosDetraccion(request, reply) {
    try {
      const data = await service.listarCodigosDetraccion()
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async listarHomologacionProveedor(request, reply) {
    try {
      const data = await service.listarHomologacionProveedor({
        proveedorId: request.params.proveedorId,
        empresaId: request.user?.empresa_id || null,
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async obtenerCatalogos(request, reply) {
    try {
      const branchId = getBranchId(request)
      const data = await service.obtenerCatalogos({ branchId })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async parsearPdf(request, reply) {
    try {
      const b = request.body || {}
      const data = await pdfGeminiParser.parsearComprobantePdf({
        pdfBase64: b.pdfBase64 || b.pdf_base64,
        filename: b.filename,
        branchId: getBranchId(request),
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }
}

module.exports = new ComprasController()
