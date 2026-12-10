-- ============================================================================
-- Migración 0012: Catálogo Consolidado de Permisos Especiales (R10B, R36, R65, R81, R85, R94, R107)
-- Idempotente sobre PostgreSQL 18
-- ============================================================================

-- 1. STOCK: Permiso especial para consulta de Kárdex físico + Kárdex Tributario 13.1
INSERT INTO "permisos" ("modulo_id", "codigo", "nombre", "descripcion")
SELECT m.id, p.codigo, p.nombre, p.descripcion
FROM (SELECT id FROM "modulos" WHERE codigo = 'STOCK' LIMIT 1) m
CROSS JOIN (
  VALUES
    ('stock.ver_kardex', 'Ver Kárdex de productos', 'Permite abrir y consultar el historial de movimientos (Kárdex físico) por producto y presentación en Stock'),
    ('kardex.ver_valorizado', 'Ver Kárdex Valorizado', 'Permite visualizar costos unitarios, costos totales y saldos valorizados SUNAT 13.1'),
    ('kardex.exportar_sunat', 'Exportar PLE 13.1 SUNAT', 'Permite descargar el Registro de Inventario Permanente Valorizado Formato 13.1'),
    ('kardex.cerrar_periodo', 'Cerrar periodo Kárdex', 'Permite ejecutar cierre mensual contable de Kárdex Tributario con hash SHA-256'),
    ('kardex.recalcular', 'Recalcular Kárdex Tributario', 'Permite reprocesar excepciones outbox y recalcular productos por documentos rezagados'),
    ('kardex.configurar_metodo', 'Configurar método de valuación', 'Permite definir PEPS o PROMEDIO_PONDERADO al iniciar un ejercicio fiscal'),
    ('kardex.conciliar', 'Conciliar Físico vs Tributario', 'Permite consultar el reporte de brechas entre stock_actual y kardex_tributario_saldo')
) AS p(codigo, nombre, descripcion)
ON CONFLICT ("codigo") DO NOTHING;

-- 2. LISTCOMPRAS: Permisos especiales de Compras y SIRE (R65, R67, R69, R74)
INSERT INTO "permisos" ("modulo_id", "codigo", "nombre", "descripcion")
SELECT m.id, p.codigo, p.nombre, p.descripcion
FROM (SELECT id FROM "modulos" WHERE codigo = 'LISTCOMPRAS' LIMIT 1) m
CROSS JOIN (
  VALUES
    ('listcompras.anular', 'Anular compras y emitir NC', 'Permite anular compras sin recepciones/pagos o registrar Notas de Crédito de compra (07)'),
    ('listcompras.pagar', 'Registrar pago directo en compra', 'Permite liquidar compras al contado o definir condiciones financieras de pago'),
    ('listcompras.sire_sync', 'Sincronizar y conciliar SIRE', 'Permite importar, conciliar y convertir registros de compras_sire SUNAT'),
    ('listcompras.recepcionar', 'Recepcionar compras en almacén', 'Permite generar ingresos a almacén desde compras o vincular guías en flujo inverso')
) AS p(codigo, nombre, descripcion)
ON CONFLICT ("codigo") DO NOTHING;

-- 3. CUEPAGAR: Permisos especiales de Cuentas por Pagar (R81, R85)
INSERT INTO "permisos" ("modulo_id", "codigo", "nombre", "descripcion")
SELECT m.id, p.codigo, p.nombre, p.descripcion
FROM (SELECT id FROM "modulos" WHERE codigo = 'CUEPAGAR' LIMIT 1) m
CROSS JOIN (
  VALUES
    ('cuepagar.pagar', 'Registrar pagos y abonos CxP', 'Permite pagar cuotas, registrar abonos parciales y pagos masivos a proveedores'),
    ('cuepagar.reprogramar', 'Reprogramar cuotas CxP', 'Permite ajustar fechas y montos de cuotas pendientes'),
    ('cuepagar.extornar', 'Extornar pagos CxP', 'Permite anular/extornar pagos registrados con trazabilidad contable'),
    ('cuepagar.pagar_desde_caja_turno', 'Pagar CxP desde Caja POS', 'Permite usar origen_fondo = CAJA_TURNO para pagar obligaciones a proveedores')
) AS p(codigo, nombre, descripcion)
ON CONFLICT ("codigo") DO NOTHING;

-- 4. CAJA_CHICA / CAJA-CHICA: Permisos granulares y especiales de Caja Chica (R89-R94)
INSERT INTO "permisos" ("modulo_id", "codigo", "nombre", "descripcion")
SELECT m.id, p.codigo, p.nombre, p.descripcion
FROM (SELECT id FROM "modulos" WHERE codigo IN ('CAJA_CHICA', 'CAJA-CHICA') LIMIT 1) m
CROSS JOIN (
  VALUES
    ('caja_chica.ver', 'Ver caja chica y reportes', 'Permite consultar sesiones, movimientos, reportes y auditoría de caja chica'),
    ('caja_chica.aperturar', 'Aperturar sesión de caja chica', 'Permite aperturar sesiones operativas de caja chica'),
    ('caja_chica.gastar', 'Registrar egresos/gastos', 'Permite registrar gastos menores con sustento en sesión abierta'),
    ('caja_chica.reembolsar', 'Registrar reposiciones/ingresos', 'Permite registrar reembolsos y devoluciones al fondo de caja chica'),
    ('caja_chica.cerrar', 'Cerrar y arquear sesión', 'Permite ejecutar el arqueo físico y cierre de sesión de caja chica'),
    ('caja_chica.anular', 'Anular movimientos de caja chica', 'Permite anular lógicamente movimientos dentro de una sesión abierta'),
    ('caja_chica.administrar', 'Administrar fondos fijos y responsables', 'Permite crear cajas chicas, ajustar fondo fijo y operar cajas de otros responsables')
) AS p(codigo, nombre, descripcion)
ON CONFLICT ("codigo") DO NOTHING;

-- 5. OTROS PERMISOS ESPECIALES DE DOMINIO (CAJA, MOVALMACEN, EMPRESAS, PRODUCTOS, LISTVENTAS)
INSERT INTO "permisos" ("modulo_id", "codigo", "nombre", "descripcion")
SELECT m.id, p.codigo, p.nombre, p.descripcion
FROM "modulos" m
INNER JOIN (
  VALUES
    ('CAJA', 'caja.ver_totales_cierre', 'Ver totales teóricos al cerrar caja', 'Sin este permiso el cajero realiza Cierre a Ciegas (R36)'),
    ('MOVALMACEN', 'movalmacen.procesar', 'Procesar y despachar movimientos', 'Permite procesar movimientos de almacén e impactar stock y CxP'),
    ('MOVALMACEN', 'movalmacen.aprobar', 'Recepcionar y revertir transferencias', 'Permite confirmar recepción o revertir transferencias en tránsito entre almacenes'),
    ('EMPRESAS', 'empresas.modulos', 'Asignar módulos y configuraciones a empresas', 'Permite habilitar módulos contratados y banderas operativas por empresa'),
    ('PRODUCTOS', 'productos.vender_bajo_costo', 'Autorizar precio de venta bajo costo', 'Permite guardar precios de venta menores al precio de costo cuando aplica restricción'),
    ('LISTVENTAS', 'listventas.anular', 'Anular comprobantes de venta', 'Permite anular ventas emitidas y restituir atómicamente el stock')
) AS p(mod_codigo, codigo, nombre, descripcion) ON m.codigo = p.mod_codigo
ON CONFLICT ("codigo") DO NOTHING;

-- 6. Continuidad operativa: otorgar inicialmente stock.ver_kardex a los roles que ya tenían stock.ver
INSERT INTO "rol_permisos" ("rol_id", "permiso_id")
SELECT DISTINCT rp.rol_id, p_kardex.id
FROM "rol_permisos" rp
INNER JOIN "permisos" p_ver ON p_ver.id = rp.permiso_id AND p_ver.codigo = 'stock.ver'
CROSS JOIN (SELECT id FROM "permisos" WHERE codigo = 'stock.ver_kardex' LIMIT 1) p_kardex
WHERE NOT EXISTS (
  SELECT 1 FROM "rol_permisos" rp2
  WHERE rp2.rol_id = rp.rol_id AND rp2.permiso_id = p_kardex.id
);
