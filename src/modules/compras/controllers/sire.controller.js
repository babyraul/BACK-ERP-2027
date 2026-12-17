'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')
const sireRepo = require('../repositories/sire.repository')
const sireSyncService = require('../services/sireSync.service')
const sunatScraperService = require('../services/sunatScraper.service')

function getBranchId(request) {
  if (request.user?.es_super_admin) {
    return request.query?.branch_id || request.body?.branch_id || request.headers['x-branch-id'] || request.user?.branch_id
  }
  return request.user?.branch_id
}

function handleError(reply, err) {
  const status = err.statusCode || 500
  return reply.code(status).send({
    ok: false,
    code: err.code || 'SIRE_ERROR',
    message: err.message || 'Error interno en módulo SIRE',
  })
}

class SireController {
  async listar(request, reply) {
    try {
      const branchId = getBranchId(request)
      const q = request.query || {}
      const data = await sireSyncService.listarComprasSire({
        branchId,
        periodo: q.periodo,
        estado: q.estado || 'TODOS',
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async sunatDescargar(request, reply) {
    try {
      const branchId = getBranchId(request)
      const b = request.body || {}
      const data = await sireSyncService.iniciarSincronizacionSunat({
        branchId,
        periodo: b.periodo,
        logger: request.log,
      })
      return reply.code(202).send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async obtenerSyncJob(request, reply) {
    try {
      const branchId = getBranchId(request)
      const data = await sireSyncService.obtenerEstadoJob({
        branchId,
        jobId: request.params.jobId,
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async importar(request, reply) {
    try {
      const branchId = getBranchId(request)
      const b = request.body || {}
      const data = await sireSyncService.importarDocumentos({
        branchId,
        periodo: b.periodo,
        documentos: b.documentos,
        txt: b.txt,
      })
      return reply.code(201).send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async descargarArchivos(request, reply) {
    try {
      const branchId = getBranchId(request)
      const b = request.body || {}
      const data = await sunatScraperService.descargarArchivosComprobante({
        branchId,
        id: b.id,
        logger: request.log,
      })
      return reply.send({ ok: true, data })
    } catch (err) {
      return handleError(reply, err)
    }
  }

  async obtenerArchivo(request, reply) {
    try {
      const branchId = getBranchId(request)
      const { id } = request.params || {}
      const tipo = String(request.query?.tipo || 'pdf').trim().toLowerCase()
      if (!['pdf', 'xml'].includes(tipo)) {
        return reply.code(400).send({ ok: false, code: 'TIPO_INVALIDO', message: 'El parámetro tipo debe ser pdf o xml' })
      }

      const comprobante = await sireRepo.obtenerCompraSirePorId(id, branchId)
      if (!comprobante) {
        return reply.code(404).send({ ok: false, code: 'SIRE_NOT_FOUND', message: 'Comprobante SIRE no encontrado' })
      }

      const filePath = tipo === 'xml' ? comprobante.archivo_xml : comprobante.archivo_pdf
      if (!filePath) {
        return reply.code(404).send({ ok: false, code: 'ARCHIVO_NO_DISPONIBLE', message: `Archivo ${tipo.toUpperCase()} aún no descargado` })
      }

      const content = await fs.readFile(filePath)
      const filename = path.basename(filePath)
      const contentType = tipo === 'xml' ? 'application/xml; charset=utf-8' : 'application/pdf'
      const disposition = tipo === 'xml' ? `attachment; filename="${filename}"` : `inline; filename="${filename}"`

      return reply
        .header('Content-Type', contentType)
        .header('Content-Disposition', disposition)
        .send(content)
    } catch (err) {
      if (err.code === 'ENOENT') {
        return reply.code(404).send({ ok: false, code: 'ARCHIVO_NO_ENCONTRADO', message: 'El archivo ya no existe en disco' })
      }
      return handleError(reply, err)
    }
  }
}

module.exports = new SireController()
