'use strict'

const service = require('../services/cajaChica.service')

function resolveBranchId(request, { allowAllForSuperAdmin = false, explicitBranchId = null } = {}) {
  const esSuperAdmin = Boolean(request.user?.es_super_admin)
  const jwtBranchId = request.user?.active_acceso?.branch_id || request.user?.branch_id || null

  if (!esSuperAdmin) {
    if (!jwtBranchId) {
      const err = new Error('Sesión sin sucursal activa (branch_id) en el token JWT (R02/R189)')
      err.statusCode = 403
      err.code = 'CAJA_CHICA_BRANCH_REQUIRED'
      throw err
    }
    return jwtBranchId
  }

  const branchId = explicitBranchId || jwtBranchId || null
  if (!branchId && !allowAllForSuperAdmin) {
    const err = new Error('Debe seleccionar una sucursal (branch_id) para realizar esta operación')
    err.statusCode = 400
    err.code = 'CAJA_CHICA_BRANCH_REQUIRED'
    throw err
  }
  return branchId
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
      const branchId = resolveBranchId(request, {
        allowAllForSuperAdmin: true,
        explicitBranchId: request.query?.branch_id || null,
      })
      const soloActivas = request.query?.solo_activas !== 'false'
      const soloOperativas = request.query?.solo_operativas === 'true'
      const data = await service.listarCajas({
        branchId,
        soloActivas,
        soloOperativas,
        user: request.user,
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async crearCaja(request, reply) {
    try {
      const body = request.body || {}
      const branchId = resolveBranchId(request, {
        allowAllForSuperAdmin: false,
        explicitBranchId: body.branch_id || null,
      })
      const data = await service.crearCajaChica(
        {
          branchId,
          identificadorCaja: body.identificador_caja || body.codigo,
          nombre: body.nombre,
          usuarioResponsableId: body.usuario_id || body.usuario_responsable_id,
          monedaId: body.moneda_id,
          montoFondoFijo: body.monto_fondo_fijo,
          montoInicial: body.monto_inicial,
          montoMaximoGasto: body.monto_maximo_gasto,
          montoMinimoSustento: body.monto_minimo_sustento,
          porcentajeAlertaReposicion: body.porcentaje_alerta_reposicion,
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
      const body = request.body || {}
      const branchId = resolveBranchId(request, {
        allowAllForSuperAdmin: true,
        explicitBranchId: body.branch_id || null,
      })
      const data = await service.ajustarFondoFijo(
        {
          branchId,
          cajaChicaId: request.params.id,
          identificadorCaja: body.identificador_caja || body.codigo,
          nombre: body.nombre,
          monedaId: body.moneda_id,
          montoFondoFijo: body.monto_fondo_fijo,
          montoMaximoGasto: body.monto_maximo_gasto,
          montoMinimoSustento: body.monto_minimo_sustento,
          porcentajeAlertaReposicion: body.porcentaje_alerta_reposicion,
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
      const branchId = resolveBranchId(request)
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
      const q = request.query || {}
      const branchId = resolveBranchId(request, {
        allowAllForSuperAdmin: true,
        explicitBranchId: q.branch_id || null,
      })
      const data = await service.listarSesiones(
        {
          branchId,
          cajaChicaId: q.caja_chica_id,
          estado: q.estado,
          usuarioId: q.usuario_id,
          fechaDesde: q.fecha_desde,
          fechaHasta: q.fecha_hasta,
          page: q.page,
          limit: q.limit,
        },
        request.user
      )
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async obtenerDetalleSesion(request, reply) {
    try {
      const branchId = resolveBranchId(request)
      const data = await service.obtenerDetalleSesion({
        branchId,
        sesionId: request.params.sesionId,
        user: request.user,
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async registrarEgreso(request, reply) {
    try {
      const branchId = resolveBranchId(request)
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
          proveedorRuc: body.proveedor_ruc,
          proveedorNombre: body.proveedor_nombre,
          categoriaId: body.categoria_id,
          areaDestino: body.area_destino,
          fechaComprobante: body.fecha_comprobante,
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
      const branchId = resolveBranchId(request)
      const body = request.body || {}
      const data = await service.registrarIngreso(
        {
          branchId,
          sesionId: request.params.sesionId,
          tipoMovimiento: body.tipo_movimiento || 'REEMBOLSO',
          origenReposicion: body.origen_reposicion || null,
          total: body.total,
          concepto: body.concepto,
          metodoPagoId: body.metodo_pago_id,
          bancoId: body.banco_id,
          numeroOperacion: body.numero_operacion,
          categoriaId: body.categoria_id,
          areaDestino: body.area_destino,
          fechaComprobante: body.fecha_comprobante,
          fotoComprobante: body.foto_comprobante,
          archivoPdf: body.archivo_pdf,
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
      const branchId = resolveBranchId(request)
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
      const branchId = resolveBranchId(request)
      const body = request.body || {}
      const data = await service.cerrarSesion(
        {
          branchId,
          sesionId: request.params.sesionId,
          arqueos: body.arqueos,
          montoDeclarado: body.monto_declarado,
          metodoPagoId: body.metodo_pago_id,
          totalesMetodos: body.totales_metodos || [],
          observacion: body.observacion,
          resolucionDiferencia: body.resolucion_diferencia,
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
      const q = request.query || {}
      const branchId = resolveBranchId(request, {
        allowAllForSuperAdmin: true,
        explicitBranchId: q.branch_id || null,
      })
      const data = await service.listarMovimientos({
        branchId,
        cajaChicaId: q.caja_chica_id,
        sesionId: q.sesion_id,
        usuarioId: q.usuario_id,
        tipoMovimiento: q.tipo_movimiento,
        proveedorId: q.proveedor_id,
        categoriaId: q.categoria_id,
        areaDestino: q.area_destino,
        estadoRevision: q.estado_revision,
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
      const q = request.query || {}
      const branchId = resolveBranchId(request, {
        allowAllForSuperAdmin: true,
        explicitBranchId: q.branch_id || null,
      })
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
      const q = request.query || {}
      const branchId = resolveBranchId(request, {
        allowAllForSuperAdmin: true,
        explicitBranchId: q.branch_id || null,
      })
      const data = await service.obtenerReporteDetallado({
        branchId,
        cajaChicaId: q.caja_chica_id,
        sesionId: q.sesion_id,
        usuarioId: q.usuario_id,
        tipoMovimiento: q.tipo_movimiento,
        proveedorId: q.proveedor_id,
        categoriaId: q.categoria_id,
        areaDestino: q.area_destino,
        estadoRevision: q.estado_revision,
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
      const q = request.query || {}
      const branchId = resolveBranchId(request, {
        allowAllForSuperAdmin: true,
        explicitBranchId: q.branch_id || null,
      })
      const data = await service.listarAuditoria(
        {
          branchId,
          cajaChicaId: q.caja_chica_id,
          sesionId: q.sesion_id,
          accion: q.accion,
          fechaDesde: q.fecha_desde,
          fechaHasta: q.fecha_hasta,
          page: q.page,
          limit: q.limit,
        },
        request.user
      )
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  // R197: Categorías operativas de gasto
  async listarCategorias(request, reply) {
    try {
      const branchId = resolveBranchId(request, {
        allowAllForSuperAdmin: true,
        explicitBranchId: request.query?.branch_id || null,
      })
      const empresaId = request.user?.es_super_admin ? (request.query?.empresa_id || null) : null
      const soloActivas = request.query?.solo_activas !== 'false'
      const data = await service.listarCategorias({ branchId, empresaId, soloActivas }, request.user)
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async crearCategoria(request, reply) {
    try {
      const body = request.body || {}
      const branchId = resolveBranchId(request, {
        allowAllForSuperAdmin: true,
        explicitBranchId: body.branch_id || null,
      })
      const empresaId = request.user?.es_super_admin ? (body.empresa_id || null) : null
      const data = await service.crearCategoria(
        {
          branchId,
          empresaId,
          nombre: body.nombre,
          descripcion: body.descripcion,
          requiereSustento: body.requiere_sustento,
          orden: body.orden,
        },
        request.user
      )
      return reply.code(201).send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async actualizarCategoria(request, reply) {
    try {
      const body = request.body || {}
      const branchId = resolveBranchId(request, {
        allowAllForSuperAdmin: true,
        explicitBranchId: body.branch_id || null,
      })
      const data = await service.actualizarCategoria(
        {
          branchId,
          categoriaId: request.params.id,
          nombre: body.nombre,
          descripcion: body.descripcion,
          requiereSustento: body.requiere_sustento,
          orden: body.orden,
          activo: body.activo,
        },
        request.user
      )
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async inactivarCategoria(request, reply) {
    try {
      const branchId = resolveBranchId(request, {
        allowAllForSuperAdmin: true,
        explicitBranchId: request.query?.branch_id || null,
      })
      const data = await service.inactivarCategoria({ branchId, categoriaId: request.params.id }, request.user)
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  // R200: Vales provisionales / entregas a rendir
  async listarVales(request, reply) {
    try {
      const q = request.query || {}
      const branchId = resolveBranchId(request, {
        allowAllForSuperAdmin: true,
        explicitBranchId: q.branch_id || null,
      })
      const data = await service.listarVales({
        branchId,
        sesionId: request.params.sesionId || q.sesion_id,
        cajaChicaId: q.caja_chica_id,
        estado: q.estado,
        limit: q.limit,
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async entregarVale(request, reply) {
    try {
      const branchId = resolveBranchId(request)
      const body = request.body || {}
      const data = await service.entregarVale(
        {
          branchId,
          sesionId: request.params.sesionId,
          beneficiarioUsuarioId: body.beneficiario_usuario_id,
          beneficiarioNombre: body.beneficiario_nombre,
          concepto: body.concepto,
          montoEntregado: body.monto_entregado,
          fechaLimite: body.fecha_limite,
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

  async rendirVale(request, reply) {
    try {
      const branchId = resolveBranchId(request)
      const body = request.body || {}
      const data = await service.rendirVale(
        {
          branchId,
          valeId: request.params.valeId,
          items: body.items,
          observacion: body.observacion,
          idempotencyKey: request.headers['idempotency-key'] || body.idempotency_key || null,
        },
        request.user,
        getIp(request)
      )
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async anularVale(request, reply) {
    try {
      const branchId = resolveBranchId(request)
      const body = request.body || {}
      const data = await service.anularVale(
        {
          branchId,
          valeId: request.params.valeId,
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

  // R201 / R203: Revisión ligera, envío a Compras y Hoja de Rendición
  async revisarMovimiento(request, reply) {
    try {
      const body = request.body || {}
      const branchId = resolveBranchId(request, {
        allowAllForSuperAdmin: true,
        explicitBranchId: body.branch_id || null,
      })
      const data = await service.revisarMovimiento(
        {
          branchId,
          movimientoId: request.params.movimientoId,
          estadoRevision: body.estado_revision,
          notaRevision: body.nota_revision,
        },
        request.user,
        getIp(request)
      )
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async enviarMovimientoACompras(request, reply) {
    try {
      const branchId = resolveBranchId(request)
      const body = request.body || {}
      const data = await service.enviarMovimientoACompras(
        {
          branchId,
          movimientoId: request.params.movimientoId,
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

  async obtenerHojaRendicion(request, reply) {
    try {
      const branchId = resolveBranchId(request)
      const data = await service.obtenerHojaRendicion({
        branchId,
        sesionId: request.params.sesionId,
        user: request.user,
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }
}

module.exports = new CajaChicaController()
