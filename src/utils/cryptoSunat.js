'use strict'

const crypto = require('node:crypto')

const PREFIX = 'v1:'

/**
 * Deriva una clave AES-256 (32 bytes) a partir de FERNET_KEY o SUNAT_SECRET_KEY.
 */
function resolveKey(secretKey) {
  const raw = secretKey ?? process.env.FERNET_KEY ?? process.env.SUNAT_SECRET_KEY ?? ''
  const trimmed = String(raw).trim()
  if (!trimmed) {
    const err = new Error('FERNET_KEY no configurada para cifrar/descifrar credenciales SUNAT.')
    err.code = 'SUNAT_KEY_MISSING'
    throw err
  }
  return crypto.createHash('sha256').update(trimmed).digest()
}

/**
 * Cifra un secreto (ej. sunat_api_password) usando AES-256-GCM.
 * Formato resultante: v1:<iv_b64>:<tag_b64>:<cipher_b64>
 */
function encryptSunatSecret(plainText, secretKey) {
  if (plainText === null || plainText === undefined || String(plainText) === '') {
    return ''
  }
  const key = resolveKey(secretKey)
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([
    cipher.update(String(plainText), 'utf8'),
    cipher.final()
  ])
  const tag = cipher.getAuthTag()
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`
}

/**
 * Descifra un secreto cifrado con encryptSunatSecret.
 */
function decryptSunatSecret(cipherText, secretKey) {
  if (!cipherText || typeof cipherText !== 'string') {
    const err = new Error('Secreto SUNAT cifrado inválido o vacío.')
    err.code = 'SUNAT_DECRYPT_ERROR'
    throw err
  }
  if (!cipherText.startsWith(PREFIX)) {
    const err = new Error('Formato de secreto SUNAT no soportado.')
    err.code = 'SUNAT_DECRYPT_ERROR'
    throw err
  }

  const key = resolveKey(secretKey)
  const parts = cipherText.slice(PREFIX.length).split(':')
  if (parts.length !== 3) {
    const err = new Error('Estructura de secreto SUNAT corrupta.')
    err.code = 'SUNAT_DECRYPT_ERROR'
    throw err
  }

  try {
    const [ivB64, tagB64, dataB64] = parts
    const iv = Buffer.from(ivB64, 'base64')
    const tag = Buffer.from(tagB64, 'base64')
    const encrypted = Buffer.from(dataB64, 'base64')
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()])
    return decrypted.toString('utf8')
  } catch (cause) {
    const err = new Error('No se pudo descifrar la credencial SUNAT.')
    err.code = 'SUNAT_DECRYPT_ERROR'
    err.cause = cause
    throw err
  }
}

module.exports = {
  encryptSunatSecret,
  decryptSunatSecret
}
