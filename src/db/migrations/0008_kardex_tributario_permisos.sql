-- ============================================================================
-- Migración 0008: Permisos RBAC del Kárdex Tributario Valorizado (R107)
-- Idempotente sobre PostgreSQL 18
-- ============================================================================

INSERT INTO "permisos" ("modulo_id", "codigo", "nombre", "descripcion")
SELECT m.id, p.codigo, p.nombre, p.descripcion
FROM (
  SELECT id FROM "modulos"
  WHERE codigo IN ('STOCK', 'KARDEXPROD', 'MOVALMACEN')
  ORDER BY CASE codigo WHEN 'STOCK' THEN 1 WHEN 'KARDEXPROD' THEN 2 ELSE 3 END
  LIMIT 1
) m
CROSS JOIN (
  VALUES
    ('kardex.ver_valorizado', 'Ver Kárdex Valorizado', 'Permite visualizar costos unitarios, costos totales y saldos valorizados SUNAT 13.1'),
    ('kardex.exportar_sunat', 'Exportar PLE 13.1 SUNAT', 'Permite descargar el Registro de Inventario Permanente Valorizado Formato 13.1'),
    ('kardex.cerrar_periodo', 'Cerrar periodo Kárdex', 'Permite ejecutar cierre mensual contable de Kárdex Tributario con hash SHA-256'),
    ('kardex.recalcular', 'Recalcular Kárdex Tributario', 'Permite reprocesar excepciones outbox y recalcular productos por documentos rezagados'),
    ('kardex.configurar_metodo', 'Configurar método de valuación', 'Permite definir PEPS o PROMEDIO_PONDERADO al iniciar un ejercicio fiscal'),
    ('kardex.conciliar', 'Conciliar Físico vs Tributario', 'Permite consultar el reporte de brechas entre stock_actual y kardex_tributario_saldo')
) AS p(codigo, nombre, descripcion)
ON CONFLICT ("codigo") DO NOTHING;
