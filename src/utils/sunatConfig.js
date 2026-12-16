'use strict'

const DEFAULT_API_URL = 'https://sunatmfp.mifacturaperu.com'

function parseBool(val, defaultVal = false) {
  if (val === undefined || val === null || val === '') return defaultVal
  if (typeof val === 'boolean') return val
  const norm = String(val).trim().toLowerCase()
  if (['true', '1', 'yes', 'si', 'on'].includes(norm)) return true
  if (['false', '0', 'no', 'off'].includes(norm)) return false
  return defaultVal
}

function parseIntSafe(val, defaultVal) {
  if (val === undefined || val === null || val === '') return defaultVal
  const parsed = Number.parseInt(String(val), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : defaultVal
}

/**
 * Construye la configuración efectiva de SUNAT/OSE desde variables de entorno.
 */
function getSunatConfig(env = process.env) {
  const apiUrl = String(env.SUNAT_API_URL || DEFAULT_API_URL).trim().replace(/\/+$/, '')

  const endpointOrDefault = (override, path) => {
    const trimmed = String(override || '').trim()
    return trimmed || `${apiUrl}${path}`
  }

  return {
    perfilDevops: {
      activo: parseBool(env.PERFIL_API_DEVOPS, false),
      ruc: String(env.PERFIL_API_RUC || '').trim(),
      razonSocial: String(env.PERFIL_API_RAZON_SOCIAL || '').trim(),
      ubigeo: String(env.PERFIL_API_UBIGEO || '').trim(),
      direccion: String(env.PERFIL_API_DIRECCION || '').trim(),
      anexo: String(env.PERFIL_API_ANEXO || '0000').trim() || '0000',
      distrito: String(env.PERFIL_API_DISTRITO || '').trim().toUpperCase()
    },
    envioActivoGlobal: parseBool(env.SUNAT_ENVIO_ACTIVO, false),
    envioAutomatico: parseBool(env.SUNAT_ENVIO_AUTOMATICO, false),
    apiUrl,
    apiEmail: String(env.SUNAT_API_EMAIL || '').trim(),
    apiPassword: String(env.SUNAT_API_PASSWORD || ''),
    timeoutAuthMs: parseIntSafe(env.SUNAT_TIMEOUT_AUTH_SECONDS, 8) * 1000,
    timeoutTxMs: parseIntSafe(env.SUNAT_TIMEOUT_TX_SECONDS, 10) * 1000,
    endpoints: {
      getToken: endpointOrDefault(env.ENDPOINT_GET_TOKEN, '/api/v1/auth/user-token/get-token'),
      comprobantes: endpointOrDefault(env.ENDPOINT_COMPROBANTES, '/api/v1/transaccion/doc/comprobante'),
      notas: endpointOrDefault(env.ENDPOINT_NOTAS, '/api/v1/transaccion/doc/nota'),
      resumen: endpointOrDefault(env.ENDPOINT_RESUMEN, '/api/v1/transaccion/doc/resumen'),
      baja: endpointOrDefault(env.ENDPOINT_BAJA, '/api/v1/transaccion/doc/baja')
    }
  }
}

/**
 * Compuerta de envío:
 * - Si PERFIL_API_DEVOPS=true -> true (ignora SUNAT_ENVIO_ACTIVO y empresa.envio_sunat_activo).
 * - Si PERFIL_API_DEVOPS=false -> exige SUNAT_ENVIO_ACTIVO=true y empresa.envio_sunat_activo=true (si empresa se provee).
 */
function estaEnvioHabilitado(empresa = null, env = process.env) {
  const cfg = getSunatConfig(env)
  if (cfg.perfilDevops.activo) return true
  if (!cfg.envioActivoGlobal) return false
  if (empresa) return Boolean(empresa.envio_sunat_activo)
  return true
}

/**
 * Compuerta de envío automático post-emisión y worker periódico.
 */
function esEnvioAutomaticoHabilitado(empresa = null, env = process.env) {
  const cfg = getSunatConfig(env)
  return Boolean(cfg.envioAutomatico) && estaEnvioHabilitado(empresa, env)
}

/**
 * Valida que el perfil DevOps tenga todos los campos fiscales requeridos cuando está activo.
 */
function validarPerfilDevops(env = process.env) {
  const cfg = getSunatConfig(env)
  if (!cfg.perfilDevops.activo) return cfg.perfilDevops

  const missingFields = []
  if (!cfg.perfilDevops.ruc) missingFields.push('PERFIL_API_RUC')
  if (!cfg.perfilDevops.direccion) missingFields.push('PERFIL_API_DIRECCION')
  if (!cfg.perfilDevops.ubigeo) missingFields.push('PERFIL_API_UBIGEO')
  if (!cfg.perfilDevops.distrito) missingFields.push('PERFIL_API_DISTRITO')

  if (missingFields.length > 0) {
    const err = new Error(`Perfil DevOps incompleto. Faltan: ${missingFields.join(', ')}`)
    err.code = 'PERFIL_DEVOPS_INCOMPLETO'
    err.missingFields = missingFields
    throw err
  }

  return cfg.perfilDevops
}

module.exports = {
  getSunatConfig,
  estaEnvioHabilitado,
  esEnvioAutomaticoHabilitado,
  validarPerfilDevops
}
