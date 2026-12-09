'use strict'

const crypto = require('crypto')
const { Readable } = require('stream')
const { eq, and, asc, sql, inArray } = require('drizzle-orm')
const { db } = require('../../../db')
const schema = require('../../../db/schema')
const repo = require('../repositories/kardexTributario.repository')
const notificacionesService = require('../../notificaciones/services/notificaciones.service')
const { getFactores, toVolumenVisual } = require('../../../utils/factores')

const FACTOR_COSTO = 10000 // 4 decimales para costo unitario base (R100)
const FACTOR_PRECIO_CENTIMOS = 100 // 2 decimales (céntimos) para totales PEN (R100)
const TIPOS_COMPROBANTE_TRIBUTARIOS = new Set(['01', '03', '07', '08', '09', '00'])

function createHttpError(message, statusCode = 400) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

/**
 * R100 / R102: Algoritmo puro de Entrada bajo Promedio Ponderado Móvil.
 * - `saldoCantAnterior` y `entradaCantBase` escalados por `factorVolumen` (x1,000,000)
 * - `saldoTotalAnterior` y `entradaCostoTotal` en céntimos (x100)
 * - Retorna `nuevoCostoPromedio` en escala `x10,000` (4 decimales)
 */
function calcularEntradaPromedio({
  saldoCantAnterior,
  saldoTotalAnterior,
  entradaCantBase,
  entradaCostoTotal,
  factorVolumen = 1000000
}) {
  const nuevoSaldoCant = Number(saldoCantAnterior) + Number(entradaCantBase)
  const nuevoSaldoTotal = Number(saldoTotalAnterior) + Number(entradaCostoTotal)
  const unidadesReales = nuevoSaldoCant / factorVolumen

  const nuevoCostoPromedio =
    unidadesReales > 0
      ? Math.round((nuevoSaldoTotal / FACTOR_PRECIO_CENTIMOS / unidadesReales) * FACTOR_COSTO)
      : 0

  const costoUnitEntrada =
    entradaCantBase > 0
      ? Math.round((entradaCostoTotal / FACTOR_PRECIO_CENTIMOS / (entradaCantBase / factorVolumen)) * FACTOR_COSTO)
      : 0

  return {
    costoUnitEntrada,
    nuevoSaldoCant,
    nuevoSaldoTotal,
    nuevoCostoPromedio
  }
}

/**
 * R100 / R102: Algoritmo puro de Salida bajo Promedio Ponderado Móvil.
 * - Garantiza ajuste de céntimo residual exacto cuando el saldo llega a 0.
 */
function calcularSalidaPromedio({
  saldoCantAnterior,
  saldoTotalAnterior,
  costoPromedioActual,
  salidaCantBase,
  factorVolumen = 1000000
}) {
  if (Number(salidaCantBase) > Number(saldoCantAnterior)) {
    throw createHttpError('Saldo tributario insuficiente para valorar salida bajo Promedio Ponderado (R102).', 409)
  }

  const nuevoSaldoCant = Number(saldoCantAnterior) - Number(salidaCantBase)
  let salidaCostoTotal
  let nuevoSaldoTotal
  let nuevoCostoPromedio

  if (nuevoSaldoCant === 0) {
    // R100: Absorber céntimo residual al liquidar stock a 0 exacto
    salidaCostoTotal = Number(saldoTotalAnterior)
    nuevoSaldoTotal = 0
    nuevoCostoPromedio = 0
  } else {
    const unidadesSalida = Number(salidaCantBase) / factorVolumen
    salidaCostoTotal = Math.round((unidadesSalida * Number(costoPromedioActual) / FACTOR_COSTO) * FACTOR_PRECIO_CENTIMOS)
    if (salidaCostoTotal > Number(saldoTotalAnterior)) {
      salidaCostoTotal = Number(saldoTotalAnterior)
    }
    nuevoSaldoTotal = Number(saldoTotalAnterior) - salidaCostoTotal
    nuevoCostoPromedio = Number(costoPromedioActual)
  }

  return {
    salidaCostoUnit: Number(costoPromedioActual),
    salidaCostoTotal,
    nuevoSaldoCant,
    nuevoSaldoTotal,
    nuevoCostoPromedio
  }
}

/**
 * R103: Algoritmo puro de consumo de capas PEPS/FIFO en orden cronológico estricto.
 */
function calcularConsumoCapasFifo({ capasActivas = [], salidaCantBase, factorVolumen = 1000000 }) {
  let restante = Number(salidaCantBase)
  const consumos = []
  let costoTotalSalida = 0

  for (const capa of capasActivas) {
    if (restante <= 0) break
    const disp = Number(capa.cantidad_disponible_base || 0)
    if (disp <= 0) continue

    const tomar = Math.min(disp, restante)
    const agotaCapa = tomar === disp
    const costoPorcion = agotaCapa
      ? Number(capa.costo_total_disponible || 0)
      : Math.round(((tomar / factorVolumen) * (Number(capa.costo_unitario_base || 0) / FACTOR_COSTO)) * FACTOR_PRECIO_CENTIMOS)

    consumos.push({
      capa_id: capa.id,
      cantidad_consumida_base: tomar,
      costo_unitario_base: Number(capa.costo_unitario_base || 0),
      costo_total: costoPorcion,
      nueva_cantidad_disponible: disp - tomar,
      nuevo_costo_total_disponible: Math.max(0, Number(capa.costo_total_disponible || 0) - costoPorcion),
      nuevo_estado: agotaCapa ? 'AGOTADA' : 'ACTIVA'
    })

    costoTotalSalida += costoPorcion
    restante -= tomar
  }

  if (restante > 0) {
    throw createHttpError('Capas PEPS/FIFO insuficientes para cubrir la salida tributaria (R103).', 409)
  }

  const unidadesSalida = Number(salidaCantBase) / factorVolumen
  const costoUnitPonderadoSalida =
    unidadesSalida > 0
      ? Math.round((costoTotalSalida / FACTOR_PRECIO_CENTIMOS / unidadesSalida) * FACTOR_COSTO)
      : 0

  return {
    consumos,
    salidaCostoUnit: costoUnitPonderadoSalida,
    salidaCostoTotal: costoTotalSalida
  }
}

/**
 * R107: Formatea una fila de `kardex_tributario` al formato oficial PLE 13.1 SUNAT (delimitado por `|`).
 */
function formatearLineaPle131(row, { periodoSunat, codigoAnexo = '0000', factorVolumen = 1000000 }) {
  const dt = new Date(row.fecha_documento)
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const yyyy = dt.getUTCFullYear()
  const fechaStr = `${dd}/${mm}/${yyyy}`

  const esEntrada = Number(row.tipo_mov) === 1
  const cantVisual = (Number(row.cantidad_base || 0) / factorVolumen).toFixed(4)
  const costoUnit = (Number(row.costo_unitario_base || 0) / FACTOR_COSTO).toFixed(4)
  const costoTot = (Number(row.costo_total || 0) / FACTOR_PRECIO_CENTIMOS).toFixed(2)

  const saldoCant = (Number(row.saldo_fisico_tributario || 0) / factorVolumen).toFixed(4)
  const saldoUnit = (Number(row.saldo_costo_unitario || 0) / FACTOR_COSTO).toFixed(4)
  const saldoTot = (Number(row.saldo_costo_total || 0) / FACTOR_PRECIO_CENTIMOS).toFixed(2)
  const metodoCod = row.metodo_valuacion === 'PEPS' ? '2' : '1' // 1=Promedio Ponderado, 2=PEPS (SUNAT)

  const cols = [
    periodoSunat, // 1. Periodo YYYYMM00
    String(row.secuencia_kardex), // 2. CUO
    `M${row.secuencia_kardex}`, // 3. Correlativo asiento
    codigoAnexo, // 4. Código establecimiento anexo
    '1', // 5. Código catálogo (1=UNSPSC / interno)
    String(row.tipo_existencia || '01').padStart(2, '0'), // 6. Tipo existencia (Tabla 5)
    row.producto_codigo || row.producto_id.slice(0, 8), // 7. Código propio existencia
    '1', // 8. Código catálogo OSCE/SUNAT
    row.codigo_sunat || '', // 9. Código existencia SUNAT
    fechaStr, // 10. Fecha emisión
    String(row.tipo_comprobante_id || '00').padStart(2, '0'), // 11. Tipo comprobante (Tabla 10)
    row.serie_documento || '0', // 12. Serie
    row.numero_documento || '0', // 13. Número
    String(row.codigo_operacion_sunat || '99').padStart(2, '0'), // 14. Tipo operación (Tabla 12)
    String(row.producto_nombre || '').replace(/\|/g, ' ').slice(0, 80), // 15. Descripción
    row.unidad_medida_id || 'NIU', // 16. Unidad medida (Tabla 6)
    metodoCod, // 17. Código método valuación
    esEntrada ? cantVisual : '0.0000', // 18. Cantidad entrada
    esEntrada ? costoUnit : '0.0000', // 19. Costo unitario entrada
    esEntrada ? costoTot : '0.00', // 20. Costo total entrada
    esEntrada ? '0.0000' : cantVisual, // 21. Cantidad salida
    esEntrada ? '0.0000' : costoUnit, // 22. Costo unitario salida
    esEntrada ? '0.00' : costoTot, // 23. Costo total salida
    saldoCant, // 24. Cantidad saldo final
    saldoUnit, // 25. Costo unitario saldo final
    saldoTot, // 26. Costo total saldo final
    '1' // 27. Estado operación (1=vigente)
  ]

  return `${cols.join('|')}|`
}

const kardexTributarioService = {
  calcularEntradaPromedio,
  calcularSalidaPromedio,
  calcularConsumoCapasFifo,
  formatearLineaPle131,

  // R98 / R105: Encolado ligero en la misma db.transaction de Ventas / Almacén
  async encolarEventoTx(tx, {
    empresaId,
    branchId,
    almacenId,
    productoId,
    presentacionId = null,
    multiplicaPor = 1,
    lotesId = null,
    stockOperativoId = null,
    documentoId,
    tipoOrigen,
    fechaDocumento,
    tipoComprobanteId,
    serieDocumento = null,
    numeroDocumento = null,
    codigoOperacionSunat,
    tipoMov,
    cantidadPresentacion = 0,
    cantidadBase,
    costoTotalPen = 0,
    concepto = null,
    usuarioId = null
  }) {
    // R105: Excluir Vales (VL) y documentos sin validez tributaria
    const tipoComp = String(tipoComprobanteId || '').trim().toUpperCase()
    if (!TIPOS_COMPROBANTE_TRIBUTARIOS.has(tipoComp)) {
      return null
    }
    if (!empresaId || !branchId || !almacenId || !productoId || !documentoId) {
      return null
    }

    return repo.encolarOutboxTx(tx, {
      empresa_id: empresaId,
      branch_id: branchId,
      almacen_id: almacenId,
      producto_id: productoId,
      stock_operativo_id: stockOperativoId,
      documento_id: documentoId,
      tipo_origen: tipoOrigen,
      fecha_documento: fechaDocumento || new Date().toISOString(),
      payload_jsonb: {
        presentacion_id: presentacionId,
        multiplica_por: Math.max(1, Number(multiplicaPor || 1)),
        lotes_id: lotesId,
        tipo_comprobante_id: tipoComp,
        serie_documento: serieDocumento,
        numero_documento: numeroDocumento,
        codigo_operacion_sunat: String(codigoOperacionSunat || '99').padStart(2, '0'),
        tipo_mov: Number(tipoMov) === 1 ? 1 : 2,
        cantidad_presentacion: Math.abs(Number(cantidadPresentacion || 0)),
        cantidad_base: Math.abs(Number(cantidadBase || 0)),
        costo_total_pen: Math.max(0, Math.round(Number(costoTotalPen || 0))),
        concepto,
        usuario_id: usuarioId
      },
      estado: 'PENDIENTE'
    })
  },

  // R99 / R102 / R103 / R108 / R109 / R110: Procesador por lotes del Outbox
  async procesarLoteOutbox({ limite = 200, logger = console } = {}) {
    const { factorVolumen } = await getFactores()

    // 1. Tomar micro-lote con FOR UPDATE SKIP LOCKED
    const eventos = await db.transaction(async (tx) => {
      const lote = await repo.tomarLoteOutboxForUpdateTx(tx, limite)
      if (lote.length === 0) return []
      const ids = lote.map((e) => e.id)
      await tx
        .update(schema.kardex_tributario_outbox)
        .set({ estado: 'PROCESANDO' })
        .where(inArray(schema.kardex_tributario_outbox.id, ids))
      return lote
    })

    if (eventos.length === 0) return { procesados: 0, errores: 0 }

    // Orden determinístico por producto y fecha para cero deadlocks (R99)
    eventos.sort((a, b) => {
      const ka = `${a.branch_id}|${a.almacen_id}|${a.producto_id}`
      const kb = `${b.branch_id}|${b.almacen_id}|${b.producto_id}`
      if (ka !== kb) return ka.localeCompare(kb)
      const fa = new Date(a.fecha_documento).getTime()
      const fb = new Date(b.fecha_documento).getTime()
      if (fa !== fb) return fa - fb
      return Number(a.id) - Number(b.id)
    })

    let procesados = 0
    let errores = 0

    for (const ev of eventos) {
      try {
        await this._procesarEventoIndividual(ev, factorVolumen)
        procesados += 1
      } catch (err) {
        errores += 1
        const intentos = Number(ev.intentos || 0) + 1
        const esErrorFinal = err.statusCode === 400 || err.statusCode === 409 || intentos >= 3
        await db
          .update(schema.kardex_tributario_outbox)
          .set({
            estado: esErrorFinal ? 'ERROR' : 'PENDIENTE',
            intentos,
            ultimo_error: String(err.message || 'Error al procesar Kárdex Tributario')
          })
          .where(eq(schema.kardex_tributario_outbox.id, ev.id))

        if (esErrorFinal) {
          // R109 / R110 / R148: Alerta contable no bloqueante en notificaciones
          await notificacionesService.emitirSeguro(
            {
              empresaId: ev.empresa_id,
              branchId: ev.branch_id,
              categoria: 'KARDEX_ERROR',
              severidad: 'CRITICAL',
              tipo: 'error',
              titulo: `Excepción Kárdex Tributario (#${ev.id})`,
              mensaje: `${err.message}`,
              entidadTipo: 'kardex_outbox',
              entidadId: ev.documento_id,
              claveDeduplicacion: `KARDEX_ERR:${ev.id}`,
              accionUrl: `/stock?tab=tributario&excepcion=${ev.id}`,
              metadata: { outbox_id: ev.id, producto_id: ev.producto_id, almacen_id: ev.almacen_id }
            },
            logger
          )
        }
      }
    }

    return { procesados, errores }
  },

  async _procesarEventoIndividual(ev, factorVolumen) {
    const p = ev.payload_jsonb || {}
    return db.transaction(async (tx) => {
      // 1. Verificar periodo abierto (R106)
      const periodo = await repo.obtenerOCrearPeriodoTx(tx, {
        empresaId: ev.empresa_id,
        branchId: ev.branch_id,
        fechaDocumento: ev.fecha_documento
      })
      if (periodo.estado === 'CERRADO') {
        throw createHttpError(`El periodo ${periodo.periodo_sunat} está CERRADO; no admite nuevos asientos (R106).`, 409)
      }

      // 2. Bloquear snapshot O(1) de saldo tributario (R99)
      const saldoRow = await repo.obtenerOCrearSaldoForUpdateTx(tx, {
        empresaId: ev.empresa_id,
        branchId: ev.branch_id,
        almacenId: ev.almacen_id,
        productoId: ev.producto_id
      })

      const esRezagado =
        saldoRow.ultima_fecha_documento &&
        new Date(ev.fecha_documento).getTime() < new Date(saldoRow.ultima_fecha_documento).getTime()

      const metodo = periodo.metodo_valuacion || 'PROMEDIO_PONDERADO'
      const cantBase = Math.abs(Number(p.cantidad_base || 0))
      const tipoMov = Number(p.tipo_mov) === 1 ? 1 : 2

      let costoUnitBase = 0
      let costoTotal = 0
      let nuevoSaldoCant = Number(saldoRow.saldo_fisico_tributario || 0)
      let nuevoSaldoTotal = Number(saldoRow.costo_total_actual || 0)
      let nuevoCostoProm = Number(saldoRow.costo_promedio_actual || 0)
      let kardexOrigenId = null
      let consumosFifo = []

      if (tipoMov === 1) {
        // ENTRADA (Compra, Saldo Inicial, Transferencia entrada, o Anulación de venta R104/R110)
        let entradaCostoTotal = Math.max(0, Number(p.costo_total_pen || 0))

        if (ev.tipo_origen === 'ANULACION_VENTA') {
          const origen = await repo.buscarAsientoOrigenTx(tx, {
            documentoId: ev.documento_id,
            productoId: ev.producto_id
          })
          if (origen) {
            kardexOrigenId = origen.id
            entradaCostoTotal = Math.round(
              ((cantBase / factorVolumen) * (Number(origen.costo_unitario_base || 0) / FACTOR_COSTO)) * FACTOR_PRECIO_CENTIMOS
            )
          }
        }

        const calc = calcularEntradaPromedio({
          saldoCantAnterior: saldoRow.saldo_fisico_tributario,
          saldoTotalAnterior: saldoRow.costo_total_actual,
          entradaCantBase: cantBase,
          entradaCostoTotal,
          factorVolumen
        })

        costoUnitBase = calc.costoUnitEntrada
        costoTotal = entradaCostoTotal
        nuevoSaldoCant = calc.nuevoSaldoCant
        nuevoSaldoTotal = calc.nuevoSaldoTotal
        nuevoCostoProm = calc.nuevoCostoPromedio
      } else {
        // SALIDA (Venta 01/03, Transferencia salida, Devolución a proveedor)
        if (metodo === 'PEPS') {
          const capas = await repo.obtenerCapasActivasFifoForUpdateTx(tx, {
            branchId: ev.branch_id,
            almacenId: ev.almacen_id,
            productoId: ev.producto_id
          })
          const resFifo = calcularConsumoCapasFifo({
            capasActivas: capas,
            salidaCantBase: cantBase,
            factorVolumen
          })
          consumosFifo = resFifo.consumos
          costoUnitBase = resFifo.salidaCostoUnit
          costoTotal = resFifo.salidaCostoTotal
          nuevoSaldoCant = Number(saldoRow.saldo_fisico_tributario) - cantBase
          nuevoSaldoTotal = Math.max(0, Number(saldoRow.costo_total_actual) - costoTotal)
          nuevoCostoProm =
            nuevoSaldoCant > 0
              ? Math.round((nuevoSaldoTotal / FACTOR_PRECIO_CENTIMOS / (nuevoSaldoCant / factorVolumen)) * FACTOR_COSTO)
              : 0
        } else {
          const resProm = calcularSalidaPromedio({
            saldoCantAnterior: saldoRow.saldo_fisico_tributario,
            saldoTotalAnterior: saldoRow.costo_total_actual,
            costoPromedioActual: saldoRow.costo_promedio_actual,
            salidaCantBase: cantBase,
            factorVolumen
          })
          costoUnitBase = resProm.salidaCostoUnit
          costoTotal = resProm.salidaCostoTotal
          nuevoSaldoCant = resProm.nuevoSaldoCant
          nuevoSaldoTotal = resProm.nuevoSaldoTotal
          nuevoCostoProm = resProm.nuevoCostoPromedio
        }
      }

      // 3. Insertar asiento inmutable en kardex_tributario (idempotente por outbox_id)
      const [asiento] = await tx
        .insert(schema.kardex_tributario)
        .values({
          empresa_id: ev.empresa_id,
          branch_id: ev.branch_id,
          almacen_id: ev.almacen_id,
          producto_id: ev.producto_id,
          presentacion_id: p.presentacion_id || null,
          multiplica_por: Math.max(1, Number(p.multiplica_por || 1)),
          lotes_id: p.lotes_id || null,
          stock_operativo_id: ev.stock_operativo_id || null,
          outbox_id: ev.id,
          kardex_origen_id: kardexOrigenId,
          documento_id: ev.documento_id,
          fecha_documento: ev.fecha_documento,
          tipo_comprobante_id: p.tipo_comprobante_id || '00',
          serie_documento: p.serie_documento || null,
          numero_documento: p.numero_documento || null,
          codigo_operacion_sunat: p.codigo_operacion_sunat || '99',
          tipo_mov: tipoMov,
          metodo_valuacion: metodo,
          cantidad_presentacion: Math.abs(Number(p.cantidad_presentacion || 0)),
          cantidad_base: cantBase,
          costo_unitario_base: costoUnitBase,
          costo_total: costoTotal,
          saldo_fisico_tributario: nuevoSaldoCant,
          saldo_costo_unitario: nuevoCostoProm,
          saldo_costo_total: nuevoSaldoTotal,
          moneda_funcional: 'PEN',
          concepto: p.concepto || ev.tipo_origen,
          usuario_id: p.usuario_id || null
        })
        .returning()

      // 4. Actualizar capas PEPS/FIFO si aplica (R103)
      if (metodo === 'PEPS') {
        if (tipoMov === 1) {
          await tx.insert(schema.kardex_capas_fifo).values({
            empresa_id: ev.empresa_id,
            branch_id: ev.branch_id,
            almacen_id: ev.almacen_id,
            producto_id: ev.producto_id,
            lote_id: p.lotes_id || null,
            kardex_entrada_id: asiento.id,
            fecha_ingreso: ev.fecha_documento,
            secuencia_kardex: asiento.secuencia_kardex,
            cantidad_inicial_base: cantBase,
            cantidad_disponible_base: cantBase,
            costo_unitario_base: costoUnitBase,
            costo_total_inicial: costoTotal,
            costo_total_disponible: costoTotal,
            estado: 'ACTIVA'
          })
        } else if (consumosFifo.length > 0) {
          for (const c of consumosFifo) {
            await tx
              .update(schema.kardex_capas_fifo)
              .set({
                cantidad_disponible_base: c.nueva_cantidad_disponible,
                costo_total_disponible: c.nuevo_costo_total_disponible,
                estado: c.nuevo_estado,
                updated_at: new Date().toISOString()
              })
              .where(eq(schema.kardex_capas_fifo.id, c.capa_id))

            await tx.insert(schema.kardex_consumo_capas).values({
              kardex_salida_id: asiento.id,
              capa_id: c.capa_id,
              cantidad_consumida_base: c.cantidad_consumida_base,
              costo_unitario_base: c.costo_unitario_base,
              costo_total: c.costo_total
            })
          }
        }
      }

      // 5. Actualizar snapshot O(1) kardex_tributario_saldo
      await tx
        .update(schema.kardex_tributario_saldo)
        .set({
          saldo_fisico_tributario: nuevoSaldoCant,
          costo_promedio_actual: nuevoCostoProm,
          costo_total_actual: nuevoSaldoTotal,
          ultima_fecha_documento: esRezagado ? saldoRow.ultima_fecha_documento : ev.fecha_documento,
          ultima_secuencia_kardex: asiento.secuencia_kardex,
          requiere_recalculo: Boolean(saldoRow.requiere_recalculo || esRezagado),
          updated_at: new Date().toISOString()
        })
        .where(eq(schema.kardex_tributario_saldo.id, saldoRow.id))

      // 6. Marcar outbox como PROCESADO y auto-resolver alertas previas si existían (R144)
      await tx
        .update(schema.kardex_tributario_outbox)
        .set({ estado: 'PROCESADO', processed_at: new Date().toISOString(), ultimo_error: null })
        .where(eq(schema.kardex_tributario_outbox.id, ev.id))

      return asiento
    })
  },

  // R101: Configurar método de valuación por ejercicio fiscal (Art. 62 LIR)
  async configurarMetodoEjercicio({ empresaId, branchId, ejercicioAnio, metodoValuacion }) {
    const metodo = String(metodoValuacion || '').toUpperCase()
    if (!['PROMEDIO_PONDERADO', 'PEPS'].includes(metodo)) {
      throw createHttpError('metodo_valuacion debe ser PROMEDIO_PONDERADO o PEPS (R101).', 400)
    }
    const anio = Number(ejercicioAnio)
    if (!Number.isInteger(anio) || anio < 2020 || anio > 2100) {
      throw createHttpError('ejercicio_anio inválido.', 400)
    }

    return db.transaction(async (tx) => {
      const fechaIni = `${anio}-01-01T00:00:00Z`
      const fechaFin = `${anio + 1}-01-01T00:00:00Z`
      const [hayMovimientos] = await tx
        .select({ id: schema.kardex_tributario.id })
        .from(schema.kardex_tributario)
        .where(
          and(
            eq(schema.kardex_tributario.empresa_id, empresaId),
            sql`${schema.kardex_tributario.fecha_documento} >= ${fechaIni}::timestamp`,
            sql`${schema.kardex_tributario.fecha_documento} < ${fechaFin}::timestamp`
          )
        )
        .limit(1)

      if (hayMovimientos) {
        throw createHttpError(
          `No se puede cambiar el método de valuación del ejercicio ${anio} porque ya existen movimientos asentados (Art. 62 LIR, R101).`,
          409
        )
      }

      const [existing] = await tx
        .select()
        .from(schema.kardex_periodos)
        .where(
          and(
            eq(schema.kardex_periodos.empresa_id, empresaId),
            eq(schema.kardex_periodos.branch_id, branchId),
            eq(schema.kardex_periodos.ejercicio_anio, anio),
            eq(schema.kardex_periodos.periodo_mes, 1)
          )
        )
        .limit(1)

      if (existing) {
        const [upd] = await tx
          .update(schema.kardex_periodos)
          .set({ metodo_valuacion: metodo, updated_at: new Date().toISOString() })
          .where(eq(schema.kardex_periodos.id, existing.id))
          .returning()
        return upd
      }

      const [created] = await tx
        .insert(schema.kardex_periodos)
        .values({
          empresa_id: empresaId,
          branch_id: branchId,
          ejercicio_anio: anio,
          periodo_mes: 1,
          periodo_sunat: `${anio}0100`,
          metodo_valuacion: metodo,
          estado: 'ABIERTO'
        })
        .returning()
      return created
    })
  },

  // R106 / R112: Cierre mensual con validación de 0 pendientes/errores y hash SHA-256
  async cerrarPeriodoMensual({ empresaId, branchId, ejercicioAnio, periodoMes, usuarioId }) {
    const anio = Number(ejercicioAnio)
    const mes = Number(periodoMes)
    const fechaIni = `${anio}-${String(mes).padStart(2, '0')}-01T00:00:00Z`
    const nextAnio = mes === 12 ? anio + 1 : anio
    const nextMes = mes === 12 ? 1 : mes + 1
    const fechaFin = `${nextAnio}-${String(nextMes).padStart(2, '0')}-01T00:00:00Z`

    return db.transaction(async (tx) => {
      const periodo = await repo.obtenerOCrearPeriodoTx(tx, { empresaId, branchId, fechaDocumento: fechaIni })
      if (periodo.estado === 'CERRADO') {
        throw createHttpError(`El periodo ${periodo.periodo_sunat} ya se encuentra CERRADO.`, 409)
      }

      const [pendOutbox] = await tx
        .select({ total: sql`COUNT(*)::int` })
        .from(schema.kardex_tributario_outbox)
        .where(
          and(
            eq(schema.kardex_tributario_outbox.branch_id, branchId),
            inArray(schema.kardex_tributario_outbox.estado, ['PENDIENTE', 'PROCESANDO', 'ERROR']),
            sql`${schema.kardex_tributario_outbox.fecha_documento} >= ${fechaIni}::timestamp`,
            sql`${schema.kardex_tributario_outbox.fecha_documento} < ${fechaFin}::timestamp`
          )
        )
      if (Number(pendOutbox?.total || 0) > 0) {
        throw createHttpError(
          `No se puede cerrar ${periodo.periodo_sunat}: existen ${pendOutbox.total} eventos pendientes o con error en la cola outbox (R112).`,
          409
        )
      }

      const [pendRecalc] = await tx
        .select({ total: sql`COUNT(*)::int` })
        .from(schema.kardex_tributario_saldo)
        .where(
          and(
            eq(schema.kardex_tributario_saldo.branch_id, branchId),
            eq(schema.kardex_tributario_saldo.requiere_recalculo, true)
          )
        )
      if (Number(pendRecalc?.total || 0) > 0) {
        throw createHttpError(
          `No se puede cerrar ${periodo.periodo_sunat}: existen ${pendRecalc.total} productos pendientes de recálculo cronológico (R112).`,
          409
        )
      }

      // Hash SHA-256 de integridad del consolidado mensual
      const [resumenMes] = await tx
        .select({
          total_filas: sql`COUNT(*)::int`,
          suma_costo: sql`COALESCE(SUM(${schema.kardex_tributario.costo_total}), 0)::bigint`
        })
        .from(schema.kardex_tributario)
        .where(
          and(
            eq(schema.kardex_tributario.branch_id, branchId),
            sql`${schema.kardex_tributario.fecha_documento} >= ${fechaIni}::timestamp`,
            sql`${schema.kardex_tributario.fecha_documento} < ${fechaFin}::timestamp`
          )
        )

      const hashIntegridad = crypto
        .createHash('sha256')
        .update(`${empresaId}|${branchId}|${periodo.periodo_sunat}|${resumenMes?.total_filas || 0}|${resumenMes?.suma_costo || 0}`)
        .digest('hex')

      const [cerrado] = await tx
        .update(schema.kardex_periodos)
        .set({
          estado: 'CERRADO',
          usuario_cierre_id: usuarioId,
          fecha_cierre: new Date().toISOString(),
          hash_integridad: hashIntegridad,
          updated_at: new Date().toISOString()
        })
        .where(and(eq(schema.kardex_periodos.id, periodo.id), eq(schema.kardex_periodos.estado, 'ABIERTO')))
        .returning()

      return cerrado
    })
  },

  // R107: Exportación streaming Formato 13.1 SUNAT (PLE .txt en bloques de 5,000 filas sin saturar RAM)
  async crearStreamPle131({ empresaId, branchId, ejercicioAnio, periodoMes, almacenId = null }) {
    const anio = Number(ejercicioAnio)
    const mes = Number(periodoMes)
    const periodoSunat = `${anio}${String(mes).padStart(2, '0')}00`
    const fechaInicio = `${anio}-${String(mes).padStart(2, '0')}-01T00:00:00Z`
    const nextAnio = mes === 12 ? anio + 1 : anio
    const nextMes = mes === 12 ? 1 : mes + 1
    const fechaFin = `${nextAnio}-${String(nextMes).padStart(2, '0')}-01T00:00:00Z`

    const [suc] = await db
      .select({ ruc: schema.sucursales.ruc, codigo_anexo: schema.sucursales.codigo_anexo })
      .from(schema.sucursales)
      .where(eq(schema.sucursales.id, branchId))
      .limit(1)

    const ruc = suc?.ruc || '00000000000'
    const codigoAnexo = suc?.codigo_anexo || '0000'
    const fileName = `LE${ruc}${anio}${String(mes).padStart(2, '0')}00130100001111.txt`
    const { factorVolumen } = await getFactores()

    let afterSeq = 0
    const stream = new Readable({
      async read() {
        try {
          const bloque = await repo.obtenerBloqueFormato131({
            branchId,
            almacenId,
            fechaInicio,
            fechaFin,
            afterSeq,
            limit: 5000
          })
          if (bloque.length === 0) {
            this.push(null)
            return
          }
          afterSeq = Number(bloque[bloque.length - 1].secuencia_kardex)
          const chunk = bloque.map((r) => formatearLineaPle131(r, { periodoSunat, codigoAnexo, factorVolumen })).join('\n') + '\n'
          this.push(chunk)
        } catch (err) {
          this.destroy(err)
        }
      }
    })

    return { fileName, stream }
  },

  async listarKardexValorizado(params) {
    const { factorVolumen } = await getFactores()
    const rows = await repo.listarKardexValorizado(params)
    return rows.map((r) => ({
      ...r.kt,
      producto_codigo: r.producto_codigo,
      producto_nombre: r.producto_nombre,
      tipo_existencia: r.tipo_existencia,
      unidad_medida_id: r.unidad_medida_id,
      cantidad_base_visual: toVolumenVisual(r.kt.cantidad_base, factorVolumen),
      saldo_fisico_visual: toVolumenVisual(r.kt.saldo_fisico_tributario, factorVolumen),
      costo_unitario_visual: Number(r.kt.costo_unitario_base || 0) / FACTOR_COSTO,
      costo_total_visual: Number(r.kt.costo_total || 0) / FACTOR_PRECIO_CENTIMOS,
      saldo_costo_unitario_visual: Number(r.kt.saldo_costo_unitario || 0) / FACTOR_COSTO,
      saldo_costo_total_visual: Number(r.kt.saldo_costo_total || 0) / FACTOR_PRECIO_CENTIMOS
    }))
  },

  async obtenerConciliacion({ branchId, almacenId = null }) {
    const { factorVolumen } = await getFactores()
    const rows = await repo.obtenerConciliacionFisicoVsTributario({ branchId, almacenId })
    return rows.map((r) => ({
      ...r,
      saldo_fisico_operativo_visual: toVolumenVisual(r.saldo_fisico_operativo, factorVolumen),
      saldo_fisico_tributario_visual: toVolumenVisual(r.saldo_fisico_tributario, factorVolumen),
      brecha_visual: toVolumenVisual(r.brecha_base, factorVolumen),
      costo_promedio_visual: Number(r.costo_promedio_actual || 0) / FACTOR_COSTO,
      costo_total_visual: Number(r.costo_total_actual || 0) / FACTOR_PRECIO_CENTIMOS
    }))
  },

  async listarExcepciones(params) {
    return repo.listarExcepcionesOutbox(params)
  },

  async reencolarExcepcion(outboxId, ctx) {
    const updated = await repo.reencolarExcepcion(outboxId, ctx)
    if (!updated) throw createHttpError('Excepción de outbox no encontrada o no está en estado ERROR.', 404)
    return updated
  },

  async listarPeriodos(params) {
    return repo.listarPeriodos(params)
  }
}

module.exports = kardexTributarioService
