'use strict'

const service = require('../services/movimientosAlmacen.service')
const procesamientoService = require('../services/procesamiento.service')

function getContext(request) {
  return {
    userId: request.user?.id,
    empresaId: request.user?.active_acceso?.empresa_id || request.user?.empresa_id,
    branchId: request.user?.active_acceso?.branch_id || request.user?.branch_id,
    esSuperAdmin: Boolean(request.user?.es_super_admin),
    permisosSet: new Set(request.user?.permisos || [])
  }
}

function handleError(request, reply, error) {
  request.log.error(error)
  const statusCode = error.statusCode || 500
  return reply.code(statusCode).send({
    success: false,
    message: error.message
  })
}

const movimientosAlmacenController = {
  async list(request, reply) {
    try {
      const { desde, hasta, almacen_id, estado } = request.query || {}
      const ctx = getContext(request)
      const result = await service.getListado({
        desde,
        hasta,
        almacenId: almacen_id,
        estado,
        branchId: ctx.branchId,
        esSuperAdmin: ctx.esSuperAdmin
      })
      return reply.code(200).send({ success: true, ...result })
    } catch (error) {
      return handleError(request, reply, error)
    }
  },

  async catalogos(request, reply) {
    try {
      const ctx = getContext(request)
      const data = await service.getCatalogos({
        branchId: ctx.branchId,
        empresaId: ctx.empresaId,
        esSuperAdmin: ctx.esSuperAdmin
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleError(request, reply, error)
    }
  },

  async getById(request, reply) {
    try {
      const ctx = getContext(request)
      const data = await service.getDetalleMovimiento({
        id: request.params.id,
        branchId: ctx.branchId,
        esSuperAdmin: ctx.esSuperAdmin
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleError(request, reply, error)
    }
  },

  async createCabecera(request, reply) {
    try {
      const body = request.body || {}
      const esTransferencia = Boolean(body.id_almacen_origen)
      if (esTransferencia) {
        if (!body.id_almacen_destino || !body.fecha_movimiento) {
          return reply.code(400).send({
            success: false,
            message: 'id_almacen_origen, id_almacen_destino y fecha_movimiento son obligatorios para una transferencia.'
          })
        }
      } else if (
        !body.id_proveedor ||
        !body.tipo_comprobante_id ||
        !body.fecha_movimiento ||
        ![1, 2].includes(Number(body.tipo_movimiento))
      ) {
        return reply.code(400).send({
          success: false,
          message: 'tipo_movimiento (1|2), id_proveedor, tipo_comprobante_id y fecha_movimiento son obligatorios.'
        })
      }
      const payload = {
        ...body,
        tipo_movimiento: esTransferencia ? 2 : Number(body.tipo_movimiento),
        tipo_comprobante_id: esTransferencia ? '53' : body.tipo_comprobante_id,
        total: Number(body.total || 0)
      }
      const ctx = getContext(request)
      const data = await service.createCabecera({
        payload,
        userId: ctx.userId,
        branchId: ctx.branchId,
        empresaId: ctx.empresaId,
        esSuperAdmin: ctx.esSuperAdmin
      })
      return reply.code(201).send({ success: true, data })
    } catch (error) {
      return handleError(request, reply, error)
    }
  },

  async createFromCompra(request, reply) {
    try {
      const ctx = getContext(request)
      const data = await service.crearDesdeCompra({
        compraId: request.params.compraId,
        userId: ctx.userId,
        branchId: ctx.branchId,
        esSuperAdmin: ctx.esSuperAdmin
      })
      return reply.code(201).send({ success: true, data })
    } catch (error) {
      return handleError(request, reply, error)
    }
  },

  async updateCabecera(request, reply) {
    try {
      const ctx = getContext(request)
      const data = await service.updateCabecera({
        id: request.params.id,
        payload: request.body || {},
        branchId: ctx.branchId,
        empresaId: ctx.empresaId,
        esSuperAdmin: ctx.esSuperAdmin
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleError(request, reply, error)
    }
  },

  async addDetalle(request, reply) {
    try {
      const body = request.body || {}
      if (!body.producto_id || !body.presentacion_id || !body.id_tipo_transaccion) {
        return reply.code(400).send({
          success: false,
          message: 'producto_id, presentacion_id e id_tipo_transaccion son obligatorios.'
        })
      }
      const ctx = getContext(request)
      const data = await service.addDetalle({
        movimientoId: request.params.id,
        payload: { ...body, cantidad: Number(body.cantidad || 0) },
        branchId: ctx.branchId,
        esSuperAdmin: ctx.esSuperAdmin
      })
      return reply.code(201).send({ success: true, data })
    } catch (error) {
      return handleError(request, reply, error)
    }
  },

  async bulkUpdateDetalles(request, reply) {
    try {
      const items = request.body?.items
      if (!Array.isArray(items) || items.length === 0) {
        return reply.code(400).send({ success: false, message: 'Debe enviar al menos un ítem en items.' })
      }
      const ctx = getContext(request)
      const data = await service.bulkUpdateDetalles({
        movimientoId: request.params.id,
        items: items.map((i) => ({ ...i, cantidad: Number(i.cantidad || 0) })),
        branchId: ctx.branchId,
        empresaId: ctx.empresaId,
        permisosSet: ctx.permisosSet,
        esSuperAdmin: ctx.esSuperAdmin
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleError(request, reply, error)
    }
  },

  async deleteDetalle(request, reply) {
    try {
      const ctx = getContext(request)
      const data = await service.deleteDetalle({
        movimientoId: request.params.id,
        detId: request.params.detId,
        branchId: ctx.branchId,
        esSuperAdmin: ctx.esSuperAdmin
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleError(request, reply, error)
    }
  },

  async procesar(request, reply) {
    try {
      const body = request.body || {}
      const ctx = getContext(request)
      const data = await procesamientoService.procesarMovimiento({
        id: request.params.id,
        payload: {
          id_tipo_pago: String(body.id_tipo_pago || '12'),
          metodo_pago_id: body.metodo_pago_id || null,
          cant_dias: Number(body.cant_dias || 0),
          cant_cuotas: Number(body.cant_cuotas || 0)
        },
        userId: ctx.userId,
        branchId: ctx.branchId,
        empresaId: ctx.empresaId,
        esSuperAdmin: ctx.esSuperAdmin,
        idempotencyKey: request.idempotencyKey || null,
        ipOrigen: request.ip || null
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleError(request, reply, error)
    }
  },

  async despachar(request, reply) {
    try {
      const ctx = getContext(request)
      const data = await procesamientoService.despacharTransferencia({
        id: request.params.id,
        userId: ctx.userId,
        branchId: ctx.branchId,
        empresaId: ctx.empresaId,
        esSuperAdmin: ctx.esSuperAdmin,
        idempotencyKey: request.idempotencyKey || null,
        ipOrigen: request.ip || null
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleError(request, reply, error)
    }
  },

  async recepcionar(request, reply) {
    try {
      const body = request.body || {}
      const ctx = getContext(request)
      const data = await procesamientoService.recepcionarTransferencia({
        id: request.params.id,
        itemsRecibidos: body.items || [],
        motivoFaltante: body.motivo_faltante || null,
        userId: ctx.userId,
        branchId: ctx.branchId,
        esSuperAdmin: ctx.esSuperAdmin,
        ipOrigen: request.ip || null
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleError(request, reply, error)
    }
  },

  async revertirTransito(request, reply) {
    try {
      const body = request.body || {}
      const ctx = getContext(request)
      const data = await procesamientoService.revertirTransito({
        id: request.params.id,
        motivo: body.motivo,
        userId: ctx.userId,
        branchId: ctx.branchId,
        esSuperAdmin: ctx.esSuperAdmin
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleError(request, reply, error)
    }
  },

  async anular(request, reply) {
    try {
      const ctx = getContext(request)
      const data = await service.anularMovimiento({
        id: request.params.id,
        branchId: ctx.branchId,
        esSuperAdmin: ctx.esSuperAdmin
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleError(request, reply, error)
    }
  },

  async auditoria(request, reply) {
    try {
      const ctx = getContext(request)
      const data = await procesamientoService.getAuditoria({
        id: request.params.id,
        branchId: ctx.branchId,
        esSuperAdmin: ctx.esSuperAdmin
      })
      return reply.code(200).send({ success: true, data })
    } catch (error) {
      return handleError(request, reply, error)
    }
  }
}

module.exports = movimientosAlmacenController
