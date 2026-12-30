-- Migración 0013: Módulo TOKENS_AUTORIZACION bajo CONFIGURACION + permisos CRUD RBAC

-- 1. Registrar módulo TOKENS_AUTORIZACION bajo CONFIGURACION
INSERT INTO modulos (codigo, nombre, descripcion, padre_id, ruta, tipo, orden, icon, activo)
SELECT
  'TOKENS_AUTORIZACION',
  'TOKENS DE AUTORIZACIÓN',
  'Gestión de códigos hexadecimales fijos y temporales de supervisor para autorizaciones',
  p.id,
  '/tokens-autorizacion',
  'MENU',
  12,
  'fa-solid fa-key',
  true
FROM modulos p
WHERE p.codigo = 'CONFIGURACION'
ON CONFLICT (codigo) DO NOTHING;

-- 2. Registrar permisos CRUD base vinculados al módulo TOKENS_AUTORIZACION
INSERT INTO permisos (modulo_id, codigo, nombre, descripcion)
SELECT m.id, v.codigo, v.nombre, v.descripcion
FROM (
  VALUES
    ('tokens_autorizacion.ver', 'VER TOKENS DE AUTORIZACIÓN', 'Acceso al listado de tokens de autorización de supervisor'),
    ('tokens_autorizacion.crear', 'CREAR TOKENS DE AUTORIZACIÓN', 'Permite generar nuevos tokens de autorización'),
    ('tokens_autorizacion.editar', 'EDITAR / REGENERAR TOKENS', 'Permite regenerar o reactivar tokens de autorización'),
    ('tokens_autorizacion.eliminar', 'SUSPENDER TOKENS DE AUTORIZACIÓN', 'Permite suspender tokens de autorización activos')
) AS v(codigo, nombre, descripcion)
JOIN modulos m ON m.codigo = 'TOKENS_AUTORIZACION'
ON CONFLICT (codigo) DO NOTHING;

-- 3. Habilitar el módulo en empresa_modulos para empresas con CONFIGURACION o ROLES activo
INSERT INTO empresa_modulos (empresa_id, modulo_id, activo)
SELECT DISTINCT em.empresa_id, m_new.id, true
FROM empresa_modulos em
JOIN modulos m_ref ON m_ref.id = em.modulo_id AND m_ref.codigo IN ('CONFIGURACION', 'ROLES')
JOIN modulos m_new ON m_new.codigo = 'TOKENS_AUTORIZACION'
WHERE em.activo = true
  AND NOT EXISTS (
    SELECT 1
    FROM empresa_modulos em2
    WHERE em2.empresa_id = em.empresa_id
      AND em2.modulo_id = m_new.id
  );

-- 4. Asignar los 4 permisos a roles que ya tienen roles.ver
INSERT INTO rol_permisos (rol_id, permiso_id)
SELECT DISTINCT rp.rol_id, p_new.id
FROM rol_permisos rp
JOIN permisos p_ref ON p_ref.id = rp.permiso_id AND p_ref.codigo = 'roles.ver'
JOIN permisos p_new ON p_new.codigo IN (
  'tokens_autorizacion.ver',
  'tokens_autorizacion.crear',
  'tokens_autorizacion.editar',
  'tokens_autorizacion.eliminar'
)
ON CONFLICT DO NOTHING;
