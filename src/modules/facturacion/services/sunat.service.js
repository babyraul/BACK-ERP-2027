'use strict'

const { db } = require('../../../db')
const schema = require('../../../db/schema')
const { eq, and, sql } = require('drizzle-orm')
const {
  getSunatConfig,
  estaEnvioHabilitado,
  validarPerfilDevops
} = require('../../../utils/sunatConfig')
const { decryptSunatSecret } = require('../../../utils/cryptoSunat')
const { getFactores } = require('../../../utils/factores')
const anularVentaService = require('../../ventas/services/anularVenta.service')
const {
  asegurarHttps,
  normalizarCdrUrl,
  analizarRechazoEnRespuestaOk,
  calcularDiasDesdeEmision,
  construirPayloadComprobante,
  construirPayloadBaja
} = require('./sunatPayload.builder')

const tokenCache = new Map()

function clearTokenCache() {
  tokenCache.clear()
}

function decodeJwtExpSeconds(jwtToken) {
  try {
    const parts = String(jwtToken || '').split('.')
    if (parts.length < 2) return null
    const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8')
    const parsed = JSON.parse(payloadJson)
    return typeof parsed.exp === 'number' ? parsed.exp : null
  } catch {
    return null
  }
}

function createServiceError(message, code = 'SUNAT_ERROR', statusCode = 400) {
  const err = new Error(message)
  err.code = code
  err.statusCode = statusCode
  return err
}

function resolveCredentials(empresa, cfg) {
  if (cfg.perfilDevops.activo) {
    return {
      email: cfg.apiEmail,
      password: cfg.apiPassword
    }
  }

  let email = String(empresa?.sunat_api_email || '').trim()
  let password = ''

  if (empresa?.sunat_api_password_enc) {
    password = decryptSunatSecret(empresa.sunat_api_password_enc)
  }

  if (!email) email = cfg.apiEmail
  if (!password) password = cfg.apiPassword

  return { email, password }
}

async function httpJson(url, { method = 'POST', headers = {}, body = null, timeoutMs = 10000, fetchImpl = globalThis.fetch } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...headers
      },
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: controller.signal
    })
    const text = await res.text()
    let data = {}
    try {
      data = text ? JSON.parse(text) : {}
    } catch {
      data = { raw: text }
    }
    return { ok: res.ok, status: res.status, data }
  } finally {
    clearTimeout(timer)
  }
}

const sunatService = {
  clearTokenCache,

  async getToken(empresa = null, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
    const cfg = getSunatConfig(env)
    const { email, password } = resolveCredentials(empresa, cfg)
    if (!email || !password) {
      throw createServiceError('Credenciales OSE/SUNAT no configuradas.', 'SUNAT_CREDENCIALES_FALTANTES', 400)
    }

    const cacheKey = `sunat_ose_token:${email}`
    const cached = tokenCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      return cached.token
    }

    const res = await httpJson(cfg.endpoints.getToken, {
      method: 'POST',
      body: { email, password },
      timeoutMs: cfg.timeoutAuthMs,
      fetchImpl
    })

    const token = res.data?.token || res.data?.data?.token
    if (!res.ok || !token) {
      throw createServiceError(
        res.data?.mensaje || res.data?.message || 'Error al autenticar contra OSE MiFacturaPerú.',
        'SUNAT_AUTH_ERROR',
        502
      )
    }

    const expSec = decodeJwtExpSeconds(token)
    const nowSec = Math.floor(Date.now() / 1000)
    const ttlSec = expSec
      ? Math.max(60, expSec - nowSec - 60)
      : Number(res.data?.expiracion || 3000)

    tokenCache.set(cacheKey, {
      token,
      expiresAt: Date.now() + ttlSec * 1000
    })

    return token
  },

  async cargarContextoVenta(ventaId) {
    const [venta] = await db
      .select()
      .from(schema.ventas)
      .where(eq(schema.ventas.id, ventaId))
      .limit(1)

    if (!venta) {
      throw createServiceError('Comprobante no encontrado.', 'COMPROBANTE_NO_ENCONTRADO', 404)
    }

    const [sucursal] = await db
      .select()
      .from(schema.sucursales)
      .where(eq(schema.sucursales.id, venta.branch_id))
      .limit(1)

    let empresa = null
    if (sucursal?.empresa_id) {
      const [emp] = await db
        .select()
        .from(schema.empresas)
        .where(eq(schema.empresas.id, sucursal.empresa_id))
        .limit(1)
      empresa = emp || null
    }

    let cliente = null
    if (venta.cliente_id) {
      const [cli] = await db
        .select()
        .from(schema.clientes)
        .where(eq(schema.clientes.id, venta.cliente_id))
        .limit(1)
      cliente = cli || null
    }

    const detalles = await db
      .select({
        id: schema.detalle_ventas.id,
        cantidad: schema.detalle_ventas.cantidad,
        precio_unitario: schema.detalle_ventas.precio_unitario,
        subtotal: schema.detalle_ventas.subtotal,
        igv: schema.detalle_ventas.igv,
        total: schema.detalle_ventas.total,
        descuento: schema.detalle_ventas.descuento,
        tipo_afectacion_igv: schema.detalle_ventas.tipo_afectacion_igv,
        producto_nombre: schema.productos.nombre,
        codigo_producto: schema.productos.codigo,
        unidad_medida_id: schema.productos.unidad_medida_id
      })
      .from(schema.detalle_ventas)
      .leftJoin(schema.productos, eq(schema.detalle_ventas.producto_id, schema.productos.id))
      .where(eq(schema.detalle_ventas.venta_id, ventaId))

    const [bancoDetraccion] = await db
      .select()
      .from(schema.bancos)
      .where(and(
        eq(schema.bancos.branch_id, venta.branch_id),
        eq(schema.bancos.es_detraccion, true),
        eq(schema.bancos.activo, true)
      ))
      .limit(1)

    return { venta, sucursal, empresa, cliente, detalles, bancoDetraccion: bancoDetraccion || null }
  },

  async adquirirLockEnvio(ventaId) {
    const updated = await db
      .update(schema.ventas)
      .set({
        estado_sunat: 'EN_PROCESO',
        ultimo_intento_envio_at: sql`NOW()`,
        intentos_envio: sql`COALESCE(${schema.ventas.intentos_envio}, 0) + 1`,
        updated_at: sql`NOW()`
      })
      .where(and(
        eq(schema.ventas.id, ventaId),
        eq(schema.ventas.estado, 'EMITIDO'),
        sql`${schema.ventas.estado_sunat} NOT IN ('ACEPTADO', 'ANULADO', 'ANULACION_PENDIENTE')`,
        sql`(${schema.ventas.estado_sunat} <> 'EN_PROCESO' OR ${schema.ventas.ultimo_intento_envio_at} IS NULL OR ${schema.ventas.ultimo_intento_envio_at} < NOW() - INTERVAL '2 minutes')`
      ))
      .returning({ id: schema.ventas.id })

    if (updated && updated.length > 0) {
      return { adquirido: true, yaAceptado: false }
    }

    const [actual] = await db
      .select({ estado_sunat: schema.ventas.estado_sunat })
      .from(schema.ventas)
      .where(eq(schema.ventas.id, ventaId))
      .limit(1)

    if (actual?.estado_sunat === 'ACEPTADO') {
      return { adquirido: false, yaAceptado: true }
    }

    throw createServiceError('El comprobante ya se encuentra en proceso de transmisión.', 'ENVIO_EN_PROCESO', 409)
  },

  async dryRunDocumento(ventaId, { env = process.env } = {}) {
    const cfg = getSunatConfig(env)
    const { venta, sucursal, empresa, cliente, detalles, bancoDetraccion } = await this.cargarContextoVenta(ventaId)
    const { factorVolumen } = await getFactores()
    const payload = construirPayloadComprobante({
      venta,
      detalles,
      empresa: empresa || {},
      sucursal: sucursal || {},
      cliente,
      bancoDetraccion,
      perfilDevops: cfg.perfilDevops,
      factorVolumen
    })
    return { success: true, payload_preview: payload }
  },

  async transmitirDocumento(ventaId, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
    const cfg = getSunatConfig(env)
    const { venta, sucursal, empresa, cliente, detalles, bancoDetraccion } = await this.cargarContextoVenta(ventaId)

    const tipoDoc = String(venta.tipo_comprobante_id || '')
    if (!['01', '03', '07', '08'].includes(tipoDoc)) {
      throw createServiceError('Este tipo de documento no se transmite a SUNAT/OSE.', 'TIPO_NO_TRANSMISIBLE', 400)
    }

    if (cfg.perfilDevops.activo) {
      validarPerfilDevops(env)
    }

    const { factorVolumen } = await getFactores()
    const payload = construirPayloadComprobante({
      venta,
      detalles,
      empresa: empresa || {},
      sucursal: sucursal || {},
      cliente,
      bancoDetraccion,
      perfilDevops: cfg.perfilDevops,
      factorVolumen
    })

    if (!estaEnvioHabilitado(empresa, env)) {
      return {
        success: false,
        enviado: false,
        modo: 'MODO_INACTIVO',
        payload_preview: payload,
        payload
      }
    }

    const lock = await this.adquirirLockEnvio(ventaId)
    if (lock.yaAceptado) {
      return {
        success: true,
        enviado: false,
        modo: 'YA_ACEPTADO',
        estado_sunat: 'ACEPTADO',
        payload
      }
    }

    try {
      const token = await this.getToken(empresa, { env, fetchImpl })
      const endpoint = ['07', '08'].includes(tipoDoc) ? cfg.endpoints.notas : cfg.endpoints.comprobantes
      const res = await httpJson(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: payload,
        timeoutMs: cfg.timeoutTxMs,
        fetchImpl
      })

      if (!res.ok) {
        const msgErr = res.data?.mensaje || res.data?.message || `HTTP ${res.status} desde OSE.`
        const es1033 = /1033|registrado previamente/i.test(msgErr)
        if (!es1033) {
          await db
            .update(schema.ventas)
            .set({
              estado_sunat: 'ERROR',
              codigo_respuesta_sunat: String(res.status),
              observacion_sunat: msgErr,
              updated_at: sql`NOW()`
            })
            .where(eq(schema.ventas.id, ventaId))

          throw createServiceError(msgErr, 'SUNAT_HTTP_ERROR', 502)
        }
      }

      const analisis = analizarRechazoEnRespuestaOk(res.data)
      const xmlUrl = asegurarHttps(res.data?.xml || res.data?.xmlUrl || res.data?.data?.xml, cfg.apiUrl)
      const cdrUrl = normalizarCdrUrl(res.data?.cdr || res.data?.cdrUrl || res.data?.data?.cdr, xmlUrl, cfg.apiUrl)
      const pdfUrl = asegurarHttps(res.data?.pdf || res.data?.pdfUrl || res.data?.data?.pdf, cfg.apiUrl)
      const esAceptado = analisis.estadoSunat === 'ACEPTADO' || analisis.estadoSunat === 'OBSERVADO'

      await db
        .update(schema.ventas)
        .set({
          estado_sunat: analisis.estadoSunat,
          facturado: esAceptado,
          codigo_respuesta_sunat: analisis.codigo,
          observacion_sunat: analisis.mensaje,
          fecha_aceptacion_sunat: esAceptado ? sql`NOW()` : null,
          xml_url: xmlUrl || venta.xml_url,
          cdr_url: cdrUrl || venta.cdr_url,
          pdf_url: pdfUrl || venta.pdf_url,
          updated_at: sql`NOW()`
        })
        .where(eq(schema.ventas.id, ventaId))

      return {
        success: esAceptado,
        enviado: true,
        estado_sunat: analisis.estadoSunat,
        codigo: analisis.codigo,
        mensaje: analisis.mensaje,
        recuperado_1033: analisis.recuperado1033,
        xml_url: xmlUrl,
        cdr_url: cdrUrl,
        pdf_url: pdfUrl,
        payload
      }
    } catch (err) {
      if (!err.code || err.code === 'AbortError') {
        await db
          .update(schema.ventas)
          .set({
            estado_sunat: 'ERROR',
            observacion_sunat: err.message || 'Error de red/timeout al transmitir a OSE.',
            updated_at: sql`NOW()`
          })
          .where(eq(schema.ventas.id, ventaId))
      }
      throw err
    }
  },

  async comunicarBaja(ventaId, { motivo, usuarioId, branchId = null, esSuperAdmin = false, env = process.env, fetchImpl = globalThis.fetch } = {}) {
    const motivoNorm = String(motivo || '').trim()
    if (motivoNorm.length < 4) {
      throw createServiceError('El motivo de baja debe tener al menos 4 caracteres.', 'MOTIVO_BAJA_INVALIDO', 400)
    }

    const cfg = getSunatConfig(env)
    const { venta, sucursal, empresa, cliente } = await this.cargarContextoVenta(ventaId)

    if (!['ACEPTADO', 'OBSERVADO', 'ANULACION_PENDIENTE'].includes(String(venta.estado_sunat || ''))) {
      throw createServiceError('Solo comprobantes aceptados/observados pueden comunicarse de baja.', 'ESTADO_INVALIDO_BAJA', 400)
    }

    const dias = calcularDiasDesdeEmision(venta.fecha_emision)
    if (dias < 0 || dias > 3) {
      throw createServiceError('El plazo máximo de 3 días para Comunicación de Baja ha expirado. Emita una Nota de Crédito.', 'PLAZO_BAJA_EXCEDIDO', 400)
    }

    if (cfg.perfilDevops.activo) {
      validarPerfilDevops(env)
    }

    const [{ count }] = await db
      .select({ count: sql`COUNT(*)::int` })
      .from(schema.ventas)
      .where(sql`${schema.ventas.baja_ticket} IS NOT NULL AND DATE(${schema.ventas.updated_at}) = CURRENT_DATE`)

    const correlativoDiario = Number(count || 0) + 1
    const { endpointKey, payload } = construirPayloadBaja({
      venta,
      empresa: empresa || {},
      sucursal: sucursal || {},
      cliente,
      motivo: motivoNorm,
      correlativoDiario,
      perfilDevops: cfg.perfilDevops
    })

    if (!estaEnvioHabilitado(empresa, env)) {
      return {
        success: false,
        enviado: false,
        modo: 'MODO_INACTIVO',
        payload_preview: payload,
        payload
      }
    }

    const token = await this.getToken(empresa, { env, fetchImpl })
    const res = await httpJson(cfg.endpoints[endpointKey], {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: payload,
      timeoutMs: cfg.timeoutTxMs,
      fetchImpl
    })

    const ticket = String(res.data?.ticket || res.data?.data?.ticket || '').trim()
    if (!res.ok || !ticket) {
      throw createServiceError(
        res.data?.mensaje || res.data?.message || 'No se recibió ticket de baja desde OSE.',
        'SUNAT_BAJA_ERROR',
        502
      )
    }

    const bajaXmlUrl = asegurarHttps(res.data?.xml || res.data?.xmlUrl, cfg.apiUrl)
    await db
      .update(schema.ventas)
      .set({
        baja_ticket: ticket,
        baja_xml_url: bajaXmlUrl,
        estado_sunat: 'ANULADO',
        observacion_sunat: `Baja comunicada (Ticket: ${ticket})`,
        updated_at: sql`NOW()`
      })
      .where(eq(schema.ventas.id, ventaId))

    if (String(venta.estado || '').toUpperCase() !== 'ANULADO') {
      await anularVentaService.anularVenta(ventaId, {
        motivo: motivoNorm,
        usuarioId,
        branchId,
        esSuperAdmin,
        permitirAnularAceptadoSunat: true
      })
    }

    let bajaCdrUrl = null
    for (const delayMs of [400, 600]) {
      await new Promise((resolve) => setTimeout(resolve, delayMs))
      const consulta = await this.consultarTicketBaja(ventaId, { env, fetchImpl }).catch(() => null)
      if (consulta?.baja_cdr_url) {
        bajaCdrUrl = consulta.baja_cdr_url
        break
      }
    }

    return {
      success: true,
      enviado: true,
      ticket,
      baja_xml_url: bajaXmlUrl,
      baja_cdr_url: bajaCdrUrl,
      payload
    }
  },

  async consultarTicketBaja(ventaId, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
    const cfg = getSunatConfig(env)
    const { venta, sucursal, empresa } = await this.cargarContextoVenta(ventaId)

    if (!venta.baja_ticket) {
      throw createServiceError('El comprobante no tiene ticket de baja registrado.', 'SIN_TICKET_BAJA', 400)
    }

    if (!estaEnvioHabilitado(empresa, env)) {
      return { success: false, enviado: false, modo: 'MODO_INACTIVO' }
    }

    const rucEmisor = cfg.perfilDevops.activo
      ? cfg.perfilDevops.ruc
      : String(sucursal?.ruc || empresa?.ruc || '').trim()

    const token = await this.getToken(empresa, { env, fetchImpl })
    const url = `${cfg.apiUrl}/api/v1/transaccion/consulta/ticket/${encodeURIComponent(venta.baja_ticket)}/doc-baja/${encodeURIComponent(rucEmisor)}`
    const res = await httpJson(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      timeoutMs: cfg.timeoutAuthMs,
      fetchImpl
    })

    const bajaCdrUrl = normalizarCdrUrl(res.data?.cdr || res.data?.cdrUrl || res.data?.data?.cdr, venta.baja_xml_url, cfg.apiUrl)
    if (bajaCdrUrl) {
      await db
        .update(schema.ventas)
        .set({
          baja_cdr_url: bajaCdrUrl,
          updated_at: sql`NOW()`
        })
        .where(eq(schema.ventas.id, ventaId))
    }

    return {
      success: Boolean(res.ok),
      ticket: venta.baja_ticket,
      baja_cdr_url: bajaCdrUrl
    }
  },

  async procesarTransmisionesSecuenciales(ventaIds = [], { delayMs = 300, env = process.env, fetchImpl = globalThis.fetch } = {}) {
    const resultados = []
    for (let i = 0; i < ventaIds.length; i++) {
      const id = ventaIds[i]
      try {
        const res = await this.transmitirDocumento(id, { env, fetchImpl })
        resultados.push({ id, ...res })
      } catch (err) {
        resultados.push({
          id,
          success: false,
          code: err.code || 'SUNAT_ERROR',
          message: err.message
        })
      }
      if (delayMs > 0 && i < ventaIds.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, delayMs))
      }
    }
    return resultados
  }
}

module.exports = sunatService
