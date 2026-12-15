'use strict'

const { db } = require('../../../db')
const repo = require('../repositories/cajaChica.repository')
const { getFactores, toPrecioInt } = require('../../../utils/factores')
const {
  MONEDAS_PERMITIDAS,
  METODO_EFECTIVO,
  createError,
  puedeVerTotalesCierre,
  puedeAdministrarCaja,
  formatearCajaVisual,
} = require('./cajaChica.helpers')

class CajaChicaCajasService {
  async listarCajas({ branchId, soloActivas = true, soloOperativas = false, user = null }) {
    const { factorPrecio: factor } = await getFactores()
    let rows = await repo.listarCajas({ branchId, soloActivas: soloOperativas ? true : soloActivas })
    if (soloOperativas && user && !puedeAdministrarCaja(user)) {
      rows = rows.filter((r) => r.usuario_id === user.id)
    }
    const verTotales = user ? puedeVerTotalesCierre(user) : true
    return rows.map((r) => {
      const formatted = formatearCajaVisual(r, factor)
      if (!verTotales) {
        formatted.monto_actual = null
        formatted.saldos_por_metodo = (formatted.saldos_por_metodo || []).map((s) => ({ ...s, saldo_actual: null }))
        if (formatted.sesion_abierta) {
          formatted.sesion_abierta.monto_inicial = null
          formatted.sesion_abierta.monto_sistema = null
          formatted.sesion_abierta.saldos_apertura = null
        }
      }
      return formatted
    })
  }

  /**
   * R89 / R96 / R201 / R204: Crea una caja chica asignando identificador único, responsable, fondo fijo y políticas.
   */
  async crearCajaChica(
    {
      branchId,
      identificadorCaja,
      nombre,
      usuarioResponsableId,
      monedaId = 'PEN',
      montoFondoFijo,
      montoInicial,
      montoMaximoGasto = 0,
      montoMinimoSustento = 0,
      porcentajeAlertaReposicion = 20,
    },
    user,
    ipOrigen
  ) {
    if (!nombre || !String(nombre).trim()) {
      throw createError(400, 'El nombre de la caja chica es obligatorio', 'CAJA_CHICA_NOMBRE_REQUERIDO')
    }
    const { factorPrecio: factor } = await getFactores()
    const fondoFijoInt = toPrecioInt(montoFondoFijo, factor)
    const montoActualInt =
      montoInicial !== undefined && montoInicial !== null ? toPrecioInt(montoInicial, factor) : fondoFijoInt
    const maxGastoInt = montoMaximoGasto ? toPrecioInt(montoMaximoGasto, factor) : 0
    const minSustentoInt = montoMinimoSustento ? toPrecioInt(montoMinimoSustento, factor) : 0
    const pctAlerta = Number(porcentajeAlertaReposicion ?? 20)
    const monedaNorm = String(monedaId || 'PEN').trim().toUpperCase()

    if (!MONEDAS_PERMITIDAS.has(monedaNorm)) {
      throw createError(400, 'moneda_id debe ser PEN o USD (R201)', 'CAJA_CHICA_MONEDA_INVALIDA')
    }
    if (fondoFijoInt <= 0) {
      throw createError(400, 'El monto de fondo fijo debe ser mayor a 0 (R89)', 'CAJA_CHICA_FONDO_INVALIDO')
    }
    if (montoActualInt < 0 || montoActualInt > fondoFijoInt) {
      throw createError(
        400,
        'El saldo inicial debe estar entre 0 y el monto del fondo fijo (R89)',
        'CAJA_CHICA_SALDO_INICIAL_INVALIDO'
      )
    }
    if (maxGastoInt < 0 || minSustentoInt < 0 || !Number.isInteger(pctAlerta) || pctAlerta < 0 || pctAlerta > 100) {
      throw createError(
        400,
        'Las políticas operativas de la caja chica tienen valores inválidos (R201)',
        'CAJA_CHICA_POLITICA_INVALIDA'
      )
    }

    const identificadorNorm =
      identificadorCaja && String(identificadorCaja).trim()
        ? String(identificadorCaja).trim().toUpperCase()
        : `CC-${Date.now().toString(36).toUpperCase().slice(-6)}`
    const responsableId = usuarioResponsableId || user.id

    const created = await db.transaction(async (tx) => {
      const duplicada = await repo.obtenerCajaPorIdentificadorTx(tx, branchId, identificadorNorm)
      if (duplicada) {
        throw createError(
          409,
          `Ya existe una caja chica con el identificador "${identificadorNorm}" en esta sucursal (R204)`,
          'CAJA_CHICA_IDENTIFICADOR_DUPLICADO'
        )
      }

      const caja = await repo.crearCajaTx(tx, {
        branch_id: branchId,
        identificador_caja: identificadorNorm,
        nombre: String(nombre).trim(),
        usuario_id: responsableId,
        moneda_id: monedaNorm,
        monto_fondo_fijo: fondoFijoInt,
        monto_actual: montoActualInt,
        monto_maximo_gasto: maxGastoInt,
        monto_minimo_sustento: minSustentoInt,
        porcentaje_alerta_reposicion: pctAlerta,
        activo: true,
      })

      await repo.reemplazarSaldoMetodoTx(tx, {
        cajaChicaId: caja.id,
        metodoPagoId: METODO_EFECTIVO,
        nuevoSaldoInt: montoActualInt,
      })

      await repo.insertarAuditoriaTx(tx, {
        branch_id: branchId,
        caja_chica_id: caja.id,
        usuario_id: user.id,
        accion: 'CREACION_CAJA',
        saldo_anterior: 0,
        monto_afectado: montoActualInt,
        saldo_nuevo: montoActualInt,
        estado_anterior: null,
        estado_nuevo: 'ACTIVA',
        motivo: `Creación de caja chica "${caja.nombre}" (${identificadorNorm})`,
        metadata: {
          identificador_caja: identificadorNorm,
          monto_fondo_fijo: fondoFijoInt,
          responsable_id: responsableId,
        },
        ip_origen: ipOrigen || null,
      })

      return caja
    })

    return formatearCajaVisual(created, factor)
  }

  /**
   * R89 / R96 / R201 / R204: Ajusta el fondo fijo, identificador, responsable, políticas o estado activo.
   */
  async ajustarFondoFijo(
    {
      branchId,
      cajaChicaId,
      identificadorCaja,
      nombre,
      monedaId,
      montoFondoFijo,
      montoMaximoGasto,
      montoMinimoSustento,
      porcentajeAlertaReposicion,
      usuarioResponsableId,
      activo,
      motivo,
    },
    user,
    ipOrigen
  ) {
    if (!puedeAdministrarCaja(user)) {
      throw createError(403, 'Se requiere permiso caja_chica.administrar para modificar el fondo fijo (R89)', 'FORBIDDEN')
    }
    const { factorPrecio: factor } = await getFactores()

    const updated = await db.transaction(async (tx) => {
      const caja = await repo.obtenerCajaForUpdate(tx, cajaChicaId, branchId)
      if (!caja) throw createError(404, 'Caja chica no encontrada', 'CAJA_CHICA_NOT_FOUND')
      const targetBranchId = branchId || caja.branch_id

      const cambios = {}
      if (identificadorCaja !== undefined && String(identificadorCaja).trim()) {
        const identificadorNorm = String(identificadorCaja).trim().toUpperCase()
        const duplicada = await repo.obtenerCajaPorIdentificadorTx(tx, targetBranchId, identificadorNorm, caja.id)
        if (duplicada) {
          throw createError(
            409,
            `Ya existe otra caja chica con el identificador "${identificadorNorm}" en esta sucursal (R204)`,
            'CAJA_CHICA_IDENTIFICADOR_DUPLICADO'
          )
        }
        cambios.identificador_caja = identificadorNorm
      }
      if (nombre !== undefined && String(nombre).trim()) {
        cambios.nombre = String(nombre).trim()
      }
      if (monedaId !== undefined && String(monedaId).trim()) {
        const monedaNorm = String(monedaId).trim().toUpperCase()
        if (!MONEDAS_PERMITIDAS.has(monedaNorm)) {
          throw createError(400, 'moneda_id debe ser PEN o USD (R201)', 'CAJA_CHICA_MONEDA_INVALIDA')
        }
        cambios.moneda_id = monedaNorm
      }
      if (usuarioResponsableId) {
        cambios.usuario_id = usuarioResponsableId
      }
      if (montoMaximoGasto !== undefined && montoMaximoGasto !== null) {
        const maxGastoInt = toPrecioInt(montoMaximoGasto, factor)
        if (maxGastoInt < 0) throw createError(400, 'monto_maximo_gasto inválido', 'CAJA_CHICA_POLITICA_INVALIDA')
        cambios.monto_maximo_gasto = maxGastoInt
      }
      if (montoMinimoSustento !== undefined && montoMinimoSustento !== null) {
        const minSustentoInt = toPrecioInt(montoMinimoSustento, factor)
        if (minSustentoInt < 0) throw createError(400, 'monto_minimo_sustento inválido', 'CAJA_CHICA_POLITICA_INVALIDA')
        cambios.monto_minimo_sustento = minSustentoInt
      }
      if (porcentajeAlertaReposicion !== undefined && porcentajeAlertaReposicion !== null) {
        const pct = Number(porcentajeAlertaReposicion)
        if (!Number.isInteger(pct) || pct < 0 || pct > 100) {
          throw createError(400, 'porcentaje_alerta_reposicion debe estar entre 0 y 100', 'CAJA_CHICA_POLITICA_INVALIDA')
        }
        cambios.porcentaje_alerta_reposicion = pct
      }
      if (typeof activo === 'boolean') {
        if (!activo) {
          const sesionAbierta = await repo.obtenerSesionAbiertaPorCaja(tx, cajaChicaId)
          if (sesionAbierta) {
            throw createError(
              409,
              'No se puede desactivar una caja chica mientras tenga una sesión ABIERTA (R89)',
              'CAJA_CHICA_SESION_ABIERTA'
            )
          }
        }
        cambios.activo = activo
      }

      let nuevoFondoInt = caja.monto_fondo_fijo
      if (montoFondoFijo !== undefined && montoFondoFijo !== null) {
        nuevoFondoInt = toPrecioInt(montoFondoFijo, factor)
        if (nuevoFondoInt <= 0) {
          throw createError(400, 'El monto de fondo fijo debe ser mayor a 0 (R89)', 'CAJA_CHICA_FONDO_INVALIDO')
        }
        cambios.monto_fondo_fijo = nuevoFondoInt
      }

      const actualizada = await repo.actualizarCajaTx(tx, caja.id, cambios)

      await repo.insertarAuditoriaTx(tx, {
        branch_id: targetBranchId,
        caja_chica_id: caja.id,
        usuario_id: user.id,
        accion: 'AJUSTE_FONDO',
        saldo_anterior: caja.monto_actual,
        monto_afectado: nuevoFondoInt - caja.monto_fondo_fijo,
        saldo_nuevo: actualizada.monto_actual,
        estado_anterior: caja.activo ? 'ACTIVA' : 'INACTIVA',
        estado_nuevo: actualizada.activo ? 'ACTIVA' : 'INACTIVA',
        motivo: motivo || 'Ajuste administrativo de caja chica',
        metadata: {
          fondo_fijo_anterior: caja.monto_fondo_fijo,
          fondo_fijo_nuevo: actualizada.monto_fondo_fijo,
          responsable_anterior: caja.usuario_id,
          responsable_nuevo: actualizada.usuario_id,
        },
        ip_origen: ipOrigen || null,
      })

      return actualizada
    })

    return formatearCajaVisual(updated, factor)
  }

  async listarCategorias({ branchId, empresaId: explicitEmpresaId = null, soloActivas = true }, user) {
    const empresaId =
      user?.empresa_id ||
      (branchId ? await repo.obtenerEmpresaIdPorBranch(db, branchId) : null) ||
      (user?.es_super_admin ? explicitEmpresaId : null)
    if (!empresaId && !user?.es_super_admin) {
      throw createError(400, 'No se pudo resolver la empresa activa', 'CAJA_CHICA_EMPRESA_REQUERIDA')
    }
    return repo.listarCategorias({ empresaId: empresaId || null, soloActivas })
  }

  async crearCategoria(
    { branchId, empresaId: explicitEmpresaId = null, nombre, descripcion, requiereSustento = false, orden = 0 },
    user
  ) {
    if (!puedeAdministrarCaja(user)) {
      throw createError(403, 'Se requiere permiso caja_chica.administrar para gestionar categorías (R204)', 'FORBIDDEN')
    }
    if (!nombre || !String(nombre).trim()) {
      throw createError(400, 'El nombre de la categoría es obligatorio (R197)', 'CAJA_CHICA_CAT_NOMBRE_REQUERIDO')
    }
    const empresaId =
      user?.empresa_id ||
      (branchId ? await repo.obtenerEmpresaIdPorBranch(db, branchId) : null) ||
      (user?.es_super_admin ? explicitEmpresaId : null)
    if (!empresaId) {
      throw createError(400, 'Debe seleccionar una empresa o sucursal para crear la categoría', 'CAJA_CHICA_EMPRESA_REQUERIDA')
    }

    const nombreTrim = String(nombre).trim()
    return db.transaction(async (tx) => {
      const dup = await repo.obtenerCategoriaPorNombreTx(tx, empresaId, nombreTrim)
      if (dup) {
        throw createError(409, `La categoría "${nombreTrim}" ya existe en la empresa (R197)`, 'CAJA_CHICA_CAT_DUPLICADA')
      }
      return repo.crearCategoriaTx(tx, {
        empresa_id: empresaId,
        nombre: nombreTrim,
        descripcion: descripcion ? String(descripcion).trim() : null,
        requiere_sustento: Boolean(requiereSustento),
        orden: Number(orden) || 0,
        activo: true,
      })
    })
  }

  async actualizarCategoria({ branchId, categoriaId, nombre, descripcion, requiereSustento, orden, activo }, user) {
    if (!puedeAdministrarCaja(user)) {
      throw createError(403, 'Se requiere permiso caja_chica.administrar para gestionar categorías (R204)', 'FORBIDDEN')
    }
    const empresaId = user?.empresa_id || (branchId ? await repo.obtenerEmpresaIdPorBranch(db, branchId) : null)
    if (!empresaId && !user?.es_super_admin) {
      throw createError(400, 'No se pudo resolver la empresa activa', 'CAJA_CHICA_EMPRESA_REQUERIDA')
    }

    return db.transaction(async (tx) => {
      const actual = await repo.obtenerCategoriaPorId(tx, categoriaId, empresaId)
      if (!actual) throw createError(404, 'Categoría de caja chica no encontrada', 'CAJA_CHICA_CAT_NOT_FOUND')
      const targetEmpresaId = empresaId || actual.empresa_id

      const cambios = {}
      if (nombre !== undefined && String(nombre).trim()) {
        const nombreTrim = String(nombre).trim()
        const dup = await repo.obtenerCategoriaPorNombreTx(tx, targetEmpresaId, nombreTrim, categoriaId)
        if (dup) {
          throw createError(409, `Ya existe otra categoría llamada "${nombreTrim}" (R197)`, 'CAJA_CHICA_CAT_DUPLICADA')
        }
        cambios.nombre = nombreTrim
      }
      if (descripcion !== undefined) cambios.descripcion = descripcion ? String(descripcion).trim() : null
      if (typeof requiereSustento === 'boolean') cambios.requiere_sustento = requiereSustento
      if (orden !== undefined) cambios.orden = Number(orden) || 0
      if (typeof activo === 'boolean') cambios.activo = activo

      return repo.actualizarCategoriaTx(tx, categoriaId, targetEmpresaId, cambios)
    })
  }

  async inactivarCategoria({ branchId, categoriaId }, user) {
    return this.actualizarCategoria({ branchId, categoriaId, activo: false }, user)
  }
}

module.exports = new CajaChicaCajasService()
