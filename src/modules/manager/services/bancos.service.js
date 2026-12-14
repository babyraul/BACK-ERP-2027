'use strict'

const bancosRepository = require('../repositories/bancos.repository')

const MONEDAS_PERMITIDAS = new Set(['PEN', 'USD'])

function createHttpError(message, statusCode) {
  const error = new Error(message)
  error.statusCode = statusCode
  return error
}

function normalizeAndValidatePayload(payload = {}, { isUpdate = false, existing = null } = {}) {
  const bancoRaw = payload.banco !== undefined ? payload.banco : existing?.banco
  const titularRaw = payload.titular !== undefined ? payload.titular : existing?.titular
  const numeroCuentaRaw = payload.numero_cuenta !== undefined ? payload.numero_cuenta : existing?.numero_cuenta
  const cciRaw = payload.cci !== undefined ? payload.cci : existing?.cci
  const monedaRaw = payload.tipo_moneda !== undefined ? payload.tipo_moneda : (existing?.tipo_moneda || 'PEN')
  const esDetraccion = payload.es_detraccion !== undefined
    ? Boolean(payload.es_detraccion)
    : Boolean(existing?.es_detraccion)

  const banco = String(bancoRaw ?? '').trim()
  const titular = String(titularRaw ?? '').trim()
  const numeroCuenta = String(numeroCuentaRaw ?? '').trim()
  const tipoMoneda = String(monedaRaw ?? 'PEN').trim().toUpperCase()

  if (!banco) {
    throw createHttpError('El nombre del banco es obligatorio', 400)
  }
  if (banco.length > 100) {
    throw createHttpError('El nombre del banco no puede superar los 100 caracteres', 400)
  }

  if (!titular) {
    throw createHttpError('El titular de la cuenta bancaria es obligatorio', 400)
  }
  if (titular.length > 150) {
    throw createHttpError('El titular no puede superar los 150 caracteres', 400)
  }

  if (!numeroCuenta) {
    throw createHttpError('El número de cuenta es obligatorio', 400)
  }
  if (numeroCuenta.length > 100) {
    throw createHttpError('El número de cuenta no puede superar los 100 caracteres', 400)
  }

  if (!MONEDAS_PERMITIDAS.has(tipoMoneda)) {
    throw createHttpError('La moneda debe ser PEN o USD', 400)
  }

  let cci = null
  if (cciRaw !== null && cciRaw !== undefined && String(cciRaw).trim() !== '') {
    const normalizedCci = String(cciRaw).replace(/[\s-]+/g, '').trim()
    if (!/^\d{20}$/.test(normalizedCci)) {
      throw createHttpError('El CCI debe contener exactamente 20 dígitos numéricos', 400)
    }
    cci = normalizedCci
  }

  if (esDetraccion && tipoMoneda !== 'PEN') {
    throw createHttpError('Una cuenta de detracción solo puede estar en moneda PEN (Soles)', 400)
  }

  const result = {
    banco,
    titular,
    numero_cuenta: numeroCuenta,
    cci,
    tipo_moneda: tipoMoneda,
    es_detraccion: esDetraccion
  }

  if (isUpdate && payload.activo !== undefined) {
    result.activo = Boolean(payload.activo)
  } else if (!isUpdate) {
    result.activo = payload.activo !== undefined ? Boolean(payload.activo) : true
  }

  return result
}

/**
 * Servicio de Dominio para Gestión de Bancos (R203, R204, R205)
 */
const bancosService = {
  async listarBancos({ branchId, esSuperAdmin = false, soloActivos = false } = {}) {
    return bancosRepository.listar({ branchId, esSuperAdmin, soloActivos })
  },

  async obtenerPorId(id, { branchId, esSuperAdmin = false } = {}) {
    const banco = await bancosRepository.obtenerPorId(id, { branchId, esSuperAdmin })
    if (!banco) {
      throw createHttpError('Cuenta bancaria no encontrada', 404)
    }
    return banco
  },

  async crearBanco(payload, user = {}) {
    const esSuperAdmin = Boolean(user?.es_super_admin)
    const targetBranchId = esSuperAdmin
      ? (payload?.branch_id || user?.branch_id || null)
      : user?.branch_id

    if (!esSuperAdmin && !targetBranchId) {
      throw createHttpError('No se pudo determinar la sucursal activa para registrar el banco', 400)
    }

    const validated = normalizeAndValidatePayload(payload, { isUpdate: false })

    const duplicado = await bancosRepository.buscarDuplicado({
      branchId: targetBranchId,
      banco: validated.banco,
      numeroCuenta: validated.numero_cuenta
    })
    if (duplicado) {
      throw createHttpError('Ya existe una cuenta registrada con ese banco y número de cuenta en la sucursal', 409)
    }

    return bancosRepository.crear({
      ...validated,
      branch_id: targetBranchId
    })
  },

  async actualizarBanco(id, payload, user = {}) {
    const esSuperAdmin = Boolean(user?.es_super_admin)
    const branchId = user?.branch_id

    const existing = await bancosRepository.obtenerPorId(id, { branchId, esSuperAdmin })
    if (!existing) {
      throw createHttpError('Cuenta bancaria no encontrada', 404)
    }

    const validated = normalizeAndValidatePayload(payload, { isUpdate: true, existing })
    const targetBranchId = esSuperAdmin && payload?.branch_id !== undefined
      ? (payload.branch_id || null)
      : existing.branch_id

    const duplicado = await bancosRepository.buscarDuplicado({
      branchId: targetBranchId,
      banco: validated.banco,
      numeroCuenta: validated.numero_cuenta,
      excludeId: id
    })
    if (duplicado) {
      throw createHttpError('Ya existe otra cuenta registrada con ese banco y número de cuenta en la sucursal', 409)
    }

    const updatePayload = esSuperAdmin && payload?.branch_id !== undefined
      ? { ...validated, branch_id: targetBranchId }
      : validated

    return bancosRepository.actualizar(id, updatePayload)
  },

  async eliminarBanco(id, user = {}) {
    const esSuperAdmin = Boolean(user?.es_super_admin)
    const branchId = user?.branch_id

    const existing = await bancosRepository.obtenerPorId(id, { branchId, esSuperAdmin })
    if (!existing) {
      throw createHttpError('Cuenta bancaria no encontrada', 404)
    }

    return bancosRepository.suspender(id)
  }
}

module.exports = bancosService
