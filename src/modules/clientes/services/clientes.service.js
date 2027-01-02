'use strict'

const { eq, and, or, isNull } = require('drizzle-orm')
const schema = require('../../../db/schema')
const clientesRepository = require('../repositories/clientes.repository')

const CLIENTE_VARIOS_ID = '00000000-0000-0000-0000-000000000000'
const ESTADOS_CREDITO_VALIDOS = new Set(['NORMAL', 'OBSERVADO', 'BLOQUEADO'])

function createHttpError(message, statusCode = 400) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

function validarDocumentoCliente(tipoDoc, numDoc) {
  const tipo = String(tipoDoc || '').trim()
  const num = String(numDoc || '').trim()

  if (!num) {
    throw createHttpError('El número de documento es obligatorio.', 400)
  }
  if (num === '99999999' || num === '00000000') {
    throw createHttpError('El número de documento ingresado está reservado para el cliente del sistema (VARIOS).', 400)
  }
  if (tipo === '1' && !/^\d{8}$/.test(num)) {
    throw createHttpError('El DNI debe contener exactamente 8 dígitos numéricos.', 400)
  }
  if (tipo === '6' && !/^(10|15|17|20)\d{9}$/.test(num)) {
    throw createHttpError('El RUC debe tener 11 dígitos e iniciar con 10, 15, 17 o 20.', 400)
  }
  if (tipo !== '1' && tipo !== '6' && !/^[A-Za-z0-9-]{4,20}$/.test(num)) {
    throw createHttpError('El número de documento debe tener entre 4 y 20 caracteres válidos.', 400)
  }
}

const CLIENTE_SELECT_FIELDS = {
  id: schema.clientes.id,
  tipo_documento_id: schema.clientes.tipo_documento_id,
  numero_documento: schema.clientes.numero_documento,
  nombre_razon_social: schema.clientes.nombre_razon_social,
  direccion_1: schema.clientes.direccion_1,
  activo: schema.clientes.activo,
  estado_credito: schema.clientes.estado_credito
}

/**
 * Servicio de Dominio para Gestión y Crédito de Clientes
 */
const clientesService = {
  // Resolver o crear cliente de forma idempotente (para registro diferido desde preventas/ventas)
  async resolverOCrearCliente(txOrDb, clienteNuevo, { empresaId = null } = {}) {
    if (!clienteNuevo || typeof clienteNuevo !== 'object') return null

    const numDoc = String(clienteNuevo.numero_documento || '').trim()
    if (!numDoc || numDoc === '99999999' || numDoc === '00000000') return null

    const tipoDoc = String(clienteNuevo.tipo_documento_id || (numDoc.length === 11 ? '6' : '1')).trim()
    const nombre = String(clienteNuevo.nombre_razon_social || clienteNuevo.razonSocial || '').trim()
    if (!nombre) return null

    const docConds = [
      eq(schema.clientes.tipo_documento_id, tipoDoc),
      eq(schema.clientes.numero_documento, numDoc)
    ]
    if (empresaId) {
      docConds.push(or(eq(schema.clientes.empresa_id, empresaId), isNull(schema.clientes.empresa_id)))
    }

    const [existente] = await txOrDb
      .select(CLIENTE_SELECT_FIELDS)
      .from(schema.clientes)
      .where(and(...docConds))
      .limit(1)

    if (existente) {
      if (existente.activo === false) {
        throw createHttpError(
          `El cliente con documento ${numDoc} se encuentra suspendido (inactivo). Reactívelo desde el módulo Clientes antes de operar.`,
          409
        )
      }
      return existente
    }

    const direccion = String(clienteNuevo.direccion_1 || clienteNuevo.direccion || '').trim() || null

    const inserted = await txOrDb
      .insert(schema.clientes)
      .values({
        tipo_documento_id: tipoDoc,
        numero_documento: numDoc,
        nombre_razon_social: nombre,
        direccion_1: direccion,
        empresa_id: empresaId || null,
        activo: true,
        limite_credito_int: 0,
        saldo_utilizado_int: 0,
        dias_credito_pactado: 30,
        dias_credito_max: 0,
        cantidad_cuotas: 1,
        cuotas_max: 0,
        bloquear_con_vencidos: false,
        dias_gracia_mora: 0,
        estado_credito: 'NORMAL',
        sincronizado: false
      })
      .onConflictDoNothing()
      .returning(CLIENTE_SELECT_FIELDS)

    if (inserted?.[0]) return inserted[0]

    const [concurrente] = await txOrDb
      .select(CLIENTE_SELECT_FIELDS)
      .from(schema.clientes)
      .where(and(...docConds))
      .limit(1)

    if (concurrente) {
      if (concurrente.activo === false) {
        throw createHttpError(
          `El cliente con documento ${numDoc} se encuentra suspendido (inactivo). Reactívelo desde el módulo Clientes antes de operar.`,
          409
        )
      }
      return concurrente
    }
    return null
  },

  // Listar clientes con cálculo de saldo disponible y formateo de montos
  async listarClientes({ q, tipoDocumentoId, estadoCredito, soloActivos, empresaId, esSuperAdmin, limit, offset }) {
    const data = await clientesRepository.getClientes({
      q,
      tipoDocumentoId,
      estadoCredito,
      soloActivos,
      empresaId,
      esSuperAdmin,
      limit,
      offset
    })

    return data.map((c) => ({
      ...c,
      limite_credito: Number(c.limite_credito_int || 0) / 100,
      saldo_utilizado: Number(c.saldo_utilizado_int || 0) / 100,
      saldo_disponible: (Number(c.limite_credito_int || 0) - Number(c.saldo_utilizado_int || 0)) / 100,
      credito_libre: Number(c.limite_credito_int || 0) === 0
    }))
  },

  // Obtener detalle de cliente por ID
  async obtenerClientePorId(id, { empresaId, esSuperAdmin }) {
    const cliente = await clientesRepository.getClienteById(id, { empresaId, esSuperAdmin })
    if (!cliente) {
      const error = new Error('Cliente no encontrado')
      error.statusCode = 404
      throw error
    }

    return {
      ...cliente,
      limite_credito: Number(cliente.limite_credito_int || 0) / 100,
      saldo_utilizado: Number(cliente.saldo_utilizado_int || 0) / 100,
      saldo_disponible: (Number(cliente.limite_credito_int || 0) - Number(cliente.saldo_utilizado_int || 0)) / 100,
      credito_libre: Number(cliente.limite_credito_int || 0) === 0
    }
  },

  // Crear cliente con validación de documento y conversión a enteros
  async crearCliente(payload, { empresaId, esSuperAdmin = false }) {
    const tipoDoc = payload.tipo_documento_id ? String(payload.tipo_documento_id).trim() : '1'
    const numDoc = payload.numero_documento ? String(payload.numero_documento).trim() : ''
    const nombre = payload.nombre_razon_social ? String(payload.nombre_razon_social).trim() : ''

    validarDocumentoCliente(tipoDoc, numDoc)
    if (!nombre) {
      throw createHttpError('El nombre o razón social es obligatorio.', 400)
    }

    const targetEmpresaId = esSuperAdmin
      ? (payload.empresa_id || empresaId || null)
      : (empresaId || null)

    // Validar duplicado dentro de la empresa (R01/R02)
    const existing = await clientesRepository.findByDocumento(tipoDoc, numDoc, { empresaId: targetEmpresaId })
    if (existing) {
      const msg = existing.activo === false
        ? `Ya existe un cliente suspendido con el documento ${numDoc}. Puede activarlo usando "Mostrar inactivos".`
        : `Ya existe un cliente registrado con el documento ${numDoc}`
      throw createHttpError(msg, 400)
    }

    // Validar parámetros de crédito opcionales
    const rawLimite = payload.limite_credito !== undefined
      ? Number(payload.limite_credito)
      : payload.limite_credito_int !== undefined
        ? Number(payload.limite_credito_int) / 100
        : 0
    if (!Number.isFinite(rawLimite) || rawLimite < 0) {
      throw createHttpError('El límite de crédito no puede ser negativo.', 400)
    }
    const limiteCreditoInt = Math.round(rawLimite * 100)

    const diasCredito = payload.dias_credito_pactado !== undefined && payload.dias_credito_pactado !== ''
      ? Number(payload.dias_credito_pactado)
      : 30
    if (!Number.isFinite(diasCredito) || diasCredito < 0) {
      throw createHttpError('Los días de crédito pactados no pueden ser negativos.', 400)
    }

    const cuotas = payload.cantidad_cuotas !== undefined && payload.cantidad_cuotas !== ''
      ? Number(payload.cantidad_cuotas)
      : 1
    if (!Number.isFinite(cuotas) || cuotas < 1) {
      throw createHttpError('La cantidad de cuotas debe ser al menos 1.', 400)
    }

    const estadoCredito = payload.estado_credito ? String(payload.estado_credito).trim().toUpperCase() : 'NORMAL'
    if (!['NORMAL', 'OBSERVADO', 'BLOQUEADO'].includes(estadoCredito)) {
      throw createHttpError('Estado de crédito inválido.', 400)
    }

    const insertData = {
      tipo_documento_id: tipoDoc,
      numero_documento: numDoc,
      nombre_razon_social: nombre,
      direccion_1: payload.direccion_1 ? String(payload.direccion_1).trim() : null,
      direccion_2: payload.direccion_2 ? String(payload.direccion_2).trim() : null,
      direccion_3: payload.direccion_3 ? String(payload.direccion_3).trim() : null,
      email_1: payload.email_1 ? String(payload.email_1).trim() : null,
      email_2: payload.email_2 ? String(payload.email_2).trim() : null,
      email_3: payload.email_3 ? String(payload.email_3).trim() : null,
      telefono_1: payload.telefono_1 ? String(payload.telefono_1).trim() : null,
      telefono_2: payload.telefono_2 ? String(payload.telefono_2).trim() : null,
      telefono_3: payload.telefono_3 ? String(payload.telefono_3).trim() : null,
      empresa_id: targetEmpresaId,
      activo: true,
      limite_credito_int: limiteCreditoInt,
      saldo_utilizado_int: 0,
      dias_credito_pactado: Math.round(diasCredito),
      dias_credito_max: 0,
      cantidad_cuotas: Math.round(cuotas),
      cuotas_max: 0,
      bloquear_con_vencidos: false,
      dias_gracia_mora: 0,
      estado_credito: estadoCredito,
      sincronizado: false
    }

    try {
      return await clientesRepository.insertCliente(insertData)
    } catch (err) {
      const pgCode = err?.code || err?.cause?.code
      if (pgCode === '23505') {
        throw createHttpError(`Ya existe un cliente registrado con el documento ${numDoc}.`, 409)
      }
      throw err
    }
  },

  // Actualizar cliente
  async actualizarCliente(id, payload, { empresaId, esSuperAdmin }) {
    if (String(id || '').trim() === CLIENTE_VARIOS_ID) {
      throw createHttpError('El cliente genérico del sistema (VARIOS) no puede ser modificado ni eliminado.', 403)
    }

    const existing = await clientesRepository.getClienteById(id, { empresaId, esSuperAdmin })
    if (!existing) {
      throw createHttpError('Cliente no encontrado', 404)
    }

    if (!esSuperAdmin && existing.empresa_id === null) {
      throw createHttpError('No tiene permisos para modificar clientes globales del sistema.', 403)
    }

    if (existing.activo === false) {
      throw createHttpError('No se puede editar un cliente suspendido. Reactívelo primero.', 409)
    }

    const tipoDoc = payload.tipo_documento_id !== undefined ? String(payload.tipo_documento_id).trim() : existing.tipo_documento_id
    const numDoc = payload.numero_documento !== undefined ? String(payload.numero_documento).trim() : existing.numero_documento

    if (payload.nombre_razon_social !== undefined && !String(payload.nombre_razon_social).trim()) {
      throw createHttpError('El nombre o razón social es obligatorio.', 400)
    }

    // Si cambia el documento, validar formato y unicidad dentro de la empresa
    if (tipoDoc !== existing.tipo_documento_id || numDoc !== existing.numero_documento) {
      validarDocumentoCliente(tipoDoc, numDoc)
      const duplicate = await clientesRepository.findByDocumento(tipoDoc, numDoc, {
        empresaId: existing.empresa_id || empresaId,
        excludeId: id
      })
      if (duplicate) {
        throw createHttpError(`Ya existe otro cliente con el documento ${numDoc}`, 400)
      }
    }

    const updateData = {
      ...(payload.tipo_documento_id !== undefined && { tipo_documento_id: tipoDoc }),
      ...(payload.numero_documento !== undefined && { numero_documento: numDoc }),
      ...(payload.nombre_razon_social !== undefined && { nombre_razon_social: String(payload.nombre_razon_social).trim() }),
      ...(payload.direccion_1 !== undefined && { direccion_1: payload.direccion_1 ? String(payload.direccion_1).trim() : null }),
      ...(payload.direccion_2 !== undefined && { direccion_2: payload.direccion_2 ? String(payload.direccion_2).trim() : null }),
      ...(payload.direccion_3 !== undefined && { direccion_3: payload.direccion_3 ? String(payload.direccion_3).trim() : null }),
      ...(payload.email_1 !== undefined && { email_1: payload.email_1 ? String(payload.email_1).trim() : null }),
      ...(payload.email_2 !== undefined && { email_2: payload.email_2 ? String(payload.email_2).trim() : null }),
      ...(payload.email_3 !== undefined && { email_3: payload.email_3 ? String(payload.email_3).trim() : null }),
      ...(payload.telefono_1 !== undefined && { telefono_1: payload.telefono_1 ? String(payload.telefono_1).trim() : null }),
      ...(payload.telefono_2 !== undefined && { telefono_2: payload.telefono_2 ? String(payload.telefono_2).trim() : null }),
      ...(payload.telefono_3 !== undefined && { telefono_3: payload.telefono_3 ? String(payload.telefono_3).trim() : null })
    }

    if (payload.limite_credito !== undefined && payload.limite_credito !== '') {
      const val = Number(payload.limite_credito)
      if (!Number.isFinite(val) || val < 0) {
        throw createHttpError('El límite de crédito no puede ser negativo.', 400)
      }
      updateData.limite_credito_int = Math.round(val * 100)
    }

    if (payload.dias_credito_pactado !== undefined && payload.dias_credito_pactado !== '') {
      const val = Number(payload.dias_credito_pactado)
      if (!Number.isFinite(val) || val < 0) {
        throw createHttpError('Los días de crédito pactados no pueden ser negativos.', 400)
      }
      updateData.dias_credito_pactado = Math.round(val)
    }

    if (payload.cantidad_cuotas !== undefined && payload.cantidad_cuotas !== '') {
      const val = Number(payload.cantidad_cuotas)
      if (!Number.isFinite(val) || val < 1) {
        throw createHttpError('La cantidad de cuotas debe ser al menos 1.', 400)
      }
      updateData.cantidad_cuotas = Math.round(val)
    }

    if (payload.estado_credito !== undefined && payload.estado_credito !== '') {
      const est = String(payload.estado_credito).trim().toUpperCase()
      if (!ESTADOS_CREDITO_VALIDOS.has(est)) {
        throw createHttpError('Estado de crédito inválido.', 400)
      }
      updateData.estado_credito = est
    }

    try {
      return await clientesRepository.updateCliente(id, updateData)
    } catch (err) {
      const pgCode = err?.code || err?.cause?.code
      if (pgCode === '23505') {
        throw createHttpError(`Ya existe otro cliente con el documento ${numDoc}.`, 409)
      }
      throw err
    }
  },

  // Inactivación visual (Soft Delete) - Regla de negocio del ERP: NO DELETE físico
  async inactivarCliente(id, { empresaId, esSuperAdmin }) {
    if (String(id || '').trim() === CLIENTE_VARIOS_ID) {
      throw createHttpError('El cliente genérico del sistema (VARIOS) no puede ser modificado ni eliminado.', 403)
    }

    const existing = await clientesRepository.getClienteById(id, { empresaId, esSuperAdmin })
    if (!existing) {
      throw createHttpError('Cliente no encontrado', 404)
    }

    if (!esSuperAdmin && existing.empresa_id === null) {
      throw createHttpError('No tiene permisos para eliminar clientes globales del sistema.', 403)
    }

    if (Number(existing.saldo_utilizado_int || 0) > 0) {
      throw createHttpError('No se puede suspender un cliente con saldo de crédito pendiente por cobrar.', 409)
    }

    return clientesRepository.inactivateCliente(id)
  },

  // Reactivar cliente suspendido (activo: false -> true, preserva estado_credito)
  async reactivarCliente(id, { empresaId, esSuperAdmin }) {
    if (String(id || '').trim() === CLIENTE_VARIOS_ID) {
      throw createHttpError('El cliente genérico del sistema (VARIOS) no puede ser modificado ni reactivado.', 403)
    }

    const existing = await clientesRepository.getClienteById(id, { empresaId, esSuperAdmin })
    if (!existing) {
      throw createHttpError('Cliente no encontrado', 404)
    }

    if (!esSuperAdmin && existing.empresa_id === null) {
      throw createHttpError('No tiene permisos para reactivar clientes globales del sistema.', 403)
    }

    if (existing.activo !== false) {
      throw createHttpError('El cliente ya se encuentra activo.', 400)
    }

    return clientesRepository.reactivateCliente(id)
  }
}

clientesService.validarDocumentoCliente = validarDocumentoCliente

module.exports = clientesService
