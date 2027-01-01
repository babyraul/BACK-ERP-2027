'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const kardexTributarioService = require('../../kardexTributario/services/kardexTributario.service')
const cuentasPorCobrarService = require('../../cuentasPorCobrar/services/cuentasPorCobrar.service')
const { eq, and, sql, inArray, desc } = require('drizzle-orm')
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
  toVolumenInt,
  normalizeVolumenInt
} = require('../../../utils/factores')

const isUUID = (str) =>
  Boolean(str && typeof str === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str))

const esMetodoCreditoPago = (p) =>
  String(p?.tipo_metodo_pago_id || p?.metodo_pago_id || '') === '4' ||
  String(p?.metodo || p?.metodo_nombre || '').toUpperCase().includes('CREDITO')

/**
 * Caso de Uso Especializado: Registro y Procesamiento Transaccional de Venta
 */
const registrarVentaService = {
  async procesarVenta(payload, { branchId, usuarioId, empresaId = null, ipOrigen = null, permisos = [], esSuperAdmin = false }) {
    const puedeSaltarMinimo = Boolean(
      esSuperAdmin || (Array.isArray(permisos) && permisos.includes('ventas.aplicar_tarifa_sin_minimo'))
    )
    const puedeAplicarDescuento = Boolean(
      esSuperAdmin || (Array.isArray(permisos) && permisos.includes('vender.aplicar_descuento'))
    )
    const {
      preventa_id,
      tipo_documento, // 'factura', 'boleta', 'vale'
      cliente_id,
      cliente_nuevo,
      placa,
      alias,
      observaciones,
      tipo_pago_id,
      es_credito,
      credito_config,
      cant_dias_credito,
      cant_cuotas,
      pagos = [],
      items = [],
      total = 0
    } = payload

    const pagosArr = Array.isArray(pagos) ? pagos : []
    if (pagosArr.some((p) => Number(p?.monto || 0) < 0 || Number.isNaN(Number(p?.monto || 0)))) {
      const error = new Error('No se permiten montos de pago negativos o inválidos (R169).')
      error.statusCode = 422
      throw error
    }

    const pagosCredito = pagosArr.filter(esMetodoCreditoPago)
    const pagosContado = pagosArr.filter((p) => !esMetodoCreditoPago(p))
    const esCredito = String(tipo_pago_id || '') === '2' || Boolean(es_credito) || pagosCredito.length > 0

    if (esCredito && pagosContado.length > 0) {
      const error = new Error('No se permite pago mixto entre Crédito y métodos al contado (R168).')
      error.statusCode = 422
      throw error
    }

    if (!branchId) {
      const error = new Error('El usuario no tiene una sucursal activa')
      error.statusCode = 400
      throw error
    }

    // Resolver/crear cliente nuevo si viene en payload
    let resolvedClienteId = isUUID(cliente_id) ? cliente_id : null
    if ((!resolvedClienteId || resolvedClienteId === '00000000-0000-0000-0000-000000000000') && cliente_nuevo) {
      const clienteResuelto = await clientesService.resolverOCrearCliente(db, cliente_nuevo, { empresaId })
      if (clienteResuelto?.id) {
        resolvedClienteId = clienteResuelto.id
      }
    }

    // Validar monto >= 700 para clientes anónimos (Regla Fiscal SUNAT RN-V03)
    let clienteDoc = null
    if (resolvedClienteId && isUUID(resolvedClienteId)) {
      clienteDoc = await ventasRepository.getClienteDoc(resolvedClienteId)
    }

    const esClienteGenerico = !clienteDoc || clienteDoc === '99999999' || clienteDoc === '00000000'
    const totalNum = Number(total || 0)
    if (totalNum >= 700 && esClienteGenerico && tipo_documento !== 'vale') {
      const error = new Error('Para montos mayores o iguales a S/. 700.00 SUNAT exige identificar al cliente con DNI o RUC.')
      error.statusCode = 422
      throw error
    }

    if (esCredito) {
      if (totalNum < 0 || (totalNum === 0 && items.length === 0)) {
        const error = new Error('El monto total de la venta al crédito debe ser mayor a S/ 0.00 (R169).')
        error.statusCode = 422
        throw error
      }
      if (!isUUID(resolvedClienteId) || esClienteGenerico) {
        const error = new Error('Para vender al crédito debe seleccionar un cliente real identificado (R167).')
        error.statusCode = 422
        throw error
      }
    }

    // Obtener turno activo del usuario en la sucursal (RN-V01 y RN-V02)
    const turnoActivo = await ventasRepository.getTurnoActivo(branchId, usuarioId)
    if (!turnoActivo) {
      const error = new Error('No tiene un turno de caja abierto para registrar ventas. Por favor aperture un turno en el módulo Caja.')
      error.statusCode = 400
      throw error
    }

    // Validación RN-V02: Cierre vencido a las 03:30 AM del día siguiente
    if (turnoActivo.fecha_apertura) {
      const fechaApertura = new Date(turnoActivo.fecha_apertura)
      const ahora = new Date()
      const limiteVencimiento = new Date(fechaApertura)
      limiteVencimiento.setDate(limiteVencimiento.getDate() + 1)
      limiteVencimiento.setHours(3, 30, 0, 0)

      if (ahora > limiteVencimiento) {
        const error = new Error('El turno de caja activo está vencido (límite superado: 03:30 AM del día siguiente). Debe realizar el arqueo y cierre de caja antes de continuar vendiendo.')
        error.statusCode = 400
        throw error
      }
    }

    // Validación de concurrencia: Si proviene de preventa, verificar que no esté ya PROCESADA
    if (preventa_id) {
      const pv = await ventasRepository.getPreventaEstado(preventa_id)
      if (pv && (pv.estado === 'PROCESADA' || pv.estado === 'PROCESADO')) {
        const error = new Error('Esta preventa ya ha sido procesada previamente. No se puede cobrar dos veces.')
        error.statusCode = 400
        throw error
      }
    }

    const tipoDocNormalized = String(tipo_documento || 'boleta').toLowerCase()
    const tipoComprobanteId =
      tipoDocNormalized === 'factura' ? '01' : tipoDocNormalized === 'boleta' ? '03' : 'VL'

    const empresaIdResuelta = empresaId || (await ventasRepository.getEmpresaIdByBranch(branchId))
    const permitirStockNegativo = empresaIdResuelta
      ? await ventasRepository.verificarConfiguracionEmpresa(empresaIdResuelta, 'VENDER_CON_STOCK_NEGATIVO')
      : false

    // Iniciar Transacción Atómica
    return db.transaction(async (tx) => {
      // A. Asignar Serie y Correlativo atómico con bloqueo pesimista FOR UPDATE
      const [serieConfig] = await tx
        .select()
        .from(schema.caja_serie_correlativo)
        .where(
          and(
            eq(schema.caja_serie_correlativo.branch_id, branchId),
            eq(schema.caja_serie_correlativo.tipo_comprobante_id, tipoComprobanteId),
            eq(schema.caja_serie_correlativo.activo, true)
          )
        )
        .limit(1)
        .for('update')

      if (!serieConfig) {
        const docNombre = tipoComprobanteId === '01' ? 'Factura' : tipoComprobanteId === '03' ? 'Boleta' : 'Vale'
        const error = new Error(
          `No existe una serie activa configurada en caja_serie_correlativo para el tipo de comprobante ${docNombre} (${tipoComprobanteId}) en esta sucursal.`
        )
        error.statusCode = 400
        throw error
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

      // Pre-cargar productos para asegurar su tipo_afectacion_igv real desde BD
      const prodIds = items.map((i) => i.producto_id).filter(isUUID)
      let prodsMap = {}
      if (prodIds.length > 0) {
        const prodsDb = await tx
          .select({
            id: schema.productos.id,
            nombre: schema.productos.nombre,
            tipo_tributo: schema.productos.tipo_tributo,
            es_combo: schema.productos.es_combo,
            activo: schema.productos.activo,
            es_vendible: schema.productos.es_vendible,
            es_facturable: schema.productos.es_facturable,
            es_producido: schema.productos.es_producido
          })
          .from(schema.productos)
          .where(inArray(schema.productos.id, prodIds))
        prodsDb.forEach((p) => {
          prodsMap[p.id] = {
            id: p.id,
            nombre: p.nombre,
            tipo_tributo: p.tipo_tributo,
            es_combo: p.es_combo,
            activo: p.activo,
            es_vendible: p.es_vendible,
            es_facturable: p.es_facturable,
            es_producido: p.es_producido
          }
        })
      }

      // R206: Validar flags de producto (activo, es_vendible, es_facturable vs tipoComprobante)
      for (const item of items) {
        if (item.producto_id && isUUID(item.producto_id)) {
          validarProductoParaVenta(prodsMap[item.producto_id], tipoComprobanteId)
        }
      }

      // Calcular bases fiscales mediante la utilidad centralizada Operaciones.js
      const itemsConAfectacion = items.map((item) => ({
        ...item,
        tipo_afectacion_igv: item.tipo_afectacion_igv || prodsMap[item.producto_id]?.tipo_tributo || '10'
      }))

      const totalesCalc = calcularTotalesVenta(itemsConAfectacion)
      const itemsProcesados = totalesCalc.itemsProcesados

      // R242 / R243 / R244: Validación estricta de descuentos (RBAC o token de supervisor, gratuidad y tope bruto)
      const tokensAutorizacionPorItem = new Map()
      for (const itemProc of itemsProcesados) {
        if (itemProc.descVisual > 0) {
          if (itemProc.isGratuito) {
            const error = new Error('Un producto gratuito no puede tener descuento.')
            error.statusCode = 422
            throw error
          }
          const importeBruto = Number(itemProc.cantVisual || 0) * Number(itemProc.precioVisual || 0)
          if (itemProc.descVisual >= importeBruto && importeBruto > 0) {
            const error = new Error('El descuento debe ser menor al importe bruto del producto.')
            error.statusCode = 400
            throw error
          }

          const origen = String(itemProc.descuento_origen || 'MANUAL').toUpperCase()
          const esAutomatico = origen === 'PREDEFINIDO' || origen === 'CLIENTE'
          if (!esAutomatico && !puedeAplicarDescuento) {
            const tokenRaw = String(itemProc.token_autorizacion || '').trim().toUpperCase()
            const tokenIdRaw = isUUID(itemProc.token_autorizacion_id) ? itemProc.token_autorizacion_id : null
            if (!tokenRaw && !tokenIdRaw) {
              const error = new Error('No cuenta con el permiso vender.aplicar_descuento ni con un código de autorización válido para aplicar descuentos.')
              error.statusCode = 403
              throw error
            }

            const tokRes = await tx.execute(sql`
              SELECT id, token, tipo_uso, usuario_autorizador_id, usuario_solicitante_id, es_fijo, max_usos, usos_actuales, estado, fecha_expiracion, activo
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
            const yaConsumidoPorEsteUsuario = Boolean(
              tok &&
              String(tok.estado || '').toUpperCase() === 'USADO' &&
              tok.usuario_solicitante_id === usuarioId
            )

            const tokenInvalido =
              !tok ||
              (tokTipo !== 'TODOS' && tokTipo !== 'DESCUENTO') ||
              (tok.fecha_expiracion && new Date(tok.fecha_expiracion) < new Date() && !yaConsumidoPorEsteUsuario) ||
              (!yaConsumidoPorEsteUsuario && (
                !tok.activo ||
                (String(tok.estado || '').toUpperCase() === 'USADO' && !tok.es_fijo) ||
                (tok.max_usos !== null && tok.max_usos !== undefined && Number(tok.usos_actuales || 0) >= Number(tok.max_usos))
              ))

            if (tokenInvalido) {
              const error = new Error('El código de autorización de descuento es inválido, expiró o alcanzó su límite de usos.')
              error.statusCode = 403
              throw error
            }

            tokensAutorizacionPorItem.set(itemProc, { ...tok, yaConsumidoPorEsteUsuario })
          }
        }
      }

      const gravadasTotalCalc = totalesCalc.gravado
      const igvTotalCalc = totalesCalc.igv
      const exoneradasTotalCalc = totalesCalc.exonerado
      const inafectasTotalCalc = totalesCalc.inafecto
      const gratuitasTotalCalc = totalesCalc.gratuito

      const totalVisual = Number(total || 0) > 0 ? Number(total) : totalesCalc.total

      const gravadasInt = Math.round(gravadasTotalCalc * factorPrecio)
      const exoneradasInt = Math.round(exoneradasTotalCalc * factorPrecio)
      const inafectasInt = Math.round(inafectasTotalCalc * factorPrecio)
      const gratuitasInt = Math.round(gratuitasTotalCalc * factorPrecio)
      const igvInt = Math.round(igvTotalCalc * factorPrecio)
      const totalVentaInt = Math.round(totalVisual * factorPrecio)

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
            estado_credito: schema.clientes.estado_credito,
            limite_credito_int: schema.clientes.limite_credito_int,
            saldo_utilizado_int: schema.clientes.saldo_utilizado_int,
            dias_credito_pactado: schema.clientes.dias_credito_pactado,
            cantidad_cuotas: schema.clientes.cantidad_cuotas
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
          total_venta: totalVentaInt,
          observacion_venta: observaciones || null,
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

      // C. Insertar detalle de venta y registrar movimiento de stock
      for (const item of itemsProcesados) {
        let presId = item.presentacion_id
        let presRow = null
        let multiplicaPor = 1

        if (presId) {
          const [presInfo] = await tx
            .select({
              id: schema.presentaciones.id,
              multiplica_por: schema.presentaciones.multiplica_por,
              precio_venta: schema.presentaciones.precio_venta,
              precio_mayor: schema.presentaciones.precio_mayor,
              precio_especial: schema.presentaciones.precio_especial,
              cantidad_minima_mayor: schema.presentaciones.cantidad_minima_mayor,
              cantidad_minima_especial: schema.presentaciones.cantidad_minima_especial
            })
            .from(schema.presentaciones)
            .where(and(eq(schema.presentaciones.id, presId), eq(schema.presentaciones.activo, true)))
            .limit(1)
          if (presInfo) {
            presRow = presInfo
            multiplicaPor = Math.max(1, Number(presInfo.multiplica_por || 1))
          } else {
            presId = null
          }
        }

        if (!presId && item.producto_id) {
          const [pres] = await tx
            .select({
              id: schema.presentaciones.id,
              multiplica_por: schema.presentaciones.multiplica_por,
              precio_venta: schema.presentaciones.precio_venta,
              precio_mayor: schema.presentaciones.precio_mayor,
              precio_especial: schema.presentaciones.precio_especial,
              cantidad_minima_mayor: schema.presentaciones.cantidad_minima_mayor,
              cantidad_minima_especial: schema.presentaciones.cantidad_minima_especial
            })
            .from(schema.presentaciones)
            .where(and(eq(schema.presentaciones.producto_uuid, item.producto_id), eq(schema.presentaciones.activo, true)))
            .orderBy(schema.presentaciones.multiplica_por, schema.presentaciones.created_at)
            .limit(1)
          presId = pres?.id || null
          presRow = pres || null
          multiplicaPor = Math.max(1, Number(pres?.multiplica_por || 1))
        }

        // R209: Prohibida creación al vuelo de presentaciones en ventas
        if (!presId || !presRow) {
          const err = new Error(
            `El producto "${prodsMap[item.producto_id]?.nombre || item.producto_id}" no tiene una presentación activa configurada (R209).`
          )
          err.statusCode = 409
          throw err
        }

        const cantVisual = item.cantVisual
        const { tarifa_aplicada: tarifaAplicada } = resolverTarifaPresentacion(
          {
            precio_venta: Number(presRow.precio_venta || 0) / factorPrecio,
            precio_mayor: Number(presRow.precio_mayor || 0) / factorPrecio,
            precio_especial: Number(presRow.precio_especial || 0) / factorPrecio,
            cantidad_minima_mayor: Number(presRow.cantidad_minima_mayor || 0),
            cantidad_minima_especial: Number(presRow.cantidad_minima_especial || 0)
          },
          cantVisual,
          item.tarifa_aplicada || item.tarifa || null,
          { puedeSaltarMinimo }
        )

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
            tipo_afectacion_igv: item.afectacionNum
          })
          .returning()

        // R242 / R244: Registrar auditoría de descuento cuando descInt > 0
        if (descInt > 0) {
          const importeBruto = Number(cantVisual || 0) * Number(item.precioVisual || 0)
          const porcentajeEfectivo = importeBruto > 0
            ? Number(((item.descVisual / importeBruto) * 100).toFixed(2))
            : 0
          const origenDescuento = String(item.descuento_origen || 'MANUAL').toUpperCase().slice(0, 30)
          const tipoCalculoDescuento = String(item.descuento_tipo || 'MONTO').toUpperCase().slice(0, 20)
          const motivoDescuento = item.descuento_motivo ? String(item.descuento_motivo).trim().slice(0, 300) : null
          const tokAutorizado = tokensAutorizacionPorItem.get(item) || null

          if (tokAutorizado && !tokAutorizado.yaConsumidoPorEsteUsuario) {
            const nuevosUsos = Number(tokAutorizado.usos_actuales || 0) + 1
            const agotarToken = !tokAutorizado.es_fijo || (tokAutorizado.max_usos !== null && tokAutorizado.max_usos !== undefined && nuevosUsos >= Number(tokAutorizado.max_usos))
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
            tokAutorizado.usos_actuales = nuevosUsos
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
              ${descInt},
              ${porcentajeEfectivo},
              ${motivoDescuento},
              ${tokAutorizado?.id || null},
              ${tokAutorizado?.usuario_autorizador_id || null}
            )
          `)
        }

        // D. Descontar stock de combos o productos individuales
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
          // ES UN COMBO: Se descuenta el stock de cada sub-producto componente y se audita en combo_detalle_ventas
          for (const comp of componentes) {
            const cantCompItem = Number(comp.cantidad || 1)
            const multiplicaComp = Math.max(1, Number(comp.comp_multiplica_por || 1))
            const cantCompTotalVisual = cantVisual * cantCompItem
            const cantCompTotalBaseVisual = cantCompTotalVisual * multiplicaComp
            const cantCompInt = toVolumenInt(cantCompTotalVisual, factorVolumen)
            const cantCompBaseInt = toVolumenInt(cantCompTotalBaseVisual, factorVolumen)

            let nuevoSaldoBaseCompInt
            if (almacen && comp.comp_producto_uuid && comp.presentacion_componente_id) {
              if (typeof tx.execute === 'function') {
                await stockRepository.acquireProductStockLock(tx, almacen.id, comp.comp_producto_uuid)
              }

              const stockCompRows = await tx
                .select()
                .from(schema.stock_actual)
                .where(
                  and(
                    eq(schema.stock_actual.branch_id, branchId),
                    eq(schema.stock_actual.almacen_id, almacen.id),
                    eq(schema.stock_actual.producto_id, comp.comp_producto_uuid)
                  )
                )
                .for('update')

              const resComp = await stockRepository.descontarStockActualTx(tx, {
                stockRows: stockCompRows,
                cantidadBaseInt: cantCompBaseInt,
                presentacionId: comp.presentacion_componente_id,
                factorVolumen,
                nombreProducto: comp.prod_nombre || 'componente de combo',
                permitirStockNegativo,
                branchId,
                almacenId: almacen.id,
                productoId: comp.comp_producto_uuid
              })
              nuevoSaldoBaseCompInt = resComp.nuevoSaldoTotalInt

              // Registrar movimiento en Kárdex
              const [movStock] = await tx
                .insert(schema.stock)
                .values({
                  producto_id: comp.comp_producto_uuid,
                  presentacion_id: comp.presentacion_componente_id,
                  lotes_id: null,
                  cantidad: cantCompInt,
                  multiplica_por: multiplicaComp,
                  cantidad_base: cantCompBaseInt,
                  saldo: nuevoSaldoBaseCompInt,
                  documento_id: nuevaVenta.id,
                  documento: numeroComprobante,
                  tipo_mov: 2, // Salida por venta
                  concepto: `VENTA COMBO (${item.nombre_completo || 'COMBO'}) - ${numeroComprobante}`,
                  usuario_id: usuarioId,
                  branch_id: branchId,
                  almacen_id: almacen.id
                })
                .returning({ id: schema.stock.id })

              const costoUnitarioBase = (Number(comp.comp_precio_costo || 0) / (factorPrecio * multiplicaComp)).toFixed(6)
              const costoTotalSnapshot = Math.round(Number(costoUnitarioBase) * cantCompTotalBaseVisual * factorPrecio)
              const precioProporcionalHistorico = Math.round(Number(comp.precio_final || 0) * cantVisual)

              await tx.insert(schema.combo_detalle_ventas).values({
                branch_id: branchId,
                detalle_venta_id: nuevoDetalleVenta.id,
                producto_componente_id: comp.comp_producto_uuid,
                presentacion_componente_id: comp.presentacion_componente_id,
                producto_nombre_snapshot: comp.prod_nombre || 'COMPONENTE',
                presentacion_nombre_snapshot: comp.comp_nombre || 'PRINCIPAL',
                lote_id: null,
                stock_movimiento_id: movStock.id,
                cantidad_base: cantCompBaseInt,
                multiplica_por_snapshot: multiplicaComp,
                costo_unitario_base_snapshot: String(costoUnitarioBase),
                costo_total_snapshot: costoTotalSnapshot,
                precio_proporcional_historico: precioProporcionalHistorico
              })
            }
          }

          // Registrar movimiento en Kárdex y saldo para el propio combo
          if (almacen && item.producto_id && presId) {
            if (typeof tx.execute === 'function') {
              await stockRepository.acquireProductStockLock(tx, almacen.id, item.producto_id)
            }

            const stockComboRows = await tx
              .select()
              .from(schema.stock_actual)
              .where(
                and(
                  eq(schema.stock_actual.branch_id, branchId),
                  eq(schema.stock_actual.almacen_id, almacen.id),
                  eq(schema.stock_actual.producto_id, item.producto_id)
                )
              )
              .for('update')

            const saldoComboAnteriorInt = stockComboRows.reduce(
              (acc, r) => acc + normalizeVolumenInt(r.saldo_actual, factorVolumen),
              0
            )

            let nuevoSaldoComboTotalInt = Math.max(0, saldoComboAnteriorInt - cantidadBaseInt)
            if (saldoComboAnteriorInt >= cantidadBaseInt || permitirStockNegativo) {
              const resCombo = await stockRepository.descontarStockActualTx(tx, {
                stockRows: stockComboRows,
                cantidadBaseInt,
                presentacionId: presId,
                factorVolumen,
                nombreProducto: prodsMap[item.producto_id]?.nombre || item.nombre || item.nombre_completo || 'combo',
                permitirStockNegativo,
                branchId,
                almacenId: almacen.id,
                productoId: item.producto_id
              })
              nuevoSaldoComboTotalInt = resCombo.nuevoSaldoTotalInt
            }

            await tx.insert(schema.stock).values({
              producto_id: item.producto_id,
              presentacion_id: presId,
              lotes_id: null,
              cantidad: cantInt,
              multiplica_por: multiplicaPor,
              cantidad_base: cantidadBaseInt,
              saldo: nuevoSaldoComboTotalInt,
              documento_id: nuevaVenta.id,
              documento: numeroComprobante,
              tipo_mov: 2,
              concepto: `VENTA COMBO (${item.nombre_completo || 'COMBO'}) - ${numeroComprobante}`,
              usuario_id: usuarioId,
              branch_id: branchId,
              almacen_id: almacen.id
            })
          }
        } else {
          // PRODUCTO INDIVIDUAL: Actualizar stock_actual de este producto e insertar Kárdex
          if (almacen && item.producto_id && presId) {
            if (typeof tx.execute === 'function') {
              await stockRepository.acquireProductStockLock(tx, almacen.id, item.producto_id)
            }

            const stockProductoRows = await tx
              .select()
              .from(schema.stock_actual)
              .where(
                and(
                  eq(schema.stock_actual.branch_id, branchId),
                  eq(schema.stock_actual.almacen_id, almacen.id),
                  eq(schema.stock_actual.producto_id, item.producto_id)
                )
              )
              .for('update')

            const { nuevoSaldoTotalInt: nuevoSaldoBaseTotalInt } = await stockRepository.descontarStockActualTx(tx, {
              stockRows: stockProductoRows,
              cantidadBaseInt,
              presentacionId: presId,
              factorVolumen,
              nombreProducto: prodsMap[item.producto_id]?.nombre || item.nombre || item.nombre_completo || 'producto',
              permitirStockNegativo,
              branchId,
              almacenId: almacen.id,
              productoId: item.producto_id
            })

            const [stockVentaOp] = await tx
              .insert(schema.stock)
              .values({
                producto_id: item.producto_id,
                presentacion_id: presId,
                lotes_id: null,
                cantidad: cantInt,
                multiplica_por: multiplicaPor,
                cantidad_base: cantidadBaseInt,
                saldo: nuevoSaldoBaseTotalInt,
                documento_id: nuevaVenta.id,
                documento: numeroComprobante,
                tipo_mov: 2,
                concepto: `VENTA - ${numeroComprobante}`,
                usuario_id: usuarioId,
                branch_id: branchId,
                almacen_id: almacen.id
              })
              .returning({ id: schema.stock.id })

            // R98 / R109: Encolar salida tributaria en outbox (excluye automáticamente Vales VL)
            if (empresaId) {
              await kardexTributarioService.encolarEventoTx(tx, {
                empresaId,
                branchId,
                almacenId: almacen.id,
                productoId: item.producto_id,
                presentacionId: presId,
                multiplicaPor,
                stockOperativoId: stockVentaOp?.id || null,
                documentoId: nuevaVenta.id,
                tipoOrigen: 'VENTA',
                fechaDocumento: nuevaVenta.fecha_emision || null,
                tipoComprobanteId: nuevaVenta.tipo_comprobante_id,
                serieDocumento: nuevaVenta.serie,
                numeroDocumento: String(nuevaVenta.correlativo || ''),
                codigoOperacionSunat: '01',
                tipoMov: 2,
                cantidadPresentacion: cantInt,
                cantidadBase: cantidadBaseInt,
                concepto: `VENTA - ${numeroComprobante}`,
                usuarioId
              })
            }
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
        for (const p of pagosArr) {
          const montoInt = Math.round(Number(p.monto || 0) * factorPrecio)
          await tx.insert(schema.ventas_pagos).values({
            branch_id: branchId,
            venta_id: nuevaVenta.id,
            usuario_id: usuarioId,
            numero_cuota: 1,
            metodo_pago_id: String(p.tipo_metodo_pago_id || p.metodo_pago_id || '1'),
            monto: montoInt,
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
