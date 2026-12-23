-- Unicidad de accesos por usuario, empresa y sucursal + integridad de predeterminado en accesos inactivos

-- 1. Limpiar posibles duplicados históricos conservando el registro activo o el más reciente
WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY usuario_id, empresa_id, branch_id
      ORDER BY activo DESC NULLS LAST, updated_at DESC NULLS LAST, created_at DESC NULLS LAST, id DESC
    ) AS rn
  FROM "usuario_accesos"
)
DELETE FROM "usuario_accesos" ua
USING ranked r
WHERE ua.id = r.id
  AND r.rn > 1;

-- 2. Normalizar cualquier acceso inactivo marcado como predeterminado
UPDATE "usuario_accesos"
SET "es_predeterminado" = false,
    "updated_at" = now()
WHERE "activo" = false
  AND "es_predeterminado" = true;

-- 3. Constraint único por (usuario_id, empresa_id, branch_id)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'uq_usuario_accesos_usuario_empresa_branch'
  ) THEN
    ALTER TABLE "usuario_accesos"
      ADD CONSTRAINT "uq_usuario_accesos_usuario_empresa_branch"
      UNIQUE ("usuario_id", "empresa_id", "branch_id");
  END IF;
END $$;

-- 4. Constraint CHECK: un acceso inactivo no puede ser predeterminado
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_usuario_accesos_inactivo_no_predeterminado'
  ) THEN
    ALTER TABLE "usuario_accesos"
      ADD CONSTRAINT "chk_usuario_accesos_inactivo_no_predeterminado"
      CHECK ("activo" = true OR "es_predeterminado" = false);
  END IF;
END $$;
