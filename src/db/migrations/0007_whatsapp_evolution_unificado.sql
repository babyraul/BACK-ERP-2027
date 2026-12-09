-- ============================================================================
-- Migración 0007: Comunicaciones WhatsApp Evolution API v1/v2 Unificadas
--                 sobre notificaciones + conf_envio_whatsapp (R149 - R156)
-- Cero tablas nuevas · Idempotente sobre PostgreSQL 18
-- ============================================================================

-- 1. Ampliación de notificaciones para cola y bitácora forense WhatsApp (R149-R155)
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "canal" varchar(20) DEFAULT 'IN_APP' NOT NULL;
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "destinatario_whatsapp" varchar(30);
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "estado_envio" varchar(20);
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "numero_intento" integer DEFAULT 0 NOT NULL;
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "proveedor_referencia" varchar(150);
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "contenido_snapshot" text;
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "error_codigo" varchar(50);
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "error_resumen" text;
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "programado_para" timestamptz;
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "fecha_envio" timestamptz;
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "fecha_entrega" timestamptz;
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "fecha_lectura" timestamptz;
ALTER TABLE "notificaciones" ADD COLUMN IF NOT EXISTS "updated_at" timestamptz DEFAULT now() NOT NULL;

CREATE INDEX IF NOT EXISTS "idx_notificaciones_wa_cola"
  ON "notificaciones" ("estado_envio", "programado_para", "created_at")
  WHERE "canal" IN ('WHATSAPP', 'AMBOS') AND "estado_envio" = 'PENDIENTE';

CREATE INDEX IF NOT EXISTS "idx_notificaciones_wa_ref"
  ON "notificaciones" ("proveedor_referencia")
  WHERE "proveedor_referencia" IS NOT NULL;

-- 2. Ampliación de conf_envio_whatsapp para multi-tenant híbrido y plantillas (R149, R151, R154, R156)
ALTER TABLE "conf_envio_whatsapp" ADD COLUMN IF NOT EXISTS "empresa_id" uuid;
ALTER TABLE "conf_envio_whatsapp" ALTER COLUMN "branch_id" DROP NOT NULL;
ALTER TABLE "conf_envio_whatsapp" ADD COLUMN IF NOT EXISTS "plantillas_jsonb" jsonb;
ALTER TABLE "conf_envio_whatsapp" ADD COLUMN IF NOT EXISTS "rate_limit_por_minuto" integer DEFAULT 15 NOT NULL;
ALTER TABLE "conf_envio_whatsapp" ADD COLUMN IF NOT EXISTS "ventana_anti_spam_horas" integer DEFAULT 48 NOT NULL;

UPDATE "conf_envio_whatsapp" c
SET "empresa_id" = s."empresa_id"
FROM "sucursales" s
WHERE c."branch_id" = s."id" AND c."empresa_id" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_conf_wa_tenant_activo"
  ON "conf_envio_whatsapp" ("empresa_id", "branch_id", "activo");
