'use strict'

const { eq, and, ne, desc, asc, sql, ilike, or, inArray, isNull } = require('drizzle-orm')
const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { getFactores, toVolumenVisual } = require('../../../utils/factores')

class GuiasRepository {
  async listarGuias({
    branchId,
    fechaDesde,
    fechaHasta,
    tipoComprobanteId,
    estado,
    estadoSunat,
    q,
    page = 1,
    limit = 100,
  }) {
    const conditions = [eq(schema.guias_remision.branch_id, branchId)]

    if (tipoComprobanteId) {
      conditions.push(eq(schema.guias_remision.tipo_comprobante_id, String(tipoComprobanteId)))
    }
    if (estado) {
      conditions.push(eq(schema.guias_remision.estado, String(estado).toUpperCase()))
    }
    if (estadoSunat) {
      conditions.push(eq(schema.guias_remision.estado_sunat, String(estadoSunat).toUpperCase()))
    }
    if (fechaDesde) {
      conditions.push(sql`DATE((${schema.guias_remision.fecha_emision}) AT TIME ZONE 'America/Lima') >= ${fechaDesde}::date`)
    }
    if (fechaHasta) {
      conditions.push(sql`DATE((${schema.guias_remision.fecha_emision}) AT TIME ZONE 'America/Lima') <= ${fechaHasta}::date`)
    }
    if (q && String(q).trim()) {
      const term = `%${String(q).trim()}%`
      conditions.push(
        or(
          ilike(schema.guias_remision.serie, term),
          sql`CAST(${schema.guias_remision.correlativo} AS TEXT) ILIKE ${term}`,
          ilike(schema.clientes.nombre_razon_social, term),
          ilike(schema.clientes.numero_documento, term),
          ilike(schema.vehiculos.placa, term),
          ilike(schema.conductores.nombres, term),
          ilike(schema.transportistas.razon_social, term)
        )
      )
    }

    const safeLimit = Math.min(200, Math.max(1, Number(limit) || 100))
    const offset = (Math.max(1, Number(page) || 1) - 1) * safeLimit

    return db
      .select({
        id: schema.guias_remision.id,
        branch_id: schema.guias_remision.branch_id,
        venta_id: schema.guias_remision.venta_id,
        venta_serie: schema.ventas.serie,
        venta_correlativo: schema.ventas.correlativo,
        cliente_id: schema.guias_remision.cliente_id,
        cliente_nombre: schema.clientes.nombre_razon_social,
        cliente_documento: schema.clientes.numero_documento,
        cliente_tipo_doc: schema.clientes.tipo_documento_id,
        usuario_id: schema.guias_remision.usuario_id,
        usuario_nombre: schema.usuarios.nombre,
        almacen_origen_id: schema.guias_remision.almacen_origen_id,
        almacen_nombre: schema.almacenes.nombre,
        caja_turno_id: schema.guias_remision.caja_turno_id,
        vehiculo_id: schema.guias_remision.vehiculo_id,
        vehiculo_placa: schema.vehiculos.placa,
        vehiculo_descripcion: schema.vehiculos.descripcion,
        conductor_id: schema.guias_remision.conductor_id,
        conductor_nombre: schema.conductores.nombres,
        conductor_documento: schema.conductores.numero_documento,
        conductor_licencia: schema.conductores.licencia_conducir,
        transportista_id: schema.guias_remision.transportista_id,
        transportista_ruc: schema.transportistas.ruc,
        transportista_razon_social: schema.transportistas.razon_social,
        transportista_mtc: schema.guias_remision.transportista_mtc,
        tipo_comprobante_id: schema.guias_remision.tipo_comprobante_id,
        serie: schema.guias_remision.serie,
        correlativo: schema.guias_remision.correlativo,
        fecha_emision: schema.guias_remision.fecha_emision,
        fecha_traslado: schema.guias_remision.fecha_traslado,
        peso: schema.guias_remision.peso,
        num_bultos: schema.guias_remision.num_bultos,
        motivo_traslado_id: schema.guias_remision.motivo_traslado_id,
        motivo_traslado_desc: schema.tipo_motivo_traslado.descripcion,
        descripcion_traslado: schema.guias_remision.descripcion_traslado,
        modalidad_transporte: schema.guias_remision.modalidad_transporte,
        ubigeo_partida: schema.guias_remision.ubigeo_partida,
        direccion_partida: schema.guias_remision.direccion_partida,
        ubigeo_llegada: schema.guias_remision.ubigeo_llegada,
        direccion_llegada: schema.guias_remision.direccion_llegada,
        estado: schema.guias_remision.estado,
        estado_sunat: schema.guias_remision.estado_sunat,
        xml_url: schema.guias_remision.xml_url,
        cdr_url: schema.guias_remision.cdr_url,
        pdf_url: schema.guias_remision.pdf_url,
        observacion: schema.guias_remision.observacion,
        motivo_anulacion: schema.guias_remision.motivo_anulacion,
        created_at: schema.guias_remision.created_at,
      })
      .from(schema.guias_remision)
      .leftJoin(schema.clientes, eq(schema.guias_remision.cliente_id, schema.clientes.id))
      .leftJoin(schema.almacenes, eq(schema.guias_remision.almacen_origen_id, schema.almacenes.id))
      .leftJoin(schema.usuarios, eq(schema.guias_remision.usuario_id, schema.usuarios.id))
      .leftJoin(schema.vehiculos, eq(schema.guias_remision.vehiculo_id, schema.vehiculos.id))
      .leftJoin(schema.conductores, eq(schema.guias_remision.conductor_id, schema.conductores.id))
      .leftJoin(schema.transportistas, eq(schema.guias_remision.transportista_id, schema.transportistas.id))
      .leftJoin(schema.tipo_motivo_traslado, eq(schema.guias_remision.motivo_traslado_id, schema.tipo_motivo_traslado.id))
      .leftJoin(schema.ventas, eq(schema.guias_remision.venta_id, schema.ventas.id))
      .where(and(...conditions))
      .orderBy(desc(schema.guias_remision.fecha_emision), desc(schema.guias_remision.created_at))
      .limit(safeLimit)
      .offset(offset)
  }

  async obtenerGuiaPorId({ branchId, guiaId }) {
    const rows = await db
      .select({
        id: schema.guias_remision.id,
        branch_id: schema.guias_remision.branch_id,
        venta_id: schema.guias_remision.venta_id,
        venta_serie: schema.ventas.serie,
        venta_correlativo: schema.ventas.correlativo,
        cliente_id: schema.guias_remision.cliente_id,
        cliente_nombre: schema.clientes.nombre_razon_social,
        cliente_documento: schema.clientes.numero_documento,
        cliente_tipo_doc: schema.clientes.tipo_documento_id,
        cliente_direccion: schema.clientes.direccion_1,
        usuario_id: schema.guias_remision.usuario_id,
        usuario_nombre: schema.usuarios.nombre,
        almacen_origen_id: schema.guias_remision.almacen_origen_id,
        almacen_nombre: schema.almacenes.nombre,
        almacen_direccion: schema.almacenes.direccion,
        sucursal_ruc: schema.sucursales.ruc,
        sucursal_razon_social: schema.sucursales.razon_social,
        sucursal_nombre: schema.sucursales.sucursal_nombre,
        sucursal_direccion: schema.sucursales.direccion,
        caja_turno_id: schema.guias_remision.caja_turno_id,
        vehiculo_id: schema.guias_remision.vehiculo_id,
        vehiculo_placa: schema.vehiculos.placa,
        vehiculo_descripcion: schema.vehiculos.descripcion,
        vehiculo_tipo: schema.vehiculos.tipo_vehiculo,
        conductor_id: schema.guias_remision.conductor_id,
        conductor_nombre: schema.conductores.nombres,
        conductor_documento: schema.conductores.numero_documento,
        conductor_licencia: schema.conductores.licencia_conducir,
        transportista_id: schema.guias_remision.transportista_id,
        transportista_ruc: schema.transportistas.ruc,
        transportista_razon_social: schema.transportistas.razon_social,
        transportista_mtc: schema.guias_remision.transportista_mtc,
        tipo_comprobante_id: schema.guias_remision.tipo_comprobante_id,
        serie: schema.guias_remision.serie,
        correlativo: schema.guias_remision.correlativo,
        fecha_emision: schema.guias_remision.fecha_emision,
        fecha_traslado: schema.guias_remision.fecha_traslado,
        peso: schema.guias_remision.peso,
        num_bultos: schema.guias_remision.num_bultos,
        motivo_traslado_id: schema.guias_remision.motivo_traslado_id,
        motivo_traslado_desc: schema.tipo_motivo_traslado.descripcion,
        descripcion_traslado: schema.guias_remision.descripcion_traslado,
        modalidad_transporte: schema.guias_remision.modalidad_transporte,
        ubigeo_partida: schema.guias_remision.ubigeo_partida,
        direccion_partida: schema.guias_remision.direccion_partida,
        ubigeo_llegada: schema.guias_remision.ubigeo_llegada,
        direccion_llegada: schema.guias_remision.direccion_llegada,
        estado: schema.guias_remision.estado,
        estado_sunat: schema.guias_remision.estado_sunat,
        xml_url: schema.guias_remision.xml_url,
        cdr_url: schema.guias_remision.cdr_url,
        pdf_url: schema.guias_remision.pdf_url,
        observacion: schema.guias_remision.observacion,
        motivo_anulacion: schema.guias_remision.motivo_anulacion,
        created_at: schema.guias_remision.created_at,
        updated_at: schema.guias_remision.updated_at,
      })
      .from(schema.guias_remision)
      .leftJoin(schema.clientes, eq(schema.guias_remision.cliente_id, schema.clientes.id))
      .leftJoin(schema.almacenes, eq(schema.guias_remision.almacen_origen_id, schema.almacenes.id))
      .leftJoin(schema.sucursales, eq(schema.guias_remision.branch_id, schema.sucursales.id))
      .leftJoin(schema.usuarios, eq(schema.guias_remision.usuario_id, schema.usuarios.id))
      .leftJoin(schema.vehiculos, eq(schema.guias_remision.vehiculo_id, schema.vehiculos.id))
      .leftJoin(schema.conductores, eq(schema.guias_remision.conductor_id, schema.conductores.id))
      .leftJoin(schema.transportistas, eq(schema.guias_remision.transportista_id, schema.transportistas.id))
      .leftJoin(schema.tipo_motivo_traslado, eq(schema.guias_remision.motivo_traslado_id, schema.tipo_motivo_traslado.id))
      .leftJoin(schema.ventas, eq(schema.guias_remision.venta_id, schema.ventas.id))
      .where(and(eq(schema.guias_remision.id, guiaId), eq(schema.guias_remision.branch_id, branchId)))
      .limit(1)

    const guia = rows[0]
    if (!guia) return null

    const ubigeoCodes = [guia.ubigeo_partida, guia.ubigeo_llegada].filter(Boolean)
    let ubigeoMap = new Map()
    if (ubigeoCodes.length > 0) {
      const ubRows = await db
        .select()
        .from(schema.ubigeo)
        .where(inArray(schema.ubigeo.codigo, ubigeoCodes))
      ubigeoMap = new Map(ubRows.map((u) => [u.codigo, `${u.departamento} - ${u.provincia} - ${u.distrito}`]))
    }

    const { factorVolumen } = await getFactores()
    const rawItems = await db
      .select({
        id: schema.detalle_guias_remision.id,
        producto_id: schema.detalle_guias_remision.producto_id,
        producto_nombre: schema.productos.nombre,
        producto_codigo: schema.productos.codigo,
        unidad_medida_id: schema.productos.unidad_medida_id,
        presentacion_id: schema.detalle_guias_remision.presentacion_id,
        presentacion_nombre: schema.presentaciones.nombre,
        presentacion_um: schema.presentaciones.unidad_medida_id,
        lote_id: schema.detalle_guias_remision.lote_id,
        codigo_lote: schema.lotes.codigo_lote,
        fecha_vencimiento: schema.lotes.fecha_vencimiento,
        cantidad_int: schema.detalle_guias_remision.cantidad,
        peso_total_int: schema.detalle_guias_remision.peso_total,
      })
      .from(schema.detalle_guias_remision)
      .leftJoin(schema.productos, eq(schema.detalle_guias_remision.producto_id, schema.productos.id))
      .leftJoin(schema.presentaciones, eq(schema.detalle_guias_remision.presentacion_id, schema.presentaciones.id))
      .leftJoin(schema.lotes, eq(schema.detalle_guias_remision.lote_id, schema.lotes.id))
      .where(eq(schema.detalle_guias_remision.guia_remision_id, guiaId))

    const items = rawItems.map((it) => ({
      ...it,
      cantidad: toVolumenVisual(it.cantidad_int, factorVolumen),
      peso_total: toVolumenVisual(it.peso_total_int || 0, factorVolumen),
    }))

    const auditoria = await this.listarAuditoria({ branchId, guiaId, limit: 50 })

    return {
      ...guia,
      ubigeo_partida_desc: ubigeoMap.get(guia.ubigeo_partida) || guia.ubigeo_partida,
      ubigeo_llegada_desc: ubigeoMap.get(guia.ubigeo_llegada) || guia.ubigeo_llegada,
      items,
      auditoria,
    }
  }

  async obtenerCatalogos({ branchId, empresaId }) {
    const [sucursalRows, almacenes, motivos, series, conductores, transportistas, ventasRecientes, clientesList, lotesList] = await Promise.all([
      db
        .select({
          id: schema.sucursales.id,
          empresa_id: schema.sucursales.empresa_id,
          ruc: schema.sucursales.ruc,
          razon_social: schema.sucursales.razon_social,
          nombre_comercial: schema.sucursales.nombre_comercial,
          sucursal_nombre: schema.sucursales.sucursal_nombre,
          direccion: schema.sucursales.direccion,
          ubigeo: schema.sucursales.ubigeo,
        })
        .from(schema.sucursales)
        .where(eq(schema.sucursales.id, branchId))
        .limit(1),
      db
        .select({
          id: schema.almacenes.id,
          nombre: schema.almacenes.nombre,
          direccion: schema.almacenes.direccion,
          codigo: schema.almacenes.codigo,
          es_principal: schema.almacenes.es_principal,
        })
        .from(schema.almacenes)
        .where(and(eq(schema.almacenes.branch_id, branchId), eq(schema.almacenes.activo, true)))
        .orderBy(desc(schema.almacenes.es_principal), asc(schema.almacenes.nombre)),
      db
        .select()
        .from(schema.tipo_motivo_traslado)
        .where(eq(schema.tipo_motivo_traslado.activo, true))
        .orderBy(asc(schema.tipo_motivo_traslado.id)),
      db
        .select({
          id: schema.caja_serie_correlativo.id,
          identificador_caja: schema.caja_serie_correlativo.identificador_caja,
          nombre: schema.caja_serie_correlativo.nombre,
          serie: schema.caja_serie_correlativo.serie,
          correlativo: schema.caja_serie_correlativo.correlativo,
          tipo_comprobante_id: schema.caja_serie_correlativo.tipo_comprobante_id,
          tipo_caja: schema.caja_serie_correlativo.tipo_caja,
        })
        .from(schema.caja_serie_correlativo)
        .where(
          and(
            eq(schema.caja_serie_correlativo.branch_id, branchId),
            eq(schema.caja_serie_correlativo.activo, true),
            inArray(schema.caja_serie_correlativo.tipo_comprobante_id, ['09', '31'])
          )
        )
        .orderBy(asc(schema.caja_serie_correlativo.tipo_comprobante_id), asc(schema.caja_serie_correlativo.serie)),
      db
        .select()
        .from(schema.conductores)
        .where(or(eq(schema.conductores.branch_id, branchId), isNull(schema.conductores.branch_id)))
        .orderBy(asc(schema.conductores.nombres)),
      db
        .select()
        .from(schema.transportistas)
        .where(
          and(
            eq(schema.transportistas.activo, true),
            or(eq(schema.transportistas.branch_id, branchId), isNull(schema.transportistas.branch_id))
          )
        )
        .orderBy(asc(schema.transportistas.razon_social)),
      db
        .select({
          id: schema.ventas.id,
          serie: schema.ventas.serie,
          correlativo: schema.ventas.correlativo,
          tipo_comprobante_id: schema.ventas.tipo_comprobante_id,
          cliente_id: schema.ventas.cliente_id,
          cliente_nombre: schema.clientes.nombre_razon_social,
          cliente_documento: schema.clientes.numero_documento,
          fecha_emision: schema.ventas.fecha_emision,
        })
        .from(schema.ventas)
        .leftJoin(schema.clientes, eq(schema.ventas.cliente_id, schema.clientes.id))
        .where(and(eq(schema.ventas.branch_id, branchId), ne(schema.ventas.estado, 'ANULADO')))
        .orderBy(desc(schema.ventas.fecha_emision))
        .limit(50),
      db
        .select({
          id: schema.clientes.id,
          tipo_documento_id: schema.clientes.tipo_documento_id,
          numero_documento: schema.clientes.numero_documento,
          nombre_razon_social: schema.clientes.nombre_razon_social,
          direccion_1: schema.clientes.direccion_1,
        })
        .from(schema.clientes)
        .orderBy(asc(schema.clientes.nombre_razon_social))
        .limit(500),
      db
        .select({
          id: schema.lotes.id,
          almacen_id: schema.lotes.almacen_id,
          producto_id: schema.lotes.producto_id,
          codigo_lote: schema.lotes.codigo_lote,
          fecha_vencimiento: schema.lotes.fecha_vencimiento,
          cantidad_disponible_int: schema.lotes.cantidad_disponible,
        })
        .from(schema.lotes)
        .where(eq(schema.lotes.branch_id, branchId))
        .orderBy(asc(schema.lotes.fecha_vencimiento), asc(schema.lotes.codigo_lote)),
    ])

    const sucursal = sucursalRows[0] || null
    const resolvedEmpresaId = empresaId || sucursal?.empresa_id || null

    const [vehiculos, productosRows] = await Promise.all([
      db
        .select()
        .from(schema.vehiculos)
        .where(
          resolvedEmpresaId
            ? or(eq(schema.vehiculos.empresa_id, resolvedEmpresaId), isNull(schema.vehiculos.empresa_id))
            : isNull(schema.vehiculos.empresa_id)
        )
        .orderBy(asc(schema.vehiculos.placa)),
      db
        .select({
          id: schema.productos.id,
          nombre: schema.productos.nombre,
          codigo: schema.productos.codigo,
          codigo_barra: schema.productos.codigo_barra,
          maneja_lotes: schema.productos.maneja_lotes,
          unidad_medida_id: schema.productos.unidad_medida_id,
        })
        .from(schema.productos)
        .where(
          and(
            eq(schema.productos.activo, true),
            resolvedEmpresaId
              ? or(eq(schema.productos.empresa_id, resolvedEmpresaId), isNull(schema.productos.empresa_id))
              : isNull(schema.productos.empresa_id)
          )
        )
        .orderBy(asc(schema.productos.nombre))
        .limit(500),
    ])

    const prodIds = productosRows.map((p) => p.id)
    let presentacionesMap = new Map()
    if (prodIds.length > 0) {
      const presRows = await db
        .select({
          id: schema.presentaciones.id,
          producto_uuid: schema.presentaciones.producto_uuid,
          nombre: schema.presentaciones.nombre,
          unidad_medida_id: schema.presentaciones.unidad_medida_id,
          multiplica_por: schema.presentaciones.multiplica_por,
        })
        .from(schema.presentaciones)
        .where(and(inArray(schema.presentaciones.producto_uuid, prodIds), eq(schema.presentaciones.activo, true)))

      for (const pr of presRows) {
        if (!presentacionesMap.has(pr.producto_uuid)) presentacionesMap.set(pr.producto_uuid, [])
        presentacionesMap.get(pr.producto_uuid).push(pr)
      }
    }

    const { factorVolumen } = await getFactores()
    const productos = productosRows.map((p) => ({
      ...p,
      presentaciones: presentacionesMap.get(p.id) || [],
    }))
    const lotes = lotesList.map((l) => ({
      ...l,
      cantidad_disponible: toVolumenVisual(l.cantidad_disponible_int, factorVolumen),
    }))

    let sucursalUbigeoDesc = null
    if (sucursal?.ubigeo) {
      const [ub] = await db.select().from(schema.ubigeo).where(eq(schema.ubigeo.codigo, sucursal.ubigeo)).limit(1)
      if (ub) sucursalUbigeoDesc = `${ub.departamento} - ${ub.provincia} - ${ub.distrito}`
    }

    return {
      sucursal: sucursal ? { ...sucursal, ubigeo_desc: sucursalUbigeoDesc } : null,
      almacenes,
      motivos_traslado: motivos,
      series,
      vehiculos,
      conductores,
      transportistas,
      ventas_recientes: ventasRecientes,
      clientes: clientesList,
      productos,
      lotes,
    }
  }

  async buscarUbigeo(q) {
    const clean = String(q || '').trim()
    if (!clean) {
      return db.select().from(schema.ubigeo).orderBy(asc(schema.ubigeo.codigo)).limit(25)
    }
    const term = `%${clean}%`
    return db
      .select()
      .from(schema.ubigeo)
      .where(
        or(
          ilike(schema.ubigeo.codigo, term),
          ilike(schema.ubigeo.departamento, term),
          ilike(schema.ubigeo.provincia, term),
          ilike(schema.ubigeo.distrito, term)
        )
      )
      .orderBy(asc(schema.ubigeo.departamento), asc(schema.ubigeo.provincia), asc(schema.ubigeo.distrito))
      .limit(30)
  }

  async obtenerVentaParaHidratar({ branchId, ventaId }) {
    const [venta] = await db
      .select({
        id: schema.ventas.id,
        branch_id: schema.ventas.branch_id,
        cliente_id: schema.ventas.cliente_id,
        cliente_nombre: schema.clientes.nombre_razon_social,
        cliente_documento: schema.clientes.numero_documento,
        cliente_direccion: schema.clientes.direccion_1,
        serie: schema.ventas.serie,
        correlativo: schema.ventas.correlativo,
        tipo_comprobante_id: schema.ventas.tipo_comprobante_id,
        estado: schema.ventas.estado,
      })
      .from(schema.ventas)
      .leftJoin(schema.clientes, eq(schema.ventas.cliente_id, schema.clientes.id))
      .where(and(eq(schema.ventas.id, ventaId), eq(schema.ventas.branch_id, branchId)))
      .limit(1)

    if (!venta) return null

    const { factorVolumen } = await getFactores()
    const rawDetalles = await db
      .select({
        id: schema.detalle_ventas.id,
        producto_id: schema.detalle_ventas.producto_id,
        producto_nombre: schema.productos.nombre,
        producto_codigo: schema.productos.codigo,
        maneja_lotes: schema.productos.maneja_lotes,
        presentacion_id: schema.detalle_ventas.presentacion_id,
        presentacion_nombre: schema.presentaciones.nombre,
        lote_id: schema.detalle_ventas.lote_id,
        codigo_lote: schema.lotes.codigo_lote,
        cantidad_int: schema.detalle_ventas.cantidad,
      })
      .from(schema.detalle_ventas)
      .leftJoin(schema.productos, eq(schema.detalle_ventas.producto_id, schema.productos.id))
      .leftJoin(schema.presentaciones, eq(schema.detalle_ventas.presentacion_id, schema.presentaciones.id))
      .leftJoin(schema.lotes, eq(schema.detalle_ventas.lote_id, schema.lotes.id))
      .where(eq(schema.detalle_ventas.venta_id, ventaId))

    return {
      ...venta,
      items: rawDetalles.map((d) => ({
        producto_id: d.producto_id,
        producto_nombre: d.producto_nombre,
        producto_codigo: d.producto_codigo,
        maneja_lotes: Boolean(d.maneja_lotes),
        presentacion_id: d.presentacion_id,
        presentacion_nombre: d.presentacion_nombre || 'PRINCIPAL',
        lote_id: d.lote_id,
        codigo_lote: d.codigo_lote,
        cantidad: toVolumenVisual(d.cantidad_int, factorVolumen),
      })),
    }
  }

  async listarConductores({ branchId }) {
    return db
      .select()
      .from(schema.conductores)
      .where(or(eq(schema.conductores.branch_id, branchId), isNull(schema.conductores.branch_id)))
      .orderBy(asc(schema.conductores.nombres))
  }

  async crearConductor(data) {
    const [created] = await db.insert(schema.conductores).values(data).returning()
    return created
  }

  async listarVehiculos({ empresaId }) {
    return db
      .select()
      .from(schema.vehiculos)
      .where(
        empresaId
          ? or(eq(schema.vehiculos.empresa_id, empresaId), isNull(schema.vehiculos.empresa_id))
          : isNull(schema.vehiculos.empresa_id)
      )
      .orderBy(asc(schema.vehiculos.placa))
  }

  async crearVehiculo(data) {
    const [created] = await db.insert(schema.vehiculos).values(data).returning()
    return created
  }

  async listarTransportistas({ branchId }) {
    return db
      .select()
      .from(schema.transportistas)
      .where(
        and(
          eq(schema.transportistas.activo, true),
          or(eq(schema.transportistas.branch_id, branchId), isNull(schema.transportistas.branch_id))
        )
      )
      .orderBy(asc(schema.transportistas.razon_social))
  }

  async crearTransportista(data) {
    const [created] = await db.insert(schema.transportistas).values(data).returning()
    return created
  }

  async insertarAuditoria(tx, data) {
    const executor = tx || db
    const [row] = await executor.insert(schema.auditoria_guias_remision).values(data).returning()
    return row
  }

  async listarAuditoria({ branchId, guiaId, limit = 100 }) {
    const conditions = [eq(schema.auditoria_guias_remision.branch_id, branchId)]
    if (guiaId) {
      conditions.push(eq(schema.auditoria_guias_remision.guia_remision_id, guiaId))
    }

    return db
      .select({
        id: schema.auditoria_guias_remision.id,
        branch_id: schema.auditoria_guias_remision.branch_id,
        guia_remision_id: schema.auditoria_guias_remision.guia_remision_id,
        serie: schema.guias_remision.serie,
        correlativo: schema.guias_remision.correlativo,
        tipo_comprobante_id: schema.guias_remision.tipo_comprobante_id,
        usuario_id: schema.auditoria_guias_remision.usuario_id,
        usuario_nombre: schema.usuarios.nombre,
        accion: schema.auditoria_guias_remision.accion,
        estado_anterior: schema.auditoria_guias_remision.estado_anterior,
        estado_nuevo: schema.auditoria_guias_remision.estado_nuevo,
        estado_sunat_anterior: schema.auditoria_guias_remision.estado_sunat_anterior,
        estado_sunat_nuevo: schema.auditoria_guias_remision.estado_sunat_nuevo,
        motivo: schema.auditoria_guias_remision.motivo,
        metadata: schema.auditoria_guias_remision.metadata,
        ip_origen: schema.auditoria_guias_remision.ip_origen,
        created_at: schema.auditoria_guias_remision.created_at,
      })
      .from(schema.auditoria_guias_remision)
      .leftJoin(schema.guias_remision, eq(schema.auditoria_guias_remision.guia_remision_id, schema.guias_remision.id))
      .leftJoin(schema.usuarios, eq(schema.auditoria_guias_remision.usuario_id, schema.usuarios.id))
      .where(and(...conditions))
      .orderBy(desc(schema.auditoria_guias_remision.created_at))
      .limit(Math.min(200, Math.max(1, Number(limit) || 100)))
  }
}

module.exports = new GuiasRepository()
