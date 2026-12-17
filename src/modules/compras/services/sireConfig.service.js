'use strict'

const defaultRepo = require('../repositories/sire.repository')

function createConfigError(message, code = 'SIRE_CONFIG_INCOMPLETA') {
  const err = new Error(message)
  err.statusCode = 400
  err.code = code
  return err
}

function isDevOpsProfileEnabled(env = process.env) {
  return String(env.PERFIL_SIRE_DEVOPS || '').trim().toLowerCase() === 'true'
}

/**
 * Resuelve credenciales SIRE sin cifrado:
 * - Si PERFIL_SIRE_DEVOPS=TRUE, lee desde variables .env (PERFIL_SIRE_*).
 * - Caso contrario, lee desde la tabla sucursales por branch_id.
 */
async function resolveSireCredentials(branchId, { env = process.env, repo = defaultRepo } = {}) {
  let raw
  let source

  if (isDevOpsProfileEnabled(env)) {
    source = 'ENV_DEVOPS'
    raw = {
      ruc: env.PERFIL_SIRE_RUC,
      usuarioSol: env.PERFIL_SIRE_USUARIO_SOL,
      claveSol: env.PERFIL_SIRE_CLAVE_SOL,
      clientId: env.PERFIL_SIRE_CLIENT_ID,
      clientSecret: env.PERFIL_SIRE_SECRET,
    }
  } else {
    if (!branchId) {
      throw createConfigError('Se requiere branch_id para obtener credenciales SIRE de la sucursal')
    }
    const row = await repo.obtenerCredencialesSucursal(branchId)
    if (!row) {
      throw createConfigError('Sucursal no encontrada para configurar SIRE', 'SUCURSAL_NOT_FOUND')
    }
    source = 'SUCURSAL_DB'
    raw = {
      ruc: row.sire_ruc,
      usuarioSol: row.sire_usuario_sol,
      claveSol: row.sire_clave_sol,
      clientId: row.sire_client_id,
      clientSecret: row.sire_client_secret,
    }
  }

  const credentials = {
    ruc: String(raw.ruc || '').trim(),
    usuarioSol: String(raw.usuarioSol || '').trim(),
    claveSol: String(raw.claveSol || '').trim(),
    clientId: String(raw.clientId || '').trim(),
    clientSecret: String(raw.clientSecret || '').trim(),
    scope: String(env.PERFIL_SIRE_SCOPE || 'https://api-sire.sunat.gob.pe').trim(),
    source,
  }

  const faltantes = []
  if (!/^\d{11}$/.test(credentials.ruc)) faltantes.push('ruc')
  if (!credentials.usuarioSol) faltantes.push('usuarioSol')
  if (!credentials.claveSol) faltantes.push('claveSol')
  if (!credentials.clientId) faltantes.push('clientId')
  if (!credentials.clientSecret) faltantes.push('clientSecret')

  if (faltantes.length > 0) {
    throw createConfigError(
      `Credenciales SIRE incompletas o inválidas (${source}): ${faltantes.join(', ')}`
    )
  }

  return credentials
}

module.exports = {
  isDevOpsProfileEnabled,
  resolveSireCredentials,
}
