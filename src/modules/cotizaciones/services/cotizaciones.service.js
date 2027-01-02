'use strict'

const { db } = require('../../../db')
const repo = require('../repositories/cotizaciones.repository')
const clientesService = require('../../clientes/services/clientes.service')
const emailService = require('../../notificaciones/services/email.service')
const whatsappService = require('../../notificaciones/services/whatsapp.service')
const {
  getFactores,
  toPrecioInt,
  toPrecioVisual,
  toVolumenInt,
  toVolumenVisual
} = require('../../../utils/factores')
const {
  calcularTotalesVenta,
  getFechaLimaIso,
  addDaysIso
} = require('../../../utils/Operaciones')

const CLIENTE_VARIOS_ID = '00000000-0000-0000-0000-000000000000'
const SERIE_DEFAULT = 'COT1'
const ESTADOS_EDITABLES = new Set(['PENDIENTE', 'APROBADA'])
const ESTADOS_CAMBIO_VALIDOS = new Set(['PENDIENTE', 'APROBADA', 'RECHAZADA', 'ANULADA'])

function createHttpError(message, statusCode = 400) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

function isUUID(val) {
  return typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
}

function formatNumero(serie, correlativo) {
  return `${serie || SERIE_DEFAULT}-${String(Number(correlativo || 0)).padStart(8, '0')}`
}

function formatCabecera(row, factorPrecio) {
  return {
    ...row,
    numero: formatNumero(row.serie, row.correlativo),
    venta_numero: row.venta_serie
      ? `${row.venta_serie}-${String(Number(row.venta_correlativo || 0)).padStart(8, '0')}`
      : null,
    gravadas: toPrecioVisual(Number(row.gravadas_int || 0), factorPrecio),
    exoneradas: toPrecioVisual(Number(row.exoneradas_int || 0), factorPrecio),
    inafectas: toPrecioVisual(Number(row.inafectas_int || 0), factorPrecio),
    igv: toPrecioVisual(Number(row.igv_int || 0), factorPrecio),
    total: toPrecioVisual(Number(row.total_int || 0), factorPrecio),
    descuento: toPrecioVisual(Number(row.descuento_int || 0), factorPrecio),
    vigente: Boolean(row.vigente)
  }
}

function formatItem(it, factorPrecio, factorVolumen) {
  const cantVisual = toVolumenVisual(Number(it.cantidad_int || 0), factorVolumen)
  const mult = Math.max(1, Number(it.multiplica_por || 1))
  const stockBaseVisual = toVolumenVisual(Number(it.stock_base_int || 0), factorVolumen)
  const stockPres = mult > 1 ? Math.floor(stockBaseVisual / mult) : stockBaseVisual
  const precioCotizado = toPrecioVisual(Number(it.precio_unitario_int || 0), factorPrecio)
  const precioActual = toPrecioVisual(Number(it.precio_venta_actual_int || 0), factorPrecio)
  const precioCosto = toPrecioVisual(Number(it.precio_costo_int || 0), factorPrecio)
  const descuento = toPrecioVisual(Number(it.descuento_int || 0), factorPrecio)

  return {
    ...it,
    cantidad: cantVisual,
    precio_unitario: precioCotizado,
    precio_venta_actual: precioActual,
    precio_costo: precioCosto,
    precio_mayor: toPrecioVisual(Number(it.precio_mayor_int || 0), factorPrecio),
    cantidad_minima_mayor: Number(it.cantidad_minima_mayor || 0),
    precio_especial: toPrecioVisual(Number(it.precio_especial_int || 0), factorPrecio),
    cantidad_minima_especial: Number(it.cantidad_minima_especial || 0),
    margen_minimo_porcentaje: Number(it.margen_minimo_porcentaje || 0),
    subtotal: toPrecioVisual(Number(it.subtotal_int || 0), factorPrecio),
    igv: toPrecioVisual(Number(it.igv_int || 0), factorPrecio),
    total: toPrecioVisual(Number(it.total_int || 0), factorPrecio),
    descuento,
    stock_actual: stockPres,
    stock_base: stockBaseVisual,
    multiplica_por: mult,
    gratuito: Boolean(it.gratuito),
    es_combo: Boolean(it.es_combo),
    es_facturable: it.es_facturable !== false
  }
}

function buildResumenTexto(cot, mensajeExtra = '') {
  const lineas = [
    `COTIZACIÓN ${cot.numero}`,
    `Cliente: ${cot.cliente_nombre || 'VARIOS'}${cot.cliente_documento ? ` (${cot.cliente_documento})` : ''}`,
    cot.atencion ? `Atención: ${cot.atencion}` : null,
    `Emisión: ${String(cot.fecha_emision || '').slice(0, 10)} | Válida hasta: ${String(cot.fecha_vencimiento || '').slice(0, 10)}`,
    `Condición: ${cot.condicion_pago || 'CONTADO'}${cot.tiempo_entrega ? ` | Entrega: ${cot.tiempo_entrega}` : ''}`,
    '',
    'Detalle:',
    ...(cot.items || []).map((it, i) =>
      `${i + 1}. ${it.producto_nombre || 'Producto'}${it.presentacion_nombre ? ` (${it.presentacion_nombre})` : ''} — ${it.cantidad} ${it.unidad_medida_id || 'UND'} x S/ ${Number(it.precio_unitario).toFixed(2)} = S/ ${Number(it.total).toFixed(2)}${it.gratuito ? ' [GRATUITO]' : ''}`
    ),
    '',
    `Subtotal/Gravado: S/ ${Number(cot.gravadas || 0).toFixed(2)}`,
    `IGV: S/ ${Number(cot.igv || 0).toFixed(2)}`,
    Number(cot.exoneradas || 0) > 0 ? `Exoneradas: S/ ${Number(cot.exoneradas).toFixed(2)}` : null,
    Number(cot.inafectas || 0) > 0 ? `Inafectas: S/ ${Number(cot.inafectas).toFixed(2)}` : null,
    Number(cot.descuento || 0) > 0 ? `Descuento Total: -S/ ${Number(cot.descuento).toFixed(2)}` : null,
    `TOTAL: S/ ${Number(cot.total || 0).toFixed(2)}`,
    cot.observacion ? `\nObservaciones: ${cot.observacion}` : null,
    cot.terminos ? `Términos: ${cot.terminos}` : null,
    mensajeExtra ? `\n${mensajeExtra.trim()}` : null,
    '\nDocumento referencial — No válido como comprobante de pago.'
  ].filter((l) => l !== null && l !== undefined)
  return lineas.join('\n')
}

function normalizarItemsYTotales(items, prodsMap, presMap, { factorPrecio, factorVolumen }) {
  if (!Array.isArray(items) || items.length === 0) {
    throw createHttpError('La cotización debe incluir al menos un producto.', 400)
  }

  const sanitized = items.map((it, idx) => {
    const prodId = String(it.producto_id || '').trim()
    if (!prodId || !prodsMap[prodId]) {
      throw createHttpError(`El producto de la fila ${idx + 1} no existe o no pertenece a esta empresa.`, 422)
    }
    const presId = it.presentacion_id ? String(it.presentacion_id).trim() : null
    if (presId && (!presMap[presId] || presMap[presId].producto_uuid !== prodId)) {
      throw createHttpError(`La presentación de la fila ${idx + 1} no pertenece al producto seleccionado.`, 422)
    }
    const cant = Number(it.cantidad)
    if (!Number.isFinite(cant) || cant <= 0) {
      throw createHttpError(`La cantidad de la fila ${idx + 1} debe ser mayor a 0.`, 400)
    }
    const precio = Number(it.precio_unitario ?? it.precio ?? 0)
    if (!Number.isFinite(precio) || precio < 0) {
      throw createHttpError(`El precio unitario de la fila ${idx + 1} no puede ser negativo.`, 400)
    }
    const desc = Number(it.descuento || 0)
    if (!Number.isFinite(desc) || desc < 0) {
      throw createHttpError(`El descuento de la fila ${idx + 1} no puede ser negativo.`, 400)
    }
    const esGratuito = Boolean(it.gratuito || it.es_gratuito)
    const afect = String(it.tipo_afectacion_igv || prodsMap[prodId].tipo_tributo || '10')
    return {
      ...it,
      producto_id: prodId,
      presentacion_id: presId,
      cantidad: cant,
      precio_unitario: precio,
      descuento: esGratuito ? 0 : desc,
      gratuito: esGratuito,
      tipo_afectacion_igv: afect
    }
  })

  const totales = calcularTotalesVenta(sanitized)
  const descTotalVisual = sanitized.reduce((acc, it) => acc + (it.gratuito ? 0 : Number(it.descuento || 0)), 0)

  const detallesDb = totales.itemsProcesados.map((p, idx) => {
    const raw = sanitized[idx]
    return {
      producto_id: raw.producto_id,
      presentacion_id: raw.presentacion_id,
      cantidad: toVolumenInt(p.cantVisual, factorVolumen),
      precio_unitario: toPrecioInt(p.precioVisual, factorPrecio),
      subtotal: toPrecioInt(p.subtotalVisual, factorPrecio),
      igv: toPrecioInt(p.igvVisual, factorPrecio),
      total: toPrecioInt(p.totalVisual, factorPrecio),
      descuento: toPrecioInt(p.descVisual, factorPrecio),
      tarifa_aplicada: String(raw.tarifa_aplicada || raw.tarifa || 'MENOR').toUpperCase().slice(0, 20),
      descuento_origen: String(raw.descuento_origen || 'MANUAL').toUpperCase().slice(0, 30),
      descuento_tipo: String(raw.descuento_tipo || 'MONTO').toUpperCase().slice(0, 20),
      descuento_motivo: raw.descuento_motivo ? String(raw.descuento_motivo).trim() : null,
      tipo_afectacion_igv: Number(p.afectacionNum || parseInt(raw.tipo_afectacion_igv, 10) || 10),
      gratuito: Boolean(p.isGratuito),
      descripcion_adicional: raw.descripcion_adicional ? String(raw.descripcion_adicional).trim() : null
    }
  })

  return {
    totalesDb: {
      gravadas: toPrecioInt(totales.gravado, factorPrecio),
      exoneradas: toPrecioInt(totales.exonerado, factorPrecio),
      inafectas: toPrecioInt(totales.inafecto, factorPrecio),
      igv: toPrecioInt(totales.igv, factorPrecio),
      total: toPrecioInt(totales.total, factorPrecio),
      descuento: toPrecioInt(descTotalVisual, factorPrecio)
    },
    detallesDb
  }
}

function resolverVigencia(payload, hoyLima) {
  let diasValidez = payload.dias_validez !== undefined && payload.dias_validez !== ''
    ? Number(payload.dias_validez)
    : 7
  if (!Number.isInteger(diasValidez) || diasValidez < 1) {
    throw createHttpError('Los días de validez deben ser un entero mayor o igual a 1.', 400)
  }

  let fechaVenc = payload.fecha_vencimiento
    ? String(payload.fecha_vencimiento).slice(0, 10)
    : addDaysIso(hoyLima, diasValidez)

  if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaVenc)) {
    throw createHttpError('La fecha de vencimiento no tiene un formato válido (YYYY-MM-DD).', 400)
  }
  if (fechaVenc < hoyLima) {
    throw createHttpError('La fecha de vencimiento no puede ser anterior a hoy.', 400)
  }
  return { diasValidez, fechaVenc }
}

/**
 * Servicio de Dominio del Módulo Cotizaciones Comerciales
 */
const cotizacionesService = {
  async listar(params = {}, ctx = {}) {
    const { factorPrecio } = await getFactores()
    const rows = await repo.listar({
      branchId: ctx.branchId,
      esSuperAdmin: Boolean(ctx.esSuperAdmin),
      desde: params.desde || null,
      hasta: params.hasta || null,
      estado: params.estado || null,
      clienteId: params.cliente_id || null,
      q: params.q || null,
      limit: params.limit || 200,
      offset: params.offset || 0
    })
    return rows.map((r) => formatCabecera(r, factorPrecio))
  },

  async obtenerPorId(id, ctx = {}) {
    if (!isUUID(id)) throw createHttpError('Identificador de cotización inválido.', 400)
    const row = await repo.obtenerPorId(id)
    if (!row) throw createHttpError('Cotización no encontrada.', 404)
    if (!ctx.esSuperAdmin && ctx.branchId && row.branch_id !== ctx.branchId) {
      throw createHttpError('No tiene acceso a esta cotización.', 403)
    }

    const { factorPrecio, factorVolumen } = await getFactores()
    const cabecera = formatCabecera(row, factorPrecio)
    const items = (row.items || []).map((it) => formatItem(it, factorPrecio, factorVolumen))

    const cambiosPrecio = []
    const alertasBajoCosto = []
    const alertasStock = []
    for (const it of items) {
      if (!it.gratuito && it.precio_venta_actual > 0 && Math.abs(it.precio_unitario - it.precio_venta_actual) > 0.01) {
        cambiosPrecio.push({
          producto_id: it.producto_id,
          presentacion_id: it.presentacion_id,
          nombre: it.producto_nombre,
          precio_cotizado: it.precio_unitario,
          precio_actual: it.precio_venta_actual
        })
      }
      if (!it.gratuito && it.precio_costo > 0 && it.cantidad > 0) {
        const netoUnit = it.precio_unitario - (it.descuento / it.cantidad)
        if (netoUnit + 0.0001 < it.precio_costo) {
          alertasBajoCosto.push({
            producto_id: it.producto_id,
            presentacion_id: it.presentacion_id,
            nombre: it.producto_nombre,
            precio_neto: Number(netoUnit.toFixed(2)),
            precio_costo: it.precio_costo
          })
        }
      }
      if (it.stock_actual < it.cantidad) {
        alertasStock.push({
          producto_id: it.producto_id,
          presentacion_id: it.presentacion_id,
          nombre: it.producto_nombre,
          requerido: it.cantidad,
          disponible: it.stock_actual
        })
      }
    }

    return {
      ...cabecera,
      items,
      analisis_conversion: {
        vigente: cabecera.vigente,
        puede_convertir: ESTADOS_EDITABLES.has(cabecera.estado),
        cambios_precio: cambiosPrecio,
        alertas_bajo_costo: alertasBajoCosto,
        alertas_stock: alertasStock
      }
    }
  },

  async crear(payload = {}, ctx = {}) {
    if (!ctx.branchId) throw createHttpError('Sucursal activa requerida.', 400)
    if (!ctx.userId) throw createHttpError('Usuario autenticado requerido.', 401)

    const hoyLima = getFechaLimaIso()
    const { diasValidez, fechaVenc } = resolverVigencia(payload, hoyLima)
    const condicionPago = String(payload.condicion_pago || 'CONTADO').toUpperCase() === 'CREDITO'
      ? 'CREDITO'
      : 'CONTADO'
    const serie = String(payload.serie || SERIE_DEFAULT).trim().toUpperCase().slice(0, 10) || SERIE_DEFAULT

    const empresaId = ctx.empresaId || (await repo.obtenerEmpresaIdPorBranch(ctx.branchId))
    const { factorPrecio, factorVolumen } = await getFactores()

    const created = await db.transaction(async (tx) => {
      let resolvedClienteId = isUUID(payload.cliente_id) ? payload.cliente_id : CLIENTE_VARIOS_ID
      if (resolvedClienteId === CLIENTE_VARIOS_ID && payload.cliente_nuevo) {
        const resCli = await clientesService.resolverOCrearCliente(tx, payload.cliente_nuevo, { empresaId })
        if (resCli?.id) resolvedClienteId = resCli.id
      }

      const { prodsMap, presMap } = await repo.validarProductosYPresentacionesTx(tx, payload.items || [], empresaId)
      const { totalesDb, detallesDb } = normalizarItemsYTotales(payload.items, prodsMap, presMap, { factorPrecio, factorVolumen })
      const correlativo = await repo.obtenerSiguienteCorrelativoTx(tx, ctx.branchId, serie)

      return repo.insertarCotizacionTx(tx, {
        branch_id: ctx.branchId,
        usuario_id: ctx.userId,
        cliente_id: resolvedClienteId,
        almacen_id: isUUID(payload.almacen_id) ? payload.almacen_id : null,
        serie,
        correlativo,
        fecha_vencimiento: fechaVenc,
        moneda: String(payload.moneda || 'PEN').toUpperCase().slice(0, 3),
        tipo_cambio: Number(payload.tipo_cambio || 1),
        ...totalesDb,
        estado: 'PENDIENTE',
        condicion_pago: condicionPago,
        dias_validez: diasValidez,
        tiempo_entrega: payload.tiempo_entrega ? String(payload.tiempo_entrega).trim().slice(0, 120) : null,
        atencion: payload.atencion ? String(payload.atencion).trim().slice(0, 150) : null,
        observacion: payload.observacion ? String(payload.observacion).trim() : null,
        terminos: payload.terminos ? String(payload.terminos).trim() : null,
        preventa_id: isUUID(payload.preventa_id) ? payload.preventa_id : null
      }, detallesDb)
    })

    return this.obtenerPorId(created.id, ctx)
  },

  async actualizar(id, payload = {}, ctx = {}) {
    if (!isUUID(id)) throw createHttpError('Identificador de cotización inválido.', 400)
    const existing = await repo.obtenerPorId(id)
    if (!existing) throw createHttpError('Cotización no encontrada.', 404)
    if (!ctx.esSuperAdmin && ctx.branchId && existing.branch_id !== ctx.branchId) {
      throw createHttpError('No tiene permisos para editar esta cotización.', 403)
    }
    if (!ESTADOS_EDITABLES.has(String(existing.estado || 'PENDIENTE').toUpperCase())) {
      throw createHttpError(`No se puede editar una cotización en estado ${existing.estado}.`, 409)
    }

    const hoyLima = getFechaLimaIso()
    const { diasValidez, fechaVenc } = resolverVigencia(payload, hoyLima)
    const condicionPago = String(payload.condicion_pago || existing.condicion_pago || 'CONTADO').toUpperCase() === 'CREDITO'
      ? 'CREDITO'
      : 'CONTADO'
    const empresaId = ctx.empresaId || existing.empresa_id || (await repo.obtenerEmpresaIdPorBranch(existing.branch_id))
    const { factorPrecio, factorVolumen } = await getFactores()

    await db.transaction(async (tx) => {
      let resolvedClienteId = isUUID(payload.cliente_id) ? payload.cliente_id : existing.cliente_id
      if (resolvedClienteId === CLIENTE_VARIOS_ID && payload.cliente_nuevo) {
        const resCli = await clientesService.resolverOCrearCliente(tx, payload.cliente_nuevo, { empresaId })
        if (resCli?.id) resolvedClienteId = resCli.id
      }

      const { prodsMap, presMap } = await repo.validarProductosYPresentacionesTx(tx, payload.items || [], empresaId)
      const { totalesDb, detallesDb } = normalizarItemsYTotales(payload.items, prodsMap, presMap, { factorPrecio, factorVolumen })

      await repo.actualizarCotizacionTx(tx, id, {
        cliente_id: resolvedClienteId,
        fecha_vencimiento: fechaVenc,
        moneda: String(payload.moneda || existing.moneda || 'PEN').toUpperCase().slice(0, 3),
        ...totalesDb,
        condicion_pago: condicionPago,
        dias_validez: diasValidez,
        tiempo_entrega: payload.tiempo_entrega !== undefined
          ? (payload.tiempo_entrega ? String(payload.tiempo_entrega).trim().slice(0, 120) : null)
          : existing.tiempo_entrega,
        atencion: payload.atencion !== undefined
          ? (payload.atencion ? String(payload.atencion).trim().slice(0, 150) : null)
          : existing.atencion,
        observacion: payload.observacion !== undefined
          ? (payload.observacion ? String(payload.observacion).trim() : null)
          : existing.observacion,
        terminos: payload.terminos !== undefined
          ? (payload.terminos ? String(payload.terminos).trim() : null)
          : existing.terminos
      }, detallesDb)
    })

    return this.obtenerPorId(id, ctx)
  },

  async cambiarEstado(id, { estado, motivo = '' } = {}, ctx = {}) {
    if (!isUUID(id)) throw createHttpError('Identificador de cotización inválido.', 400)
    const target = String(estado || '').trim().toUpperCase()
    if (!ESTADOS_CAMBIO_VALIDOS.has(target)) {
      throw createHttpError('Estado inválido. Use PENDIENTE, APROBADA, RECHAZADA o ANULADA.', 400)
    }

    const existing = await repo.obtenerPorId(id)
    if (!existing) throw createHttpError('Cotización no encontrada.', 404)
    if (!ctx.esSuperAdmin && ctx.branchId && existing.branch_id !== ctx.branchId) {
      throw createHttpError('No tiene permisos para modificar esta cotización.', 403)
    }
    if (String(existing.estado).toUpperCase() === 'CONVERTIDA') {
      throw createHttpError('Una cotización ya convertida a venta no puede cambiar de estado.', 409)
    }

    const motivoTrim = String(motivo || '').trim()
    if ((target === 'ANULADA' || target === 'RECHAZADA') && motivoTrim.length < 5) {
      throw createHttpError('Debe ingresar un motivo de al menos 5 caracteres para rechazar o anular la cotización.', 400)
    }

    await repo.actualizarEstado(id, {
      estado: target,
      motivo_anulacion: (target === 'ANULADA' || target === 'RECHAZADA') ? motivoTrim : null
    })
    return this.obtenerPorId(id, ctx)
  },

  async duplicar(id, { dias_validez = 7, recalcular_precios = false } = {}, ctx = {}) {
    const origen = await this.obtenerPorId(id, ctx)
    const items = (origen.items || []).map((it) => ({
      producto_id: it.producto_id,
      presentacion_id: it.presentacion_id,
      cantidad: it.cantidad,
      precio_unitario: (recalcular_precios && it.precio_venta_actual > 0) ? it.precio_venta_actual : it.precio_unitario,
      descuento: recalcular_precios ? 0 : it.descuento,
      tarifa_aplicada: recalcular_precios ? 'MENOR' : it.tarifa_aplicada,
      descuento_origen: recalcular_precios ? 'MANUAL' : it.descuento_origen,
      descuento_tipo: it.descuento_tipo,
      descuento_motivo: recalcular_precios ? null : it.descuento_motivo,
      tipo_afectacion_igv: it.tipo_afectacion_igv,
      gratuito: it.gratuito,
      descripcion_adicional: it.descripcion_adicional
    }))
    return this.crear({
      cliente_id: origen.cliente_id,
      moneda: origen.moneda,
      condicion_pago: origen.condicion_pago,
      dias_validez: Number(dias_validez || origen.dias_validez || 7),
      tiempo_entrega: origen.tiempo_entrega,
      atencion: origen.atencion,
      observacion: origen.observacion,
      terminos: origen.terminos,
      items
    }, ctx)
  },

  async enviarPorCorreo(id, { destinatario, mensaje_extra = '' } = {}, ctx = {}) {
    const dest = String(destinatario || '').trim()
    if (!dest || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(dest)) {
      throw createHttpError('Ingrese un correo electrónico válido.', 400)
    }
    const cot = await this.obtenerPorId(id, ctx)
    const asunto = `Cotización ${cot.numero} — ${cot.sucursal_razon_social || cot.sucursal_nombre || 'Empresa'}`
    const mensaje = buildResumenTexto(cot, mensaje_extra)
    return emailService.sendEmail({ destinatario: dest, asunto, mensaje })
  },

  async enviarPorWhatsApp(id, { numero, mensaje_extra = '' } = {}, ctx = {}) {
    const num = String(numero || '').replace(/\D/g, '')
    if (num.length < 9) {
      throw createHttpError('Ingrese un número de WhatsApp válido (mínimo 9 dígitos).', 400)
    }
    const cot = await this.obtenerPorId(id, ctx)
    const texto = buildResumenTexto(cot, mensaje_extra)
    const empresaId = ctx.empresaId || cot.empresa_id || (await repo.obtenerEmpresaIdPorBranch(cot.branch_id))
    return whatsappService.enviarTextoDirecto({
      numero: num,
      texto,
      empresaId,
      branchId: cot.branch_id,
      usuarioId: ctx.userId,
      esSuperAdmin: Boolean(ctx.esSuperAdmin)
    })
  }
}

module.exports = cotizacionesService
