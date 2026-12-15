'use strict'

const cajasService = require('./cajaChicaCajas.service')
const sesionesService = require('./cajaChicaSesiones.service')
const movimientosService = require('./cajaChicaMovimientos.service')
const valesService = require('./cajaChicaVales.service')
const helpers = require('./cajaChica.helpers')

/**
 * Fachada unificada del módulo Caja Chica.
 * Delega cada sub-dominio a su servicio cohesivo manteniendo 100% de compatibilidad con controladores y tests.
 */
class CajaChicaService {
  // Cajas y categorías
  listarCajas(params) { return cajasService.listarCajas(params) }
  crearCajaChica(payload, user, ipOrigen) { return cajasService.crearCajaChica(payload, user, ipOrigen) }
  ajustarFondoFijo(payload, user, ipOrigen) { return cajasService.ajustarFondoFijo(payload, user, ipOrigen) }
  listarCategorias(params, user) { return cajasService.listarCategorias(params, user) }
  crearCategoria(payload, user) { return cajasService.crearCategoria(payload, user) }
  actualizarCategoria(payload, user) { return cajasService.actualizarCategoria(payload, user) }
  inactivarCategoria(params, user) { return cajasService.inactivarCategoria(params, user) }

  // Sesiones, arqueo, reportes y auditoría
  aperturarSesion(payload, user, ipOrigen) { return sesionesService.aperturarSesion(payload, user, ipOrigen) }
  cerrarSesion(payload, user, ipOrigen) { return sesionesService.cerrarSesion(payload, user, ipOrigen) }
  listarSesiones(filtros, user) { return sesionesService.listarSesiones(filtros, user) }
  obtenerDetalleSesion(params) { return sesionesService.obtenerDetalleSesion(params) }
  obtenerReporteResumen(filtros) { return sesionesService.obtenerReporteResumen(filtros) }
  obtenerReporteDetallado(filtros) { return sesionesService.obtenerReporteDetallado(filtros) }
  listarAuditoria(filtros, user) { return sesionesService.listarAuditoria(filtros, user) }
  obtenerHojaRendicion(params) { return sesionesService.obtenerHojaRendicion(params) }

  // Movimientos, revisión y puente Compras
  registrarEgreso(payload, user, ipOrigen) { return movimientosService.registrarEgreso(payload, user, ipOrigen) }
  registrarIngreso(payload, user, ipOrigen) { return movimientosService.registrarIngreso(payload, user, ipOrigen) }
  anularMovimiento(payload, user, ipOrigen) { return movimientosService.anularMovimiento(payload, user, ipOrigen) }
  listarMovimientos(filtros) { return movimientosService.listarMovimientos(filtros) }
  revisarMovimiento(payload, user, ipOrigen) { return movimientosService.revisarMovimiento(payload, user, ipOrigen) }
  enviarMovimientoACompras(payload, user, ipOrigen) { return movimientosService.enviarMovimientoACompras(payload, user, ipOrigen) }

  // Vales provisionales
  listarVales(filtros) { return valesService.listarVales(filtros) }
  entregarVale(payload, user, ipOrigen) { return valesService.entregarVale(payload, user, ipOrigen) }
  rendirVale(payload, user, ipOrigen) { return valesService.rendirVale(payload, user, ipOrigen) }
  anularVale(payload, user, ipOrigen) { return valesService.anularVale(payload, user, ipOrigen) }
}

const service = new CajaChicaService()

module.exports = service
module.exports.calcularResumenCierre = helpers.calcularResumenCierre
module.exports.normalizarArqueoDenominaciones = helpers.normalizarArqueoDenominaciones
module.exports.validarAutorizacionResponsable = helpers.validarAutorizacionResponsable
module.exports.validarDesgloseTributario = helpers.validarDesgloseTributario
module.exports.validarAnulacionMovimiento = helpers.validarAnulacionMovimiento
module.exports.puedeAdministrarCaja = helpers.puedeAdministrarCaja
module.exports.puedeRevisarMovimiento = helpers.puedeRevisarMovimiento
module.exports.puedeAutoAprobarRevision = helpers.puedeAutoAprobarRevision
module.exports.esMetodoEfectivo = helpers.esMetodoEfectivo
module.exports.puedeVerTotalesCierre = helpers.puedeVerTotalesCierre
module.exports.validarPoliticasEgreso = helpers.validarPoliticasEgreso
module.exports.calcularLiquidacionVale = helpers.calcularLiquidacionVale
module.exports.calcularConciliacionArqueoConVales = helpers.calcularConciliacionArqueoConVales
module.exports.normalizarMetodoPagoCajaChica = helpers.normalizarMetodoPagoCajaChica
module.exports.validarTransicionRevisionCajaChica = helpers.validarTransicionRevisionCajaChica
module.exports.calcularConciliacionMultiMetodoCajaChica = helpers.calcularConciliacionMultiMetodoCajaChica
