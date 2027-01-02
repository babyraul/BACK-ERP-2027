'use strict'

const repo = require('../repositories/promociones.repository')
const { getFactores, toPrecioVisual, toVolumenVisual } = require('../../../utils/factores')

const CLIENTE_VARIOS_ID = '00000000-0000-0000-0000-000000000000'
const TIPOS_CALCULO_VALIDOS = new Set(['PORCENTAJE', 'MONTO', 'UNITARIO'])

function createHttpError(message, statusCode = 400) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

function parseFechaOpcional(raw, label) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) {
    throw createHttpError(`${label} no tiene un formato de fecha válido.`, 400)
  }
  return d.toISOString()
}

/**
 * Servicio de Dominio del Módulo Promociones y Descuentos (Fase 2)
 */
const promocionesService = {
  async resolverEmpresaId({ empresaId = null, branchId = null } = {}) {
    if (empresaId) return empresaId
    if (branchId) return repo.obtenerEmpresaIdPorBranch(branchId)
    return null
  },

  async listarPromociones(params = {}, ctx = {}) {
    const targetEmpresaId = await this.resolverEmpresaId({ empresaId: ctx.empresaId, branchId: ctx.branchId })
    const { factorPrecio } = await getFactores()
    const rows = await repo.listarPromociones({
      empresaId: targetEmpresaId,
      esSuperAdmin: Boolean(ctx.esSuperAdmin),
      q: params.q || null,
      estado: params.estado || 'TODAS',
      tipoCalculo: params.tipo_calculo || null,
      branchId: params.branch_id || null,
      clienteId: params.cliente_id || null,
      limit: params.limit || 200,
      offset: params.offset || 0
    })

    return rows.map((r) => ({
      ...r,
      valor: Number(r.valor || 0),
      cantidad_minima: Number(r.cantidad_minima || 1),
      aplica_en_tarifa_mayor: Boolean(r.aplica_en_tarifa_mayor),
      precio_costo: toPrecioVisual(Number(r.precio_costo_int || 0), factorPrecio),
      precio_venta: toPrecioVisual(Number(r.precio_venta_int || 0), factorPrecio),
      margen_minimo_porcentaje: Number(r.margen_minimo_porcentaje || 0)
    }))
  },

  async buscarPresentaciones(q, ctx = {}) {
    const targetEmpresaId = await this.resolverEmpresaId({ empresaId: ctx.empresaId, branchId: ctx.branchId })
    const { factorPrecio } = await getFactores()
    const rows = await repo.buscarPresentaciones({
      empresaId: targetEmpresaId,
      esSuperAdmin: Boolean(ctx.esSuperAdmin),
      q: q || null,
      limit: 30
    })
    return rows.map((r) => ({
      ...r,
      precio_costo: toPrecioVisual(Number(r.precio_costo_int || 0), factorPrecio),
      precio_venta: toPrecioVisual(Number(r.precio_venta_int || 0), factorPrecio),
      margen_minimo_porcentaje: Number(r.margen_minimo_porcentaje || 0)
    }))
  },

  async crearPromocion(payload = {}, ctx = {}) {
    const presentacionId = String(payload.presentacion_id || '').trim()
    if (!presentacionId) {
      throw createHttpError('Debe seleccionar una presentación.', 400)
    }

    const tipoCalculo = String(payload.tipo_calculo || 'PORCENTAJE').trim().toUpperCase()
    if (!TIPOS_CALCULO_VALIDOS.has(tipoCalculo)) {
      throw createHttpError('Tipo de cálculo inválido. Use PORCENTAJE, MONTO o UNITARIO.', 400)
    }

    const valor = Number(payload.valor)
    if (!Number.isFinite(valor) || valor <= 0) {
      throw createHttpError('El valor del descuento promocional debe ser mayor a 0.', 400)
    }
    if (tipoCalculo === 'PORCENTAJE' && valor >= 100) {
      throw createHttpError(
        'El descuento porcentual promocional debe ser menor al 100%. Para entregas gratuitas use el flujo de Gratuidad con token de supervisor.',
        400
      )
    }

    const cantidadMinima = payload.cantidad_minima !== undefined && payload.cantidad_minima !== ''
      ? Number(payload.cantidad_minima)
      : 1
    if (!Number.isFinite(cantidadMinima) || cantidadMinima <= 0) {
      throw createHttpError('La cantidad mínima debe ser mayor a 0.', 400)
    }

    const fechaInicio = parseFechaOpcional(payload.fecha_inicio, 'La fecha de inicio')
    const fechaFin = parseFechaOpcional(payload.fecha_fin, 'La fecha de fin')
    if (fechaInicio && fechaFin && new Date(fechaFin).getTime() <= new Date(fechaInicio).getTime()) {
      throw createHttpError('La fecha de fin debe ser posterior a la fecha de inicio.', 400)
    }

    const targetEmpresaId = await this.resolverEmpresaId({ empresaId: ctx.empresaId, branchId: ctx.branchId })
    const pres = await repo.obtenerPresentacionConEmpresa(presentacionId)
    if (!pres) {
      throw createHttpError('La presentación seleccionada no existe.', 404)
    }
    if (!ctx.esSuperAdmin && targetEmpresaId && pres.empresa_id !== targetEmpresaId) {
      throw createHttpError('No tiene permisos para crear promociones en productos de otra empresa.', 403)
    }

    const branchScope = payload.branch_id && String(payload.branch_id).trim() !== ''
      ? String(payload.branch_id).trim()
      : null
    if (branchScope) {
      const okSuc = await repo.validarSucursalEmpresa(branchScope, pres.empresa_id || targetEmpresaId)
      if (!okSuc) {
        throw createHttpError('La sucursal seleccionada no pertenece a la empresa.', 403)
      }
    }

    const activo = payload.activo !== undefined ? Boolean(payload.activo) : true
    const empresaFinal = pres.empresa_id || targetEmpresaId || null

    const clienteScope = payload.cliente_id && String(payload.cliente_id).trim() !== ''
      ? String(payload.cliente_id).trim()
      : null
    if (clienteScope) {
      if (clienteScope === CLIENTE_VARIOS_ID) {
        throw createHttpError('El cliente genérico del sistema (VARIOS) no admite promociones exclusivas.', 403)
      }
      const cli = await repo.obtenerClienteDescuentoById(clienteScope)
      if (!cli) {
        throw createHttpError('El cliente seleccionado no existe.', 404)
      }
      if (!ctx.esSuperAdmin && cli.empresa_id && empresaFinal && cli.empresa_id !== empresaFinal) {
        throw createHttpError('No tiene permisos para crear promociones para un cliente de otra empresa.', 403)
      }
      if (cli.activo === false) {
        throw createHttpError('No se puede crear una promoción exclusiva para un cliente suspendido.', 409)
      }
    }

    if (activo) {
      const traslape = await repo.buscarTraslapeActivo({
        presentacionId,
        empresaId: empresaFinal,
        branchId: branchScope,
        clienteId: clienteScope,
        fechaInicio,
        fechaFin
      })
      if (traslape) {
        throw createHttpError(
          'Ya existe una promoción activa para esta presentación y ámbito cuya vigencia se traslapa con las fechas indicadas.',
          409
        )
      }
    }

    return repo.crearPromocion({
      empresa_id: empresaFinal,
      branch_id: branchScope,
      cliente_id: clienteScope,
      presentacion_id: presentacionId,
      tipo_calculo: tipoCalculo,
      valor: String(valor),
      cantidad_minima: String(cantidadMinima),
      aplica_en_tarifa_mayor: Boolean(payload.aplica_en_tarifa_mayor),
      fecha_inicio: fechaInicio,
      fecha_fin: fechaFin,
      motivo: payload.motivo ? String(payload.motivo).trim() : null,
      activo
    })
  },

  async actualizarPromocion(id, payload = {}, ctx = {}) {
    const existing = await repo.obtenerPromocionPorId(id)
    if (!existing) {
      throw createHttpError('Promoción no encontrada.', 404)
    }
    const targetEmpresaId = await this.resolverEmpresaId({ empresaId: ctx.empresaId, branchId: ctx.branchId })
    const ownerEmpresa = existing.empresa_id || existing.producto_empresa_id
    if (!ctx.esSuperAdmin && targetEmpresaId && ownerEmpresa !== targetEmpresaId) {
      throw createHttpError('No tiene permisos para editar promociones de otra empresa.', 403)
    }

    const tipoCalculo = payload.tipo_calculo !== undefined
      ? String(payload.tipo_calculo).trim().toUpperCase()
      : String(existing.tipo_calculo || 'PORCENTAJE').toUpperCase()
    if (!TIPOS_CALCULO_VALIDOS.has(tipoCalculo)) {
      throw createHttpError('Tipo de cálculo inválido. Use PORCENTAJE, MONTO o UNITARIO.', 400)
    }

    const valor = payload.valor !== undefined ? Number(payload.valor) : Number(existing.valor)
    if (!Number.isFinite(valor) || valor <= 0) {
      throw createHttpError('El valor del descuento promocional debe ser mayor a 0.', 400)
    }
    if (tipoCalculo === 'PORCENTAJE' && valor >= 100) {
      throw createHttpError(
        'El descuento porcentual promocional debe ser menor al 100%. Para entregas gratuitas use el flujo de Gratuidad con token de supervisor.',
        400
      )
    }

    const cantidadMinima = payload.cantidad_minima !== undefined
      ? Number(payload.cantidad_minima)
      : Number(existing.cantidad_minima || 1)
    if (!Number.isFinite(cantidadMinima) || cantidadMinima <= 0) {
      throw createHttpError('La cantidad mínima debe ser mayor a 0.', 400)
    }

    const fechaInicio = payload.fecha_inicio !== undefined
      ? parseFechaOpcional(payload.fecha_inicio, 'La fecha de inicio')
      : existing.fecha_inicio
    const fechaFin = payload.fecha_fin !== undefined
      ? parseFechaOpcional(payload.fecha_fin, 'La fecha de fin')
      : existing.fecha_fin
    if (fechaInicio && fechaFin && new Date(fechaFin).getTime() <= new Date(fechaInicio).getTime()) {
      throw createHttpError('La fecha de fin debe ser posterior a la fecha de inicio.', 400)
    }

    const branchScope = payload.branch_id !== undefined
      ? (payload.branch_id && String(payload.branch_id).trim() !== '' ? String(payload.branch_id).trim() : null)
      : existing.branch_id
    if (branchScope) {
      const okSuc = await repo.validarSucursalEmpresa(branchScope, ownerEmpresa)
      if (!okSuc) {
        throw createHttpError('La sucursal seleccionada no pertenece a la empresa.', 403)
      }
    }

    const clienteScope = payload.cliente_id !== undefined
      ? (payload.cliente_id && String(payload.cliente_id).trim() !== '' ? String(payload.cliente_id).trim() : null)
      : (existing.cliente_id || null)
    if (clienteScope) {
      if (clienteScope === CLIENTE_VARIOS_ID) {
        throw createHttpError('El cliente genérico del sistema (VARIOS) no admite promociones exclusivas.', 403)
      }
      const cli = await repo.obtenerClienteDescuentoById(clienteScope)
      if (!cli) {
        throw createHttpError('El cliente seleccionado no existe.', 404)
      }
      if (!ctx.esSuperAdmin && cli.empresa_id && ownerEmpresa && cli.empresa_id !== ownerEmpresa) {
        throw createHttpError('No tiene permisos para asignar un cliente de otra empresa.', 403)
      }
      if (cli.activo === false) {
        throw createHttpError('No se puede asignar una promoción exclusiva a un cliente suspendido.', 409)
      }
    }

    const activoFinal = payload.activo !== undefined ? Boolean(payload.activo) : Boolean(existing.activo)
    if (activoFinal) {
      const traslape = await repo.buscarTraslapeActivo({
        presentacionId: existing.presentacion_id,
        empresaId: ownerEmpresa,
        branchId: branchScope,
        clienteId: clienteScope,
        fechaInicio,
        fechaFin,
        excludeId: id
      })
      if (traslape) {
        throw createHttpError(
          'Ya existe otra promoción activa para esta presentación y ámbito cuya vigencia se traslapa con las fechas indicadas.',
          409
        )
      }
    }

    return repo.actualizarPromocion(id, {
      branch_id: branchScope,
      cliente_id: clienteScope,
      tipo_calculo: tipoCalculo,
      valor: String(valor),
      cantidad_minima: String(cantidadMinima),
      aplica_en_tarifa_mayor: payload.aplica_en_tarifa_mayor !== undefined
        ? Boolean(payload.aplica_en_tarifa_mayor)
        : Boolean(existing.aplica_en_tarifa_mayor),
      fecha_inicio: fechaInicio,
      fecha_fin: fechaFin,
      motivo: payload.motivo !== undefined
        ? (payload.motivo ? String(payload.motivo).trim() : null)
        : existing.motivo,
      activo: activoFinal
    })
  },

  async cambiarEstadoPromocion(id, activo, ctx = {}) {
    return this.actualizarPromocion(id, { activo: Boolean(activo) }, ctx)
  },

  async listarClientesDescuento(params = {}, ctx = {}) {
    const targetEmpresaId = await this.resolverEmpresaId({ empresaId: ctx.empresaId, branchId: ctx.branchId })
    const rows = await repo.listarClientesDescuento({
      empresaId: targetEmpresaId,
      esSuperAdmin: Boolean(ctx.esSuperAdmin),
      q: params.q || null,
      soloConDescuento: Boolean(params.solo_con_descuento),
      limit: params.limit || 300,
      offset: params.offset || 0
    })
    return rows.map((r) => ({
      ...r,
      descuento_porcentaje: Number(r.descuento_porcentaje || 0)
    }))
  },

  async actualizarDescuentoCliente(clienteId, payload = {}, ctx = {}) {
    if (String(clienteId || '').trim() === CLIENTE_VARIOS_ID) {
      throw createHttpError('El cliente genérico del sistema (VARIOS) no admite descuento automático.', 403)
    }

    const pct = Number(payload.descuento_porcentaje)
    if (!Number.isFinite(pct) || pct < 0 || pct >= 100) {
      throw createHttpError('El porcentaje de descuento por cliente debe estar entre 0 y 99.99%.', 400)
    }

    const targetEmpresaId = await this.resolverEmpresaId({ empresaId: ctx.empresaId, branchId: ctx.branchId })
    const cli = await repo.obtenerClienteDescuentoById(clienteId)
    if (!cli) {
      throw createHttpError('Cliente no encontrado.', 404)
    }
    if (!ctx.esSuperAdmin && cli.empresa_id === null) {
      throw createHttpError('No tiene permisos para modificar clientes globales del sistema.', 403)
    }
    if (!ctx.esSuperAdmin && targetEmpresaId && cli.empresa_id !== targetEmpresaId) {
      throw createHttpError('No tiene permisos para modificar clientes de otra empresa.', 403)
    }
    if (cli.activo === false) {
      throw createHttpError('No se puede configurar descuento en un cliente suspendido.', 409)
    }

    const updated = await repo.actualizarDescuentoCliente(clienteId, Number(pct.toFixed(2)))
    return {
      ...updated,
      descuento_porcentaje: Number(updated?.descuento_porcentaje || 0)
    }
  },

  async obtenerPoliticaEmpresa(ctx = {}) {
    const targetEmpresaId = await this.resolverEmpresaId({ empresaId: ctx.empresaId, branchId: ctx.branchId })
    if (!targetEmpresaId) {
      return {
        empresa_id: null,
        descuento_libre_max_porcentaje: 10
      }
    }
    const emp = await repo.obtenerPoliticaEmpresa(targetEmpresaId)
    if (!emp) {
      throw createHttpError('Empresa no encontrada.', 404)
    }
    return {
      ...emp,
      descuento_libre_max_porcentaje: Number(emp.descuento_libre_max_porcentaje ?? 10)
    }
  },

  async actualizarPoliticaEmpresa(payload = {}, ctx = {}) {
    const targetEmpresaId = await this.resolverEmpresaId({ empresaId: ctx.empresaId, branchId: ctx.branchId })
    if (!targetEmpresaId) {
      throw createHttpError('No se pudo determinar la empresa activa.', 400)
    }
    const pct = Number(payload.descuento_libre_max_porcentaje)
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      throw createHttpError('El tope máximo de descuento libre debe estar entre 0 y 100%.', 400)
    }
    const updated = await repo.actualizarPoliticaEmpresa(targetEmpresaId, Number(pct.toFixed(2)))
    if (!updated) {
      throw createHttpError('Empresa no encontrada.', 404)
    }
    return {
      ...updated,
      descuento_libre_max_porcentaje: Number(updated.descuento_libre_max_porcentaje ?? 0)
    }
  },

  async listarAuditoriaDescuentos(params = {}, ctx = {}) {
    const targetEmpresaId = await this.resolverEmpresaId({ empresaId: ctx.empresaId, branchId: ctx.branchId })
    const { factorPrecio, factorVolumen } = await getFactores()
    const rows = await repo.listarAuditoriaDescuentos({
      empresaId: targetEmpresaId,
      branchId: ctx.branchId,
      esSuperAdmin: Boolean(ctx.esSuperAdmin),
      desde: params.desde || null,
      hasta: params.hasta || null,
      origen: params.origen || null,
      q: params.q || null,
      limit: params.limit || 200,
      offset: params.offset || 0
    })
    return rows.map((r) => ({
      ...r,
      venta_numero: r.venta_serie
        ? `${r.venta_serie}-${String(r.venta_correlativo || 0).padStart(8, '0')}`
        : null,
      cantidad_visual: toVolumenVisual(Number(r.cantidad_int || 0), factorVolumen),
      precio_unitario_visual: toPrecioVisual(Number(r.precio_unitario_int || 0), factorPrecio),
      descuento_total_visual: toPrecioVisual(Number(r.descuento_total_int || 0), factorPrecio),
      porcentaje_efectivo: Number(r.porcentaje_efectivo || 0)
    }))
  }
}

module.exports = promocionesService
