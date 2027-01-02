'use strict'

const facturacionRepository = require('../repositories/facturacion.repository')
const sunatService = require('../services/sunat.service')
const { getFactores } = require('../../../utils/factores')
const {
  getSunatConfig,
  estaEnvioHabilitado,
  esEnvioAutomaticoHabilitado
} = require('../../../utils/sunatConfig')

const facturacionController = {
  async estadoConfiguracion(request, reply) {
    const { empresa_id: empresaId, branch_id: branchId } = request.user || {}
    const cfg = getSunatConfig()
    const { empresa, sucursal } = await facturacionRepository.getEmpresaYSucursal(empresaId, branchId)

    const envioHabilitado = estaEnvioHabilitado(empresa)
    const envioAutomaticoActivo = esEnvioAutomaticoHabilitado(empresa)
    const emisorConfigurado = cfg.perfilDevops.activo
      ? Boolean(cfg.perfilDevops.ruc && cfg.perfilDevops.direccion && cfg.perfilDevops.ubigeo)
      : Boolean((sucursal?.ruc || empresa?.ruc) && (sucursal?.direccion || empresa?.direccion))

    return reply.send({
      success: true,
      data: {
        sunat_envio_activo_global: cfg.envioActivoGlobal,
        envio_sunat_activo_entidad: Boolean(empresa?.envio_sunat_activo),
        envio_automatico_activo: envioAutomaticoActivo,
        modo_devops: cfg.perfilDevops.activo,
        perfil_devops: cfg.perfilDevops.activo
          ? {
              ruc: cfg.perfilDevops.ruc,
              razon_social: cfg.perfilDevops.razonSocial,
              ubigeo: cfg.perfilDevops.ubigeo,
              direccion: cfg.perfilDevops.direccion,
              distrito: cfg.perfilDevops.distrito,
              anexo: cfg.perfilDevops.anexo
            }
          : null,
        emisor_fiscal: {
          ruc: sucursal?.ruc || empresa?.ruc || '',
          razon_social: empresa?.razon_social || sucursal?.razon_social || ''
        },
        envio_habilitado: envioHabilitado,
        emisor_configurado: emisorConfigurado
      }
    })
  },

  async listarComprobantes(request, reply) {
    const { branch_id: branchId, es_super_admin: esSuperAdmin } = request.user || {}
    const {
      fecha_inicio: fechaInicio,
      fecha_fin: fechaFin,
      estado,
      estado_sunat: estadoSunat,
      tipo_comprobante_id: tipoComprobante,
      comprobante,
      fecha,
      cliente,
      total,
      metodo_pago: metodoPago,
      monto_pago: montoPago,
      respuesta,
      page,
      limit,
      export: exportFlag
    } = request.query || {}

    const { factorPrecio } = await getFactores()
    const exportMode = exportFlag === 'true' || exportFlag === true
    const result = await facturacionRepository.listarComprobantes({
      branchId,
      esSuperAdmin: Boolean(esSuperAdmin),
      fechaInicio,
      fechaFin,
      estado,
      estadoSunat,
      tipoComprobante,
      comprobante,
      fecha,
      cliente,
      total,
      metodoPago,
      montoPago,
      respuesta,
      page,
      limit,
      exportMode,
      factorPrecio
    })

    return reply.send({
      success: true,
      data: result.rows,
      total: result.total,
      page: result.page,
      limit: result.limit,
      total_pages: result.total_pages
    })
  },

  async resumenSunat(request, reply) {
    const { branch_id: branchId, es_super_admin: esSuperAdmin } = request.user || {}
    const {
      fecha_inicio: fechaInicio,
      fecha_fin: fechaFin,
      estado,
      tipo_comprobante_id: tipoComprobante
    } = request.query || {}

    const resumen = await facturacionRepository.getResumenSunat({
      branchId,
      esSuperAdmin: Boolean(esSuperAdmin),
      fechaInicio,
      fechaFin,
      estado,
      tipoComprobante
    })

    return reply.send({
      success: true,
      data: resumen
    })
  },

  async dryRunSunat(request, reply) {
    const { id } = request.params
    const { branch_id: branchId, es_super_admin: esSuperAdmin } = request.user || {}
    await facturacionRepository.validarAccesoVenta(id, { branchId, esSuperAdmin: Boolean(esSuperAdmin) })

    const res = await sunatService.dryRunDocumento(id)
    return reply.send(res)
  },

  async transmitirSunat(request, reply) {
    const { id } = request.params
    const { branch_id: branchId, es_super_admin: esSuperAdmin } = request.user || {}
    await facturacionRepository.validarAccesoVenta(id, { branchId, esSuperAdmin: Boolean(esSuperAdmin) })

    const res = await sunatService.transmitirDocumento(id)
    return reply.send(res)
  },

  async enviarPendientesSunat(request, reply) {
    const { branch_id: branchId, es_super_admin: esSuperAdmin } = request.user || {}
    const ids = await facturacionRepository.getPendientesEnvio({
      branchId,
      esSuperAdmin: Boolean(esSuperAdmin),
      limit: 50
    })

    if (ids.length === 0) {
      return reply.send({
        success: true,
        total: 0,
        resultados: [],
        message: 'No hay comprobantes pendientes por enviar.'
      })
    }

    const resultados = await sunatService.procesarTransmisionesSecuenciales(ids, { delayMs: 300 })
    return reply.send({
      success: true,
      total: ids.length,
      resultados
    })
  },

  async comunicarBaja(request, reply) {
    const { id } = request.params
    const { motivo } = request.body || {}
    const { id: usuarioId, branch_id: branchId, es_super_admin: esSuperAdmin } = request.user || {}

    await facturacionRepository.validarAccesoVenta(id, { branchId, esSuperAdmin: Boolean(esSuperAdmin) })

    const res = await sunatService.comunicarBaja(id, {
      motivo,
      usuarioId,
      branchId,
      esSuperAdmin: Boolean(esSuperAdmin)
    })
    return reply.send(res)
  },

  async consultarBaja(request, reply) {
    const { id } = request.params
    const { branch_id: branchId, es_super_admin: esSuperAdmin } = request.user || {}
    await facturacionRepository.validarAccesoVenta(id, { branchId, esSuperAdmin: Boolean(esSuperAdmin) })

    const res = await sunatService.consultarTicketBaja(id)
    return reply.send(res)
  }
}

module.exports = facturacionController
