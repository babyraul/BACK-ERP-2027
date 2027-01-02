'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const kardexTributarioService = require('../../kardexTributario/services/kardexTributario.service')
const cuentasPorCobrarService = require('../../cuentasPorCobrar/services/cuentasPorCobrar.service')
const { eq, and, isNull, sql, inArray, desc } = require('drizzle-orm')
const ventasRepository = require('../repositories/ventas.repository')
const stockRepository = require('../../stock/repositories/stock.repository')
const clientesService = require('../../clientes/services/clientes.service')
const {
  validarProductoParaVenta,
  resolverTarifaPresentacion
} = require('../../productos/services/productos.domain')
const {
  calcularTotalesVenta,
  construirCronogramaCreditoVenta,
  getFechaLimaIso
} = require('../../../utils/Operaciones')
const {
  getFactores,
  toVolumenInt
} = require('../../../utils/factores')

const isUUID = (str) =>
  Boolean(str && typeof str === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str))

const esMetodoCreditoPago = (p) =>
  String(p?.tipo_metodo_pago_id || p?.metodo_pago_id || '') === '4' ||
  String(p?.metodo || p?.metodo_nombre || '').toUpperCase().includes('CREDITO')

function createHttpError(message, statusCode = 400) {
  const error = new Error(message)
  error.statusCode = statusCode
  return error
}

function validarReglasComprobanteCliente({ tipoComprobanteId, clienteDoc, totalVisual, ocultarBotonVale = false }) {
  const docNorm = String(clienteDoc || '').trim()
  const esClienteGenerico = !docNorm || docNorm === '99999999' || docNorm === '00000000'

  if (ocultarBotonVale && tipoComprobanteId === 'VL') {
    throw createHttpError('Esta empresa tiene deshabilitada la emisión de vales (R234).', 403)
  }

  if (tipoComprobanteId === '01' && !/^(10|15|17|20)\d{9}$/.test(docNorm)) {
    throw createHttpError('Para emitir Factura debe seleccionar un cliente con RUC válido (11 dígitos iniciado en 10, 15, 17 o 20).', 422)
  }

  if (tipoComprobanteId === '03' && docNorm.length === 11) {
    throw createHttpError('No puede emitir una Boleta con un cliente con RUC de 11 dígitos.', 422)
  }

  if (Number(totalVisual || 0) >= 700 && esClienteGenerico && tipoComprobanteId !== 'VL') {
    throw createHttpError('Para montos mayores o iguales a S/. 700.00 SUNAT exige identificar al cliente con DNI o RUC.', 422)
  }

  return { esClienteGenerico, docNorm }
}

const UNIDADES_DECIMALES = new Set([
  'KGM', 'GRM', 'MGM', 'LBR', 'ONZ', 'TNE', 'STN', 'LTN',
  'LTR', 'MLT', 'GLI', 'GLL', 'HLT',
  'MTR', 'CMT', 'MMT', 'KTM',
  'MTK', 'MTQ', 'CMK', 'CMQ', 'MMK', 'MMQ',
  'FTK', 'FTQ', 'FOT', 'INH', 'KWH', 'MWH'
])

function permiteDecimalesUnidad(umId) {
  const code = String(umId || '').trim().toUpperCase()
  if (!code) return false
  if (UNIDADES_DECIMALES.has(code)) return true
  return /KILO|KG|GRAM|LITR|LTR|METR|MTR|GALON|TONELAD|LIBRA|ONZA|MILILITR|ML/i.test(code)
}

function esMetodoEfectivoPago(p) {
  const id = String(p?.tipo_metodo_pago_id || p?.metodo_pago_id || '').trim()
  const nombre = String(p?.metodo || p?.metodo_nombre || '').toUpperCase()
  return id === '1' || id === '01' || nombre.includes('EFECTIVO')
}

function validarYNormalizarPagosContado({ esCredito, pagosArr = [], totalVentaInt = 0, factorPrecio = 100 }) {
  if (esCredito || totalVentaInt <= 0) {
    return { sumaPagosInt: 0, vueltoInt: 0, pagosNormalizados: [] }
  }

  if (!Array.isArray(pagosArr) || pagosArr.length === 0) {
    throw createHttpError('Debe registrar al menos un método de pago para ventas al contado (R28).', 422)
  }

  const pagosNormalizados = pagosArr.map((p) => ({
    ...p,
    montoInt: Math.round(Number(p?.monto || 0) * factorPrecio),
    esEfectivo: esMetodoEfectivoPago(p)
  }))

  const sumaPagosInt = pagosNormalizados.reduce((acc, p) => acc + p.montoInt, 0)
  if (sumaPagosInt < totalVentaInt) {
    throw createHttpError('La suma de los pagos recibidos no cubre el total de la venta (R28).', 422)
  }

  const vueltoInt = Math.max(0, sumaPagosInt - totalVentaInt)
  if (vueltoInt > 0) {
    const totalEfectivoInt = pagosNormalizados
      .filter((p) => p.esEfectivo)
      .reduce((acc, p) => acc + p.montoInt, 0)

    if (totalEfectivoInt < vueltoInt) {
      throw createHttpError(
        'El monto pagado excede el total de la venta; el vuelto solo puede devolverse en efectivo (R35).',
        422
      )
    }

    // Descontar el vuelto de los pagos en efectivo para persistir el neto cobrado (R35)
    let restanteVuelto = vueltoInt
    for (const p of pagosNormalizados) {
      if (!p.esEfectivo || restanteVuelto <= 0) continue
      const descuento = Math.min(p.montoInt, restanteVuelto)
      p.montoInt -= descuento
      restanteVuelto -= descuento
    }
  }

  return {
    sumaPagosInt,
    vueltoInt,
    pagosNormalizados: pagosNormalizados.filter((p) => p.montoInt > 0)
  }
}

function validarPagosContado(params) {
  return validarYNormalizarPagosContado(params)
}

async function validarYReservarTokenSupervisorTx(tx, {
  itemProc,
  empresaIdResuelta,
  usuarioId,
  tokenUsosEnTx,
  tokensAutorizacionPorItem,
  tiposPermitidos = ['TODOS', 'DESCUENTO'],
  motivoError = 'No cuenta con el permiso vender.aplicar_descuento ni con un código de autorización válido para aplicar descuentos.'
}) {
  const tokenRaw = String(itemProc.token_autorizacion || '').trim().toUpperCase()
  const tokenIdRaw = isUUID(itemProc.token_autorizacion_id) ? itemProc.token_autorizacion_id : null
  if (!tokenRaw && !tokenIdRaw) {
    throw createHttpError(motivoError, 403)
  }

  const tokRes = await tx.execute(sql`
    SELECT id, token, tipo_uso, usuario_autorizador_id, usuario_dirigido_id, usuario_solicitante_id, es_fijo, max_usos, usos_actuales, estado, fecha_expiracion, activo
    FROM tokens_autorizacion
    WHERE (${empresaIdResuelta || null}::uuid IS NULL OR empresa_id IS NULL OR empresa_id = ${empresaIdResuelta || null})
      AND (
        (${tokenIdRaw}::uuid IS NOT NULL AND id = ${tokenIdRaw})
        OR (${tokenRaw} <> '' AND UPPER(token) = ${tokenRaw})
      )
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE
  `)
  const tokRows = Array.isArray(tokRes) ? tokRes : (tokRes?.rows || [])
  const tok = tokRows[0]
  const tokTipo = String(tok?.tipo_uso || '').toUpperCase()
  const usosPreviosTx = tok ? (tokenUsosEnTx.get(tok.id) || 0) : 0
  const usosEfectivos = tok ? Number(tok.usos_actuales || 0) + usosPreviosTx : 0

  const destinatarioValido = !tok?.usuario_dirigido_id ||
    tok.usuario_dirigido_id === usuarioId ||
    tok.usuario_autorizador_id === usuarioId

  const tokenInvalido =
    !tok ||
    !tok.activo ||
    !tiposPermitidos.includes(tokTipo) ||
    !destinatarioValido ||
    (tok.fecha_expiracion && new Date(tok.fecha_expiracion) <= new Date()) ||
    (!tok.es_fijo && (String(tok.estado || '').toUpperCase() === 'USADO' || usosEfectivos >= 1)) ||
    (tok.max_usos !== null && tok.max_usos !== undefined && usosEfectivos >= Number(tok.max_usos))

  if (tokenInvalido) {
    throw createHttpError('El código de autorización es inválido, expiró o alcanzó su límite de usos.', 403)
  }

  tokenUsosEnTx.set(tok.id, usosPreviosTx + 1)
  tokensAutorizacionPorItem.set(itemProc, tok)
  return tok
}

function calcularMaxDescuentoPromo(promo, cantVisual, precioVisual, tarifaAplicada = 'MENOR') {
  if (!promo || Number(promo.valor || 0) <= 0) return 0
  const cantNum = Number(cantVisual || 0)
  const cantMin = Number(promo.cantidad_minima ?? 1)
  if (cantNum < cantMin) return 0
  const tarifaUpper = String(tarifaAplicada || 'MENOR').toUpperCase()
  if (tarifaUpper !== 'MENOR' && !promo.aplica_en_tarifa_mayor) return 0

  const importeBruto = Math.max(0, cantNum * Number(precioVisual || 0))
  if (importeBruto <= 0) return 0
  const tipo = String(promo.tipo_calculo || 'MONTO').toUpperCase()
  const valor = Number(promo.valor || 0)
  let calc
  if (tipo === 'UNITARIO') {
    calc = Number((valor * cantNum).toFixed(2))
  } else if (tipo === 'PORCENTAJE') {
    calc = Number(((importeBruto * valor) / 100).toFixed(2))
  } else {
    calc = Number(valor.toFixed(2))
  }
  if (calc >= importeBruto) {
    calc = Math.max(0, Number((importeBruto - 0.01).toFixed(2)))
  }
  return calc
}

/**
 * Caso de Uso Especializado: Registro y Procesamiento Transaccional de Venta
 */
const registrarVentaService = {
  validarReglasComprobanteCliente,
  validarPagosContado,
  validarYNormalizarPagosContado,

  async procesarVenta(payload, { branchId, usuarioId, empresaId = null, ipOrigen = null, permisos = [], esSuperAdmin = false }) {
    const permsList = Array.isArray(permisos) ? permisos : []
    const puedeSaltarMinimo = Boolean(esSuperAdmin || permsList.includes('ventas.aplicar_tarifa_sin_minimo'))
    const puedeAplicarDescuento = Boolean(esSuperAdmin || permsList.includes('vender.aplicar_descuento'))
    const puedeVenderCredito = Boolean(esSuperAdmin || permsList.includes('vender.vender_credito'))
    const puedeModificarPrecioVenta = Boolean(esSuperAdmin || permsList.includes('vender.modificar_precio_venta'))
    const puedeModificarPrecioFinal = Boolean(esSuperAdmin || permsList.includes('vender.modificar_precio_final'))
    const puedeVenderBajoCosto = Boolean(esSuperAdmin || permsList.includes('productos.vender_bajo_costo'))
    const {
      preventa_id,
      cotizacion_id,
      tipo_documento, // 'factura', 'boleta', 'vale'
      cliente_id,
      cliente_nuevo,
      placa,
      alias,
      observaciones,
      orden_compra,
      guia_remision,
      tipo_pago_id,
      es_credito,
      credito_config,
      cant_dias_credito,
      cant_cuotas,
      pagos = [],
      items = []
    } = payload

    const pagosArr = Array.isArray(pagos) ? pagos : []
    if (pagosArr.some((p) => Number(p?.monto || 0) < 0 || Number.isNaN(Number(p?.monto || 0)))) {
      throw createHttpError('No se permiten montos de pago negativos o inválidos (R169).', 422)
    }

    const pagosCredito = pagosArr.filter(esMetodoCreditoPago)
    const pagosContado = pagosArr.filter((p) => !esMetodoCreditoPago(p))
    const esCredito = String(tipo_pago_id || '') === '2' || Boolean(es_credito) || pagosCredito.length > 0

    if (esCredito && pagosContado.length > 0) {
      throw createHttpError('No se permite pago mixto entre Crédito y métodos al contado (R168).', 422)
    }

    if (esCredito && !puedeVenderCredito) {
      throw createHttpError('No cuenta con el permiso vender.vender_credito para realizar ventas al crédito (R240).', 403)
    }

    if (!Array.isArray(items) || items.length === 0) {
      throw createHttpError('La venta debe contener al menos un producto.', 422)
    }

    if (!branchId) {
      throw createHttpError('El usuario no tiene una sucursal activa', 400)
    }

    const tipoDocNormalized = String(tipo_documento || 'boleta').trim().toLowerCase()
    const tipoComprobanteId =
      (tipoDocNormalized === 'factura' || tipoDocNormalized === '01')
        ? '01'
        : (tipoDocNormalized === 'boleta' || tipoDocNormalized === '03')
          ? '03'
          : 'VL'

    const empresaIdResuelta = empresaId || (await ventasRepository.getEmpresaIdByBranch(branchId))
    const [permitirStockNegativo, ocultarBotonVale] = empresaIdResuelta
      ? await Promise.all([
          ventasRepository.verificarConfiguracionEmpresa(empresaIdResuelta, 'VENDER_CON_STOCK_NEGATIVO'),
          ventasRepository.verificarConfiguracionEmpresa(empresaIdResuelta, 'VENTAS_OCULTAR_BOTON_VALE')
        ])
      : [false, false]

    if (ocultarBotonVale && tipoComprobanteId === 'VL') {
      throw createHttpError('Esta empresa tiene deshabilitada la emisión de vales (R234).', 403)
    }

    // Obtener turno activo del usuario en la sucursal (RN-V01 y RN-V02)
    const turnoActivo = await ventasRepository.getTurnoActivo(branchId, usuarioId)
    if (!turnoActivo) {
      throw createHttpError('No tiene un turno de caja abierto para registrar ventas. Por favor aperture un turno en el módulo Caja.', 400)
    }

    // Validación RN-V02: Cierre vencido a las 03:30 AM del día siguiente
    if (turnoActivo.fecha_apertura) {
      const fechaApertura = new Date(turnoActivo.fecha_apertura)
      const ahora = new Date()
      const limiteVencimiento = new Date(fechaApertura)
      limiteVencimiento.setDate(limiteVencimiento.getDate() + 1)
      limiteVencimiento.setHours(3, 30, 0, 0)

      if (ahora > limiteVencimiento) {
        throw createHttpError('El turno de caja activo está vencido (límite superado: 03:30 AM del día siguiente). Debe realizar el arqueo y cierre de caja antes de continuar vendiendo.', 400)
      }
    }

    // Iniciar Transacción Atómica
    return db.transaction(async (tx) => {
      // Resolver/crear cliente nuevo y validar aislamiento multi-tenant DENTRO de la transacción (R01)
      let resolvedClienteId = isUUID(cliente_id) ? cliente_id : null
      if ((!resolvedClienteId || resolvedClienteId === '00000000-0000-0000-0000-000000000000') && cliente_nuevo) {
        const clienteResuelto = await clientesService.resolverOCrearCliente(tx, cliente_nuevo, { empresaId: empresaIdResuelta })
        if (clienteResuelto?.id) {
          resolvedClienteId = clienteResuelto.id
        }
      }

      let clienteFiscal = null
      if (resolvedClienteId && isUUID(resolvedClienteId) && resolvedClienteId !== '00000000-0000-0000-0000-000000000000') {
        clienteFiscal = typeof ventasRepository.getClienteFiscalInfo === 'function'
          ? await ventasRepository.getClienteFiscalInfo(resolvedClienteId, { empresaId: empresaIdResuelta, tx })
          : { numero_documento: await ventasRepository.getClienteDoc(resolvedClienteId), descuento_porcentaje: 0 }
        if (!clienteFiscal) {
          throw createHttpError('El cliente seleccionado no existe o no pertenece a esta empresa (R01).', 422)
        }
        if (clienteFiscal.activo === false) {
          throw createHttpError('El cliente seleccionado se encuentra suspendido (inactivo). Reactívelo desde el módulo Clientes.', 409)
        }
      }

      const clienteDoc = clienteFiscal?.numero_documento || null
      const { esClienteGenerico } = validarReglasComprobanteCliente({
        tipoComprobanteId,
        clienteDoc,
        totalVisual: 0,
        ocultarBotonVale
      })

      if (esCredito && (!isUUID(resolvedClienteId) || esClienteGenerico)) {
        throw createHttpError('Para vender al crédito debe seleccionar un cliente real identificado (R167).', 422)
      }

      // Validación atómica de preventa dentro de transacción con FOR UPDATE (evita TOCTOU y respeta RLS)
      if (preventa_id) {
        if (!isUUID(preventa_id)) {
          throw createHttpError('Identificador de preventa inválido.', 400)
        }
        const pvRes = await tx.execute(sql`
          SELECT id, branch_id, estado
          FROM pre_ventas
          WHERE id = ${preventa_id}
          LIMIT 1
          FOR UPDATE
        `)
        const pvRows = Array.isArray(pvRes) ? pvRes : (pvRes?.rows || [])
        const pv = pvRows[0]
        if (!pv || pv.branch_id !== branchId) {
          throw createHttpError('Preventa no encontrada o no pertenece a su sucursal activa.', 404)
        }
        const estadoPv = String(pv.estado || '').toUpperCase()
        if (estadoPv === 'PROCESADA' || estadoPv === 'PROCESADO') {
          throw createHttpError('Esta preventa ya ha sido procesada previamente. No se puede cobrar dos veces.', 400)
        }
        if (estadoPv === 'ANULADO' || estadoPv === 'CANCELADA') {
          throw createHttpError('No se puede cobrar una preventa anulada.', 400)
        }
      }

      // Validación atómica de cotización dentro de transacción con FOR UPDATE (R40B)
      let cotizacionVigente = false
      const cotizacionPreciosMap = new Map()
      if (cotizacion_id) {
        if (!isUUID(cotizacion_id)) {
          throw createHttpError('Identificador de cotización inválido.', 400)
        }
        const cotRes = await tx.execute(sql`
          SELECT id, branch_id, estado, fecha_vencimiento
          FROM cotizaciones
          WHERE id = ${cotizacion_id}
          LIMIT 1
          FOR UPDATE
        `)
        const cotRows = Array.isArray(cotRes) ? cotRes : (cotRes?.rows || [])
        const cot = cotRows[0]
        if (!cot) {
          throw createHttpError('Cotización no encontrada.', 404)
        }
        if (!esSuperAdmin && cot.branch_id !== branchId) {
          throw createHttpError('La cotización no pertenece a su sucursal activa.', 403)
        }
        const estadoCot = String(cot.estado || '').toUpperCase()
        if (estadoCot === 'CONVERTIDA') {
          throw createHttpError('Esta cotización ya fue convertida a venta previamente.', 409)
        }
        if (estadoCot === 'ANULADA' || estadoCot === 'RECHAZADA') {
          throw createHttpError(`No se puede convertir a venta una cotización en estado ${estadoCot}.`, 409)
        }
        const hoyCotizacion = getFechaLimaIso()
        cotizacionVigente = String(cot.fecha_vencimiento || '').slice(0, 10) >= hoyCotizacion
        if (cotizacionVigente) {
          const detCotRes = await tx.execute(sql`
            SELECT producto_id, presentacion_id, precio_unitario
            FROM detalle_cotizaciones
            WHERE cotizacion_id = ${cotizacion_id}
          `)
          const detCotRows = Array.isArray(detCotRes) ? detCotRes : (detCotRes?.rows || [])
          for (const d of detCotRows) {
            const pInt = Number(d.precio_unitario || 0)
            if (d.presentacion_id) cotizacionPreciosMap.set(`${d.producto_id}:${d.presentacion_id}`, pInt)
            cotizacionPreciosMap.set(`${d.producto_id}`, pInt)
          }
        }
      }

      // A. Asignar Serie y Correlativo atómico por caja del turno activo con bloqueo pesimista FOR UPDATE (R38)
      let serieConfig = null
      if (turnoActivo.identificador_caja) {
        const [serieCaja] = await tx
          .select()
          .from(schema.caja_serie_correlativo)
          .where(
            and(
              eq(schema.caja_serie_correlativo.branch_id, branchId),
              eq(schema.caja_serie_correlativo.identificador_caja, turnoActivo.identificador_caja),
              eq(schema.caja_serie_correlativo.tipo_comprobante_id, tipoComprobanteId),
              eq(schema.caja_serie_correlativo.activo, true)
            )
          )
          .limit(1)
          .for('update')
        serieConfig = serieCaja || null
      }

      if (!serieConfig) {
        const [serieSucursal] = await tx
          .select()
          .from(schema.caja_serie_correlativo)
          .where(
            and(
              eq(schema.caja_serie_correlativo.branch_id, branchId),
              isNull(schema.caja_serie_correlativo.identificador_caja),
              eq(schema.caja_serie_correlativo.tipo_comprobante_id, tipoComprobanteId),
              eq(schema.caja_serie_correlativo.activo, true)
            )
          )
          .limit(1)
          .for('update')
        serieConfig = serieSucursal || null
      }

      if (!serieConfig) {
        const docNombre = tipoComprobanteId === '01' ? 'Factura' : tipoComprobanteId === '03' ? 'Boleta' : 'Vale'
        throw createHttpError(
          `No existe una serie activa configurada en caja_serie_correlativo para el tipo de comprobante ${docNombre} (${tipoComprobanteId}) en esta caja/sucursal.`,
          400
        )
      }

      const serieAsignada = serieConfig.serie
      const correlativoAsignado = (serieConfig.correlativo || 0) + 1

      // Incrementar correlativo de forma atómica en la fila bloqueada
      await tx
        .update(schema.caja_serie_correlativo)
        .set({
          correlativo: correlativoAsignado,
          updated_at: sql`NOW()`
        })
        .where(eq(schema.caja_serie_correlativo.id, serieConfig.id))

      const { factorPrecio, factorVolumen } = await getFactores()

      // Pre-cargar productos filtrando por empresa_id (R01/R02) para asegurar tipo_afectacion_igv y UM real desde BD
      const prodIds = items.map((i) => i.producto_id).filter(isUUID)
      let prodsMap = {}
      if (prodIds.length > 0) {
        const prodConds = [inArray(schema.productos.id, prodIds)]
        if (empresaIdResuelta) {
          prodConds.push(eq(schema.productos.empresa_id, empresaIdResuelta))
        }
        const prodsDb = await tx
          .select({
            id: schema.productos.id,
            nombre: schema.productos.nombre,
            unidad_medida_id: schema.productos.unidad_medida_id,
            tipo_tributo: schema.productos.tipo_tributo,
            es_combo: schema.productos.es_combo,
            activo: schema.productos.activo,
            es_vendible: schema.productos.es_vendible,
            es_facturable: schema.productos.es_facturable,
            es_producido: schema.productos.es_producido
          })
          .from(schema.productos)
          .where(and(...prodConds))
        prodsDb.forEach((p) => {
          prodsMap[p.id] = {
            id: p.id,
            nombre: p.nombre,
            unidad_medida_id: p.unidad_medida_id,
            tipo_tributo: p.tipo_tributo,
            es_combo: p.es_combo,
            activo: p.activo,
            es_vendible: p.es_vendible,
            es_facturable: p.es_facturable,
            es_producido: p.es_producido
          }
        })
      }

      // Validar integridad de ítems y flags de producto (R206)
      for (const item of items) {
        if (!item.producto_id || !isUUID(item.producto_id) || !prodsMap[item.producto_id]) {
          throw createHttpError('Uno o más productos no existen o no pertenecen a esta empresa (R01).', 422)
        }
        const cantRaw = Number(item.cantidad)
        const precioRaw = Number(item.precio_unitario ?? item.precio ?? 0)
        const descRaw = Number(item.descuento ?? 0)
        if (!Number.isFinite(cantRaw) || cantRaw <= 0) {
          throw createHttpError(`Cantidad inválida para "${prodsMap[item.producto_id].nombre}". Debe ser mayor a 0.`, 422)
        }
        if (!Number.isFinite(precioRaw) || precioRaw < 0) {
          throw createHttpError(`Precio unitario inválido para "${prodsMap[item.producto_id].nombre}".`, 422)
        }
        if (!Number.isFinite(descRaw) || descRaw < 0) {
          throw createHttpError(`No se permiten descuentos negativos para "${prodsMap[item.producto_id].nombre}".`, 422)
        }
        validarProductoParaVenta(prodsMap[item.producto_id], tipoComprobanteId)
      }

      // Calcular bases fiscales mediante la utilidad centralizada Operaciones.js
      const itemsConAfectacion = items.map((item) => ({
        ...item,
        tipo_afectacion_igv: item.tipo_afectacion_igv || prodsMap[item.producto_id]?.tipo_tributo || '10'
      }))

      const totalesCalc = calcularTotalesVenta(itemsConAfectacion)
      const itemsProcesados = totalesCalc.itemsProcesados

      // R242 / Fase 3: Política de descuento libre por empresa
      let descuentoLibreMaxPct = null
      if (empresaIdResuelta) {
        const [empPol] = await tx
          .select({ descuento_libre_max_porcentaje: schema.empresas.descuento_libre_max_porcentaje })
          .from(schema.empresas)
          .where(eq(schema.empresas.id, empresaIdResuelta))
          .limit(1)
        if (empPol && empPol.descuento_libre_max_porcentaje !== null && empPol.descuento_libre_max_porcentaje !== undefined) {
          descuentoLibreMaxPct = Number(empPol.descuento_libre_max_porcentaje)
        }
      }

      // R242 / R243 / R244 / R208 / R209 / R240 / R115:
      // Pre-cargar presentaciones para validar tarifas, precios, bajo costo, descuentos automáticos y tokens en servidor
      const resolvedItemsMeta = []
      const tokensAutorizacionPorItem = new Map()
      const tokenUsosEnTx = new Map()
      const clienteDescPct = Number(clienteFiscal?.descuento_porcentaje || 0)

      for (const itemProc of itemsProcesados) {
        const presIdEnviado = itemProc.presentacion_id
        let presId = presIdEnviado
        let presRow = null
        let multiplicaPor = 1

        if (presId) {
          const [presInfo] = await tx
            .select({
              id: schema.presentaciones.id,
              unidad_medida_id: schema.presentaciones.unidad_medida_id,
              multiplica_por: schema.presentaciones.multiplica_por,
              precio_costo: schema.presentaciones.precio_costo,
              precio_venta: schema.presentaciones.precio_venta,
              precio_mayor: schema.presentaciones.precio_mayor,
              precio_especial: schema.presentaciones.precio_especial,
              cantidad_minima_mayor: schema.presentaciones.cantidad_minima_mayor,
              cantidad_minima_especial: schema.presentaciones.cantidad_minima_especial,
              margen_minimo_porcentaje: schema.presentaciones.margen_minimo_porcentaje
            })
            .from(schema.presentaciones)
            .where(
              and(
                eq(schema.presentaciones.id, presId),
                eq(schema.presentaciones.producto_uuid, itemProc.producto_id),
                eq(schema.presentaciones.activo, true)
              )
            )
            .limit(1)
          if (!presInfo) {
            throw createHttpError(
              `La presentación indicada no existe, está inactiva o no pertenece al producto "${prodsMap[itemProc.producto_id]?.nombre || itemProc.producto_id}".`,
              422
            )
          }
          presRow = presInfo
          multiplicaPor = Math.max(1, Number(presInfo.multiplica_por || 1))
        }

        if (!presId && itemProc.producto_id) {
          const [pres] = await tx
            .select({
              id: schema.presentaciones.id,
              unidad_medida_id: schema.presentaciones.unidad_medida_id,
              multiplica_por: schema.presentaciones.multiplica_por,
              precio_costo: schema.presentaciones.precio_costo,
              precio_venta: schema.presentaciones.precio_venta,
              precio_mayor: schema.presentaciones.precio_mayor,
              precio_especial: schema.presentaciones.precio_especial,
              cantidad_minima_mayor: schema.presentaciones.cantidad_minima_mayor,
              cantidad_minima_especial: schema.presentaciones.cantidad_minima_especial,
              margen_minimo_porcentaje: schema.presentaciones.margen_minimo_porcentaje
            })
            .from(schema.presentaciones)
            .where(and(eq(schema.presentaciones.producto_uuid, itemProc.producto_id), eq(schema.presentaciones.activo, true)))
            .orderBy(schema.presentaciones.multiplica_por, schema.presentaciones.created_at)
            .limit(1)
          presId = pres?.id || null
          presRow = pres || null
          multiplicaPor = Math.max(1, Number(pres?.multiplica_por || 1))
        }

        // R209: Prohibida creación al vuelo de presentaciones en ventas
        if (!presId || !presRow) {
          throw createHttpError(
            `El producto "${prodsMap[itemProc.producto_id]?.nombre || itemProc.producto_id}" no tiene una presentación activa configurada (R209).`,
            409
          )
        }

        const unidadEfectiva = presRow.unidad_medida_id || prodsMap[itemProc.producto_id]?.unidad_medida_id
        if (!permiteDecimalesUnidad(unidadEfectiva) && Math.abs(itemProc.cantVisual - Math.round(itemProc.cantVisual)) > 0.0001) {
          throw createHttpError(
            `El producto "${prodsMap[itemProc.producto_id]?.nombre || itemProc.producto_id}" se vende por ${unidadEfectiva || 'NIU'} y solo permite cantidades enteras.`,
            422
          )
        }

        const isGratuitoItem = Boolean(itemProc.isGratuito || itemProc.gratuito || itemProc.es_gratuito)
        const precioVentaPres = Number(presRow.precio_venta || 0) / factorPrecio
        const precioMayorPres = Number(presRow.precio_mayor || 0) / factorPrecio
        const precioEspecialPres = Number(presRow.precio_especial || 0) / factorPrecio
        const precioCostoPres = Number(presRow.precio_costo || 0) / factorPrecio

        const { tarifa_aplicada: tarifaAplicada, precio_sugerido: precioSugerido } = resolverTarifaPresentacion(
          {
            precio_venta: precioVentaPres,
            precio_mayor: precioMayorPres,
            precio_especial: precioEspecialPres,
            cantidad_minima_mayor: Number(presRow.cantidad_minima_mayor || 0),
            cantidad_minima_especial: Number(presRow.cantidad_minima_especial || 0)
          },
          itemProc.cantVisual,
          itemProc.tarifa_aplicada || itemProc.tarifa || null,
          { puedeSaltarMinimo }
        )

        // R240.1 / R240.2: Bloquear modificación manual de precio sin permiso (excepto precio cotizado vigente R40B)
        if (!isGratuitoItem && precioSugerido > 0) {
          const difPrecio = Math.abs(Number(itemProc.precioVisual || 0) - Number(precioSugerido))
          const precioCotKey = presId ? `${itemProc.producto_id}:${presId}` : `${itemProc.producto_id}`
          const precioCotizadoInt = cotizacionVigente
            ? (cotizacionPreciosMap.get(precioCotKey) ?? cotizacionPreciosMap.get(`${itemProc.producto_id}`))
            : undefined
          const precioCotizadoVigente = precioCotizadoInt !== undefined
            ? Number(precioCotizadoInt) / factorPrecio
            : undefined
          const respetaPrecioCotizado = precioCotizadoVigente !== undefined &&
            Math.abs(Number(itemProc.precioVisual || 0) - Number(precioCotizadoVigente)) <= 0.01

          if (difPrecio > 0.01 && !respetaPrecioCotizado && !puedeModificarPrecioVenta && !puedeModificarPrecioFinal) {
            throw createHttpError(
              `No cuenta con permiso para modificar el precio de venta del producto "${prodsMap[itemProc.producto_id]?.nombre || itemProc.producto_id}" (R240).`,
              403
            )
          }
        }

        // Validación de gratuidad (SOLO token de supervisor) y descuentos (RBAC, anti-spoofing, consumo único)
        let origenEfectivo = isGratuitoItem ? 'GRATUITO' : String(itemProc.descuento_origen || 'MANUAL').toUpperCase()
        if (isGratuitoItem) {
          await validarYReservarTokenSupervisorTx(tx, {
            itemProc,
            empresaIdResuelta,
            usuarioId,
            tokenUsosEnTx,
            tokensAutorizacionPorItem,
            tiposPermitidos: ['TODOS', 'DESCUENTO', 'GRATUITO'],
            motivoError: 'Toda operación gratuita (S/ 0.00) requiere un código de autorización de supervisor válido (R244).'
          })
        } else if (itemProc.descVisual > 0) {
          const importeBruto = Number(itemProc.cantVisual || 0) * Number(itemProc.precioVisual || 0)
          if (itemProc.descVisual >= importeBruto && importeBruto > 0) {
            throw createHttpError('El descuento debe ser menor al importe bruto del producto.', 400)
          }

          let esAutomaticoVerificado = false
          if (origenEfectivo === 'PREDEFINIDO') {
            const promoClienteId = isUUID(resolvedClienteId) &&
              resolvedClienteId !== '00000000-0000-0000-0000-000000000000'
              ? resolvedClienteId
              : null
            const promoRes = await tx.execute(sql`
              SELECT
                tipo_calculo,
                valor,
                COALESCE(cantidad_minima, 1) AS cantidad_minima,
                COALESCE(aplica_en_tarifa_mayor, false) AS aplica_en_tarifa_mayor
              FROM presentaciones_descuentos
              WHERE presentacion_id = ${presId}
                AND activo = true
                AND valor > 0
                AND COALESCE(cantidad_minima, 1) <= ${itemProc.cantVisual}
                AND (${tarifaAplicada} = 'MENOR' OR COALESCE(aplica_en_tarifa_mayor, false) = true)
                AND (fecha_inicio IS NULL OR fecha_inicio <= NOW())
                AND (fecha_fin IS NULL OR fecha_fin >= NOW())
                AND (${empresaIdResuelta || null}::uuid IS NULL OR empresa_id IS NULL OR empresa_id = ${empresaIdResuelta || null})
                AND (branch_id IS NULL OR branch_id = ${branchId})
                AND (cliente_id IS NULL OR (${promoClienteId}::uuid IS NOT NULL AND cliente_id = ${promoClienteId}::uuid))
              ORDER BY
                CASE WHEN ${promoClienteId}::uuid IS NOT NULL AND cliente_id = ${promoClienteId}::uuid THEN 0 ELSE 1 END ASC,
                CASE WHEN branch_id = ${branchId} THEN 0 ELSE 1 END ASC,
                updated_at DESC,
                created_at DESC
              LIMIT 1
            `)
            const promoRows = Array.isArray(promoRes) ? promoRes : (promoRes?.rows || [])
            const maxPromo = calcularMaxDescuentoPromo(promoRows[0], itemProc.cantVisual, itemProc.precioVisual, tarifaAplicada)
            if (maxPromo > 0 && itemProc.descVisual <= maxPromo + 0.02) {
              esAutomaticoVerificado = true
            } else {
              origenEfectivo = 'MANUAL'
            }
          } else if (origenEfectivo === 'CLIENTE') {
            const maxCli = clienteDescPct > 0
              ? Number(((importeBruto * clienteDescPct) / 100).toFixed(2))
              : 0
            if (maxCli > 0 && itemProc.descVisual <= maxCli + 0.02) {
              esAutomaticoVerificado = true
            } else {
              origenEfectivo = 'MANUAL'
            }
          }

          const pctEfectivoItem = importeBruto > 0
            ? Number(((itemProc.descVisual / importeBruto) * 100).toFixed(2))
            : 0
          const precioNetoUnit = itemProc.cantVisual > 0
            ? itemProc.precioVisual - itemProc.descVisual / itemProc.cantVisual
            : itemProc.precioVisual
          const margenMinPct = Number(presRow.margen_minimo_porcentaje || 0)
          const precioPisoMargen = (precioCostoPres > 0 && margenMinPct > 0)
            ? Number((precioCostoPres * (1 + margenMinPct / 100)).toFixed(4))
            : 0
          const excedeTopeLibre = !esAutomaticoVerificado &&
            descuentoLibreMaxPct !== null &&
            (descuentoLibreMaxPct <= 0 ? itemProc.descVisual > 0 : pctEfectivoItem > descuentoLibreMaxPct + 0.01)
          const perforaMargenMinimo = !esAutomaticoVerificado &&
            precioPisoMargen > 0 &&
            precioNetoUnit + 0.0001 < precioPisoMargen

          if (!esAutomaticoVerificado && (!puedeAplicarDescuento || excedeTopeLibre || perforaMargenMinimo)) {
            let motivoError
            if (perforaMargenMinimo && excedeTopeLibre) {
              motivoError = `El descuento (${pctEfectivoItem.toFixed(2)}%) supera el tope libre (${descuentoLibreMaxPct}%) y deja el precio neto (S/ ${precioNetoUnit.toFixed(2)}) bajo el margen mínimo (S/ ${precioPisoMargen.toFixed(2)}). Requiere token de supervisor.`
            } else if (perforaMargenMinimo) {
              motivoError = `El precio neto unitario (S/ ${precioNetoUnit.toFixed(2)}) perfora el margen mínimo configurado (${margenMinPct}%, piso S/ ${precioPisoMargen.toFixed(2)}). Requiere token de supervisor.`
            } else if (excedeTopeLibre) {
              motivoError = `El descuento (${pctEfectivoItem.toFixed(2)}%) supera el tope libre de la empresa (${descuentoLibreMaxPct}%). Requiere token de supervisor.`
            }
            await validarYReservarTokenSupervisorTx(tx, {
              itemProc,
              empresaIdResuelta,
              usuarioId,
              tokenUsosEnTx,
              tokensAutorizacionPorItem,
              tiposPermitidos: ['TODOS', 'DESCUENTO'],
              ...(motivoError ? { motivoError } : {})
            })
          }
        }

        // R115 / R208: Bloquear venta bajo costo sin permiso
        if (!isGratuitoItem && precioCostoPres > 0) {
          const precioNetoUnitario = itemProc.cantVisual > 0
            ? itemProc.precioVisual - itemProc.descVisual / itemProc.cantVisual
            : itemProc.precioVisual
          if (precioNetoUnitario + 0.0001 < precioCostoPres && !puedeVenderBajoCosto) {
            throw createHttpError(
              `El producto "${prodsMap[itemProc.producto_id]?.nombre || itemProc.producto_id}" tiene un precio neto por debajo del costo (S/ ${precioCostoPres.toFixed(2)}). Requiere el permiso productos.vender_bajo_costo.`,
              403
            )
          }
        }

        resolvedItemsMeta.push({
          item: itemProc,
          presId,
          presRow,
          multiplicaPor,
          tarifaAplicada,
          origenEfectivo,
          isGratuitoItem
        })
      }

      const gravadasTotalCalc = totalesCalc.gravado
      const igvTotalCalc = totalesCalc.igv
      const exoneradasTotalCalc = totalesCalc.exonerado
      const inafectasTotalCalc = totalesCalc.inafecto
      const gratuitasTotalCalc = totalesCalc.gratuito

      // R11 / R15: El total SIEMPRE se recalcula en servidor; nunca confiar en payload.total
      const totalVisual = totalesCalc.total
      if (totalVisual <= 0 && gratuitasTotalCalc <= 0) {
        throw createHttpError('El total de la venta debe ser mayor a S/ 0.00.', 422)
      }

      // R26: Revalidar umbral SUNAT >= 700 con el total real calculado en servidor
      validarReglasComprobanteCliente({
        tipoComprobanteId,
        clienteDoc,
        totalVisual,
        ocultarBotonVale
      })

      const descuentoTotalVisual = resolvedItemsMeta.reduce(
        (acc, meta) => acc + (meta.isGratuitoItem ? 0 : Number(meta.item.descVisual || 0)),
        0
      )

      const gravadasInt = Math.round(gravadasTotalCalc * factorPrecio)
      const exoneradasInt = Math.round(exoneradasTotalCalc * factorPrecio)
      const inafectasInt = Math.round(inafectasTotalCalc * factorPrecio)
      const gratuitasInt = Math.round(gratuitasTotalCalc * factorPrecio)
      const igvInt = Math.round(igvTotalCalc * factorPrecio)
      const descuentoTotalInt = Math.round(descuentoTotalVisual * factorPrecio)
      const totalVentaInt = Math.round(totalVisual * factorPrecio)

      // R28 / R35: Validar que los pagos al contado cubran el total real y descontar vuelto del efectivo neto
      const { pagosNormalizados } = validarYNormalizarPagosContado({
        esCredito,
        pagosArr,
        totalVentaInt,
        factorPrecio
      })

      // Validar y construir cronograma de crédito si aplica (R167 - R170)
      let diasCreditoNum = null
      let cuotasCreditoNum = null
      let cronogramaCredito = []
      let fechaVencimientoCredito = null
      const hoyLima = getFechaLimaIso()

      if (esCredito) {
        if (totalVentaInt <= 0) {
          const error = new Error('El monto total de la venta al crédito debe ser mayor a S/ 0.00 (R169).')
          error.statusCode = 422
          throw error
        }

        const [clienteRow] = await tx
          .select({
            id: schema.clientes.id,
            numero_documento: schema.clientes.numero_documento,
            nombre_razon_social: schema.clientes.nombre_razon_social,
            activo: schema.clientes.activo,
            estado_credito: schema.clientes.estado_credito,
            limite_credito_int: schema.clientes.limite_credito_int,
            saldo_utilizado_int: schema.clientes.saldo_utilizado_int,
            dias_credito_pactado: schema.clientes.dias_credito_pactado,
            dias_credito_max: schema.clientes.dias_credito_max,
            cantidad_cuotas: schema.clientes.cantidad_cuotas,
            cuotas_max: schema.clientes.cuotas_max,
            bloquear_con_vencidos: schema.clientes.bloquear_con_vencidos,
            dias_gracia_mora: schema.clientes.dias_gracia_mora
          })
          .from(schema.clientes)
          .where(eq(schema.clientes.id, resolvedClienteId))
          .for('update')
          .limit(1)

        if (!clienteRow) {
          const error = new Error('El cliente seleccionado para el crédito no existe (R167).')
          error.statusCode = 422
          throw error
        }

        if (clienteRow.activo === false) {
          const error = new Error('El cliente seleccionado se encuentra suspendido (inactivo) (R167).')
          error.statusCode = 409
          throw error
        }

        const docCli = String(clienteRow.numero_documento || '').trim()
        const nomCli = String(clienteRow.nombre_razon_social || '').trim().toUpperCase()
        if (!docCli || docCli === '99999999' || docCli === '00000000' || nomCli === 'VARIOS') {
          const error = new Error('El cliente genérico no puede realizar compras al crédito (R167).')
          error.statusCode = 422
          throw error
        }

        if (clienteRow.estado_credito && String(clienteRow.estado_credito).toUpperCase() !== 'NORMAL') {
          const error = new Error(`El crédito del cliente se encuentra en estado ${clienteRow.estado_credito} (R167).`)
          error.statusCode = 422
          throw error
        }

        const limiteCli = Number(clienteRow.limite_credito_int || 0)
        const usadoCli = Number(clienteRow.saldo_utilizado_int || 0)
        if (limiteCli > 0 && usadoCli + totalVentaInt > limiteCli) {
          const error = new Error('La venta excede el límite de crédito disponible del cliente (R169).')
          error.statusCode = 422
          throw error
        }

        const cfg = credito_config || {}
        const rawDias = cfg.cant_dias_credito !== undefined ? cfg.cant_dias_credito : cant_dias_credito
        const rawCuotas = cfg.cant_cuotas !== undefined ? cfg.cant_cuotas : cant_cuotas

        diasCreditoNum = rawDias !== undefined ? Number(rawDias) : Number(clienteRow.dias_credito_pactado || 30)
        cuotasCreditoNum = rawCuotas !== undefined ? Number(rawCuotas) : Number(clienteRow.cantidad_cuotas || 1)

        const diasMax = Number(clienteRow.dias_credito_max || 0)
        if (diasMax > 0 && diasCreditoNum > diasMax) {
          const error = new Error(`El plazo solicitado (${diasCreditoNum} días) supera el máximo autorizado para este cliente (${diasMax} días) (R169).`)
          error.statusCode = 422
          throw error
        }

        const cuotasMax = Number(clienteRow.cuotas_max || 0)
        if (cuotasMax > 0 && cuotasCreditoNum > cuotasMax) {
          const error = new Error(`La cantidad de cuotas solicitada (${cuotasCreditoNum}) supera el máximo autorizado para este cliente (${cuotasMax} cuotas) (R169).`)
          error.statusCode = 422
          throw error
        }

        if (clienteRow.bloquear_con_vencidos === true) {
          const diasGracia = Math.max(0, Number(clienteRow.dias_gracia_mora || 0))
          const vencRes = await tx.execute(sql`
            SELECT COUNT(*)::int AS vencidas_count
            FROM cuentas_por_cobrar_detalle d
            INNER JOIN cuentas_por_cobrar c ON c.id = d.cuenta_por_cobrar_id
            WHERE c.cliente_id = ${resolvedClienteId}
              AND c.estado IN ('PENDIENTE', 'PARCIAL')
              AND d.estado IN ('PENDIENTE', 'PARCIAL')
              AND d.fecha_programada < (${hoyLima}::date - (${diasGracia} * INTERVAL '1 day'))::date
          `)
          const vencRows = Array.isArray(vencRes) ? vencRes : (vencRes?.rows || [])
          const vencidasCount = Number(vencRows[0]?.vencidas_count || 0)
          if (vencidasCount > 0) {
            const error = new Error(
              `El cliente tiene ${vencidasCount} cuota(s) vencida(s) fuera del período de gracia (${diasGracia} días). Regularice sus pagos antes de otorgar nuevo crédito (R167).`
            )
            error.statusCode = 422
            throw error
          }
        }

        cronogramaCredito = construirCronogramaCreditoVenta({
          montoTotalInt: totalVentaInt,
          cantDiasCredito: diasCreditoNum,
          cantCuotas: cuotasCreditoNum,
          fechaEmision: hoyLima
        })

        if (Array.isArray(cfg.cuotas) && cfg.cuotas.length > 0) {
          if (cfg.cuotas.length !== cuotasCreditoNum) {
            const error = new Error('La cantidad de cuotas enviadas no coincide con cant_cuotas (R169).')
            error.statusCode = 422
            throw error
          }
          const customCuotas = cfg.cuotas.map((c, idx) => {
            const montoC = Math.round(Number(c.monto || 0) * factorPrecio)
            const fechaP = String(c.fecha_programada || '').slice(0, 10)
            if (!Number.isFinite(montoC) || montoC <= 0) {
              const err = new Error(`La cuota ${idx + 1} debe tener un monto mayor a 0 (R169).`)
              err.statusCode = 422
              throw err
            }
            if (!fechaP || fechaP < hoyLima) {
              const err = new Error(`La cuota ${idx + 1} no puede tener una fecha de cobro pasada (R169).`)
              err.statusCode = 422
              throw err
            }
            return {
              numero_cuota: Number(c.numero_cuota || idx + 1),
              subcuota: 0,
              monto: montoC,
              fecha_programada: fechaP,
              estado: 'PENDIENTE'
            }
          })
          const sumaCustom = customCuotas.reduce((acc, c) => acc + c.monto, 0)
          if (sumaCustom !== totalVentaInt) {
            const error = new Error('La suma de las cuotas de crédito debe cuadrar exactamente con el total de la venta (R169).')
            error.statusCode = 422
            throw error
          }
          cronogramaCredito = customCuotas
        }

        fechaVencimientoCredito = cronogramaCredito[cronogramaCredito.length - 1]?.fecha_programada || hoyLima
      }

      // B. Insertar cabecera de la Venta
      const [nuevaVenta] = await tx
        .insert(schema.ventas)
        .values({
          branch_id: branchId,
          preventa_id: isUUID(preventa_id) ? preventa_id : null,
          caja_turno_id: turnoActivo?.id || null,
          usuario_id: usuarioId,
          cliente_id: isUUID(resolvedClienteId) ? resolvedClienteId : null,
          alias: (alias || placa) ? String(alias || placa).trim().slice(0, 15) : null,
          tipo_comprobante_id: tipoComprobanteId,
          serie: serieAsignada,
          correlativo: correlativoAsignado,
          moneda: 'PEN',
          tipo_cambio: 1,
          gravadas: gravadasInt,
          exoneradas: exoneradasInt,
          inafectas: inafectasInt,
          gratuitas: gratuitasInt,
          igv: igvInt,
          descuento: descuentoTotalInt,
          total_venta: totalVentaInt,
          observacion_venta: observaciones || null,
          orden_compra: orden_compra ? String(orden_compra).trim().slice(0, 100) : null,
          guia_remision: guia_remision ? String(guia_remision).trim().slice(0, 100) : null,
          estado: 'EMITIDO',
          tipo_pago_id: esCredito ? '2' : '1',
          estado_pago: esCredito ? 'PENDIENTE' : 'PAGADO',
          facturado: false,
          fecha_emision: sql`NOW()`,
          fecha_vencimiento: fechaVencimientoCredito || sql`NOW()`
        })
        .returning()

      const numeroComprobante = `${serieAsignada}-${String(correlativoAsignado).padStart(8, '0')}`

      // Resolver almacén principal de la sucursal
      let [almacen] = await tx
        .select({ id: schema.almacenes.id })
        .from(schema.almacenes)
        .where(and(eq(schema.almacenes.branch_id, branchId), eq(schema.almacenes.activo, true)))
        .orderBy(desc(schema.almacenes.es_principal))
        .limit(1)

      if (!almacen) {
        ;[almacen] = await tx
          .insert(schema.almacenes)
          .values({
            branch_id: branchId,
            nombre: 'ALMACÉN PRINCIPAL',
            codigo: 'ALM-01',
            es_principal: true,
            activo: true
          })
          .returning({ id: schema.almacenes.id })
      }

      // C. Insertar detalle de venta, auditar descuentos/tokens y recolectar operaciones de stock en orden canónico (R22, R23, R98)
      const stockOps = []
      const tokenUsosConsumidos = new Map()

      for (const meta of resolvedItemsMeta) {
        const { item, presId, multiplicaPor, tarifaAplicada, origenEfectivo } = meta
        const cantVisual = item.cantVisual
        const cantidadBaseVisual = cantVisual * multiplicaPor
        const cantInt = toVolumenInt(cantVisual, factorVolumen)
        const cantidadBaseInt = toVolumenInt(cantidadBaseVisual, factorVolumen)
        const precioInt = Math.round(item.precioVisual * factorPrecio)
        const descInt = Math.round(item.descVisual * factorPrecio)
        const itemTotalInt = Math.round(item.itemTotalVisual * factorPrecio)
        const itemSubtotalInt = Math.round(item.itemSubtotalVisual * factorPrecio)
        const itemIgvInt = Math.round(item.itemIgvVisual * factorPrecio)

        const [nuevoDetalleVenta] = await tx
          .insert(schema.detalle_ventas)
          .values({
            venta_id: nuevaVenta.id,
            producto_id: item.producto_id,
            presentacion_id: presId,
            cantidad: cantInt,
            precio_unitario: precioInt,
            tarifa_aplicada: tarifaAplicada,
            subtotal: itemSubtotalInt,
            igv: itemIgvInt,
            total: itemTotalInt,
            descuento: descInt,
            tipo_afectacion_igv: item.afectacionNum || parseInt(String(item.tipo_afectacion_igv || '10'), 10) || 10
          })
          .returning()

        // R242 / R244: Registrar auditoría de descuento/gratuidad y consumir token atómicamente
        if (descInt > 0 || meta.isGratuitoItem) {
          const importeBruto = Number(cantVisual || 0) * Number(item.precioVisual || 0)
          const descAuditInt = meta.isGratuitoItem
            ? Math.round(importeBruto * factorPrecio)
            : descInt
          const porcentajeEfectivo = meta.isGratuitoItem
            ? 100
            : (importeBruto > 0
                ? Number(((item.descVisual / importeBruto) * 100).toFixed(2))
                : 0)
          const origenDescuento = meta.isGratuitoItem
            ? 'GRATUITO'
            : String(origenEfectivo || 'MANUAL').toUpperCase().slice(0, 30)
          const tipoCalculoDescuento = meta.isGratuitoItem
            ? 'GRATUITO'
            : String(item.descuento_tipo || 'MONTO').toUpperCase().slice(0, 20)
          const motivoDescuento = item.descuento_motivo ? String(item.descuento_motivo).trim().slice(0, 300) : null
          const tokAutorizado = tokensAutorizacionPorItem.get(item) || null

          if (tokAutorizado) {
            const usosYaHechos = tokenUsosConsumidos.get(tokAutorizado.id) || 0
            const nuevosUsos = Number(tokAutorizado.usos_actuales || 0) + usosYaHechos + 1
            tokenUsosConsumidos.set(tokAutorizado.id, usosYaHechos + 1)
            const agotarToken = !tokAutorizado.es_fijo ||
              (tokAutorizado.max_usos !== null && tokAutorizado.max_usos !== undefined && nuevosUsos >= Number(tokAutorizado.max_usos))
            await tx.execute(sql`
              UPDATE tokens_autorizacion
              SET usos_actuales = ${nuevosUsos},
                  usuario_solicitante_id = ${usuarioId},
                  estado = ${agotarToken ? 'USADO' : tokAutorizado.estado},
                  activo = ${agotarToken ? false : true},
                  used_at = NOW(),
                  updated_at = NOW()
              WHERE id = ${tokAutorizado.id}
            `)
          }

          await tx.execute(sql`
            INSERT INTO auditoria_ventas_descuentos (
              empresa_id,
              branch_id,
              venta_id,
              preventa_id,
              detalle_venta_id,
              producto_id,
              presentacion_id,
              usuario_id,
              origen,
              tipo_calculo,
              cantidad,
              precio_unitario,
              descuento_total,
              porcentaje_efectivo,
              motivo,
              token_autorizacion_id,
              usuario_autorizador_id
            ) VALUES (
              ${empresaIdResuelta || null},
              ${branchId},
              ${nuevaVenta.id},
              ${preventa_id || null},
              ${nuevoDetalleVenta.id},
              ${item.producto_id},
              ${presId || null},
              ${usuarioId},
              ${origenDescuento},
              ${tipoCalculoDescuento},
              ${cantInt},
              ${precioInt},
              ${descAuditInt},
              ${porcentajeEfectivo},
              ${motivoDescuento},
              ${tokAutorizado?.id || null},
              ${tokAutorizado?.usuario_autorizador_id || null}
            )
          `)
        }

        // D. Recolectar descuentos de stock (R23: en combos SOLO se descuentan componentes)
        const esCombo = Boolean(prodsMap[item.producto_id]?.es_combo || item.es_combo)
        let componentes = []
        if (presId && (esCombo || item.es_combo)) {
          componentes = await tx
            .select({
              id: schema.combo_detalles.id,
              presentacion_componente_id: schema.combo_detalles.presentacion_componente_id,
              cantidad: schema.combo_detalles.cantidad,
              precio_final: schema.combo_detalles.precio_final,
              comp_nombre: schema.presentaciones.nombre,
              comp_producto_uuid: schema.presentaciones.producto_uuid,
              comp_multiplica_por: schema.presentaciones.multiplica_por,
              comp_precio_costo: schema.presentaciones.precio_costo,
              prod_nombre: schema.productos.nombre
            })
            .from(schema.combo_detalles)
            .leftJoin(
              schema.presentaciones,
              eq(schema.combo_detalles.presentacion_componente_id, schema.presentaciones.id)
            )
            .leftJoin(
              schema.productos,
              eq(schema.presentaciones.producto_uuid, schema.productos.id)
            )
            .where(
              and(
                eq(schema.combo_detalles.presentacion_combo_id, presId),
                eq(schema.combo_detalles.activo, true)
              )
            )
        }

        if (componentes.length > 0) {
          for (const comp of componentes) {
            if (!comp.comp_producto_uuid || !comp.presentacion_componente_id) continue
            const cantCompItem = Number(comp.cantidad || 1)
            const multiplicaComp = Math.max(1, Number(comp.comp_multiplica_por || 1))
            const cantCompTotalVisual = cantVisual * cantCompItem
            const cantCompTotalBaseVisual = cantCompTotalVisual * multiplicaComp
            const cantCompInt = toVolumenInt(cantCompTotalVisual, factorVolumen)
            const cantCompBaseInt = toVolumenInt(cantCompTotalBaseVisual, factorVolumen)

            stockOps.push({
              esComponenteCombo: true,
              productoId: comp.comp_producto_uuid,
              presentacionId: comp.presentacion_componente_id,
              multiplicaPor: multiplicaComp,
              cantInt: cantCompInt,
              cantidadBaseInt: cantCompBaseInt,
              cantCompTotalBaseVisual,
              nombreProducto: comp.prod_nombre || 'componente de combo',
              concepto: `VENTA COMBO (${item.nombre_completo || 'COMBO'}) - ${numeroComprobante}`,
              comboSnapshot: {
                detalle_venta_id: nuevoDetalleVenta.id,
                producto_nombre_snapshot: comp.prod_nombre || 'COMPONENTE',
                presentacion_nombre_snapshot: comp.comp_nombre || 'PRINCIPAL',
                comp_precio_costo: comp.comp_precio_costo,
                comp_precio_final: comp.precio_final,
                cantVisual
              }
            })
          }
        } else {
          stockOps.push({
            esComponenteCombo: false,
            productoId: item.producto_id,
            presentacionId: presId,
            multiplicaPor,
            cantInt,
            cantidadBaseInt,
            nombreProducto: prodsMap[item.producto_id]?.nombre || item.nombre || item.nombre_completo || 'producto',
            concepto: `VENTA - ${numeroComprobante}`
          })
        }
      }

      // R22: Orden canónico determinístico por productoId antes de adquirir locks FOR UPDATE
      stockOps.sort((a, b) => String(a.productoId || '').localeCompare(String(b.productoId || '')))

      if (almacen) {
        for (const op of stockOps) {
          if (!op.productoId || !op.presentacionId) continue

          if (typeof tx.execute === 'function') {
            await stockRepository.acquireProductStockLock(tx, almacen.id, op.productoId)
          }

          const stockRows = await tx
            .select()
            .from(schema.stock_actual)
            .where(
              and(
                eq(schema.stock_actual.branch_id, branchId),
                eq(schema.stock_actual.almacen_id, almacen.id),
                eq(schema.stock_actual.producto_id, op.productoId)
              )
            )
            .for('update')

          const { nuevoSaldoTotalInt } = await stockRepository.descontarStockActualTx(tx, {
            stockRows,
            cantidadBaseInt: op.cantidadBaseInt,
            presentacionId: op.presentacionId,
            factorVolumen,
            nombreProducto: op.nombreProducto,
            permitirStockNegativo,
            branchId,
            almacenId: almacen.id,
            productoId: op.productoId
          })

          const [stockVentaOp] = await tx
            .insert(schema.stock)
            .values({
              producto_id: op.productoId,
              presentacion_id: op.presentacionId,
              lotes_id: null,
              cantidad: op.cantInt,
              multiplica_por: op.multiplicaPor,
              cantidad_base: op.cantidadBaseInt,
              saldo: nuevoSaldoTotalInt,
              documento_id: nuevaVenta.id,
              documento: numeroComprobante,
              tipo_mov: 2,
              concepto: op.concepto,
              usuario_id: usuarioId,
              branch_id: branchId,
              almacen_id: almacen.id
            })
            .returning({ id: schema.stock.id })

          if (op.esComponenteCombo && op.comboSnapshot) {
            const snap = op.comboSnapshot
            const costoUnitarioBase = (Number(snap.comp_precio_costo || 0) / (factorPrecio * op.multiplicaPor)).toFixed(6)
            const costoTotalSnapshot = Math.round(Number(costoUnitarioBase) * op.cantCompTotalBaseVisual * factorPrecio)
            const precioProporcionalHistorico = Math.round(Number(snap.comp_precio_final || 0) * snap.cantVisual)

            await tx.insert(schema.combo_detalle_ventas).values({
              branch_id: branchId,
              detalle_venta_id: snap.detalle_venta_id,
              producto_componente_id: op.productoId,
              presentacion_componente_id: op.presentacionId,
              producto_nombre_snapshot: snap.producto_nombre_snapshot,
              presentacion_nombre_snapshot: snap.presentacion_nombre_snapshot,
              lote_id: null,
              stock_movimiento_id: stockVentaOp.id,
              cantidad_base: op.cantidadBaseInt,
              multiplica_por_snapshot: op.multiplicaPor,
              costo_unitario_base_snapshot: String(costoUnitarioBase),
              costo_total_snapshot: costoTotalSnapshot,
              precio_proporcional_historico: precioProporcionalHistorico
            })
          }

          // R98 / R109: Encolar salida tributaria en outbox (productos y componentes de combo; excluye Vales VL)
          if (empresaIdResuelta) {
            await kardexTributarioService.encolarEventoTx(tx, {
              empresaId: empresaIdResuelta,
              branchId,
              almacenId: almacen.id,
              productoId: op.productoId,
              presentacionId: op.presentacionId,
              multiplicaPor: op.multiplicaPor,
              stockOperativoId: stockVentaOp?.id || null,
              documentoId: nuevaVenta.id,
              tipoOrigen: 'VENTA',
              fechaDocumento: nuevaVenta.fecha_emision || null,
              tipoComprobanteId: nuevaVenta.tipo_comprobante_id,
              serieDocumento: nuevaVenta.serie,
              numeroDocumento: String(nuevaVenta.correlativo || ''),
              codigoOperacionSunat: '01',
              tipoMov: 2,
              cantidadPresentacion: op.cantInt,
              cantidadBase: op.cantidadBaseInt,
              concepto: op.concepto,
              usuarioId
            })
          }
        }
      }

      // E. Insertar métodos de pago en ventas_pagos y Cuentas por Cobrar si aplica (R170)
      let cuentaPorCobrar = null
      if (esCredito) {
        const metodoCredId = String(pagosCredito[0]?.tipo_metodo_pago_id || pagosCredito[0]?.metodo_pago_id || '4')
        await tx.insert(schema.ventas_pagos).values({
          branch_id: branchId,
          venta_id: nuevaVenta.id,
          usuario_id: usuarioId,
          numero_cuota: cronogramaCredito.length,
          metodo_pago_id: metodoCredId,
          monto: totalVentaInt,
          fecha_programada: fechaVencimientoCredito,
          fecha_pago: null,
          estado: 'PENDIENTE',
          observacion: `Crédito ${diasCreditoNum} días / ${cronogramaCredito.length} cuota(s)`
        })

        const cxcRes = await cuentasPorCobrarService.crearCuentaPorCobrarTx(tx, {
          branchId,
          userId: usuarioId,
          clienteId: resolvedClienteId,
          ventaId: nuevaVenta.id,
          moneda: 'PEN',
          tipoCambio: 1,
          montoTotalInt: totalVentaInt,
          cantDiasCredito: diasCreditoNum,
          cantCuotas: cuotasCreditoNum,
          cronograma: cronogramaCredito,
          fechaEmision: hoyLima,
          observacion: observaciones || `Venta ${numeroComprobante} al crédito`,
          ipOrigen,
          actualizarSaldoCliente: true
        })
        cuentaPorCobrar = cxcRes.cuenta
      } else {
        for (const p of pagosNormalizados) {
          await tx.insert(schema.ventas_pagos).values({
            branch_id: branchId,
            venta_id: nuevaVenta.id,
            usuario_id: usuarioId,
            numero_cuota: 1,
            metodo_pago_id: String(p.tipo_metodo_pago_id || p.metodo_pago_id || '1'),
            monto: p.montoInt,
            numero_operacion: p.referencia || null,
            estado: 'PAGADO',
            fecha_pago: sql`NOW()`
          })
        }
      }

      // F. Actualizar preventa a 'PROCESADO' si venía de preventa
      if (preventa_id) {
        await tx
          .update(schema.pre_ventas)
          .set({
            estado: 'PROCESADO',
            ...(isUUID(resolvedClienteId) ? { cliente_id: resolvedClienteId } : {}),
            updated_at: sql`NOW()`
          })
          .where(eq(schema.pre_ventas.id, preventa_id))
      }

      // G. Actualizar cotización a 'CONVERTIDA' si venía de cotización (R40B)
      if (cotizacion_id) {
        await tx
          .update(schema.cotizaciones)
          .set({
            estado: 'CONVERTIDA',
            venta_id: nuevaVenta.id,
            updated_at: sql`NOW()`
          })
          .where(eq(schema.cotizaciones.id, cotizacion_id))
      }

      return {
        ...nuevaVenta,
        numero: `${serieAsignada}-${String(correlativoAsignado).padStart(8, '0')}`,
        facturado: false,
        cuenta_por_cobrar_id: cuentaPorCobrar?.id || null
      }
    })
  }
}

module.exports = registrarVentaService
