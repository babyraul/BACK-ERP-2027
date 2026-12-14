'use strict'

const { eq, and, sql, inArray, or, isNull } = require('drizzle-orm')
const { db } = require('../../../db')
const schema = require('../../../db/schema')
const repository = require('../repositories/guias.repository')
const { getFactores, toVolumenInt } = require('../../../utils/factores')

const ESTADOS_SUNAT_VALIDOS = new Set(['REGISTRADO', 'PENDIENTE', 'ACEPTADO', 'RECHAZADO', 'ERROR'])

function appError(message, statusCode = 400, code = 'GUIAS_ERROR') {
  const err = new Error(message)
  err.statusCode = statusCode
  err.code = code
  return err
}

function getLimaTodayStr() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function normalizarTipoComprobante(raw) {
  const val = String(raw || '09').trim().toUpperCase()
  if (val === '09' || val === 'REMITENTE' || val === 'GRE') return '09'
  if (val === '31' || val === 'TRANSPORTISTA' || val === 'GRT') return '31'
  throw appError('tipo_comprobante_id inválido. Use 09 (Remitente) o 31 (Transportista) (R181).', 400, 'GUIAS_TIPO_INVALIDO')
}

function normalizarModalidadTransporte(raw) {
  const val = String(raw || '').trim().toUpperCase()
  if (val === '01' || val === 'PUBLICO' || val === 'PÚBLICO') return '01'
  if (val === '02' || val === 'PRIVADO') return '02'
  throw appError('modalidad_transporte inválida. Use 01 (Público) o 02 (Privado) (R183).', 400, 'GUIAS_MODALIDAD_INVALIDA')
}

function normalizarPlaca(placa) {
  return String(placa || '')
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .trim()
}

function validarPayloadGuia(payload = {}) {
  const tipoComprobanteId = normalizarTipoComprobante(payload.tipo_comprobante_id || payload.tipo_guia)
  const modalidadTransporte = normalizarModalidadTransporte(payload.modalidad_transporte)

  if (!payload.almacen_origen_id) {
    throw appError('almacen_origen_id es obligatorio (R181).', 400, 'GUIAS_ALMACEN_REQUERIDO')
  }
  if (!payload.cliente_id) {
    throw appError('cliente_id es obligatorio (R181).', 400, 'GUIAS_CLIENTE_REQUERIDO')
  }
  if (!payload.motivo_traslado_id) {
    throw appError('motivo_traslado_id es obligatorio (R44).', 400, 'GUIAS_MOTIVO_REQUERIDO')
  }

  if (modalidadTransporte === '02') {
    if (!payload.conductor_id) {
      throw appError('Para transporte PRIVADO (02) debe seleccionar un conductor (R183).', 400, 'GUIAS_CONDUCTOR_REQUERIDO')
    }
    if (!payload.vehiculo_id) {
      throw appError('Para transporte PRIVADO (02) debe seleccionar un vehículo (R183).', 400, 'GUIAS_VEHICULO_REQUERIDO')
    }
  } else if (modalidadTransporte === '01') {
    if (!payload.transportista_id) {
      throw appError('Para transporte PÚBLICO (01) debe seleccionar un transportista (R183).', 400, 'GUIAS_TRANSPORTISTA_REQUERIDO')
    }
  }

  const ubigeoPartida = String(payload.ubigeo_partida || '').trim()
  const ubigeoLlegada = String(payload.ubigeo_llegada || '').trim()
  if (!/^\d{6}$/.test(ubigeoPartida)) {
    throw appError('ubigeo_partida debe ser un código INEI válido de 6 dígitos (R184).', 400, 'GUIAS_UBIGEO_PARTIDA_INVALIDO')
  }
  if (!/^\d{6}$/.test(ubigeoLlegada)) {
    throw appError('ubigeo_llegada debe ser un código INEI válido de 6 dígitos (R184).', 400, 'GUIAS_UBIGEO_LLEGADA_INVALIDO')
  }

  const direccionPartida = String(payload.direccion_partida || '').trim()
  const direccionLlegada = String(payload.direccion_llegada || '').trim()
  if (!direccionPartida) {
    throw appError('direccion_partida es obligatoria (R184).', 400, 'GUIAS_DIR_PARTIDA_REQUERIDA')
  }
  if (!direccionLlegada) {
    throw appError('direccion_llegada es obligatoria (R184).', 400, 'GUIAS_DIR_LLEGADA_REQUERIDA')
  }

  const fechaEmisionDate = String(payload.fecha_emision || getLimaTodayStr()).slice(0, 10)
  const fechaTraslado = String(payload.fecha_traslado || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaEmisionDate)) {
    throw appError('fecha_emision tiene formato inválido (YYYY-MM-DD).', 400, 'GUIAS_FECHA_EMISION_INVALIDA')
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaTraslado)) {
    throw appError('fecha_traslado es obligatoria con formato YYYY-MM-DD (R184).', 400, 'GUIAS_FECHA_TRASLADO_INVALIDA')
  }
  if (fechaTraslado < fechaEmisionDate) {
    throw appError('fecha_traslado no puede ser anterior a fecha_emision (R184).', 400, 'GUIAS_FECHA_TRASLADO_MENOR')
  }

  const pesoNum = Number(payload.peso)
  if (!Number.isFinite(pesoNum) || pesoNum <= 0) {
    throw appError('peso total debe ser mayor a 0 (R184).', 400, 'GUIAS_PESO_INVALIDO')
  }
  const pesoStr = Number(pesoNum.toFixed(2)).toString().slice(0, 10)

  const numBultos = Number(payload.num_bultos)
  if (!Number.isInteger(numBultos) || numBultos < 1) {
    throw appError('num_bultos debe ser un entero mayor o igual a 1 (R184).', 400, 'GUIAS_BULTOS_INVALIDO')
  }

  const items = Array.isArray(payload.items) ? payload.items : []
  if (items.length === 0) {
    throw appError('Debe incluir al menos un ítem en el detalle de la guía (R181, R184).', 400, 'GUIAS_ITEMS_REQUERIDOS')
  }

  for (let i = 0; i < items.length; i += 1) {
    const it = items[i]
    if (!it?.producto_id) {
      throw appError(`El ítem #${i + 1} requiere producto_id (R184).`, 400, 'GUIAS_ITEM_PRODUCTO_REQUERIDO')
    }
    const cant = Number(it.cantidad)
    if (!Number.isFinite(cant) || cant <= 0) {
      throw appError(`El ítem #${i + 1} requiere una cantidad mayor a 0 (R184).`, 400, 'GUIAS_ITEM_CANTIDAD_INVALIDA')
    }
    if (it.peso_total !== undefined && it.peso_total !== null && it.peso_total !== '') {
      const pItem = Number(it.peso_total)
      if (!Number.isFinite(pItem) || pItem < 0) {
        throw appError(`El ítem #${i + 1} tiene peso_total inválido.`, 400, 'GUIAS_ITEM_PESO_INVALIDO')
      }
    }
  }

  const hasSerieCaja = Boolean(payload.caja_serie_id || payload.identificador_caja)
  if (!hasSerieCaja) {
    const serieManual = String(payload.serie || '').trim().toUpperCase()
    const corrManual = Number(payload.correlativo)
    if (!serieManual || !Number.isInteger(corrManual) || corrManual < 1) {
      throw appError('Debe seleccionar una serie de caja o especificar serie y correlativo manuales (R182).', 400, 'GUIAS_SERIE_REQUERIDA')
    }
  }

  return {
    tipoComprobanteId,
    modalidadTransporte,
    ubigeoPartida,
    ubigeoLlegada,
    direccionPartida,
    direccionLlegada,
    fechaEmisionDate,
    fechaTraslado,
    pesoStr,
    numBultos,
    items,
  }
}

function validarAnulacionGuia(guia, motivo) {
  if (!guia) {
    throw appError('Guía de remisión no encontrada.', 404, 'GUIAS_NO_ENCONTRADA')
  }
  if (guia.estado === 'ANULADO') {
    throw appError('La guía de remisión ya se encuentra anulada.', 409, 'GUIAS_YA_ANULADA')
  }
  const cleanMotivo = String(motivo || '').trim()
  if (!cleanMotivo) {
    throw appError('Debe especificar el motivo de anulación (R186).', 400, 'GUIAS_MOTIVO_ANULACION_REQUERIDO')
  }
  if (guia.estado_sunat === 'ACEPTADO' && cleanMotivo.length < 10) {
    throw appError(
      'La guía está ACEPTADA por SUNAT; el motivo de anulación/baja debe tener al menos 10 caracteres (R186).',
      400,
      'GUIAS_MOTIVO_ANULACION_CORTO'
    )
  }
  return cleanMotivo
}

async function listarGuias(params) {
  return repository.listarGuias(params)
}

async function obtenerGuiaPorId(params) {
  const guia = await repository.obtenerGuiaPorId(params)
  if (!guia) {
    throw appError('Guía de remisión no encontrada.', 404, 'GUIAS_NO_ENCONTRADA')
  }
  return guia
}

async function obtenerCatalogos(params) {
  return repository.obtenerCatalogos(params)
}

async function buscarUbigeo(q) {
  return repository.buscarUbigeo(q)
}

async function obtenerVentaParaHidratar({ branchId, ventaId }) {
  const venta = await repository.obtenerVentaParaHidratar({ branchId, ventaId })
  if (!venta) {
    throw appError('Venta no encontrada en la sucursal activa (R185).', 404, 'GUIAS_VENTA_NO_ENCONTRADA')
  }
  if (venta.estado === 'ANULADO') {
    throw appError('No se puede generar una guía desde una venta ANULADA (R185).', 409, 'GUIAS_VENTA_ANULADA')
  }
  return venta
}

async function emitirGuia(payload, user, ip) {
  const branchId = user?.es_super_admin ? (payload.branchId || user.branch_id) : user?.branch_id
  if (!branchId) {
    throw appError('No se pudo determinar la sucursal activa (R181).', 400, 'GUIAS_BRANCH_REQUERIDO')
  }
  if (!user?.id) {
    throw appError('Usuario no autenticado.', 401, 'GUIAS_USUARIO_REQUERIDO')
  }

  const parsed = validarPayloadGuia(payload)
  const { factorVolumen } = await getFactores()

  try {
    return await db.transaction(async (tx) => {
      // 1. Verificar almacén origen, cliente, motivo traslado y ubigeos
      const [almacen] = await tx
        .select({ id: schema.almacenes.id, activo: schema.almacenes.activo })
        .from(schema.almacenes)
        .where(and(eq(schema.almacenes.id, payload.almacen_origen_id), eq(schema.almacenes.branch_id, branchId)))
        .limit(1)
      if (!almacen || !almacen.activo) {
        throw appError('El almacén de origen no existe o está inactivo en la sucursal activa (R183).', 404, 'GUIAS_ALMACEN_INVALIDO')
      }

      const [cliente] = await tx
        .select({ id: schema.clientes.id })
        .from(schema.clientes)
        .where(eq(schema.clientes.id, payload.cliente_id))
        .limit(1)
      if (!cliente) {
        throw appError('El cliente destinatario no existe (R183).', 404, 'GUIAS_CLIENTE_INVALIDO')
      }

      const [motivoRow] = await tx
        .select({ id: schema.tipo_motivo_traslado.id, activo: schema.tipo_motivo_traslado.activo })
        .from(schema.tipo_motivo_traslado)
        .where(eq(schema.tipo_motivo_traslado.id, String(payload.motivo_traslado_id)))
        .limit(1)
      if (!motivoRow || !motivoRow.activo) {
        throw appError('El motivo de traslado indicado no existe o está inactivo.', 400, 'GUIAS_MOTIVO_INVALIDO')
      }

      const ubigeos = await tx
        .select({ codigo: schema.ubigeo.codigo })
        .from(schema.ubigeo)
        .where(inArray(schema.ubigeo.codigo, [parsed.ubigeoPartida, parsed.ubigeoLlegada]))
      const ubSet = new Set(ubigeos.map((u) => u.codigo))
      if (!ubSet.has(parsed.ubigeoPartida)) {
        throw appError(`El ubigeo de partida ${parsed.ubigeoPartida} no existe en el catálogo INEI (R184).`, 400, 'GUIAS_UBIGEO_PARTIDA_NO_EXISTE')
      }
      if (!ubSet.has(parsed.ubigeoLlegada)) {
        throw appError(`El ubigeo de llegada ${parsed.ubigeoLlegada} no existe en el catálogo INEI (R184).`, 400, 'GUIAS_UBIGEO_LLEGADA_NO_EXISTE')
      }

      // 2. Validar venta vinculada (si aplica) sin duplicar stock (R185)
      if (payload.venta_id) {
        const [venta] = await tx
          .select({ id: schema.ventas.id, estado: schema.ventas.estado })
          .from(schema.ventas)
          .where(and(eq(schema.ventas.id, payload.venta_id), eq(schema.ventas.branch_id, branchId)))
          .limit(1)
        if (!venta) {
          throw appError('La venta vinculada no pertenece a esta sucursal (R185).', 404, 'GUIAS_VENTA_NO_ENCONTRADA')
        }
        if (venta.estado === 'ANULADO') {
          throw appError('No se puede vincular una guía a una venta ANULADA (R185).', 409, 'GUIAS_VENTA_ANULADA')
        }
      }

      // 3. Validar catálogos de transporte según modalidad (R183)
      let vehiculoId = null
      let conductorId = null
      let transportistaId = null

      if (parsed.modalidadTransporte === '02') {
        const [cond] = await tx
          .select({ id: schema.conductores.id })
          .from(schema.conductores)
          .where(
            and(
              eq(schema.conductores.id, payload.conductor_id),
              or(eq(schema.conductores.branch_id, branchId), isNull(schema.conductores.branch_id))
            )
          )
          .limit(1)
        if (!cond) {
          throw appError('El conductor seleccionado no existe o no pertenece a la sucursal (R183).', 404, 'GUIAS_CONDUCTOR_NO_ENCONTRADO')
        }

        const [veh] = await tx
          .select({ id: schema.vehiculos.id })
          .from(schema.vehiculos)
          .where(eq(schema.vehiculos.id, payload.vehiculo_id))
          .limit(1)
        if (!veh) {
          throw appError('El vehículo seleccionado no existe (R183).', 404, 'GUIAS_VEHICULO_NO_ENCONTRADO')
        }

        conductorId = cond.id
        vehiculoId = veh.id
      } else {
        const [transp] = await tx
          .select({ id: schema.transportistas.id, activo: schema.transportistas.activo })
          .from(schema.transportistas)
          .where(
            and(
              eq(schema.transportistas.id, payload.transportista_id),
              or(eq(schema.transportistas.branch_id, branchId), isNull(schema.transportistas.branch_id))
            )
          )
          .limit(1)
        if (!transp || !transp.activo) {
          throw appError('El transportista seleccionado no existe o está inactivo (R183).', 404, 'GUIAS_TRANSPORTISTA_NO_ENCONTRADO')
        }
        transportistaId = transp.id
      }

      // 4. Validar productos y lotes de los ítems (R184)
      const productoIds = [...new Set(parsed.items.map((it) => it.producto_id))]
      const prodRows = await tx
        .select({
          id: schema.productos.id,
          nombre: schema.productos.nombre,
          maneja_lotes: schema.productos.maneja_lotes,
          activo: schema.productos.activo,
        })
        .from(schema.productos)
        .where(inArray(schema.productos.id, productoIds))
      const prodMap = new Map(prodRows.map((p) => [p.id, p]))

      for (const it of parsed.items) {
        const prod = prodMap.get(it.producto_id)
        if (!prod || !prod.activo) {
          throw appError(`Producto inválido o inactivo en detalle (${it.producto_id}) (R184).`, 400, 'GUIAS_PRODUCTO_INVALIDO')
        }
        if (prod.maneja_lotes && !it.lote_id) {
          throw appError(`El producto "${prod.nombre}" maneja lotes y requiere lote_id (R184).`, 400, 'GUIAS_LOTE_REQUERIDO')
        }
      }

      // 5. Numeración atómica por serie de caja o manual (R182)
      let serie = null
      let correlativo = null

      if (payload.caja_serie_id) {
        const updated = await tx.execute(sql`
          UPDATE caja_serie_correlativo
          SET correlativo = COALESCE(correlativo, 0) + 1, sincronizado = FALSE, updated_at = NOW()
          WHERE id = ${payload.caja_serie_id}
            AND branch_id = ${branchId}
            AND tipo_comprobante_id = ${parsed.tipoComprobanteId}
            AND activo = TRUE
          RETURNING serie, correlativo
        `)
        const row = updated?.[0]
        if (!row) {
          throw appError('La serie de caja seleccionada no está activa o no corresponde al tipo de guía (R182).', 400, 'GUIAS_SERIE_INVALIDA')
        }
        serie = row.serie
        correlativo = Number(row.correlativo)
      } else if (payload.identificador_caja) {
        const updated = await tx.execute(sql`
          UPDATE caja_serie_correlativo
          SET correlativo = COALESCE(correlativo, 0) + 1, sincronizado = FALSE, updated_at = NOW()
          WHERE identificador_caja = ${payload.identificador_caja}
            AND branch_id = ${branchId}
            AND tipo_comprobante_id = ${parsed.tipoComprobanteId}
            AND activo = TRUE
          RETURNING serie, correlativo
        `)
        const row = updated?.[0]
        if (!row) {
          throw appError(
            `No existe una serie activa para la caja ${payload.identificador_caja} y comprobante ${parsed.tipoComprobanteId} (R182).`,
            400,
            'GUIAS_SERIE_NO_ENCONTRADA'
          )
        }
        serie = row.serie
        correlativo = Number(row.correlativo)
      } else {
        serie = String(payload.serie).trim().toUpperCase()
        correlativo = Number(payload.correlativo)
      }

      // 6. Caja turno (opcional; intenta vincular turno abierto del usuario)
      let cajaTurnoId = payload.caja_turno_id || null
      if (!cajaTurnoId) {
        const [turnoAbierto] = await tx
          .select({ id: schema.caja_turnos.id })
          .from(schema.caja_turnos)
          .where(
            and(
              eq(schema.caja_turnos.branch_id, branchId),
              eq(schema.caja_turnos.usuario_id, user.id),
              eq(schema.caja_turnos.estado, 'ABIERTA')
            )
          )
          .limit(1)
        cajaTurnoId = turnoAbierto?.id || null
      }

      const fechaEmisionTs = payload.fecha_emision && String(payload.fecha_emision).length > 10
        ? String(payload.fecha_emision)
        : `${parsed.fechaEmisionDate} 00:00:00`

      const [guiaCreada] = await tx
        .insert(schema.guias_remision)
        .values({
          branch_id: branchId,
          venta_id: payload.venta_id || null,
          cliente_id: payload.cliente_id,
          usuario_id: user.id,
          almacen_origen_id: payload.almacen_origen_id,
          caja_turno_id: cajaTurnoId,
          vehiculo_id: vehiculoId,
          conductor_id: conductorId,
          transportista_id: transportistaId,
          tipo_comprobante_id: parsed.tipoComprobanteId,
          serie,
          correlativo,
          fecha_emision: fechaEmisionTs,
          fecha_traslado: parsed.fechaTraslado,
          peso: parsed.pesoStr,
          num_bultos: parsed.numBultos,
          motivo_traslado_id: String(payload.motivo_traslado_id),
          descripcion_traslado: payload.descripcion_traslado ? String(payload.descripcion_traslado).trim().slice(0, 255) : null,
          modalidad_transporte: parsed.modalidadTransporte,
          ubigeo_partida: parsed.ubigeoPartida,
          direccion_partida: parsed.direccionPartida.slice(0, 255),
          ubigeo_llegada: parsed.ubigeoLlegada,
          direccion_llegada: parsed.direccionLlegada.slice(0, 255),
          transportista_mtc: payload.transportista_mtc ? String(payload.transportista_mtc).trim().slice(0, 50) : null,
          estado: 'EMITIDO',
          estado_sunat: 'REGISTRADO',
          observacion: payload.observacion ? String(payload.observacion).trim() : null,
          idempotency_key: payload.idempotencyKey || null,
          sincronizado: false,
        })
        .returning()

      const detalleRows = parsed.items.map((it) => ({
        guia_remision_id: guiaCreada.id,
        producto_id: it.producto_id,
        presentacion_id: it.presentacion_id || null,
        lote_id: it.lote_id || null,
        cantidad: toVolumenInt(it.cantidad, factorVolumen),
        peso_total: toVolumenInt(it.peso_total || 0, factorVolumen),
        sincronizado: false,
      }))

      await tx.insert(schema.detalle_guias_remision).values(detalleRows)

      await repository.insertarAuditoria(tx, {
        branch_id: branchId,
        guia_remision_id: guiaCreada.id,
        usuario_id: user.id,
        accion: 'EMITIR',
        estado_anterior: null,
        estado_nuevo: 'EMITIDO',
        estado_sunat_anterior: null,
        estado_sunat_nuevo: 'REGISTRADO',
        motivo: payload.observacion ? String(payload.observacion).trim() : 'Emisión de Guía de Remisión',
        metadata: {
          tipo_comprobante_id: parsed.tipoComprobanteId,
          serie,
          correlativo,
          modalidad_transporte: parsed.modalidadTransporte,
          venta_id: payload.venta_id || null,
          items_count: detalleRows.length,
        },
        ip_origen: ip || null,
      })

      return repository.obtenerGuiaPorId({ branchId, guiaId: guiaCreada.id })
    })
  } catch (err) {
    if (err.code === '23505') {
      throw appError('Conflicto de unicidad: ya existe una guía con esa serie y correlativo o Idempotency-Key (R182).', 409, 'GUIAS_DUPLICADA')
    }
    throw err
  }
}

async function actualizarEstadoSunat(guiaId, { estado_sunat, observacion, xml_url, cdr_url, pdf_url, branchId }, user, ip) {
  const nuevoEstadoSunat = String(estado_sunat || '').trim().toUpperCase()
  if (!ESTADOS_SUNAT_VALIDOS.has(nuevoEstadoSunat)) {
    throw appError(
      `estado_sunat inválido. Valores permitidos: ${[...ESTADOS_SUNAT_VALIDOS].join(', ')} (R186).`,
      400,
      'GUIAS_ESTADO_SUNAT_INVALIDO'
    )
  }

  return db.transaction(async (tx) => {
    const [guia] = await tx
      .select()
      .from(schema.guias_remision)
      .where(and(eq(schema.guias_remision.id, guiaId), eq(schema.guias_remision.branch_id, branchId)))
      .limit(1)

    if (!guia) {
      throw appError('Guía de remisión no encontrada.', 404, 'GUIAS_NO_ENCONTRADA')
    }

    await tx
      .update(schema.guias_remision)
      .set({
        estado_sunat: nuevoEstadoSunat,
        observacion: observacion !== undefined ? observacion : guia.observacion,
        xml_url: xml_url !== undefined ? xml_url : guia.xml_url,
        cdr_url: cdr_url !== undefined ? cdr_url : guia.cdr_url,
        pdf_url: pdf_url !== undefined ? pdf_url : guia.pdf_url,
        sincronizado: false,
        updated_at: new Date().toISOString(),
      })
      .where(eq(schema.guias_remision.id, guiaId))

    await repository.insertarAuditoria(tx, {
      branch_id: branchId,
      guia_remision_id: guiaId,
      usuario_id: user.id,
      accion: 'ACTUALIZAR_ESTADO_SUNAT',
      estado_anterior: guia.estado,
      estado_nuevo: guia.estado,
      estado_sunat_anterior: guia.estado_sunat,
      estado_sunat_nuevo: nuevoEstadoSunat,
      motivo: observacion ? String(observacion).trim() : `Actualización de estado SUNAT a ${nuevoEstadoSunat}`,
      ip_origen: ip || null,
    })

    return repository.obtenerGuiaPorId({ branchId, guiaId })
  })
}

async function anularGuia(guiaId, { motivo, branchId }, user, ip) {
  return db.transaction(async (tx) => {
    const [guia] = await tx
      .select()
      .from(schema.guias_remision)
      .where(and(eq(schema.guias_remision.id, guiaId), eq(schema.guias_remision.branch_id, branchId)))
      .limit(1)

    const cleanMotivo = validarAnulacionGuia(guia, motivo)

    await tx
      .update(schema.guias_remision)
      .set({
        estado: 'ANULADO',
        motivo_anulacion: cleanMotivo,
        sincronizado: false,
        updated_at: new Date().toISOString(),
      })
      .where(eq(schema.guias_remision.id, guiaId))

    await repository.insertarAuditoria(tx, {
      branch_id: branchId,
      guia_remision_id: guiaId,
      usuario_id: user.id,
      accion: 'ANULAR',
      estado_anterior: guia.estado,
      estado_nuevo: 'ANULADO',
      estado_sunat_anterior: guia.estado_sunat,
      estado_sunat_nuevo: guia.estado_sunat,
      motivo: cleanMotivo,
      ip_origen: ip || null,
    })

    return repository.obtenerGuiaPorId({ branchId, guiaId })
  })
}

async function crearConductor(payload, branchId) {
  const numeroDocumento = String(payload.numero_documento || '').trim()
  const nombres = String(payload.nombres || '').trim().toUpperCase()
  const licencia = String(payload.licencia_conducir || '').trim().toUpperCase()

  if (!numeroDocumento || !nombres || !licencia) {
    throw appError('numero_documento, nombres y licencia_conducir son obligatorios (R183).', 400, 'GUIAS_CONDUCTOR_INCOMPLETO')
  }

  return repository.crearConductor({
    branch_id: branchId,
    numero_documento: numeroDocumento,
    nombres,
    licencia_conducir: licencia,
    tipo_licencia: payload.tipo_licencia ? String(payload.tipo_licencia).trim() : null,
    fecha_vencimiento_licencia: payload.fecha_vencimiento_licencia || null,
    estado: 'ACTIVO',
    sincronizado: false,
  })
}

async function crearVehiculo(payload, empresaId) {
  const placa = normalizarPlaca(payload.placa)
  if (!placa || placa.length < 5) {
    throw appError('La placa del vehículo es obligatoria (mínimo 5 caracteres) (R183).', 400, 'GUIAS_PLACA_INVALIDA')
  }

  try {
    return await repository.crearVehiculo({
      empresa_id: empresaId || null,
      placa,
      descripcion: payload.descripcion ? String(payload.descripcion).trim() : null,
      es_propio: payload.es_propio !== undefined ? Boolean(payload.es_propio) : true,
      tipo_vehiculo: payload.tipo_vehiculo ? String(payload.tipo_vehiculo).trim().toUpperCase() : 'CAMION',
      sincronizado: false,
    })
  } catch (err) {
    if (err.code === '23505') {
      throw appError(`Ya existe un vehículo registrado con la placa ${placa}.`, 409, 'GUIAS_PLACA_DUPLICADA')
    }
    throw err
  }
}

async function crearTransportista(payload, branchId) {
  const ruc = String(payload.ruc || '').trim()
  const razonSocial = String(payload.razon_social || '').trim().toUpperCase()
  if (!/^\d{11}$/.test(ruc)) {
    throw appError('El RUC del transportista debe tener 11 dígitos (R183).', 400, 'GUIAS_TRANSPORTISTA_RUC_INVALIDO')
  }
  if (!razonSocial) {
    throw appError('La razón social del transportista es obligatoria (R183).', 400, 'GUIAS_TRANSPORTISTA_RAZON_REQUERIDA')
  }

  try {
    return await repository.crearTransportista({
      branch_id: branchId,
      ruc,
      razon_social: razonSocial,
      nombre_comercial: payload.nombre_comercial ? String(payload.nombre_comercial).trim().toUpperCase() : null,
      registro_mtc: payload.registro_mtc ? String(payload.registro_mtc).trim().toUpperCase() : null,
      direccion: payload.direccion ? String(payload.direccion).trim() : null,
      telefono: payload.telefono ? String(payload.telefono).trim() : null,
      email: payload.email ? String(payload.email).trim() : null,
      activo: true,
      sincronizado: false,
    })
  } catch (err) {
    if (err.code === '23505') {
      throw appError(`Ya existe un transportista registrado con RUC ${ruc}.`, 409, 'GUIAS_TRANSPORTISTA_DUPLICADO')
    }
    throw err
  }
}

module.exports = {
  normalizarTipoComprobante,
  normalizarModalidadTransporte,
  normalizarPlaca,
  validarPayloadGuia,
  validarAnulacionGuia,
  listarGuias,
  obtenerGuiaPorId,
  obtenerCatalogos,
  buscarUbigeo,
  obtenerVentaParaHidratar,
  emitirGuia,
  actualizarEstadoSunat,
  anularGuia,
  listarConductores: repository.listarConductores.bind(repository),
  crearConductor,
  listarVehiculos: repository.listarVehiculos.bind(repository),
  crearVehiculo,
  listarTransportistas: repository.listarTransportistas.bind(repository),
  crearTransportista,
  listarAuditoria: repository.listarAuditoria.bind(repository),
}
