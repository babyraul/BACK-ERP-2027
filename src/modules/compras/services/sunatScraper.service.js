'use strict'
/* global document */

const fs = require('node:fs/promises')
const path = require('node:path')
const AdmZip = require('adm-zip')
const puppeteer = require('puppeteer')
const sireRepo = require('../repositories/sire.repository')
const sireConfig = require('./sireConfig.service')

const DEFAULT_CONCURRENCY = Number(process.env.SUNAT_SCRAPER_CONCURRENCY || 2)
const DEFAULT_TIMEOUT_MS = 60000
const HEADLESS = String(process.env.SUNAT_SCRAPER_HEADLESS ?? 'true').toLowerCase() !== 'false'
const STORAGE_BASE = path.resolve(__dirname, '../../../../storage/sire')
const SUNAT_LOGIN_URL = 'https://e-menu.sunat.gob.pe/cl-ti-itmenu/MenuInternet.htm?pestana=*&agrupacion=*'
const CHROME_USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

class Semaphore {
  constructor(max) {
    this.max = Math.max(1, Number(max) || 1)
    this.current = 0
    this.queue = []
  }

  acquire() {
    if (this.current < this.max) {
      this.current += 1
      return Promise.resolve()
    }
    return new Promise((resolve) => {
      this.queue.push(resolve)
    })
  }

  release() {
    this.current = Math.max(0, this.current - 1)
    if (this.queue.length > 0 && this.current < this.max) {
      this.current += 1
      const next = this.queue.shift()
      next()
    }
  }
}

const scraperSemaphore = new Semaphore(DEFAULT_CONCURRENCY)

function createScraperError(statusCode, message, code = 'SUNAT_SCRAPER_ERROR') {
  const err = new Error(message)
  err.statusCode = statusCode
  err.code = code
  return err
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function formatFechaDDMMYYYY(fechaStr) {
  const raw = String(fechaStr || '').trim().slice(0, 10)
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (match) return `${match[3]}/${match[2]}/${match[1]}`
  return raw
}

async function gotoWithRetry(page, url, options, maxAttempts = 2) {
  let lastError
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await page.goto(url, options)
      return
    } catch (err) {
      lastError = err
      const msg = String(err?.message || '')
      const isTransient = msg.includes('ERR_CONNECTION_RESET') || msg.includes('ERR_TIMED_OUT')
      if (!isTransient || attempt === maxAttempts) {
        throw err
      }
      await sleep(2000)
    }
  }
  throw lastError
}

async function clickByText(ctx, selectors, textHints) {
  return ctx.evaluate(
    (sels, hints) => {
      const elements = Array.from(document.querySelectorAll(sels.join(',')))
      for (const hint of hints) {
        const lowerHint = hint.toLowerCase()
        const target = elements.find((el) => (el.textContent || '').trim().toLowerCase().includes(lowerHint))
        if (target) {
          target.click()
          return true
        }
      }
      return false
    },
    selectors,
    textHints
  )
}

async function setInputIfExists(ctx, selectors, value) {
  for (const sel of selectors) {
    const handle = await ctx.$(sel)
    if (handle) {
      await handle.click({ clickCount: 3 })
      await handle.type(String(value || ''))
      return true
    }
  }
  return false
}

async function waitForDownloadedFiles(targetDir, prevFilesSet, waitMs = 15000) {
  const deadline = Date.now() + waitMs
  while (Date.now() < deadline) {
    const entries = await fs.readdir(targetDir)
    const hasPending = entries.some((f) => f.endsWith('.crdownload') || f.endsWith('.tmp'))
    const newComplete = entries.filter((f) => !prevFilesSet.has(f) && !f.endsWith('.crdownload') && !f.endsWith('.tmp'))
    if (!hasPending && newComplete.length > 0) {
      // Descomprime si SUNAT entregó un ZIP con el XML adentro
      for (const file of newComplete) {
        if (file.toLowerCase().endsWith('.zip')) {
          const zipPath = path.join(targetDir, file)
          try {
            const zip = new AdmZip(zipPath)
            zip.extractAllTo(targetDir, true)
          } catch {
            // Ignora zip corrupto
          }
        }
      }
      return await fs.readdir(targetDir)
    }
    await sleep(600)
  }
  return fs.readdir(targetDir)
}

/**
 * Descarga PDF y XML de un comprobante en compras_sire desde SUNAT SOL usando Puppeteer
 * con semáforo de concurrencia, timeout de 60s y cierre garantizado de navegador en finally.
 */
async function descargarArchivosComprobante({ branchId, id, logger }) {
  if (!branchId) throw createScraperError(400, 'Se requiere branch_id')
  if (!id) throw createScraperError(400, 'Se requiere el id del comprobante SIRE')

  const comprobante = await sireRepo.obtenerCompraSirePorId(id, branchId)
  if (!comprobante) {
    throw createScraperError(404, 'Comprobante SIRE no encontrado', 'SIRE_COMPROBANTE_NOT_FOUND')
  }

  const creds = await sireConfig.resolveSireCredentials(branchId)

  await scraperSemaphore.acquire()
  let browser = null

  try {
    const targetDir = path.join(STORAGE_BASE, String(branchId), String(comprobante.periodo))
    await fs.mkdir(targetDir, { recursive: true })
    const prevFiles = new Set(await fs.readdir(targetDir))

    browser = await puppeteer.launch({
      headless: HEADLESS ? 'new' : false,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-http2',
        '--disable-blink-features=AutomationControlled',
      ],
      timeout: DEFAULT_TIMEOUT_MS,
    })

    const page = await browser.newPage()
    page.setDefaultTimeout(DEFAULT_TIMEOUT_MS)
    page.setDefaultNavigationTimeout(DEFAULT_TIMEOUT_MS)
    await page.setUserAgent(CHROME_USER_AGENT)
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'es-PE,es;q=0.9' })

    const client = await page.target().createCDPSession()
    await client.send('Page.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: targetDir,
    })

    // 1. Login en SUNAT SOL
    await gotoWithRetry(page, SUNAT_LOGIN_URL, {
      waitUntil: 'domcontentloaded',
      timeout: DEFAULT_TIMEOUT_MS,
    })

    await page.waitForSelector('#txtRuc', { timeout: 15000 })
    await page.type('#txtRuc', creds.ruc)
    await page.type('#txtUsuario', creds.usuarioSol)
    await page.type('#txtContrasena', creds.claveSol)
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'networkidle2', timeout: DEFAULT_TIMEOUT_MS }).catch(() => null),
      page.click('#btnAceptar'),
    ])

    // 2. Cerrar posibles modales informativos de SUNAT SOL
    await sleep(1200)
    await page.evaluate(() => {
      const closeSelectors = ['#btnCerrar', '.modal .close', 'button[data-dismiss="modal"]', '#btnAceptarModal']
      for (const sel of closeSelectors) {
        const btn = document.querySelector(sel)
        if (btn) btn.click()
      }
    })

    // 3. Navegar en menú lateral a Comprobantes de Pago -> Consulta de Comprobantes Recibidos
    await clickByText(page, ['a', 'span', 'li'], ['Empresas'])
    await sleep(400)
    await clickByText(page, ['a', 'span', 'li'], ['Comprobantes de Pago'])
    await sleep(400)
    await clickByText(page, ['a', 'span', 'li'], ['SEE - SOL', 'Sistema de Emisión Electrónica SOL'])
    await sleep(400)
    await clickByText(page, ['a', 'span', 'li'], ['Factura Electrónica'])
    await sleep(400)
    await clickByText(page, ['a', 'span', 'li'], ['Consultar Factura y Nota', 'Consulta de Comprobantes'])

    // 4. Operar dentro del iframe principal de SUNAT SOL (#iframeApplication)
    const iframeHandle = await page.waitForSelector('#iframeApplication', { timeout: 15000 }).catch(() => null)
    const frame = iframeHandle ? await iframeHandle.contentFrame() : page

    if (frame) {
      await sleep(1200)
      const fechaDDMMYYYY = formatFechaDDMMYYYY(comprobante.fecha_emision)

      // Seleccionar tipo "Recibidos" si existe radio o select
      await frame.evaluate(() => {
        const inputs = Array.from(document.querySelectorAll('input[type="radio"], option'))
        const rec = inputs.find((el) => /recibid/i.test(el.textContent || el.value || ''))
        if (rec) {
          if (rec.tagName === 'OPTION' && rec.parentElement) {
            rec.parentElement.value = rec.value
            rec.parentElement.dispatchEvent(new Event('change', { bubbles: true }))
          } else {
            rec.click()
          }
        }
      })

      await setInputIfExists(frame, ['#criterio\\.fec_desde', '#fecDesde', 'input[name*="fecDesde"]', 'input[name*="fechaInicio"]'], fechaDDMMYYYY)
      await setInputIfExists(frame, ['#criterio\\.fec_hasta', '#fecHasta', 'input[name*="fecHasta"]', 'input[name*="fechaFin"]'], fechaDDMMYYYY)
      await setInputIfExists(frame, ['#criterio\\.numRuc', '#numRuc', 'input[name*="ruc"]', 'input[name*="Ruc"]'], comprobante.proveedor_ruc)
      await setInputIfExists(frame, ['#criterio\\.serie', '#serie', 'input[name*="serie"]'], comprobante.serie)
      await setInputIfExists(frame, ['#criterio\\.numero', '#numero', 'input[name*="numero"]', 'input[name*="correlativo"]'], comprobante.correlativo)

      await clickByText(frame, ['button', 'input[type="button"]', 'input[type="submit"]'], ['Aceptar', 'Buscar', 'Consultar'])
      await sleep(2000)

      // 5. Intentar descargar XML y PDF en la fila resultante
      await clickByText(frame, ['a', 'button', 'img'], ['Descargar XML', 'XML'])
      await sleep(1000)
      await clickByText(frame, ['a', 'button', 'img'], ['Descargar PDF', 'PDF', 'Representación Impresa'])
    }

    // 6. Esperar finalización de descargas y extraer ZIP si aplica
    const files = await waitForDownloadedFiles(targetDir, prevFiles, 15000)
    const serieUpper = String(comprobante.serie || '').toUpperCase()
    const corrStr = String(comprobante.correlativo || '')

    const matchFile = (ext) =>
      files.find((f) => f.toLowerCase().endsWith(ext) && f.toUpperCase().includes(serieUpper) && f.includes(corrStr)) ||
      files.find((f) => !prevFiles.has(f) && f.toLowerCase().endsWith(ext))

    const pdfFound = matchFile('.pdf')
    const xmlFound = matchFile('.xml')

    const finalPdf = pdfFound ? path.join(targetDir, pdfFound) : comprobante.archivo_pdf
    const finalXml = xmlFound ? path.join(targetDir, xmlFound) : comprobante.archivo_xml
    const descargado = Boolean(pdfFound || xmlFound)

    const updated = await sireRepo.actualizarEstadoArchivos(id, branchId, {
      archivo_pdf: finalPdf || null,
      archivo_xml: finalXml || null,
      estado_descarga_archivos: descargado || finalPdf || finalXml ? 'COMPLETADO' : 'PENDIENTE',
    })

    return {
      comprobante: updated,
      descargado,
      archivo_pdf: updated?.archivo_pdf || null,
      archivo_xml: updated?.archivo_xml || null,
    }
  } catch (err) {
    if (logger && typeof logger.error === 'function') {
      logger.error({ err, id, branchId }, 'Error descargando PDF/XML desde SUNAT SOL')
    }
    await sireRepo.actualizarEstadoArchivos(id, branchId, {
      estado_descarga_archivos: 'FALLIDO',
    })
    throw createScraperError(502, `Error al descargar PDF/XML desde SUNAT: ${err.message}`, 'SUNAT_SCRAPER_FAILED')
  } finally {
    if (browser) {
      await browser.close().catch(() => null)
    }
    scraperSemaphore.release()
  }
}

module.exports = {
  descargarArchivosComprobante,
  Semaphore,
}
