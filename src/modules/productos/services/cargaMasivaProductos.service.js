'use strict'

const crypto = require('crypto')
const { eq, and, or, asc, desc, inArray, sql } = require('drizzle-orm')
const { db } = require('../../../db')
const schema = require('../../../db/schema')
const productosRepository = require('../repositories/productos.repository')
const stockRepository = require('../../stock/repositories/stock.repository')
const kardexTributarioService = require('../../stock/services/kardexTributario.service')
const { getFactores, toPrecioInt, toVolumenInt } = require('../../../utils/factores')
const { FACTOR_PRECIO_CENTIMOS } = require('../../../utils/Operaciones')

const MAX_FILAS_LOTE = 15000
const INSERT_CHUNK_SIZE = 200
const PRES_CHUNK_SIZE = 500

const UNIDADES_DECIMALES = new Set([
  'KGM', 'GRM', 'MGM', 'LBR', 'ONZ', 'TNE', 'STN', 'LTN',
  'LTR', 'MLT', 'GLI', 'GLL', 'HLT',
  'MTR', 'CMT', 'MMT', 'KTM', 'MTK', 'MTQ', 'CMK', 'CMQ', 'MMK', 'MMQ',
  'FTK', 'FTQ', 'FOT', 'INH', 'KWH', 'MWH'
])

function permiteDecimalesUnidad(codigoUnidad) {
  return UNIDADES_DECIMALES.has(String(codigoUnidad || '').trim().toUpperCase())
}

function createHttpError(message, statusCode = 400) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

const NULL_LIKE_VALUES = new Set(['null', 'nil', 'none', 'undefined', 'n/a', 'na', '#n/a', '-'])

function isNullLike(value) {
  if (value === null || value === undefined) return true
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed === '') return true
    return NULL_LIKE_VALUES.has(trimmed.toLowerCase())
  }
  return false
}

function normalizeText(value) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

function parseOptionalString(value) {
  if (isNullLike(value)) return ''
  return String(value).trim()
}

function parseCommaList(value, { stripInnerSpaces = false } = {}) {
  if (isNullLike(value)) return { joined: null, tokens: [] }
  const seen = new Set()
  const tokens = []
  for (const part of String(value).split(',')) {
    const clean = stripInnerSpaces
      ? part.replace(/\s+/g, '')
      : part.trim().replace(/\s+/g, ' ')
    if (isNullLike(clean)) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    tokens.push(clean)
  }
  return {
    joined: tokens.length > 0 ? tokens.join(',') : null,
    tokens
  }
}

function parseBooleanFlag(value, defaultValue, fieldLabel, errores) {
  if (isNullLike(value)) {
    return defaultValue
  }
  if (typeof value === 'boolean') return value
  const norm = normalizeText(value)
  if (['si', 's', 'true', '1', 'yes', 'y'].includes(norm)) return true
  if (['no', 'n', 'false', '0'].includes(norm)) return false
  errores.push(`Valor booleano inválido en "${fieldLabel}" ("${value}"). Use SI o NO.`)
  return defaultValue
}

function parseNonNegativeNumber(value, fieldLabel, { defaultValue = null, integer = false, errores }) {
  if (isNullLike(value)) {
    return defaultValue
  }
  const num = Number(value)
  if (!Number.isFinite(num) || num < 0) {
    errores.push(`El campo "${fieldLabel}" debe ser un número mayor o igual a 0 (R135).`)
    return null
  }
  if (integer && !Number.isInteger(num)) {
    errores.push(`El campo "${fieldLabel}" debe ser un número entero mayor o igual a 0.`)
    return null
  }
  return num
}

function agruparFilasPorProducto(rows) {
  const groups = []
  const groupIndexByKey = new Map()

  rows.forEach((rawRow, idx) => {
    const row = rawRow && typeof rawRow === 'object' ? rawRow : {}
    const fila = Number.isInteger(Number(row.fila)) && Number(row.fila) > 0 ? Number(row.fila) : idx + 2
    const claveGrupo = parseOptionalString(row.clave_grupo)

    if (claveGrupo) {
      const groupKey = normalizeText(claveGrupo)
      if (groupIndexByKey.has(groupKey)) {
        groups[groupIndexByKey.get(groupKey)].rows.push({ ...row, fila })
        return
      }
      groupIndexByKey.set(groupKey, groups.length)
      groups.push({ key: claveGrupo, rows: [{ ...row, fila }] })
      return
    }

    groups.push({ key: `fila-${fila}`, rows: [{ ...row, fila }] })
  })

  return groups
}

/**
 * Servicio de Carga Masiva de Productos (Validación / Conciliación + Creación Atómica)
 */
const cargaMasivaProductosService = {
  MAX_FILAS_LOTE,
  INSERT_CHUNK_SIZE,

  /**
   * Precarga únicamente tablas maestras pequeñas para la plantilla y el selector de almacén (cero consultas a productos/presentaciones).
   */
  async cargarCatalogosMaestros({ empresaId, branchId }) {
    const almacenConds = [eq(schema.almacenes.activo, true)]
    if (branchId) {
      almacenConds.push(eq(schema.almacenes.branch_id, branchId))
    }

    const catConds = [eq(schema.categorias.activo, true)]
    if (empresaId) {
      catConds.push(or(eq(schema.categorias.empresa_id, empresaId), sql`${schema.categorias.empresa_id} IS NULL`))
    }

    const [
      almacenes,
      unidades,
      categorias,
      tiposExistencia,
      tiposAfectacion
    ] = await Promise.all([
      branchId
        ? db
            .select({
              id: schema.almacenes.id,
              nombre: schema.almacenes.nombre,
              codigo: schema.almacenes.codigo,
              es_principal: schema.almacenes.es_principal
            })
            .from(schema.almacenes)
            .where(and(...almacenConds))
            .orderBy(desc(schema.almacenes.es_principal), asc(schema.almacenes.nombre))
        : Promise.resolve([]),
      db
        .select({
          id: schema.tipo_unidades_medida.id,
          codigo: schema.tipo_unidades_medida.codigo,
          descripcion: schema.tipo_unidades_medida.descripcion
        })
        .from(schema.tipo_unidades_medida)
        .where(eq(schema.tipo_unidades_medida.estado, true))
        .orderBy(asc(schema.tipo_unidades_medida.codigo)),
      db
        .select({
          id: schema.categorias.id,
          nombre: schema.categorias.nombre
        })
        .from(schema.categorias)
        .where(and(...catConds))
        .orderBy(asc(schema.categorias.nombre)),
      db
        .select({
          id: schema.tipo_existencia.id,
          codigo: schema.tipo_existencia.codigo,
          descripcion: schema.tipo_existencia.descripcion
        })
        .from(schema.tipo_existencia)
        .where(eq(schema.tipo_existencia.estado, true))
        .orderBy(asc(schema.tipo_existencia.codigo)),
      db
        .select({
          codigo: schema.tipo_afectacion_igv.codigo,
          descripcion: schema.tipo_afectacion_igv.descripcion,
          codigo_tributo: schema.tipo_afectacion_igv.codigo_tributo
        })
        .from(schema.tipo_afectacion_igv)
        .where(eq(schema.tipo_afectacion_igv.activo, true))
        .orderBy(asc(schema.tipo_afectacion_igv.codigo))
    ])

    let subcategorias = []
    const categoriaIds = categorias.map((c) => c.id).filter(Boolean)
    if (categoriaIds.length > 0) {
      subcategorias = await db
        .select({
          id: schema.subcategoria.id,
          idcategoria: schema.subcategoria.idcategoria,
          nombre: schema.subcategoria.Nombre
        })
        .from(schema.subcategoria)
        .where(
          and(
            eq(schema.subcategoria.activo, true),
            inArray(schema.subcategoria.idcategoria, categoriaIds)
          )
        )
        .orderBy(asc(schema.subcategoria.Nombre))
    }

    return {
      almacenes,
      unidades,
      categorias,
      subcategorias,
      tipos_existencia: tiposExistencia,
      tipos_afectacion: tiposAfectacion
    }
  },

  /**
   * Precarga catálogos maestros y registros activos de la empresa en memoria sin límite de parámetros inArray.
   */
  async cargarContextoValidacion({ empresaId, branchId }) {
    const prodConds = [eq(schema.productos.activo, true)]
    if (empresaId) {
      prodConds.push(or(eq(schema.productos.empresa_id, empresaId), sql`${schema.productos.empresa_id} IS NULL`))
    }

    const [catalogos, productosActivos, presentacionesActivas] = await Promise.all([
      this.cargarCatalogosMaestros({ empresaId, branchId }),
      db
        .select({
          id: schema.productos.id,
          nombre: schema.productos.nombre,
          codigo: schema.productos.codigo,
          codigo_barra: schema.productos.codigo_barra
        })
        .from(schema.productos)
        .where(and(...prodConds)),
      db
        .select({
          producto_uuid: schema.presentaciones.producto_uuid,
          cod_barra: schema.presentaciones.cod_barra
        })
        .from(schema.presentaciones)
        .innerJoin(schema.productos, eq(schema.presentaciones.producto_uuid, schema.productos.id))
        .where(
          and(
            eq(schema.presentaciones.activo, true),
            ...prodConds,
            sql`${schema.presentaciones.cod_barra} IS NOT NULL AND TRIM(${schema.presentaciones.cod_barra}) <> ''`
          )
        )
    ])

    return {
      ...catalogos,
      productosActivos,
      presentacionesActivas
    }
  },

  async obtenerCatalogos({ empresaId, branchId }) {
    return this.cargarCatalogosMaestros({ empresaId, branchId })
  },

  async validarLote({ rows = [], almacenId = null, empresaId, branchId, esSuperAdmin = false, permisos = [] }) {
    if (!Array.isArray(rows) || rows.length === 0) {
      throw createHttpError('Debe enviar al menos un producto para validar la carga masiva.', 400)
    }
    if (rows.length > MAX_FILAS_LOTE) {
      throw createHttpError(`El máximo permitido por lote es de ${MAX_FILAS_LOTE} filas.`, 400)
    }

    const ctx = await this.cargarContextoValidacion({ empresaId, branchId, esSuperAdmin })
    const puedeVenderBajoCosto =
      Boolean(esSuperAdmin) || (Array.isArray(permisos) && permisos.includes('productos.vender_bajo_costo'))

    // Resolver almacén para stock inicial opcional
    let almacenResuelto = null
    let almacenError = ''
    if (almacenId) {
      almacenResuelto = ctx.almacenes.find((a) => String(a.id) === String(almacenId)) || null
      if (!almacenResuelto) {
        almacenError = 'El almacén seleccionado no existe, está inactivo o no pertenece a la sucursal activa.'
      }
    } else {
      almacenResuelto = ctx.almacenes.find((a) => Boolean(a.es_principal)) || ctx.almacenes[0] || null
    }

    // Índices rápidos de catálogos
    const unidadesMap = new Map()
    ctx.unidades.forEach((u) => {
      if (u.codigo) unidadesMap.set(String(u.codigo).trim().toUpperCase(), u)
      if (u.id) unidadesMap.set(String(u.id).trim().toUpperCase(), u)
    })

    const categoriasMap = new Map()
    ctx.categorias.forEach((c) => {
      if (c.nombre) categoriasMap.set(normalizeText(c.nombre), c)
      if (c.id) categoriasMap.set(String(c.id).trim().toLowerCase(), c)
    })

    const subcategoriasByCatMap = new Map()
    ctx.subcategorias.forEach((sc) => {
      const catId = String(sc.idcategoria)
      if (sc.nombre) {
        subcategoriasByCatMap.set(`${catId}|${normalizeText(sc.nombre)}`, sc)
      }
      if (sc.id) {
        subcategoriasByCatMap.set(`${catId}|${String(sc.id).trim().toLowerCase()}`, sc)
      }
    })

    const existenciasMap = new Map()
    ctx.tipos_existencia.forEach((te) => {
      const cod = String(te.codigo || '').trim()
      const id = String(te.id || '').trim()
      if (cod) {
        existenciasMap.set(cod.toUpperCase(), te)
        existenciasMap.set(cod.replace(/^0+/, '') || cod, te)
        existenciasMap.set(cod.padStart(2, '0'), te)
      }
      if (id) existenciasMap.set(id.toUpperCase(), te)
    })

    const afectacionesMap = new Map()
    ctx.tipos_afectacion.forEach((af) => {
      if (af.codigo !== undefined && af.codigo !== null) {
        afectacionesMap.set(String(af.codigo).trim(), af)
      }
    })

    // Índices de unicidad contra catálogo activo en BD
    const existingNamesMap = new Map()
    const existingBarcodesMap = new Map()

    ctx.productosActivos.forEach((p) => {
      const normName = normalizeText(p.nombre)
      if (normName) existingNamesMap.set(normName, p)
      const { tokens } = parseCommaList(p.codigo_barra, { stripInnerSpaces: true })
      tokens.forEach((t) => existingBarcodesMap.set(t.toLowerCase(), p.nombre))
    })

    ctx.presentacionesActivas.forEach((pr) => {
      const { tokens } = parseCommaList(pr.cod_barra, { stripInnerSpaces: true })
      tokens.forEach((t) => {
        if (!existingBarcodesMap.has(t.toLowerCase())) {
          existingBarcodesMap.set(t.toLowerCase(), 'presentación existente')
        }
      })
    })

    // Control de duplicados intra-archivo
    const seenFileNames = new Map()
    const seenFileBarcodes = new Map()

    const groups = agruparFilasPorProducto(rows)
    const validos = []
    const rechazados = []
    const detalle = []

    for (const group of groups) {
      const errores = []
      const filas = group.rows.map((r) => r.fila)
      const baseRow =
        group.rows.find((r) => {
          const m = parseOptionalString(r.multiplica_por)
          return m === '' || Number(m) === 1
        }) || group.rows[0]

      // 1. Código personalizado prohibido (siempre autogenerado)
      const rowConCodigo = group.rows.find((r) => parseOptionalString(r.codigo) !== '')
      if (rowConCodigo) {
        errores.push(
          `No se permite ingresar código personalizado ("${parseOptionalString(rowConCodigo.codigo)}"); el código del producto siempre se autogenera.`
        )
      }

      // 2. Nombre obligatorio y único
      const nombre = parseOptionalString(baseRow.nombre).replace(/\s+/g, ' ')
      const nombreNorm = normalizeText(nombre)
      if (!nombre) {
        errores.push('El nombre del producto es obligatorio.')
      } else {
        if (nombre.length < 3) {
          errores.push('El nombre del producto debe tener al menos 3 caracteres.')
        }
        if (nombre.length > 150) {
          errores.push('El nombre del producto excede el máximo de 150 caracteres.')
        }
        if (existingNamesMap.has(nombreNorm)) {
          errores.push(`Ya existe un producto activo registrado con el nombre "${nombre}".`)
        } else if (seenFileNames.has(nombreNorm)) {
          errores.push(`Nombre duplicado dentro del archivo (ya aparece en fila ${seenFileNames.get(nombreNorm)}).`)
        }
      }

      // 3. Códigos de barras del producto (R122, R174)
      const rawCodBarra = parseOptionalString(baseRow.codigo_barra)
      const { joined: codBarraJoined, tokens: codBarraTokens } = parseCommaList(rawCodBarra, {
        stripInnerSpaces: true
      })
      if (codBarraJoined && codBarraJoined.length > 100) {
        errores.push('El campo codigo_barra excede la longitud máxima de 100 caracteres (R174).')
      }
      const groupBarcodesSeen = new Set()
      const productBarcodeKeys = new Set()
      for (const token of codBarraTokens) {
        const key = token.toLowerCase()
        if (existingBarcodesMap.has(key)) {
          errores.push(
            `El código de barras "${token}" ya está registrado en el catálogo activo (${existingBarcodesMap.get(key)}) (R122).`
          )
        } else if (seenFileBarcodes.has(key)) {
          errores.push(`El código de barras "${token}" está duplicado en el archivo (fila ${seenFileBarcodes.get(key)}).`)
        }
        groupBarcodesSeen.add(key)
        productBarcodeKeys.add(key)
      }

      // 4. Palabras clave y código SUNAT
      const { joined: palabraClaveJoined } = parseCommaList(baseRow.palabra_clave, {
        stripInnerSpaces: false
      })
      if (palabraClaveJoined && palabraClaveJoined.length > 255) {
        errores.push('El campo palabra_clave excede la longitud máxima de 255 caracteres (R174).')
      }
      const codigoSunat = parseOptionalString(baseRow.codigo_sunat) || null
      if (codigoSunat && codigoSunat.length > 50) {
        errores.push('El campo codigo_sunat excede la longitud máxima de 50 caracteres.')
      }

      // 5. Unidad de medida base
      const umRaw = (parseOptionalString(baseRow.unidad_medida) || 'NIU').toUpperCase()
      const unidadObj = unidadesMap.get(umRaw) || null
      if (!unidadObj) {
        errores.push(`La unidad de medida "${umRaw}" no existe o está inactiva en el catálogo SUNAT.`)
      }
      const unidadBaseId = unidadObj?.codigo || umRaw

      // 6. Categoría y Subcategoría (estricto: deben existir en BD)
      const catRaw = parseOptionalString(baseRow.categoria)
      const subcatRaw = parseOptionalString(baseRow.subcategoria)
      let categoriaObj = null
      let subcategoriaObj = null

      if (catRaw) {
        categoriaObj = categoriasMap.get(normalizeText(catRaw)) || categoriasMap.get(catRaw.toLowerCase()) || null
        if (!categoriaObj) {
          errores.push(`La categoría "${catRaw}" no existe en el sistema.`)
        }
      }

      if (subcatRaw) {
        if (!catRaw) {
          errores.push(`Debe indicar la categoría para poder asignar la subcategoría "${subcatRaw}".`)
        } else if (categoriaObj) {
          subcategoriaObj =
            subcategoriasByCatMap.get(`${categoriaObj.id}|${normalizeText(subcatRaw)}`) ||
            subcategoriasByCatMap.get(`${categoriaObj.id}|${subcatRaw.toLowerCase()}`) ||
            null
          if (!subcategoriaObj) {
            errores.push(
              `La subcategoría "${subcatRaw}" no existe o no pertenece a la categoría "${categoriaObj.nombre}".`
            )
          }
        }
      }

      // 7. Tipo de existencia y afectación IGV
      const existRaw = parseOptionalString(baseRow.tipo_existencia) || '01'
      const existObj = existenciasMap.get(existRaw.toUpperCase()) || existenciasMap.get(existRaw.padStart(2, '0')) || null
      if (!existObj && ctx.tipos_existencia.length > 0) {
        errores.push(`El tipo de existencia "${existRaw}" no existe en el catálogo SUNAT.`)
      }

      const tribRaw = parseOptionalString(baseRow.tipo_tributo) || '10'
      const tribObj = afectacionesMap.get(tribRaw) || null
      if (!tribObj && ctx.tipos_afectacion.length > 0) {
        errores.push(`El tipo de afectación IGV "${tribRaw}" no existe en el catálogo SUNAT.`)
      }

      // 8. Stock mínimo y stock inicial opcional
      const stockMinimo = parseNonNegativeNumber(baseRow.stock_minimo, 'stock_minimo', {
        defaultValue: 0,
        integer: true,
        errores
      })

      const rawStockInicial = parseOptionalString(baseRow.stock_inicial)
      let stockInicial = null
      if (rawStockInicial !== '') {
        const parsedStock = parseNonNegativeNumber(baseRow.stock_inicial, 'stock_inicial', {
          defaultValue: null,
          integer: false,
          errores
        })
        if (parsedStock !== null) {
          stockInicial = parsedStock
          if (parsedStock > 0) {
            if (!Number.isInteger(parsedStock) && !permiteDecimalesUnidad(unidadBaseId)) {
              errores.push(
                `La unidad de medida "${unidadBaseId}" solo admite cantidades enteras en stock_inicial (recibido: ${parsedStock}).`
              )
            }
            if (!branchId) {
              errores.push('No hay sucursal activa en la sesión para registrar stock inicial.')
            } else if (almacenError) {
              errores.push(almacenError)
            }
          }
        }
      }

      // 9. Banderas booleanas
      const esFacturable = parseBooleanFlag(baseRow.es_facturable, true, 'es_facturable', errores)
      const esVendible = parseBooleanFlag(baseRow.es_vendible, true, 'es_vendible', errores)
      const esInsumo = parseBooleanFlag(baseRow.es_insumo, false, 'es_insumo', errores)
      const esProducido = parseBooleanFlag(baseRow.es_producido, false, 'es_producido', errores)
      const esCombo = parseBooleanFlag(baseRow.es_combo, false, 'es_combo', errores)
      const manejaLotes = parseBooleanFlag(baseRow.maneja_lotes, false, 'maneja_lotes', errores)
      const manejaSeries = parseBooleanFlag(baseRow.maneja_series, false, 'maneja_series', errores)

      if (esCombo) {
        errores.push('Los productos tipo combo deben registrarse desde el módulo de Combos.')
      }
      if (manejaSeries && esCombo) {
        errores.push('Un producto combo no puede manejar números de serie (R138).')
      }
      if ((manejaLotes || manejaSeries) && stockInicial !== null && stockInicial > 0) {
        errores.push(
          'Los productos con control de lotes o series no pueden ingresar stock_inicial en la carga masiva; déjelo vacío o en 0 y registre el ingreso con su lote/serie en Movimientos de Almacén (R136/R138).'
        )
      }

      // 10. Presentaciones y precios (R115, R122, R127, R135)
      const presNamesSeen = new Set()
      const presUmMultSeen = new Set()
      const groupPresBarcodesSeen = new Map()
      const presentacionesLimpias = []

      for (const prRow of group.rows) {
        const filaPres = prRow.fila
        const multRaw = parseOptionalString(prRow.multiplica_por)
        let multiplicaPor = 1
        if (multRaw !== '') {
          const multNum = Number(multRaw)
          if (!Number.isFinite(multNum) || !Number.isInteger(multNum) || multNum < 1) {
            errores.push(`Fila ${filaPres}: multiplica_por debe ser un entero mayor o igual a 1 (R122).`)
            continue
          }
          multiplicaPor = multNum
        }

        let presNombre = parseOptionalString(prRow.presentacion_nombre).toUpperCase()
        if (!presNombre) {
          presNombre = multiplicaPor === 1 ? 'PRINCIPAL' : `PRESENTACION X${multiplicaPor}`
        }

        if (multiplicaPor === 1) {
          presNombre = 'PRINCIPAL'
        } else if (presNombre === 'PRINCIPAL' || presNombre === 'UNIDAD') {
          errores.push(
            `Fila ${filaPres}: una presentación derivada (x${multiplicaPor}) no puede llamarse "${presNombre}" (R127).`
          )
        }

        if (presNombre.length > 250) {
          errores.push(`Fila ${filaPres}: el nombre de presentación excede 250 caracteres.`)
        }

        const presUmRaw = (
          parseOptionalString(prRow.presentacion_unidad) ||
          (multiplicaPor === 1 ? unidadBaseId : '') ||
          unidadBaseId
        ).toUpperCase()
        const presUmObj = unidadesMap.get(presUmRaw) || null
        if (!presUmObj) {
          errores.push(`Fila ${filaPres}: la unidad de presentación "${presUmRaw}" no existe en el catálogo SUNAT.`)
        }
        const presUmId = presUmObj?.codigo || presUmRaw

        if (presNamesSeen.has(presNombre)) {
          errores.push(`Fila ${filaPres}: presentación duplicada "${presNombre}" dentro del mismo producto (R127).`)
        }
        presNamesSeen.add(presNombre)

        const umMultKey = `${presUmId}|${multiplicaPor}`
        if (presUmMultSeen.has(umMultKey)) {
          errores.push(
            `Fila ${filaPres}: presentación duplicada con unidad "${presUmId}" y factor x${multiplicaPor} (R127).`
          )
        }
        presUmMultSeen.add(umMultKey)

        // Código de barras de presentación
        const rawPresCodBarra = parseOptionalString(prRow.presentacion_cod_barra) || (multiplicaPor === 1 ? rawCodBarra : '')
        const { joined: presCodBarraJoined, tokens: presCodBarraTokens } = parseCommaList(rawPresCodBarra, {
          stripInnerSpaces: true
        })
        if (presCodBarraJoined && presCodBarraJoined.length > 200) {
          errores.push(`Fila ${filaPres}: presentacion_cod_barra excede 200 caracteres (R174).`)
        }
        for (const token of presCodBarraTokens) {
          const key = token.toLowerCase()
          if (existingBarcodesMap.has(key)) {
            errores.push(
              `Fila ${filaPres}: el código de barras "${token}" ya existe en el catálogo activo (${existingBarcodesMap.get(key)}) (R122).`
            )
          } else if (seenFileBarcodes.has(key)) {
            errores.push(`Fila ${filaPres}: el código de barras "${token}" está duplicado en el archivo (fila ${seenFileBarcodes.get(key)}).`)
          } else if (groupPresBarcodesSeen.has(key)) {
            errores.push(
              `Fila ${filaPres}: el código de barras "${token}" está repetido en otra presentación del mismo producto (fila ${groupPresBarcodesSeen.get(key)}) (R122).`
            )
          } else if (multiplicaPor !== 1 && productBarcodeKeys.has(key)) {
            errores.push(
              `Fila ${filaPres}: el código de barras "${token}" coincide con el código de barras del producto principal; cada presentación debe tener un código único (R122).`
            )
          }
          groupPresBarcodesSeen.set(key, filaPres)
          groupBarcodesSeen.add(key)
        }

        // Precios (R115, R135)
        const precioCosto = parseNonNegativeNumber(prRow.precio_costo, `precio_costo (fila ${filaPres})`, {
          defaultValue: 0,
          errores
        })
        const rawPrecioVenta = parseOptionalString(prRow.precio_venta)
        let precioVenta = null
        if (rawPrecioVenta === '') {
          errores.push(`Fila ${filaPres}: el campo "precio_venta" es obligatorio.`)
        } else {
          const pv = Number(prRow.precio_venta)
          if (!Number.isFinite(pv) || pv <= 0) {
            errores.push(`Fila ${filaPres}: el "precio_venta" debe ser mayor a 0.00 (R135).`)
          } else {
            precioVenta = pv
          }
        }

        const precioMayor = parseNonNegativeNumber(prRow.precio_mayor, `precio_mayor (fila ${filaPres})`, {
          defaultValue: 0,
          errores
        })
        const precioEspecial = parseNonNegativeNumber(prRow.precio_especial, `precio_especial (fila ${filaPres})`, {
          defaultValue: 0,
          errores
        })
        const precioOtros = parseNonNegativeNumber(prRow.precio_otros, `precio_otros (fila ${filaPres})`, {
          defaultValue: 0,
          errores
        })

        if (precioCosto !== null && precioVenta !== null && precioCosto > 0 && precioVenta <= precioCosto) {
          if (!puedeVenderBajoCosto) {
            errores.push(
              `Fila ${filaPres}: el precio de venta (S/ ${precioVenta.toFixed(2)}) debe ser mayor al precio de costo (S/ ${precioCosto.toFixed(2)}) (R115).`
            )
          }
        }

        presentacionesLimpias.push({
          nombre: presNombre,
          cod_barra: presCodBarraJoined,
          unidad_medida_id: presUmId,
          multiplica_por: multiplicaPor,
          precio_costo: precioCosto ?? 0,
          precio_venta: precioVenta ?? 0,
          precio_mayor: precioMayor ?? 0,
          precio_especial: precioEspecial ?? 0,
          precio_otros: precioOtros ?? 0,
          activo: true
        })
      }

      if (!presentacionesLimpias.some((p) => p.multiplica_por === 1)) {
        errores.push('El producto debe incluir una presentación base con multiplica_por = 1 (R122).')
      }

      const presPrincipal =
        presentacionesLimpias.find((p) => p.multiplica_por === 1) || presentacionesLimpias[0] || null

      const baseItemResumen = {
        fila: baseRow.fila,
        filas,
        nombre: nombre || '(Sin nombre)',
        codigo_barra: codBarraJoined || '',
        unidad_medida_id: unidadBaseId,
        categoria_nombre: categoriaObj?.nombre || catRaw || '',
        subcategoria_nombre: subcategoriaObj?.nombre || subcatRaw || '',
        precio_costo: presPrincipal?.precio_costo ?? 0,
        precio_venta: presPrincipal?.precio_venta ?? 0,
        presentaciones_count: presentacionesLimpias.length,
        stock_inicial: stockInicial
      }

      if (errores.length > 0) {
        rechazados.push({
          ...baseItemResumen,
          estado: 'RECHAZADO',
          errores,
          raw: baseRow
        })
        detalle.push({
          ...baseItemResumen,
          estado: 'RECHAZADO',
          errores
        })
        continue
      }

      // Registrar unicidad en memoria para las siguientes filas del archivo
      seenFileNames.set(nombreNorm, baseRow.fila)
      for (const bKey of groupBarcodesSeen) {
        seenFileBarcodes.set(bKey, baseRow.fila)
      }

      const validoItem = {
        ...baseItemResumen,
        estado: 'VALIDO',
        errores: [],
        payload: {
          nombre,
          descripcion: parseOptionalString(baseRow.descripcion) || null,
          codigo_barra: codBarraJoined,
          palabra_clave: palabraClaveJoined,
          codigo_sunat: codigoSunat,
          unidad_medida_id: unidadBaseId,
          es_facturable: esFacturable,
          es_vendible: esVendible,
          es_insumo: esInsumo,
          es_producido: esProducido,
          es_combo: false,
          maneja_lotes: manejaLotes,
          maneja_series: manejaSeries,
          dias_alerta_vencimiento: 30,
          stock_minimo: stockMinimo ?? 0,
          categoria: categoriaObj?.id || null,
          sub_categoria: subcategoriaObj?.id || null,
          tipo_existencia: existObj?.id || existObj?.codigo || '01',
          tipo_tributo: tribObj ? String(tribObj.codigo) : '10',
          activo: true,
          presentaciones: presentacionesLimpias
        }
      }

      validos.push(validoItem)
      detalle.push({
        ...baseItemResumen,
        estado: 'VALIDO',
        errores: []
      })
    }

    return {
      resumen: {
        total_filas: rows.length,
        total_productos: groups.length,
        validos: validos.length,
        rechazados: rechazados.length,
        con_stock_inicial: validos.filter((v) => Number(v.stock_inicial || 0) > 0).length
      },
      almacen_resuelto: almacenResuelto,
      validos,
      rechazados,
      detalle
    }
  },

  async ejecutarCargaMasiva({
    rows = [],
    almacenId = null,
    branchId,
    usuarioId,
    empresaId,
    esSuperAdmin = false,
    permisos = [],
    ipOrigen = null
  }) {
    const validacion = await this.validarLote({
      rows,
      almacenId,
      empresaId,
      branchId,
      esSuperAdmin,
      permisos
    })

    if (validacion.validos.length === 0) {
      throw createHttpError('No hay productos válidos para importar. Revise el detalle de filas rechazadas.', 400)
    }

    const { factorPrecio, factorVolumen } = await getFactores()
    const hayStockInicial = validacion.validos.some((item) => Number(item.stock_inicial || 0) > 0)

    let resultadoTx
    try {
      resultadoTx = await db.transaction(async (tx) => {
        // Lock consultivo para correlativo único de códigos P0000001
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('productos_codigo_seq'))`)

        const [ultimo] = await tx
          .select({ codigo: schema.productos.codigo })
          .from(schema.productos)
          .where(sql`${schema.productos.codigo} ~ '^P[0-9]+$'`)
          .orderBy(desc(sql`CAST(SUBSTRING(${schema.productos.codigo} FROM 2) AS INTEGER)`))
          .limit(1)

        let nextCorrelativo = 1
        if (ultimo && ultimo.codigo) {
          const match = ultimo.codigo.match(/^P(\d+)$/)
          if (match) {
            nextCorrelativo = parseInt(match[1], 10) + 1
          }
        }

        let targetAlmacenId = null
        if (hayStockInicial) {
          targetAlmacenId = await stockRepository.getOrResolveAlmacenTx(tx, { almacenId, branchId })
        }

        const batchDocumentoId = crypto.randomUUID()
        const fechaProcesoIso = new Date().toISOString()
        const creados = []

        for (let start = 0; start < validacion.validos.length; start += INSERT_CHUNK_SIZE) {
          const chunkSlice = validacion.validos.slice(start, start + INSERT_CHUNK_SIZE)
          const chunkItems = chunkSlice.map((item) => {
            const codigoGenerado = `P${String(nextCorrelativo++).padStart(7, '0')}`
            const { presentaciones, ...prodFields } = item.payload
            return {
              item,
              codigoGenerado,
              prodFields,
              presentaciones
            }
          })

          // 1. Insertar productos del bloque en 1 query
          const filasProductos = chunkItems.map((entry) => ({
            ...entry.prodFields,
            codigo: entry.codigoGenerado,
            empresa_id: empresaId || null
          }))
          const prodsInsertados = await productosRepository.insertProductosBulkTx(tx, filasProductos)
          const prodByCodigo = new Map()
          prodsInsertados.forEach((p) => {
            if (p?.codigo) prodByCodigo.set(p.codigo, p)
          })

          // 2. Construir presentaciones del bloque e insertar en sub-bloques (PRES_CHUNK_SIZE = 500)
          const filasPresChunk = []
          chunkItems.forEach((entry, idx) => {
            const nuevoProd = prodByCodigo.get(entry.codigoGenerado) || prodsInsertados[idx]
            entry.nuevoProd = nuevoProd
            if (!nuevoProd?.id) {
              throw createHttpError(`Error interno al insertar el producto ${entry.codigoGenerado}.`, 500)
            }
            entry.presentaciones.forEach((pres) => {
              filasPresChunk.push({
                producto_uuid: nuevoProd.id,
                nombre: pres.nombre,
                cod_barra: pres.cod_barra || null,
                unidad_medida_id: pres.unidad_medida_id,
                multiplica_por: pres.multiplica_por,
                precio_costo: toPrecioInt(Number(pres.precio_costo || 0), factorPrecio),
                precio_venta: toPrecioInt(Number(pres.precio_venta || 0), factorPrecio),
                precio_mayor: toPrecioInt(Number(pres.precio_mayor || 0), factorPrecio),
                precio_especial: toPrecioInt(Number(pres.precio_especial || 0), factorPrecio),
                precio_otros: toPrecioInt(Number(pres.precio_otros || 0), factorPrecio),
                descuento_predefinido: 0,
                margen_minimo_porcentaje: '0',
                activo: true
              })
            })
          })

          const presInsertadasChunk = []
          for (let pStart = 0; pStart < filasPresChunk.length; pStart += PRES_CHUNK_SIZE) {
            const presSlice = filasPresChunk.slice(pStart, pStart + PRES_CHUNK_SIZE)
            const inserted = await productosRepository.insertPresentacionesTx(tx, presSlice)
            presInsertadasChunk.push(...inserted)
          }

          const presByProdId = new Map()
          presInsertadasChunk.forEach((pres) => {
            if (!presByProdId.has(pres.producto_uuid)) {
              presByProdId.set(pres.producto_uuid, [])
            }
            presByProdId.get(pres.producto_uuid).push(pres)
          })

          // 3. Preparar lotes de stock inicial, kárdex físico, outbox tributario y auditoría
          const stockActualRows = []
          const stockKardexRows = []
          const kardexMetaByProdId = new Map()
          const auditoriaRows = []

          for (const entry of chunkItems) {
            const { item, codigoGenerado, prodFields, nuevoProd } = entry
            const presList = presByProdId.get(nuevoProd.id) || []
            const cantInicial = Number(item.stock_inicial || 0)

            if (cantInicial > 0 && targetAlmacenId) {
              const presBase = presList.find((p) => Number(p.multiplica_por || 1) === 1) || presList[0]
              const cantBaseInt = toVolumenInt(cantInicial, factorVolumen)
              const conceptoTxt = `STOCK INICIAL - CARGA MASIVA PRODUCTOS (+${cantInicial} ${prodFields.unidad_medida_id})`

              stockActualRows.push({
                branch_id: branchId,
                almacen_id: targetAlmacenId,
                producto_id: nuevoProd.id,
                presentacion_id: presBase.id,
                lotes_id: null,
                saldo_actual: cantBaseInt,
                updated_at: sql`NOW()`
              })

              stockKardexRows.push({
                producto_id: nuevoProd.id,
                presentacion_id: presBase.id,
                lotes_id: null,
                cantidad: cantBaseInt,
                multiplica_por: 1,
                cantidad_base: cantBaseInt,
                saldo: cantBaseInt,
                documento_id: batchDocumentoId,
                documento: 'CARGA-MASIVA',
                tipo_mov: 1,
                concepto: conceptoTxt,
                usuario_id: usuarioId || null,
                branch_id: branchId,
                almacen_id: targetAlmacenId
              })

              kardexMetaByProdId.set(nuevoProd.id, {
                presentacionId: presBase.id,
                codigoGenerado,
                cantBaseInt,
                costoTotalPen: Math.max(0, Math.round(cantInicial * Number(item.precio_costo || 0) * FACTOR_PRECIO_CENTIMOS)),
                concepto: conceptoTxt
              })

              auditoriaRows.push({
                tipo_evento: 'CARGA_MASIVA',
                movimiento_almacen_id: null,
                movimiento_detalle_id: null,
                almacen_id: targetAlmacenId,
                producto_id: nuevoProd.id,
                presentacion_id: presBase.id,
                lote_id: null,
                usuario_id: usuarioId || null,
                token_autorizacion_id: null,
                cantidad_anterior: 0,
                cantidad_modificada: cantBaseInt,
                cantidad_actual: cantBaseInt,
                cantidad_grabada: cantBaseInt,
                precio_anterior: null,
                precio_nuevo: null,
                motivo: 'CARGA MASIVA PRODUCTOS',
                ip_origen: ipOrigen || null
              })
            }

            creados.push({
              fila: item.fila,
              filas: item.filas,
              id: nuevoProd.id,
              codigo: codigoGenerado,
              nombre: item.nombre,
              unidad_medida_id: prodFields.unidad_medida_id,
              categoria_nombre: item.categoria_nombre,
              subcategoria_nombre: item.subcategoria_nombre,
              presentaciones_count: presList.length || entry.presentaciones.length,
              precio_venta: item.precio_venta,
              stock_inicial: cantInicial > 0 ? cantInicial : null
            })
          }

          if (stockActualRows.length > 0) {
            await tx.insert(schema.stock_actual).values(stockActualRows)

            const stockOps = await tx
              .insert(schema.stock)
              .values(stockKardexRows)
              .returning({ id: schema.stock.id, producto_id: schema.stock.producto_id })

            if (empresaId) {
              const stockOpIdByProdId = new Map()
              if (Array.isArray(stockOps)) {
                stockOps.forEach((op) => {
                  if (op?.producto_id) stockOpIdByProdId.set(op.producto_id, op.id)
                })
              }

              const outboxEventos = []
              for (const [prodId, meta] of kardexMetaByProdId.entries()) {
                outboxEventos.push({
                  empresaId,
                  branchId,
                  almacenId: targetAlmacenId,
                  productoId: prodId,
                  presentacionId: meta.presentacionId,
                  multiplicaPor: 1,
                  lotesId: null,
                  stockOperativoId: stockOpIdByProdId.get(prodId) || null,
                  documentoId: batchDocumentoId,
                  tipoOrigen: 'CARGA_MASIVA',
                  fechaDocumento: fechaProcesoIso,
                  tipoComprobanteId: '00',
                  serieDocumento: 'INV',
                  numeroDocumento: meta.codigoGenerado,
                  codigoOperacionSunat: '16',
                  tipoMov: 1,
                  cantidadPresentacion: meta.cantBaseInt,
                  cantidadBase: meta.cantBaseInt,
                  costoTotalPen: meta.costoTotalPen,
                  concepto: meta.concepto,
                  usuarioId: usuarioId || null
                })
              }
              await kardexTributarioService.encolarEventosBulkTx(tx, outboxEventos)
            }

            await tx.insert(schema.auditoria_movimiento_stock).values(auditoriaRows)
          }
        }

        return {
          targetAlmacenId,
          creados
        }
      })
    } catch (err) {
      const pgCode = err?.code || err?.cause?.code
      if (pgCode === '23505') {
        const constraint = String(err?.constraint || err?.cause?.constraint || '').toLowerCase()
        if (constraint.includes('barra')) {
          throw createHttpError(
            'Conflicto de concurrencia: uno de los códigos de barras ya fue registrado por otra operación simultánea. Vuelva a validar el archivo e intente nuevamente.',
            409
          )
        }
        if (constraint.includes('codigo')) {
          throw createHttpError(
            'Conflicto de concurrencia al generar el correlativo del producto. Intente nuevamente.',
            409
          )
        }
        throw createHttpError(
          'Conflicto de unicidad detectado durante la carga masiva (registro duplicado por otra operación simultánea). Vuelva a validar e intente nuevamente.',
          409
        )
      }
      throw err
    }

    return {
      fecha_proceso: new Date().toISOString(),
      almacen_id: resultadoTx.targetAlmacenId,
      almacen_nombre: validacion.almacen_resuelto?.nombre || null,
      resumen: {
        total_filas: validacion.resumen.total_filas,
        total_productos: validacion.resumen.total_productos,
        creados: resultadoTx.creados.length,
        rechazados: validacion.rechazados.length,
        con_stock_inicial: resultadoTx.creados.filter((c) => Number(c.stock_inicial || 0) > 0).length
      },
      creados: resultadoTx.creados,
      rechazados: validacion.rechazados
    }
  }
}

module.exports = cargaMasivaProductosService
