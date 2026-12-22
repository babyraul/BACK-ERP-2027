-- Migración: Módulo independiente KÁRDEX TRIBUTARIO 13.1 bajo ADMINISTRACION y reasignación de permisos kardex.*

INSERT INTO modulos (codigo, nombre, descripcion, padre_id, ruta, tipo, orden, icon, activo)
SELECT
  'KARDEX-TRIBUTARIO',
  'KÁRDEX TRIBUTARIO 13.1',
  'Registro de Inventario Permanente Valorizado Formato 13.1 SUNAT (PEPS / Promedio Ponderado)',
  p.id,
  '/kardex-tributario',
  'MENU',
  7,
  'fa-solid fa-file-invoice',
  true
FROM modulos p
WHERE p.codigo = 'ADMINISTRACION'
ON CONFLICT (codigo) DO NOTHING;

-- Permisos CRUD base para el nuevo módulo
INSERT INTO permisos (modulo_id, codigo, nombre, descripcion)
SELECT m.id, v.codigo, v.nombre, v.descripcion
FROM (
  VALUES
    ('kardex_tributario.ver', 'VER KÁRDEX TRIBUTARIO 13.1', 'Acceso al módulo Kárdex Tributario 13.1'),
    ('kardex_tributario.crear', 'CREAR EN KÁRDEX TRIBUTARIO 13.1', 'Permite registrar operaciones en Kárdex Tributario 13.1'),
    ('kardex_tributario.editar', 'EDITAR EN KÁRDEX TRIBUTARIO 13.1', 'Permite editar configuraciones en Kárdex Tributario 13.1'),
    ('kardex_tributario.eliminar', 'ELIMINAR EN KÁRDEX TRIBUTARIO 13.1', 'Permite anular registros en Kárdex Tributario 13.1')
) AS v(codigo, nombre, descripcion)
JOIN modulos m ON m.codigo = 'KARDEX-TRIBUTARIO'
ON CONFLICT (codigo) DO NOTHING;

-- Permisos especiales kardex.* vinculados al módulo KARDEX-TRIBUTARIO
INSERT INTO permisos (modulo_id, codigo, nombre, descripcion)
SELECT m.id, v.codigo, v.nombre, v.descripcion
FROM (
  VALUES
    ('kardex.ver_valorizado', 'VER KÁRDEX VALORIZADO', 'Permite visualizar costos unitarios, costos totales y saldos valorizados SUNAT 13.1'),
    ('kardex.exportar_sunat', 'EXPORTAR PLE 13.1 SUNAT', 'Permite descargar el Registro de Inventario Permanente Valorizado Formato 13.1'),
    ('kardex.cerrar_periodo', 'CERRAR PERIODO KÁRDEX', 'Permite ejecutar cierre mensual contable de Kárdex Tributario con hash SHA-256'),
    ('kardex.recalcular', 'RECALCULAR KÁRDEX TRIBUTARIO', 'Permite reprocesar excepciones outbox y recalcular productos por documentos rezagados'),
    ('kardex.configurar_metodo', 'CONFIGURAR MÉTODO DE VALUACIÓN', 'Permite definir PEPS o PROMEDIO_PONDERADO al iniciar un ejercicio fiscal'),
    ('kardex.conciliar', 'CONCILIAR FÍSICO VS TRIBUTARIO', 'Permite consultar el reporte de brechas entre stock_actual y kardex_tributario_saldo')
) AS v(codigo, nombre, descripcion)
JOIN modulos m ON m.codigo = 'KARDEX-TRIBUTARIO'
ON CONFLICT (codigo) DO UPDATE
SET modulo_id = EXCLUDED.modulo_id,
    updated_at = NOW();
