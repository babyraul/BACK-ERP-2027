'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const permisosRepository = require('../repositories/permisos.repository')

const CRUD_ACTIONS = ['ver', 'crear', 'editar', 'eliminar']
const CODIGO_REGEX = /^[a-z0-9_-]+\.[a-z0-9_]+$/

/**
 * Catálogo oficial de Permisos Especiales del ERP (R10B, R36, R65, R81, R85, R94, R107)
 */
const CATALOGO_OFICIAL_ESPECIALES = [
  { modulos: ['STOCK'], codigo: 'stock.ver_kardex', nombre: 'Ver Kárdex de productos', descripcion: 'Permite abrir y consultar el historial de movimientos (Kárdex físico) por producto y presentación en Stock' },
  { modulos: ['KARDEX-TRIBUTARIO', 'STOCK'], codigo: 'kardex.ver_valorizado', nombre: 'Ver Kárdex Valorizado', descripcion: 'Permite visualizar costos unitarios, costos totales y saldos valorizados SUNAT 13.1' },
  { modulos: ['KARDEX-TRIBUTARIO', 'STOCK'], codigo: 'kardex.exportar_sunat', nombre: 'Exportar PLE 13.1 SUNAT', descripcion: 'Permite descargar el Registro de Inventario Permanente Valorizado Formato 13.1' },
  { modulos: ['KARDEX-TRIBUTARIO', 'STOCK'], codigo: 'kardex.cerrar_periodo', nombre: 'Cerrar periodo Kárdex', descripcion: 'Permite ejecutar cierre mensual contable de Kárdex Tributario con hash SHA-256' },
  { modulos: ['KARDEX-TRIBUTARIO', 'STOCK'], codigo: 'kardex.recalcular', nombre: 'Recalcular Kárdex Tributario', descripcion: 'Permite reprocesar excepciones outbox y recalcular productos por documentos rezagados' },
  { modulos: ['KARDEX-TRIBUTARIO', 'STOCK'], codigo: 'kardex.configurar_metodo', nombre: 'Configurar método de valuación', descripcion: 'Permite definir PEPS o PROMEDIO_PONDERADO al iniciar un ejercicio fiscal' },
  { modulos: ['KARDEX-TRIBUTARIO', 'STOCK'], codigo: 'kardex.conciliar', nombre: 'Conciliar Físico vs Tributario', descripcion: 'Permite consultar el reporte de brechas entre stock_actual y kardex_tributario_saldo' },

  { modulos: ['LISTCOMPRAS'], codigo: 'listcompras.anular', nombre: 'Anular compras y emitir NC', descripcion: 'Permite anular compras sin recepciones/pagos o registrar Notas de Crédito de compra (07)' },
  { modulos: ['LISTCOMPRAS'], codigo: 'listcompras.pagar', nombre: 'Registrar pago directo en compra', descripcion: 'Permite liquidar compras al contado o definir condiciones financieras de pago' },
  { modulos: ['LISTCOMPRAS'], codigo: 'listcompras.sire_sync', nombre: 'Sincronizar y conciliar SIRE', descripcion: 'Permite importar, conciliar y convertir registros de compras_sire SUNAT' },
  { modulos: ['LISTCOMPRAS'], codigo: 'listcompras.recepcionar', nombre: 'Recepcionar compras en almacén', descripcion: 'Permite generar ingresos a almacén desde compras o vincular guías en flujo inverso' },
  { modulos: ['LISTCOMPRAS'], codigo: 'listcompras.inserta_p_venta', nombre: 'Insertar P. Venta en productos nuevos (INSERTA_P_VENTA)', descripcion: 'Permite ingresar el precio de venta al crear productos nuevos desde una compra; sin este permiso se crean con precio_venta = 0 y es_vendible = false' },

  { modulos: ['CUEPAGAR'], codigo: 'cuepagar.pagar', nombre: 'Registrar pagos y abonos CxP', descripcion: 'Permite pagar cuotas, registrar abonos parciales y pagos masivos a proveedores' },
  { modulos: ['CUEPAGAR'], codigo: 'cuepagar.reprogramar', nombre: 'Reprogramar cuotas CxP', descripcion: 'Permite ajustar fechas y montos de cuotas pendientes' },
  { modulos: ['CUEPAGAR'], codigo: 'cuepagar.extornar', nombre: 'Extornar pagos CxP', descripcion: 'Permite anular/extornar pagos registrados con trazabilidad contable' },
  { modulos: ['CUEPAGAR'], codigo: 'cuepagar.pagar_desde_caja_turno', nombre: 'Pagar CxP desde Caja POS', descripcion: 'Permite usar origen_fondo = CAJA_TURNO para pagar obligaciones a proveedores' },

  { modulos: ['CAJA_CHICA', 'CAJA-CHICA'], codigo: 'caja_chica.ver', nombre: 'Ver caja chica y reportes', descripcion: 'Permite consultar sesiones, movimientos, reportes y auditoría de caja chica' },
  { modulos: ['CAJA_CHICA', 'CAJA-CHICA'], codigo: 'caja_chica.aperturar', nombre: 'Aperturar sesión de caja chica', descripcion: 'Permite aperturar sesiones operativas de caja chica' },
  { modulos: ['CAJA_CHICA', 'CAJA-CHICA'], codigo: 'caja_chica.gastar', nombre: 'Registrar egresos/gastos', descripcion: 'Permite registrar gastos menores con sustento en sesión abierta' },
  { modulos: ['CAJA_CHICA', 'CAJA-CHICA'], codigo: 'caja_chica.reembolsar', nombre: 'Registrar reposiciones/ingresos', descripcion: 'Permite registrar reembolsos y devoluciones al fondo de caja chica' },
  { modulos: ['CAJA_CHICA', 'CAJA-CHICA'], codigo: 'caja_chica.cerrar', nombre: 'Cerrar y arquear sesión', descripcion: 'Permite ejecutar el arqueo físico y cierre de sesión de caja chica' },
  { modulos: ['CAJA_CHICA', 'CAJA-CHICA'], codigo: 'caja_chica.anular', nombre: 'Anular movimientos de caja chica', descripcion: 'Permite anular lógicamente movimientos dentro de una sesión abierta' },
  { modulos: ['CAJA_CHICA', 'CAJA-CHICA'], codigo: 'caja_chica.administrar', nombre: 'Administrar fondos fijos y responsables', descripcion: 'Permite crear cajas chicas, ajustar fondo fijo y operar cajas de otros responsables' },
  { modulos: ['CAJA_CHICA', 'CAJA-CHICA'], codigo: 'caja_chica.ver_totales_cierre', nombre: 'Ver totales teóricos al cerrar caja chica', descripcion: 'Sin este permiso el responsable realiza Cierre a Ciegas en Caja Chica (R194)' },

  { modulos: ['CAJAS', 'CAJA'], codigo: 'caja.ver_totales_cierre', nombre: 'Ver totales teóricos al cerrar caja', descripcion: 'Sin este permiso el cajero realiza Cierre a Ciegas (R36)' },
  { modulos: ['CAJAS', 'CAJA'], codigo: 'caja.aperturar_caja', nombre: 'Aperturar caja', descripcion: 'Permite aperturar turnos de caja en el módulo de Gestión de Caja (R217)' },
  { modulos: ['CAJAS', 'CAJA'], codigo: 'caja.listar_cajas_abiertas', nombre: 'Listar cajas abiertas', descripcion: 'Permite visualizar las sesiones de caja abiertas de otros usuarios en la misma sucursal (R218)' },
  { modulos: ['CAJAS', 'CAJA'], codigo: 'caja.anular_movimiento', nombre: 'Anular movimiento', descripcion: 'Permite anular movimientos de gaveta registrados en un turno de caja abierto' },
  { modulos: ['CAJAS', 'CAJA'], codigo: 'caja.ver_auditoria', nombre: 'Ver auditoría', descripcion: 'Permite visualizar la pestaña y el historial de auditoría de un turno de caja' },
  { modulos: ['MOVALMACEN'], codigo: 'movalmacen.procesar', nombre: 'Procesar y despachar movimientos', descripcion: 'Permite procesar movimientos de almacén e impactar stock y CxP' },
  { modulos: ['MOVALMACEN'], codigo: 'movalmacen.aprobar', nombre: 'Recepcionar y revertir transferencias', descripcion: 'Permite confirmar recepción o revertir transferencias en tránsito entre almacenes' },
  { modulos: ['MOVALMACEN'], codigo: 'movalmacen.filtrar_sucursal', nombre: 'Filtrar movimientos por sucursal', descripcion: 'Permite consultar movimientos de almacenes de otras sucursales' },
  { modulos: ['MOVALMACEN'], codigo: 'movalmacen.modificar_precio_costo', nombre: 'Modificar precio de costo en ingreso', descripcion: 'Permite editar el precio de costo al registrar movimientos de almacén' },
  { modulos: ['MOVALMACEN'], codigo: 'movalmacen.modificar_precio_venta', nombre: 'Modificar precio de venta en ingreso', descripcion: 'Permite editar el precio de venta al registrar movimientos de almacén' },
  { modulos: ['EMPRESAS'], codigo: 'empresas.modulos', nombre: 'Asignar módulos y configuraciones a empresas', descripcion: 'Permite habilitar módulos contratados y banderas operativas por empresa' },
  { modulos: ['PRODUCTOS'], codigo: 'productos.vender_bajo_costo', nombre: 'Autorizar precio de venta bajo costo', descripcion: 'Permite guardar precios de venta menores al precio de costo cuando aplica restricción' },
  { modulos: ['PRODUCTOS'], codigo: 'productos.carga_masiva', nombre: 'Carga masiva de productos', descripcion: 'Permite validar e importar productos, presentaciones, precios y stock inicial masivamente desde Excel' },
  { modulos: ['LISTVENTAS'], codigo: 'listventas.incluir_vales', nombre: 'Incluir vales en Lista General', descripcion: 'Permite incluir y filtrar vales emitidos en la Lista General (R220)' },
  { modulos: ['LISTVENTAS'], codigo: 'listventas.ver_totales', nombre: 'Ver totales y exportar Lista General', descripcion: 'Permite ver tarjetas resumen de totales y exportar el reporte de Lista General a Excel' },
  { modulos: ['LISTVENTAS'], codigo: 'listventas.ver_columna_total', nombre: 'Ver columna Total y detalle en Lista General', descripcion: 'Permite visualizar columna Total, abrir detalle del comprobante y reimprimir historial completo' },
  { modulos: ['LISTVENTAS'], codigo: 'listventas.ver_info_pagos', nombre: 'Ver medios y montos de pago en Lista General', descripcion: 'Permite visualizar los medios y montos de pago en Lista General y su exportación' },

  { modulos: ['FACTURACION'], codigo: 'facturacion.cambiar_fechas', nombre: 'Cambiar fechas en Facturación Electrónica', descripcion: 'Permite filtrar comprobantes electrónicos por rangos de fechas distintos al día actual (R221)' },
  { modulos: ['FACTURACION'], codigo: 'facturacion.ver_columna_totales', nombre: 'Ver columna totales en Facturación Electrónica', descripcion: 'Permite visualizar la columna Total y detalle de montos en Facturación Electrónica (R221)' },
  { modulos: ['FACTURACION'], codigo: 'facturacion.ver_info_pagos', nombre: 'Ver info de pagos en Facturación Electrónica', descripcion: 'Permite visualizar los medios y montos de pago en Facturación Electrónica (R221)' },
  { modulos: ['FACTURACION'], codigo: 'facturacion.ver_totales', nombre: 'Ver totales en Facturación Electrónica', descripcion: 'Permite ver tarjetas resumen de totales en Facturación Electrónica (R221)' },
  { modulos: ['FACTURACION'], codigo: 'facturacion.exportar_reporte', nombre: 'Exportar reporte en Facturación Electrónica', descripcion: 'Permite ver y usar los botones de exportación de reportes (Excel/PDF) en Facturación Electrónica (R221)' },

  { modulos: ['LISTVALES', 'VALES'], codigo: 'vales.ver_totales', nombre: 'Ver totales y exportar vales', descripcion: 'Permite ver tarjetas resumen de totales y exportar el reporte de vales a Excel' },
  { modulos: ['LISTVALES', 'VALES'], codigo: 'vales.ver_columna_total', nombre: 'Ver columna Total y detalle en vales', descripcion: 'Permite visualizar columna Total y abrir detalle de vales de venta' },
  { modulos: ['LISTVALES', 'VALES'], codigo: 'vales.ver_info_pagos', nombre: 'Ver medios y montos de pago en vales', descripcion: 'Permite visualizar medios y montos de pago en vales de venta' },
  { modulos: ['LISTVALES', 'VALES'], codigo: 'vales.cambiar_fechas', nombre: 'Cambiar rango de fechas en vales', descripcion: 'Permite filtrar vales por rangos de fechas distintos al día actual' },

  { modulos: ['CUECOBRAR'], codigo: 'cuecobrar.cobrar', nombre: 'Registrar cobros y abonos CxC', descripcion: 'Permite cobrar cuotas, registrar abonos parciales y cobros masivos de clientes' },
  { modulos: ['CUECOBRAR'], codigo: 'cuecobrar.reprogramar', nombre: 'Reprogramar cuotas CxC', descripcion: 'Permite ajustar fechas y montos de cuotas pendientes de cobro' },
  { modulos: ['CUECOBRAR'], codigo: 'cuecobrar.extornar', nombre: 'Extornar cobros CxC', descripcion: 'Permite anular/extornar cobros registrados con trazabilidad contable' },
  { modulos: ['CUECOBRAR'], codigo: 'cuecobrar.cobrar_en_caja_turno', nombre: 'Cobrar CxC en Caja POS', descripcion: 'Permite usar destino_fondo = CAJA_TURNO para ingresar cobros de crédito en Caja POS' },
  { modulos: ['CUECOBRAR'], codigo: 'cuecobrar.gestionar_lineas_credito', nombre: 'Gestionar líneas de crédito de clientes', descripcion: 'Permite configurar tope de crédito, plazos máximos, bloqueo por vencidos y estado crediticio de clientes (R173)' },
  { modulos: ['PROMOCIONES'], codigo: 'promociones.configurar_politica', nombre: 'Configurar política de descuentos', descripcion: 'Permite configurar el tope % de descuento libre por empresa y el % general de descuento por cliente (R243)' },
  { modulos: ['COTIZACIONES'], codigo: 'cotizaciones.convertir', nombre: 'Convertir cotizaciones a venta', descripcion: 'Permite convertir cotizaciones vigentes o aprobadas en ventas desde el POS (R251)' },
  { modulos: ['COMUNICACIONES'], codigo: 'comunicaciones.enviar', nombre: 'Enviar mensajes WhatsApp', descripcion: 'Permite enviar y reintentar mensajes vía Evolution API (R150)' },
  { modulos: ['COMUNICACIONES'], codigo: 'comunicaciones.configurar', nombre: 'Configurar instancias Evolution API', descripcion: 'Permite administrar instancias y plantillas de mensajería WhatsApp (R149, R156)' },
  { modulos: ['VENTAS', 'VENDER', 'LISTVENTAS'], codigo: 'ventas.anular', nombre: 'Anular comprobantes de venta', descripcion: 'Permite ejecutar la anulación lógica y reversión de stock de ventas emitidas (R29)' },
  { modulos: ['VENTAS', 'VENDER'], codigo: 'ventas.aplicar_tarifa_sin_minimo', nombre: 'Aplicar tarifa mayor/especial sin cantidad mínima', descripcion: 'Permite aplicar manualmente precio_mayor o precio_especial por debajo de la cantidad mínima configurada (R208)' },
  { modulos: ['VENTAS', 'VENDER'], codigo: 'vender.modificar_precio_venta', nombre: 'Modificar Precio Venta', descripcion: 'Permite modificar la columna de precio unitario del producto en Vender y Pagar (R240)' },
  { modulos: ['VENTAS', 'VENDER'], codigo: 'vender.modificar_precio_final', nombre: 'Modificar Precio Final', descripcion: 'Permite modificar la columna total de la venta del producto en Vender y Pagar (R240)' },
  { modulos: ['VENTAS', 'VENDER'], codigo: 'vender.ver_precio_costo', nombre: 'Ver Precio Costo', descripcion: 'Permite visualizar el tag de precio de costo del producto en el carrito de Vender (R240)' },
  { modulos: ['VENTAS', 'VENDER'], codigo: 'vender.imprimir_preventa', nombre: 'Imprimir Preventa', descripcion: 'Permite imprimir la pre-venta en formato A4 o Ticket antes de finalizar la venta (R240)' },
  { modulos: ['VENTAS', 'VENDER'], codigo: 'vender.vender_credito', nombre: 'Puede Vender al Crédito', descripcion: 'Habilita el método de pago Crédito en el flujo de venta (R240)' },
  { modulos: ['VENTAS', 'VENDER'], codigo: 'vender.aplicar_descuento', nombre: 'Aplicar Descuento', descripcion: 'Permite aplicar o modificar descuentos por ítem en la vista de Pagar (R240)' },
  { modulos: ['GESPREVENTAS'], codigo: 'gespreventas.exigir_eliminacion_con_codigo', nombre: 'Exigir eliminación con código', descripcion: 'Exige ingresar un código de seguridad para confirmar la anulación/eliminación lógica de pre-ventas (R219)' }
]

function httpError(statusCode, message) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

function esPermisoCrudBase(codigo = '', moduloCodigo = '') {
  const parts = String(codigo).toLowerCase().split('.')
  if (parts.length !== 2) return false
  const [prefijo, accion] = parts
  if (!CRUD_ACTIONS.includes(accion)) return false
  if (!moduloCodigo) return true
  const modNorm = String(moduloCodigo).toLowerCase()
  return prefijo === modNorm || prefijo === modNorm.replace(/-/g, '_')
}

const permisosService = {
  esPermisoCrudBase,

  async listar({ modulo_id, solo_especiales, q } = {}) {
    const rows = await permisosRepository.listarConModulos()
    let items = rows.map((r) => ({
      ...r,
      es_especial: !esPermisoCrudBase(r.codigo, r.modulo_codigo)
    }))

    if (modulo_id) {
      items = items.filter((p) => String(p.modulo_id) === String(modulo_id))
    }
    if (solo_especiales === 'true' || solo_especiales === true) {
      items = items.filter((p) => p.es_especial)
    }
    if (q && String(q).trim()) {
      const term = String(q).toLowerCase().trim()
      items = items.filter(
        (p) =>
          p.codigo?.toLowerCase().includes(term) ||
          p.nombre?.toLowerCase().includes(term) ||
          p.descripcion?.toLowerCase().includes(term) ||
          p.modulo_codigo?.toLowerCase().includes(term) ||
          p.modulo_nombre?.toLowerCase().includes(term)
      )
    }
    return items
  },

  async obtenerPorId(id) {
    const permiso = await permisosRepository.obtenerPorId(id)
    if (!permiso) throw httpError(404, 'Permiso no encontrado.')
    return permiso
  },

  async crear(payload = {}) {
    const moduloId = String(payload.modulo_id || '').trim()
    const codigo = String(payload.codigo || '').trim().toLowerCase()
    const nombre = String(payload.nombre || '').trim()
    const descripcion = payload.descripcion !== undefined && payload.descripcion !== null
      ? String(payload.descripcion).trim()
      : null

    if (!moduloId) throw httpError(400, 'El módulo asociado (modulo_id) es obligatorio.')
    if (!codigo || !CODIGO_REGEX.test(codigo)) {
      throw httpError(400, 'El código del permiso debe tener el formato <prefijo>.<accion> en minúsculas (ej. stock.ver_kardex).')
    }
    if (!nombre) throw httpError(400, 'El nombre descriptivo del permiso es obligatorio.')

    const modulo = await permisosRepository.obtenerModuloPorId(moduloId)
    if (!modulo) throw httpError(404, 'El módulo seleccionado no existe.')

    const existente = await permisosRepository.obtenerPorCodigo(codigo)
    if (existente) {
      throw httpError(409, `Ya existe un permiso registrado con el código "${codigo}".`)
    }

    return permisosRepository.crear({
      modulo_id: moduloId,
      codigo,
      nombre,
      descripcion
    })
  },

  async actualizar(id, payload = {}) {
    const actual = await permisosRepository.obtenerPorId(id)
    if (!actual) throw httpError(404, 'Permiso no encontrado.')

    const moduloActual = await permisosRepository.obtenerModuloPorId(actual.modulo_id)
    const isBase = esPermisoCrudBase(actual.codigo, moduloActual?.codigo)

    const updates = {}

    if (payload.nombre !== undefined) {
      const nombre = String(payload.nombre || '').trim()
      if (!nombre) throw httpError(400, 'El nombre del permiso no puede estar vacío.')
      updates.nombre = nombre
    }

    if (payload.descripcion !== undefined) {
      updates.descripcion = payload.descripcion === null ? null : String(payload.descripcion).trim()
    }

    if (payload.codigo !== undefined) {
      const nuevoCodigo = String(payload.codigo || '').trim().toLowerCase()
      if (nuevoCodigo !== actual.codigo) {
        if (isBase) {
          throw httpError(400, 'No está permitido cambiar el código de un permiso CRUD estándar (R10B).')
        }
        if (!CODIGO_REGEX.test(nuevoCodigo)) {
          throw httpError(400, 'El código del permiso debe tener el formato <prefijo>.<accion> en minúsculas.')
        }
        const duplicado = await permisosRepository.obtenerPorCodigo(nuevoCodigo)
        if (duplicado && String(duplicado.id) !== String(id)) {
          throw httpError(409, `Ya existe otro permiso con el código "${nuevoCodigo}".`)
        }
        updates.codigo = nuevoCodigo
      }
    }

    if (payload.modulo_id !== undefined && String(payload.modulo_id) !== String(actual.modulo_id)) {
      if (isBase) {
        throw httpError(400, 'No está permitido reasignar de módulo un permiso CRUD estándar (R10B).')
      }
      const nuevoModulo = await permisosRepository.obtenerModuloPorId(payload.modulo_id)
      if (!nuevoModulo) throw httpError(404, 'El módulo destino no existe.')
      updates.modulo_id = payload.modulo_id
    }

    return permisosRepository.actualizar(id, updates)
  },

  async eliminar(id) {
    const actual = await permisosRepository.obtenerPorId(id)
    if (!actual) throw httpError(404, 'Permiso no encontrado.')

    const moduloActual = await permisosRepository.obtenerModuloPorId(actual.modulo_id)
    if (esPermisoCrudBase(actual.codigo, moduloActual?.codigo)) {
      throw httpError(400, `El permiso CRUD estándar "${actual.codigo}" está protegido y no puede eliminarse (R10B).`)
    }

    return permisosRepository.eliminarConReferencias(id)
  },

  async sincronizarCatalogoEspeciales() {
    const modulos = await permisosRepository.obtenerModulosTodos()
    const modulosPorCodigo = new Map(modulos.map((m) => [String(m.codigo).toUpperCase(), m]))

    let insertados = 0
    let omitidos = 0

    await db.transaction(async (tx) => {
      for (const item of CATALOGO_OFICIAL_ESPECIALES) {
        const mod = item.modulos.map((c) => modulosPorCodigo.get(c.toUpperCase())).find(Boolean)
        if (!mod) {
          omitidos++
          continue
        }

        const res = await tx
          .insert(schema.permisos)
          .values({
            modulo_id: mod.id,
            codigo: item.codigo,
            nombre: item.nombre,
            descripcion: item.descripcion
          })
          .onConflictDoNothing({ target: schema.permisos.codigo })
          .returning()

        if (res.length > 0) insertados++
      }
    })

    return {
      total_catalogo: CATALOGO_OFICIAL_ESPECIALES.length,
      insertados,
      omitidos
    }
  }
}

module.exports = permisosService
