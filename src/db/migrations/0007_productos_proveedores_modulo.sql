-- Migración: Módulo independiente CATÁLOGO PROVEEDOR – PRODUCTO bajo GESCOMPRAS + RBAC + Unicidad en productos_proveedores

-- 1. Registrar módulo PRODUCTOS_PROVEEDORES bajo el menú padre GESCOMPRAS (GESTION COMPRAS)
INSERT INTO modulos (codigo, nombre, descripcion, padre_id, ruta, tipo, orden, icon, activo)
SELECT
  'PRODUCTOS_PROVEEDORES',
  'CATÁLOGO PROVEEDOR – PRODUCTO',
  'Consulta bidireccional y análisis comparativo de costos entre proveedores y productos afiliados',
  p.id,
  '/productos-proveedores',
  'MENU',
  10,
  'fa-solid fa-boxes-packing',
  true
FROM modulos p
WHERE p.codigo = 'GESCOMPRAS'
ON CONFLICT (codigo) DO NOTHING;

-- 2. Registrar permisos CRUD base vinculados al módulo PRODUCTOS_PROVEEDORES
INSERT INTO permisos (modulo_id, codigo, nombre, descripcion)
SELECT m.id, v.codigo, v.nombre, v.descripcion
FROM (
  VALUES
    ('productos_proveedores.ver', 'VER CATÁLOGO PROVEEDOR – PRODUCTO', 'Acceso al catálogo y análisis bidireccional proveedor-producto'),
    ('productos_proveedores.crear', 'CREAR VÍNCULO PROVEEDOR – PRODUCTO', 'Permite afiliar manualmente productos con proveedores y su SKU'),
    ('productos_proveedores.editar', 'EDITAR VÍNCULO PROVEEDOR – PRODUCTO', 'Permite modificar SKU, descripción o presentación en productos_proveedores'),
    ('productos_proveedores.eliminar', 'ELIMINAR VÍNCULO PROVEEDOR – PRODUCTO', 'Permite desvincular un producto de un proveedor en productos_proveedores')
) AS v(codigo, nombre, descripcion)
JOIN modulos m ON m.codigo = 'PRODUCTOS_PROVEEDORES'
ON CONFLICT (codigo) DO NOTHING;

-- 3. Habilitar automáticamente el nuevo módulo en empresa_modulos para empresas que ya tienen GESCOMPRAS o LISTCOMPRAS activo
INSERT INTO empresa_modulos (empresa_id, modulo_id, activo)
SELECT DISTINCT em.empresa_id, m_new.id, true
FROM empresa_modulos em
JOIN modulos m_ref ON m_ref.id = em.modulo_id AND m_ref.codigo IN ('GESCOMPRAS', 'LISTCOMPRAS')
JOIN modulos m_new ON m_new.codigo = 'PRODUCTOS_PROVEEDORES'
WHERE em.activo = true
  AND NOT EXISTS (
    SELECT 1
    FROM empresa_modulos em2
    WHERE em2.empresa_id = em.empresa_id
      AND em2.modulo_id = m_new.id
  );

-- 4. Índice único lógico en productos_proveedores por (IdProveedor, IdProducto, presentacion_id)
CREATE UNIQUE INDEX IF NOT EXISTS uq_productos_proveedores_rel
  ON productos_proveedores ("IdProveedor", "IdProducto", COALESCE(presentacion_id, '00000000-0000-0000-0000-000000000000'::uuid));
