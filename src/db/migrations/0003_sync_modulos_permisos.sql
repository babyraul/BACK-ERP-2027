-- ============================================================================
-- Migración 0003: Sincronización Idempotente de Módulos, Rutas y Permisos RBAC
-- Conciliación BD <-> BACK <-> FRONT (R10B, R36, R65, R81, R85, R94, R107, R173)
-- ============================================================================

-- 1. Contenedores principales (MODULO)
INSERT INTO modulos (codigo, nombre, descripcion, padre_id, ruta, tipo, orden, icon, activo)
VALUES
  ('ADMINISTRACION', 'ADMINISTRACION', NULL, NULL, NULL, 'MODULO', 0, NULL, true),
  ('GESCOMPRAS', 'Gestion Compras', NULL, NULL, NULL, 'MODULO', 0, NULL, true),
  ('CONFIGURACION', 'GESTION EMPRESA', NULL, NULL, NULL, 'MODULO', 1, NULL, true),
  ('GESVENTAS', 'Gestion Ventas', NULL, NULL, NULL, 'MODULO', 2, NULL, true)
ON CONFLICT (codigo) DO NOTHING;
--> statement-breakpoint

-- 2. Sub-módulos MENU (incluyendo CAJA-CHICA, CUEPAGAR, CUECOBRAR y COMUNICACIONES)
INSERT INTO modulos (codigo, nombre, descripcion, padre_id, ruta, tipo, orden, icon, activo)
SELECT v.codigo, v.nombre, v.descripcion, p.id, v.ruta, 'MENU', v.orden, v.icon, true
FROM (
  VALUES
    ('ADMINISTRACION', 'CAJA', 'CAJA', NULL, '/caja', 0, 'fa-solid fa-cash-register'),
    ('ADMINISTRACION', 'PRODUCTOS', 'PRODUCTOS', NULL, '/productos', 1, 'fa-solid fa-boxes-stacked'),
    ('ADMINISTRACION', 'PROVEEDORES', 'PROVEEDORES', NULL, '/proveedores', 2, 'fa-solid fa-warehouse'),
    ('ADMINISTRACION', 'CAJA-CHICA', 'CAJA CHICA', NULL, '/caja-chica', 3, NULL),
    ('ADMINISTRACION', 'STOCK', 'STOCK ACTUAL', NULL, '/stock', 4, 'fa-solid fa-dolly'),
    ('ADMINISTRACION', 'COMBOS', 'GESTION COMBOS', NULL, '/combos', 5, 'fa-solid fa-boxes-stacked'),
    ('ADMINISTRACION', 'CLIENTES', 'CLIENTES', NULL, '/clientes', 6, 'fa-solid fa-users'),

    ('GESCOMPRAS', 'CUEPAGAR', 'CUENTAS POR PAGAR', NULL, '/cuepagar', 0, 'fa-solid fa-money-bill-transfer'),
    ('GESCOMPRAS', 'LISTCOMPRAS', 'LISTA COMPRAS', NULL, '/compras', 0, 'fa-solid fa-table-list'),
    ('GESCOMPRAS', 'MOVALMACEN', 'MOVIMIENTOS DE ALMACÉN', NULL, '/movalmacen', 0, NULL),

    ('CONFIGURACION', 'MODULOS', 'Modulos', NULL, '/modulos', 2, NULL),
    ('CONFIGURACION', 'ROLES', 'Roles', NULL, '/roles', 2, NULL),
    ('CONFIGURACION', 'EMPRESAS', 'Empresas', NULL, '/empresas', 3, NULL),
    ('CONFIGURACION', 'CAJAS', 'CAJAS', NULL, '/cajas', 4, NULL),
    ('CONFIGURACION', 'SUCURSALES', 'Sucursales', NULL, '/sucursales', 4, NULL),
    ('CONFIGURACION', 'USUARIOS', 'Usuarios', NULL, '/usuarios', 5, NULL),
    ('CONFIGURACION', 'ALMACENES', 'Almacenes', NULL, '/almacenes', 7, NULL),
    ('CONFIGURACION', 'COMUNICACIONES', 'Comunicaciones WhatsApp', NULL, '/comunicaciones', 8, NULL),

    ('GESVENTAS', 'VENDER', 'VENDER', NULL, '/vender', 0, 'fa-solid fa-cart-shopping'),
    ('GESVENTAS', 'GESPREVENTAS', 'GESTION PREVENTAS', NULL, '/gespreventas', 1, 'fa-solid fa-boxes-packing'),
    ('GESVENTAS', 'LISTVENTAS', 'LISTA VENTAS', NULL, '/listventas', 2, 'fa-solid fa-table-list'),
    ('GESVENTAS', 'LISTVALES', 'LISTA DE VALES', NULL, '/vales', 3, 'fa-solid fa-table-list'),
    ('GESVENTAS', 'FACTURACION', 'FACTURACION ELECTRONICA', NULL, '/facturacion', 4, 'fa-solid fa-file-export'),
    ('GESVENTAS', 'GUIAS', 'GUIAS REMISION', NULL, NULL, 5, 'fa-solid fa-truck-fast'),
    ('GESVENTAS', 'PRECIOS', 'LISTA DE PRECIOS', NULL, '/consultar-precios', 6, 'fa-solid fa-boxes-stacked'),
    ('GESVENTAS', 'CUECOBRAR', 'CUENTAS POR COBRAR', NULL, '/cuecobrar', 7, 'fa-solid fa-hand-holding-dollar')
) AS v(padre_codigo, codigo, nombre, descripcion, ruta, orden, icon)
INNER JOIN modulos p ON p.codigo = v.padre_codigo
ON CONFLICT (codigo) DO NOTHING;
--> statement-breakpoint

-- 3. Corrección de rutas existentes desalineadas entre BD y React Router
UPDATE modulos SET ruta = '/movalmacen', updated_at = NOW() WHERE codigo = 'MOVALMACEN' AND COALESCE(ruta, '') <> '/movalmacen';
--> statement-breakpoint
UPDATE modulos SET ruta = '/cuepagar', updated_at = NOW() WHERE codigo = 'CUEPAGAR' AND ruta IS NULL;
--> statement-breakpoint
UPDATE modulos SET ruta = '/cuecobrar', updated_at = NOW() WHERE codigo = 'CUECOBRAR' AND ruta IS NULL;
--> statement-breakpoint
UPDATE modulos SET ruta = '/caja-chica', updated_at = NOW() WHERE codigo IN ('CAJA-CHICA', 'CAJA_CHICA') AND ruta IS NULL;
--> statement-breakpoint

-- 4. Permisos CRUD Base (4 acciones x menú)
INSERT INTO permisos (modulo_id, codigo, nombre, descripcion)
SELECT
  m.id,
  LOWER(REPLACE(m.codigo, '-', '_')) || '.' || a.accion,
  a.verbo || ' ' || LOWER(m.nombre),
  'Permiso base CRUD del módulo ' || m.codigo
FROM modulos m
CROSS JOIN (
  VALUES
    ('ver', 'Ver'),
    ('crear', 'Crear'),
    ('editar', 'Editar'),
    ('eliminar', 'Inactivar')
) AS a(accion, verbo)
WHERE m.tipo = 'MENU'
ON CONFLICT (codigo) DO NOTHING;
--> statement-breakpoint

-- 5. Catálogo Oficial de Permisos Especiales (R10B)
INSERT INTO permisos (modulo_id, codigo, nombre, descripcion)
SELECT m.id, p.codigo, p.nombre, p.descripcion
FROM (
  VALUES
    ('STOCK', 'stock.ver_kardex', 'Ver Kárdex de productos', 'Permite abrir y consultar el historial de movimientos (Kárdex físico) por producto y presentación en Stock'),
    ('STOCK', 'kardex.ver_valorizado', 'Ver Kárdex Valorizado', 'Permite visualizar costos unitarios, costos totales y saldos valorizados SUNAT 13.1'),
    ('STOCK', 'kardex.exportar_sunat', 'Exportar PLE 13.1 SUNAT', 'Permite descargar el Registro de Inventario Permanente Valorizado Formato 13.1'),
    ('STOCK', 'kardex.cerrar_periodo', 'Cerrar periodo Kárdex', 'Permite ejecutar cierre mensual contable de Kárdex Tributario con hash SHA-256'),
    ('STOCK', 'kardex.recalcular', 'Recalcular Kárdex Tributario', 'Permite reprocesar excepciones outbox y recalcular productos por documentos rezagados'),
    ('STOCK', 'kardex.configurar_metodo', 'Configurar método de valuación', 'Permite definir PEPS o PROMEDIO_PONDERADO al iniciar un ejercicio fiscal'),
    ('STOCK', 'kardex.conciliar', 'Conciliar Físico vs Tributario', 'Permite consultar el reporte de brechas entre stock_actual y kardex_tributario_saldo'),

    ('LISTCOMPRAS', 'listcompras.anular', 'Anular compras y emitir NC', 'Permite anular compras sin recepciones/pagos o registrar Notas de Crédito de compra (07)'),
    ('LISTCOMPRAS', 'listcompras.pagar', 'Registrar pago directo en compra', 'Permite liquidar compras al contado o definir condiciones financieras de pago'),
    ('LISTCOMPRAS', 'listcompras.sire_sync', 'Sincronizar y conciliar SIRE', 'Permite importar, conciliar y convertir registros de compras_sire SUNAT'),
    ('LISTCOMPRAS', 'listcompras.recepcionar', 'Recepcionar compras en almacén', 'Permite generar ingresos a almacén desde compras o vincular guías en flujo inverso'),

    ('CUEPAGAR', 'cuepagar.pagar', 'Registrar pagos y abonos CxP', 'Permite pagar cuotas, registrar abonos parciales y pagos masivos a proveedores'),
    ('CUEPAGAR', 'cuepagar.reprogramar', 'Reprogramar cuotas CxP', 'Permite ajustar fechas y montos de cuotas pendientes'),
    ('CUEPAGAR', 'cuepagar.extornar', 'Extornar pagos CxP', 'Permite anular/extornar pagos registrados con trazabilidad contable'),
    ('CUEPAGAR', 'cuepagar.pagar_desde_caja_turno', 'Pagar CxP desde Caja POS', 'Permite usar origen_fondo = CAJA_TURNO para pagar obligaciones a proveedores'),

    ('CAJA-CHICA', 'caja_chica.ver', 'Ver caja chica y reportes', 'Permite consultar sesiones, movimientos, reportes y auditoría de caja chica'),
    ('CAJA-CHICA', 'caja_chica.aperturar', 'Aperturar sesión de caja chica', 'Permite aperturar sesiones operativas de caja chica'),
    ('CAJA-CHICA', 'caja_chica.gastar', 'Registrar egresos/gastos', 'Permite registrar gastos menores con sustento en sesión abierta'),
    ('CAJA-CHICA', 'caja_chica.reembolsar', 'Registrar reposiciones/ingresos', 'Permite registrar reembolsos y devoluciones al fondo de caja chica'),
    ('CAJA-CHICA', 'caja_chica.cerrar', 'Cerrar y arquear sesión', 'Permite ejecutar el arqueo físico y cierre de sesión de caja chica'),
    ('CAJA-CHICA', 'caja_chica.anular', 'Anular movimientos de caja chica', 'Permite anular lógicamente movimientos dentro de una sesión abierta'),
    ('CAJA-CHICA', 'caja_chica.administrar', 'Administrar fondos fijos y responsables', 'Permite crear cajas chicas, ajustar fondo fijo y operar cajas de otros responsables'),

    ('CAJA', 'caja.ver_totales_cierre', 'Ver totales teóricos al cerrar caja', 'Sin este permiso el cajero realiza Cierre a Ciegas (R36)'),
    ('MOVALMACEN', 'movalmacen.procesar', 'Procesar y despachar movimientos', 'Permite procesar movimientos de almacén e impactar stock y CxP'),
    ('MOVALMACEN', 'movalmacen.aprobar', 'Recepcionar y revertir transferencias', 'Permite confirmar recepción o revertir transferencias en tránsito entre almacenes'),
    ('MOVALMACEN', 'movalmacen.filtrar_sucursal', 'Filtrar movimientos por sucursal', 'Permite consultar movimientos de almacenes de otras sucursales'),
    ('MOVALMACEN', 'movalmacen.modificar_precio_costo', 'Modificar precio de costo en ingreso', 'Permite editar el precio de costo al registrar movimientos de almacén'),
    ('MOVALMACEN', 'movalmacen.modificar_precio_venta', 'Modificar precio de venta en ingreso', 'Permite editar el precio de venta al registrar movimientos de almacén'),
    ('EMPRESAS', 'empresas.modulos', 'Asignar módulos y configuraciones a empresas', 'Permite habilitar módulos contratados y banderas operativas por empresa'),
    ('EMPRESAS', 'configuracion.editar', 'Editar configuraciones del sistema', 'Permite editar parámetros y configuraciones operativas de comunicación/sistema'),
    ('PRODUCTOS', 'productos.vender_bajo_costo', 'Autorizar precio de venta bajo costo', 'Permite guardar precios de venta menores al precio de costo cuando aplica restricción'),

    ('LISTVENTAS', 'listventas.anular', 'Anular comprobantes de venta', 'Permite anular ventas emitidas y restituir atómicamente el stock'),
    ('LISTVENTAS', 'listventas.ver_totales', 'Ver totales y exportar ventas', 'Permite ver tarjetas resumen de totales y exportar el reporte de ventas a Excel'),
    ('LISTVENTAS', 'listventas.ver_columna_total', 'Ver columna Total y detalle en ventas', 'Permite visualizar columna Total, abrir detalle del comprobante y reimprimir historial completo'),
    ('LISTVENTAS', 'listventas.ver_info_pagos', 'Ver medios y montos de pago en ventas', 'Permite visualizar los medios y montos de pago en el listado y exportación de ventas'),

    ('LISTVALES', 'vales.ver_totales', 'Ver totales y exportar vales', 'Permite ver tarjetas resumen de totales y exportar el reporte de vales a Excel'),
    ('LISTVALES', 'vales.ver_columna_total', 'Ver columna Total y detalle en vales', 'Permite visualizar columna Total y abrir detalle de vales de venta'),
    ('LISTVALES', 'vales.ver_info_pagos', 'Ver medios y montos de pago en vales', 'Permite visualizar medios y montos de pago en vales de venta'),
    ('LISTVALES', 'vales.cambiar_fechas', 'Cambiar rango de fechas en vales', 'Permite filtrar vales por rangos de fechas distintos al día actual'),

    ('CUECOBRAR', 'cuecobrar.cobrar', 'Registrar cobros y abonos CxC', 'Permite cobrar cuotas, registrar abonos parciales y cobros masivos de clientes'),
    ('CUECOBRAR', 'cuecobrar.reprogramar', 'Reprogramar cuotas CxC', 'Permite ajustar fechas y montos de cuotas pendientes de cobro'),
    ('CUECOBRAR', 'cuecobrar.extornar', 'Extornar cobros CxC', 'Permite anular/extornar cobros registrados con trazabilidad contable'),
    ('CUECOBRAR', 'cuecobrar.cobrar_en_caja_turno', 'Cobrar CxC en Caja POS', 'Permite usar destino_fondo = CAJA_TURNO para ingresar cobros de crédito en Caja POS'),

    ('COMUNICACIONES', 'comunicaciones.enviar', 'Enviar mensajes WhatsApp', 'Permite enviar y reintentar mensajes vía Evolution API'),
    ('COMUNICACIONES', 'comunicaciones.configurar', 'Configurar instancias Evolution API', 'Permite administrar instancias y plantillas de mensajería WhatsApp')
) AS p(mod_codigo, codigo, nombre, descripcion)
INNER JOIN modulos m ON m.codigo = p.mod_codigo OR (p.mod_codigo = 'CAJA-CHICA' AND m.codigo = 'CAJA_CHICA')
ON CONFLICT (codigo) DO NOTHING;
