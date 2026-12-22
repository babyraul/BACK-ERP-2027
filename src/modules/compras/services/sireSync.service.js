'use strict'

const { db } = require('../../../db')
const { getFactores, toPrecioInt, toPrecioVisual } = require('../../../utils/factores')
const sireRepo = require('../repositories/sire.repository')
const sireConfig = require('./sireConfig.service')
const sireSunat = require('./sireSunat.service')
const sireParser = require('./sireParser.service')

function createSyncError(statusCode, message, code = 'SIRE_SYNC_ERROR') {
  const err = new Error(message)
  err.statusCode = statusCode
  err.code = code
  return err
}

function validatePeriodo(periodo) {
  const p = String(periodo || '').trim()
  if (!/^\d{6}$/.test(p)) {
    throw createSyncError(400, 'El periodo debe tener formato AAAAMM (ej. 202612)', 'SIRE_PERIODO_INVALIDO')
  }
  return p
}

function buildLockKey(branchId, periodo) {
  return `${branchId}:${periodo}`
}

async function mapRegistrosParaUpsert(branchId, periodo, registros) {
  const { factorPrecio } = await getFactores()
  return registros.map((reg) => ({
    branch_id: branchId,
    periodo: String(reg.periodo || periodo),
    proveedor_ruc: String(reg.proveedor_ruc || '').trim(),
    proveedor_nombre: String(reg.proveedor_nombre || 'PROVEEDOR SIRE').trim().toUpperCase().slice(0, 250),
    tipo_comprobante: String(reg.tipo_comprobante || '01').trim().padStart(2, '0'),
    serie: String(reg.serie || '').trim().toUpperCase(),
    correlativo: String(reg.correlativo || '').trim().replace(/^0+/, '') || '0',
    fecha_emision: reg.fecha_emision,
    fecha_vencimiento: reg.fecha_vencimiento || null,
    monto_neto: toPrecioInt(Number(reg.monto_neto) || 0, factorPrecio),
    monto_igv: toPrecioInt(Number(reg.monto_igv) || 0, factorPrecio),
    monto_total: toPrecioInt(Number(reg.monto_total) || 0, factorPrecio),
    moneda: String(reg.moneda || 'PEN').trim().toUpperCase(),
    aplica_detraccion: Boolean(reg.aplica_detraccion),
    tasa_detraccion: Number(reg.tasa_detraccion || 0).toFixed(2),
    monto_detraccion: Number(reg.monto_detraccion || 0).toFixed(4),
    tipo_adquisicion: String(reg.tipo_adquisicion || 'MERCADERIA').slice(0, 30),
  }))
}

async function ejecutarSyncBackground({ jobId, branchId, periodo, lockKey, logger }) {
  try {
    await sireRepo.actualizarSyncJob(jobId, { estado: 'AUTENTICANDO' })
    const creds = await sireConfig.resolveSireCredentials(branchId)
    const accessToken = await sireSunat.obtenerTokenOAuth2(creds)

    await sireRepo.actualizarSyncJob(jobId, { estado: 'GENERANDO_TICKET' })
    const numTicket = await sireSunat.solicitarExportacionPropuesta({ accessToken, periodo })

    await sireRepo.actualizarSyncJob(jobId, { estado: 'ESPERANDO_SUNAT', num_ticket: numTicket })
    const reporte = await sireSunat.esperarTicketConPolling({
      accessToken,
      periodo,
      numTicket,
    })

    await sireRepo.actualizarSyncJob(jobId, { estado: 'DESCARGANDO' })
    const zipBuffer = await sireSunat.descargarArchivoReporteZip({
      accessToken,
      nomArchivoReporte: reporte.nomArchivoReporte,
      codTipoArchivoReporte: reporte.codTipoArchivoReporte,
      periodo,
      codProceso: reporte.codProceso,
      numTicket,
    })

    const txtContent = sireParser.extraerTxtDesdeZip(zipBuffer)
    const registros = sireParser.parsearTxtPropuestaRce(txtContent, { periodo })

    await sireRepo.actualizarSyncJob(jobId, {
      estado: 'GUARDANDO',
      total_descargados: registros.length,
    })

    const rows = await mapRegistrosParaUpsert(branchId, periodo, registros)
    const resumen = await db.transaction(async (tx) => sireRepo.upsertComprasSireTx(tx, rows))

    await sireRepo.actualizarUltimoSync(branchId)
    await sireRepo.actualizarSyncJob(jobId, {
      estado: 'COMPLETADO',
      total_descargados: registros.length,
      ingresados: resumen.ingresados,
      actualizados: resumen.actualizados,
    })
  } catch (err) {
    if (logger && typeof logger.error === 'function') {
      logger.error({ err, jobId, branchId, periodo }, 'Error en sincronización SIRE background')
    }
    try {
      await sireRepo.actualizarSyncJob(jobId, {
        estado: 'ERROR',
        error_mensaje: err?.message || 'Error inesperado durante sincronización SIRE',
      })
    } catch {
      // Evitar unhandled rejection si falla la actualización de estado
    }
  } finally {
    try {
      await sireRepo.releaseSyncLock(lockKey)
    } catch {
      // Evitar unhandled rejection al liberar advisory lock
    }
  }
}

async function iniciarSincronizacionSunat({ branchId, periodo, logger }) {
  if (!branchId) throw createSyncError(400, 'Se requiere branch_id', 'SIRE_BRANCH_REQUIRED')
  const periodoVal = validatePeriodo(periodo)
  const lockKey = buildLockKey(branchId, periodoVal)

  const acquired = await sireRepo.tryAcquireSyncLock(lockKey)
  if (!acquired) {
    throw createSyncError(
      409,
      `Ya existe una sincronización SIRE en curso para el periodo ${periodoVal}`,
      'SIRE_SYNC_IN_PROGRESS'
    )
  }

  try {
    // Pre-validación de credenciales antes de crear el job
    await sireConfig.resolveSireCredentials(branchId)

    const job = await sireRepo.crearSyncJob({ branchId, periodo: periodoVal })

    setImmediate(() => {
      ejecutarSyncBackground({
        jobId: job.id,
        branchId,
        periodo: periodoVal,
        lockKey,
        logger,
      })
    })

    return { jobId: job.id, estado: job.estado, periodo: periodoVal }
  } catch (err) {
    try {
      await sireRepo.releaseSyncLock(lockKey)
    } catch {
      // No enmascarar el error original
    }
    throw err
  }
}

async function obtenerEstadoJob({ branchId, jobId }) {
  if (!branchId) throw createSyncError(400, 'Se requiere branch_id', 'SIRE_BRANCH_REQUIRED')
  const job = await sireRepo.obtenerSyncJob(jobId, branchId)
  if (!job) throw createSyncError(404, 'Job de sincronización SIRE no encontrado', 'SIRE_JOB_NOT_FOUND')
  return job
}

async function listarComprasSire({ branchId, periodo, estado = 'TODOS' }) {
  if (!branchId) throw createSyncError(400, 'Se requiere branch_id', 'SIRE_BRANCH_REQUIRED')
  const [{ factorPrecio }, { rows, sire_ultimo_sync }] = await Promise.all([
    getFactores(),
    sireRepo.listarComprasSire({ branchId, periodo, estado }),
  ])

  const registros = rows.map((r) => ({
    ...r,
    monto_neto: toPrecioVisual(r.monto_neto, factorPrecio),
    monto_igv: toPrecioVisual(r.monto_igv, factorPrecio),
    monto_total: toPrecioVisual(r.monto_total, factorPrecio),
  }))

  return { registros, sire_ultimo_sync }
}

async function importarDocumentos({ branchId, periodo, documentos, txt }) {
  if (!branchId) throw createSyncError(400, 'Se requiere branch_id', 'SIRE_BRANCH_REQUIRED')
  const periodoVal = validatePeriodo(periodo)

  let parsed
  if (typeof txt === 'string' && txt.trim()) {
    parsed = sireParser.parsearTxtPropuestaRce(txt, { periodo: periodoVal })
  } else if (Array.isArray(documentos) && documentos.length > 0) {
    parsed = documentos
  } else {
    throw createSyncError(400, 'Debe enviar documentos o contenido txt para importar', 'SIRE_IMPORT_EMPTY')
  }

  const rows = await mapRegistrosParaUpsert(branchId, periodoVal, parsed)
  const resumen = await db.transaction(async (tx) => sireRepo.upsertComprasSireTx(tx, rows))

  return {
    periodo: periodoVal,
    total_procesados: rows.length,
    ingresados: resumen.ingresados,
    actualizados: resumen.actualizados,
  }
}

module.exports = {
  iniciarSincronizacionSunat,
  obtenerEstadoJob,
  listarComprasSire,
  importarDocumentos,
}
