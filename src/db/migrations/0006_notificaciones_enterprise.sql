-- ============================================================================
-- Migración 0006: Motor de Notificaciones Enterprise (R142 - R148)
-- Idempotente y segura sobre PostgreSQL 18
-- ============================================================================

ALTER TABLE "notificaciones" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "empresa_id" uuid;
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "categoria" varchar(40) DEFAULT 'SISTEMA' NOT NULL;
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "severidad" varchar(20) DEFAULT 'INFO' NOT NULL;
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "entidad_tipo" varchar(40);
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "entidad_id" uuid;
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "clave_deduplicacion" varchar(150);
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "estado" varchar(20) DEFAULT 'ACTIVA' NOT NULL;
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "accion_url" varchar(255);
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "metadata" jsonb;
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "leido_at" timestamptz;
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "atendida_at" timestamptz;
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "expires_at" timestamptz;

UPDATE "notificaciones" n
SET "empresa_id" = s."empresa_id"
FROM "sucursales" s
WHERE n."branch_id" = s."id" AND n."empresa_id" IS NULL;

-- Deduplicación estricta a nivel de BD para notificaciones activas (R143)
CREATE UNIQUE INDEX IF NOT EXISTS "uq_notificaciones_dedup_activa"
  ON "notificaciones" ("branch_id", "usuario_id", "clave_deduplicacion")
  WHERE "estado" = 'ACTIVA' AND "clave_deduplicacion" IS NOT NULL;

-- Índice parcial O(1) para polling de campana (R147)
CREATE INDEX IF NOT EXISTS "idx_notificaciones_activas_usuario"
  ON "notificaciones" ("usuario_id", "branch_id", "created_at" DESC)
  WHERE "leido" = false AND "estado" = 'ACTIVA';

-- Índice parcial para auto-resolución inmediata (R144)
CREATE INDEX IF NOT EXISTS "idx_notificaciones_entidad_activa"
  ON "notificaciones" ("entidad_tipo", "entidad_id")
  WHERE "estado" = 'ACTIVA';
