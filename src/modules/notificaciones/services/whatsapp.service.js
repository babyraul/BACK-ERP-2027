'use strict'

const crypto = require('crypto')
const whatsappRepository = require('../repositories/whatsapp.repository')
const evolutionClient = require('./evolutionClient.service')
const notificacionesService = require('./notificaciones.service')

const WA_QUEUE_INTERVAL_MS = Math.max(1000, Number(process.env.WA_QUEUE_INTERVAL_SECONDS || 3) * 1000)
const MAX_RETRIES = 3

// Caché en memoria con invalidación automática al guardar/eliminar conf_envio_whatsapp (R149)
const configCache = new Map()
const CONFIG_CACHE_TTL_MS = 5 * 60 * 1000

// Cola FIFO secuencial en memoria con pausa anti-ban de 3s entre mensajes (R151)
const memQueue = []
let isDrainingQueue = false

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function invalidarCacheConfig() {
  configCache.clear()
}

function serializeConfig(row) {
  if (!row) return null
  const { apikey, ...rest } = row
  return {
    ...rest,
    apikey_enmascarada: evolutionClient.enmascararApiKey(apikey)
  }
}

function buildDefaultTemplate(_tipoDocumento = 'COMPROBANTE') {
  return `Hola {{cliente}}, le enviamos su {{tipo_documento}} {{serie_correlativo}} emitido el {{fecha_emision}} por un total de {{total}}. Gracias por su preferencia.`
}

const whatsappService = {
  invalidarCacheConfig,

  // ── 1. Resolución Híbrida de Credenciales con Caché (R149) ─────────────────
  async obtenerConfiguracionEvolution({ empresaId = null, branchId = null, configId = null, esSuperAdmin = false } = {}) {
    const cacheKey = `${configId || 'auto'}|${empresaId || 'null'}|${branchId || 'null'}|${esSuperAdmin ? 'sa' : 'u'}`
    const cached = configCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value
    }

    const dbConf = await whatsappRepository.resolverConfiguracionActiva({ empresaId, branchId, configId, esSuperAdmin })
    let resolved = null

    if (dbConf && dbConf.url && dbConf.apikey && dbConf.instancia) {
      resolved = {
        id: dbConf.id,
        empresa_id: dbConf.empresa_id || null,
        branch_id: dbConf.branch_id || null,
        url: evolutionClient.limpiarUrlBase(dbConf.url),
        apikey: dbConf.apikey,
        instancia: dbConf.instancia,
        plantillas_jsonb: dbConf.plantillas_jsonb || {},
        rate_limit_por_minuto: Number(dbConf.rate_limit_por_minuto || 15),
        ventana_anti_spam_horas: Number(dbConf.ventana_anti_spam_horas || 48),
        origen: dbConf.branch_id ? 'SUCURSAL' : dbConf.empresa_id ? 'EMPRESA' : 'GLOBAL_BD'
      }
    } else if (process.env.EVOLUTION_API_URL && process.env.EVOLUTION_API_KEY && process.env.EVOLUTION_INSTANCE) {
      resolved = {
        id: null,
        empresa_id: null,
        branch_id: null,
        url: evolutionClient.limpiarUrlBase(process.env.EVOLUTION_API_URL),
        apikey: process.env.EVOLUTION_API_KEY,
        instancia: process.env.EVOLUTION_INSTANCE,
        plantillas_jsonb: {},
        rate_limit_por_minuto: 15,
        ventana_anti_spam_horas: 48,
        origen: 'ENV'
      }
    }

    if (!resolved || !resolved.url || !resolved.apikey || !resolved.instancia) {
      const err = new Error('No existen credenciales válidas de Evolution API configuradas (R149).')
      err.statusCode = 400
      err.code = 'EVOLUTION_SIN_CREDENCIALES'
      throw err
    }

    configCache.set(cacheKey, { value: resolved, expiresAt: Date.now() + CONFIG_CACHE_TTL_MS })
    return resolved
  },

  // ── 2. Resolución de Plantillas desde conf_envio_whatsapp.plantillas_jsonb ─
  resolverContenidoPlantilla(conf, { tipoDocumento = 'COMPROBANTE', variables = {}, textoPersonalizado = null }) {
    if (textoPersonalizado && String(textoPersonalizado).trim()) {
      return evolutionClient.renderPlantilla(textoPersonalizado, variables)
    }
    const key = String(tipoDocumento || 'COMPROBANTE').toUpperCase()
    const plantillas = conf?.plantillas_jsonb || {}
    const entry = plantillas[key]
    const rawTpl =
      typeof entry === 'string'
        ? entry
        : entry && entry.activa !== false && entry.contenido
          ? entry.contenido
          : buildDefaultTemplate(key)
    return evolutionClient.renderPlantilla(rawTpl, variables)
  },

  // ── 3. CRUD Seguro de Configuración Evolution API (R156) ───────────────────
  async listarConfiguraciones({ empresaId, branchId, esSuperAdmin }) {
    const rows = await whatsappRepository.listarConfiguraciones({ empresaId, branchId, esSuperAdmin })
    return rows.map(serializeConfig)
  },

  async crearConfiguracion(payload, { empresaId, branchId, esSuperAdmin }) {
    const url = evolutionClient.limpiarUrlBase(payload.url)
    const apikey = String(payload.apikey || '').trim()
    const instancia = String(payload.instancia || 'admin').trim()
    if (!url || !apikey || !instancia) {
      const err = new Error('url, apikey e instancia son obligatorios.')
      err.statusCode = 400
      throw err
    }

    const targetEmpresaId = payload.es_global && esSuperAdmin ? null : payload.empresa_id !== undefined ? payload.empresa_id : empresaId
    const targetBranchId = payload.es_global && esSuperAdmin ? null : payload.branch_id !== undefined ? payload.branch_id : branchId

    const created = await whatsappRepository.crearConfiguracion({
      empresa_id: targetEmpresaId || null,
      branch_id: targetBranchId || null,
      url,
      apikey,
      instancia,
      plantillas_jsonb: payload.plantillas_jsonb || {},
      rate_limit_por_minuto: Math.max(1, Math.min(60, Number(payload.rate_limit_por_minuto || 15))),
      ventana_anti_spam_horas: Math.max(1, Number(payload.ventana_anti_spam_horas || 48)),
      activo: payload.activo !== undefined ? Boolean(payload.activo) : true
    })
    invalidarCacheConfig()
    return serializeConfig(created)
  },

  async actualizarConfiguracion(id, payload, { empresaId, esSuperAdmin }) {
    const existing = await whatsappRepository.obtenerConfiguracionPorId(id)
    if (!existing) {
      const err = new Error('Configuración WhatsApp no encontrada.')
      err.statusCode = 404
      throw err
    }
    if (!esSuperAdmin && existing.empresa_id && empresaId && existing.empresa_id !== empresaId) {
      const err = new Error('Sin permisos para editar configuración de otra empresa.')
      err.statusCode = 403
      throw err
    }

    const patch = {}
    if (payload.url !== undefined) patch.url = evolutionClient.limpiarUrlBase(payload.url)
    if (payload.instancia !== undefined) patch.instancia = String(payload.instancia).trim()
    // R156: Si apikey viene vacío en PATCH/PUT, NO sobrescribir el valor guardado
    if (payload.apikey !== undefined && String(payload.apikey).trim() !== '') {
      patch.apikey = String(payload.apikey).trim()
    }
    if (payload.plantillas_jsonb !== undefined) patch.plantillas_jsonb = payload.plantillas_jsonb
    if (payload.rate_limit_por_minuto !== undefined) {
      patch.rate_limit_por_minuto = Math.max(1, Math.min(60, Number(payload.rate_limit_por_minuto)))
    }
    if (payload.ventana_anti_spam_horas !== undefined) {
      patch.ventana_anti_spam_horas = Math.max(1, Number(payload.ventana_anti_spam_horas))
    }
    if (payload.activo !== undefined) patch.activo = Boolean(payload.activo)
    if (esSuperAdmin && payload.branch_id !== undefined) patch.branch_id = payload.branch_id
    if (esSuperAdmin && payload.empresa_id !== undefined) patch.empresa_id = payload.empresa_id

    const updated = await whatsappRepository.actualizarConfiguracion(id, patch)
    invalidarCacheConfig()
    return serializeConfig(updated)
  },

  async eliminarConfiguracion(id, { empresaId, esSuperAdmin }) {
    const existing = await whatsappRepository.obtenerConfiguracionPorId(id)
    if (!existing) {
      const err = new Error('Configuración WhatsApp no encontrada.')
      err.statusCode = 404
      throw err
    }
    if (!esSuperAdmin && existing.empresa_id && empresaId && existing.empresa_id !== empresaId) {
      const err = new Error('Sin permisos para inactivar configuración de otra empresa.')
      err.statusCode = 403
      throw err
    }
    const updated = await whatsappRepository.inactivarConfiguracion(id)
    invalidarCacheConfig()
    return serializeConfig(updated)
  },

  // ── 4. Encolado y Cola Secuencial Anti-Ban (R150, R151, R152, R154) ────────
  programarEnColaMemoria(envioId) {
    if (!memQueue.includes(envioId)) {
      memQueue.push(envioId)
    }
    if (!isDrainingQueue) {
      this._drainQueue()
    }
  },

  async _drainQueue() {
    if (isDrainingQueue) return
    isDrainingQueue = true
    try {
      while (memQueue.length > 0) {
        const nextId = memQueue.shift()
        await this.procesarEnvioPendiente(nextId).catch((err) => {
          console.error('[WhatsAppQueue] Error procesando envío:', nextId, err.message)
        })
        if (memQueue.length > 0) {
          await sleep(WA_QUEUE_INTERVAL_MS)
        }
      }
    } finally {
      isDrainingQueue = false
    }
  },

  async encolarEnvio({
    empresaId = null,
    branchId,
    usuarioId = null,
    configId = null,
    esSuperAdmin = false,
    telefonos = [],
    categoria = 'COMPROBANTE_EMITIDO',
    titulo = 'Envío de documento por WhatsApp',
    tipoDocumento = 'COMPROBANTE',
    variables = {},
    texto = null,
    entidadTipo = null,
    entidadId = null,
    pdfBase64 = null,
    fileName = 'documento.pdf',
    adjuntosSecundarios = [],
    respetarAntiSpam = false,
    despacharInmediato = true
  }) {
    const rawList = Array.isArray(telefonos) ? telefonos : [telefonos]
    // R152: Normalizar y deduplicar teléfonos antes de encolar
    const telefonosUnicos = Array.from(new Set(rawList.map((t) => evolutionClient.normalizarTelefono(t))))

    // R152: Bloquear si el documento asociado ya está ANULADO
    if (await whatsappRepository.verificarDocumentoAnulado({ entidadTipo, entidadId })) {
      const err = new Error('No se puede enviar por WhatsApp un documento en estado ANULADO (R152).')
      err.statusCode = 400
      err.code = 'COMPROBANTE_ANULADO'
      throw err
    }

    const conf = await this.obtenerConfiguracionEvolution({ empresaId, branchId, configId, esSuperAdmin })
    const contenido = this.resolverContenidoPlantilla(conf, { tipoDocumento, variables, textoPersonalizado: texto })
    const enviosCreados = []

    for (let idx = 0; idx < telefonosUnicos.length; idx++) {
      const tel = telefonosUnicos[idx]

      // R154: Ventana anti-spam en automatizaciones
      if (respetarAntiSpam) {
        const duplicado = await whatsappRepository.existeEnvioEnVentanaAntiSpam({
          entidadTipo,
          entidadId,
          destinatario: tel,
          ventanaHoras: conf.ventana_anti_spam_horas || 48
        })
        if (duplicado) continue
      }

      // R151: Escalonamiento 3s por teléfono adicional
      const programadoPara = idx > 0 ? new Date(Date.now() + idx * 3000).toISOString() : new Date().toISOString()

      const envio = await whatsappRepository.insertarEnvio({
        id: crypto.randomUUID(),
        empresa_id: empresaId || conf.empresa_id || null,
        branch_id: branchId || conf.branch_id || null,
        usuario_id: usuarioId,
        categoria,
        severidad: 'INFO',
        tipo: 'info',
        canal: 'WHATSAPP',
        titulo: String(titulo).slice(0, 255),
        mensaje: contenido,
        contenido_snapshot: contenido,
        entidad_tipo: entidadTipo,
        entidad_id: entidadId,
        estado: 'ATENDIDA',
        destinatario_whatsapp: tel,
        estado_envio: 'PENDIENTE',
        numero_intento: 0,
        programado_para: programadoPara,
        metadata: {
          config_whatsapp_id: conf.id || null,
          tipo_documento: tipoDocumento,
          file_name: fileName,
          tiene_pdf: Boolean(pdfBase64),
          pdf_base64: pdfBase64 || null,
          adjuntos_secundarios: Array.isArray(adjuntosSecundarios) ? adjuntosSecundarios : []
        },
        leido: true
      })

      enviosCreados.push(envio)
      if (despacharInmediato) {
        this.programarEnColaMemoria(envio.id)
      }
    }

    return enviosCreados
  },

  // ── 5. Procesamiento Seguro de un Envío (R150, R151, R152, R153, R155) ─────
  async procesarEnvioPendiente(envioId) {
    // R150: Bloqueo corto FOR UPDATE SKIP LOCKED; se libera ANTES del HTTP call
    const envio = await whatsappRepository.adquirirEnvioParaProcesar(envioId)
    if (!envio) return { skipped: true }

    try {
      // R152: Re-validar justo antes de despachar que el documento no haya sido anulado
      const anulado = await whatsappRepository.verificarDocumentoAnulado({
        entidadTipo: envio.entidad_tipo,
        entidadId: envio.entidad_id
      })
      if (anulado) {
        await whatsappRepository.actualizarResultadoEnvio(envio.id, {
          estado_envio: 'CANCELADO',
          error_codigo: 'COMPROBANTE_ANULADO',
          error_resumen: 'Documento comercial anulado antes de completar el envío.'
        })
        return { skipped: true, reason: 'COMPROBANTE_ANULADO' }
      }

      const conf = await this.obtenerConfiguracionEvolution({
        empresaId: envio.empresa_id,
        branchId: envio.branch_id,
        configId: envio.metadata?.config_whatsapp_id || null
      })

      const texto = envio.contenido_snapshot || envio.mensaje
      const meta = envio.metadata || {}
      let result = null

      // R155: Fallback PDF -> solo texto si falla o no hay PDF
      if (meta.pdf_base64) {
        try {
          result = await evolutionClient.sendMedia({
            url: conf.url,
            apikey: conf.apikey,
            instancia: conf.instancia,
            number: envio.destinatario_whatsapp,
            mediaBase64: meta.pdf_base64,
            mimetype: 'application/pdf',
            caption: texto,
            fileName: meta.file_name || 'documento.pdf',
            delay: 1200
          })
        } catch (pdfErr) {
          if (evolutionClient.esErrorTransitorio(pdfErr)) throw pdfErr
          result = await evolutionClient.sendText({
            url: conf.url,
            apikey: conf.apikey,
            instancia: conf.instancia,
            number: envio.destinatario_whatsapp,
            text: texto
          })
        }
      } else {
        result = await evolutionClient.sendText({
          url: conf.url,
          apikey: conf.apikey,
          instancia: conf.instancia,
          number: envio.destinatario_whatsapp,
          text: texto
        })
      }

      // R155: Adjuntos secundarios en try/catch aislado (nunca fallan el envío principal)
      const warningsSecundarios = []
      if (Array.isArray(meta.adjuntos_secundarios)) {
        for (const adj of meta.adjuntos_secundarios) {
          if (!adj?.base64) continue
          try {
            await evolutionClient.sendMedia({
              url: conf.url,
              apikey: conf.apikey,
              instancia: conf.instancia,
              number: envio.destinatario_whatsapp,
              mediaBase64: adj.base64,
              mimetype: adj.mimetype || 'application/octet-stream',
              caption: adj.caption || '',
              fileName: adj.fileName || 'adjunto',
              delay: 800
            })
          } catch (secErr) {
            warningsSecundarios.push({ fileName: adj.fileName, error: secErr.message })
          }
        }
      }

      const nowIso = new Date().toISOString()
      const cleanMeta = { ...meta, pdf_base64: undefined, adjuntos_secundarios: undefined }
      if (warningsSecundarios.length > 0) cleanMeta.warnings_secundarios = warningsSecundarios

      const actualizado = await whatsappRepository.actualizarResultadoEnvio(envio.id, {
        estado_envio: 'ENVIADO',
        proveedor_referencia: result?.messageId || null,
        fecha_envio: nowIso,
        error_codigo: null,
        error_resumen: null,
        metadata: cleanMeta
      })

      // R153 Capa 2: Verificación rápida post-envío (4.5s y 15s) sin bloquear HTTP
      if (actualizado?.proveedor_referencia) {
        this._programarVerificacionTicks(actualizado.id)
      }

      return { success: true, envio: actualizado }
    } catch (err) {
      const transitorio = evolutionClient.esErrorTransitorio(err)
      const intentoActual = Number(envio.numero_intento || 1)

      await whatsappRepository.actualizarResultadoEnvio(envio.id, {
        estado_envio: 'FALLIDO',
        error_codigo: String(err.code || 'EVOLUTION_ERROR').slice(0, 50),
        error_resumen: String(err.message || 'Error al despachar WhatsApp')
      })

      // R151: Reintento automático con backoff exponencial (30s * 2^n) SOLO en errores transitorios
      if (transitorio && intentoActual < MAX_RETRIES) {
        const delayMs = 30000 * Math.pow(2, intentoActual - 1)
        const timer = setTimeout(() => {
          this.programarEnColaMemoria(envio.id)
        }, delayMs)
        if (timer.unref) timer.unref()
      } else if (envio.usuario_id && envio.branch_id) {
        // R155: Alerta In-App al usuario creador ante fallo definitivo
        await notificacionesService.crear({
          empresaId: envio.empresa_id,
          branchId: envio.branch_id,
          usuarioId: envio.usuario_id,
          categoria: 'ENVIO_WHATSAPP_FALLIDO',
          severidad: 'WARNING',
          tipo: 'error',
          titulo: `Fallo envío WhatsApp a +${envio.destinatario_whatsapp}`,
          mensaje: `${err.message || 'No se pudo completar el envío.'}`,
          entidadTipo: envio.entidad_tipo,
          entidadId: envio.entidad_id,
          accionUrl: '/comunicaciones',
          metadata: { envio_id: envio.id, error_codigo: err.code || 'EVOLUTION_ERROR' }
        }).catch(() => {})
      }

      return { success: false, error: err.message, code: err.code }
    }
  },

  _programarVerificacionTicks(envioId) {
    const t1 = setTimeout(() => {
      this.sincronizarEstadoEnvio(envioId).catch(() => {})
    }, 4500)
    const t2 = setTimeout(() => {
      this.sincronizarEstadoEnvio(envioId).catch(() => {})
    }, 15000)
    if (t1.unref) t1.unref()
    if (t2.unref) t2.unref()
  },

  // ── 6. Acciones de Monitor: Reintentar, Cancelar, Procesar Cola ────────────
  async reintentarEnvio(envioId, { branchId, esSuperAdmin }) {
    const envio = await whatsappRepository.obtenerEnvioPorId(envioId)
    if (!envio) {
      const err = new Error('Envío no encontrado.')
      err.statusCode = 404
      throw err
    }
    if (!esSuperAdmin && branchId && envio.branch_id !== branchId) {
      const err = new Error('Sin acceso a este envío.')
      err.statusCode = 403
      throw err
    }
    if (['ENVIADO', 'ENTREGADO', 'LEIDO', 'CANCELADO'].includes(envio.estado_envio)) {
      const err = new Error(`No se puede reintentar un envío en estado ${envio.estado_envio}.`)
      err.statusCode = 400
      throw err
    }
    return this.procesarEnvioPendiente(envioId)
  },

  async cancelarEnvio(envioId, { branchId, esSuperAdmin }) {
    const updated = await whatsappRepository.cancelarEnvioAtomico(envioId, { branchId, esSuperAdmin })
    if (!updated) {
      const current = await whatsappRepository.obtenerEnvioPorId(envioId)
      const err = new Error(
        current
          ? `No se puede cancelar: el envío ya está en estado ${current.estado_envio} (R150).`
          : 'Envío no encontrado.'
      )
      err.statusCode = current ? 400 : 404
      throw err
    }
    return updated
  },

  async procesarCola({ branchId, esSuperAdmin, limite = 15 }) {
    const safeLimit = Math.min(Math.max(1, Number(limite) || 15), 50)
    const pendientes = await whatsappRepository.obtenerPendientesCola({ branchId, esSuperAdmin, limite: safeLimit })
    let procesados = 0
    for (const row of pendientes) {
      this.programarEnColaMemoria(row.id)
      procesados += 1
    }
    return { encolados: procesados, limite_aplicado: safeLimit }
  },

  // ── 7. Sincronización de Ticks (Capas 1, 2 y 3 — R153, R156) ───────────────
  async sincronizarEstadoEnvio(envioId) {
    const envio = await whatsappRepository.obtenerEnvioPorId(envioId)
    if (!envio || !envio.proveedor_referencia || envio.estado_envio === 'LEIDO') {
      return { updated: false, envio }
    }
    const conf = await this.obtenerConfiguracionEvolution({
      empresaId: envio.empresa_id,
      branchId: envio.branch_id,
      configId: envio.metadata?.config_whatsapp_id || null
    })

    const res = await evolutionClient.findStatusMessage({
      url: conf.url,
      apikey: conf.apikey,
      instancia: conf.instancia,
      messageId: envio.proveedor_referencia
    })

    const lista = Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : res ? [res] : []
    let mejorEstado = null
    for (const item of lista) {
      const mapped = evolutionClient.mapearEstadoEvolution(item?.status ?? item?.ack ?? item?.update?.status)
      if (mapped && (!mejorEstado || evolutionClient.ESTADO_ENVIO_PRECEDENCIA[mapped] > evolutionClient.ESTADO_ENVIO_PRECEDENCIA[mejorEstado])) {
        mejorEstado = mapped
      }
    }

    if (!mejorEstado) return { updated: false, envio }
    return whatsappRepository.actualizarEstadoMonotonico(envio, mejorEstado)
  },

  async sincronizarPendientes({ branchId = null, esSuperAdmin = false } = {}) {
    const candidatos = await whatsappRepository.obtenerParaSincronizarTicks({ branchId, esSuperAdmin, limite: 25 })
    let actualizados = 0
    for (const envio of candidatos) {
      try {
        const res = await this.sincronizarEstadoEnvio(envio.id)
        if (res.updated) actualizados += 1
      } catch {
        // Ignorar errores individuales de polling para no detener el lote
      }
    }
    return { revisados: candidatos.length, actualizados }
  },

  // R153 Capa 1 + R156: Webhook Evolution API autenticado en tiempo constante
  async procesarWebhookEvolution({ apikey, payload }) {
    const envKey = process.env.EVOLUTION_API_KEY || ''
    const validEnv = envKey && evolutionClient.safeCompareSecret(apikey, envKey)
    const validDb = !validEnv && (await whatsappRepository.existeApiKeyActiva(apikey))

    if (!validEnv && !validDb) {
      const err = new Error('Webhook no autorizado: API Key inválida (R156).')
      err.statusCode = 401
      throw err
    }

    const eventName = String(payload?.event || payload?.type || '').toLowerCase()
    if (!['messages.update', 'messages_update', 'message.ack'].includes(eventName)) {
      return { ignored: true, event: eventName }
    }

    const items = Array.isArray(payload?.data) ? payload.data : payload?.data ? [payload.data] : []
    let actualizados = 0
    for (const item of items) {
      const msgId = item?.keyId || item?.key?.id || item?.id
      const rawStatus = item?.status ?? item?.update?.status ?? item?.ack
      const mapped = evolutionClient.mapearEstadoEvolution(rawStatus)
      if (!msgId || !mapped) continue

      const envio = await whatsappRepository.buscarPorProveedorReferencia(msgId)
      if (!envio) continue
      const res = await whatsappRepository.actualizarEstadoMonotonico(envio, mapped)
      if (res.updated) actualizados += 1
    }

    return { ok: true, actualizados }
  },

  // ── 8. Envío Directo de Texto (Utilidad) ───────────────────────────────────
  async enviarTextoDirecto({ numero, texto, empresaId, branchId, usuarioId, configId = null, esSuperAdmin = false }) {
    const envios = await this.encolarEnvio({
      empresaId,
      branchId,
      usuarioId,
      configId,
      esSuperAdmin,
      telefonos: [numero],
      categoria: 'SISTEMA',
      titulo: 'Mensaje WhatsApp directo',
      texto,
      despacharInmediato: false
    })
    if (envios.length === 0) return { success: false }
    return this.procesarEnvioPendiente(envios[0].id)
  },

  async listarEnvios(params) {
    return whatsappRepository.listarEnvios(params)
  },

  async resumenEnvios(params) {
    return whatsappRepository.resumenEnvios(params)
  }
}

module.exports = whatsappService
