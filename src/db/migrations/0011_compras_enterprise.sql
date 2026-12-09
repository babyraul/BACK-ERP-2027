-- ============================================================================
-- Migración 0011: Compras Enterprise, SIRE, Detracciones y Auditoría (R40-R41, R65-R75, R86-R88)
-- Idempotente y segura sobre PostgreSQL 18
-- ============================================================================

-- 1. Enriquecer cabecera `compra` según especificación oficial
ALTER TABLE "compra"
  ALTER COLUMN "fecha_vencimiento" DROP NOT NULL,
  ALTER COLUMN "tipo_pago" TYPE varchar(5),
  ALTER COLUMN "tipo_pago" SET DEFAULT '12',
  ALTER COLUMN "id_moneda" SET DEFAULT 'PEN';

ALTER TABLE "compra"
  ADD COLUMN IF NOT EXISTS "monto_flete" bigint DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS "ajuste_redondeo" bigint DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS "aplica_detraccion" boolean DEFAULT false NOT NULL,
  ADD COLUMN IF NOT EXISTS "codigo_detraccion" varchar(10),
  ADD COLUMN IF NOT EXISTS "monto_detraccion" bigint DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS "compra_referencia_id" uuid REFERENCES "compra"("id"),
  ADD COLUMN IF NOT EXISTS "es_formal" boolean DEFAULT true NOT NULL,
  ADD COLUMN IF NOT EXISTS "tipo_origen" varchar(20) DEFAULT 'MANUAL' NOT NULL,
  ADD COLUMN IF NOT EXISTS "estado_recepcion" varchar(20) DEFAULT 'PENDIENTE' NOT NULL,
  ADD COLUMN IF NOT EXISTS "observacion" text,
  ADD COLUMN IF NOT EXISTS "idempotency_key" varchar(128);

-- R68: Unicidad de comprobante formal por proveedor (anti-duplicidad)
CREATE UNIQUE INDEX IF NOT EXISTS "uq_compra_formal_comprobante"
  ON "compra" ("branch_id", "id_proveedor", "tipo_comprobante_id", "serie", "correlativo")
  WHERE "es_formal" = true AND "estado" <> 'ANULADO';

-- R113: Idempotencia en creación de compras
CREATE UNIQUE INDEX IF NOT EXISTS "uq_compra_idempotency"
  ON "compra" ("branch_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "idx_compra_branch_estado_fecha"
  ON "compra" ("branch_id", "estado", "fecha_emision");

CREATE INDEX IF NOT EXISTS "idx_compra_proveedor_estado"
  ON "compra" ("id_proveedor", "estado");

CREATE INDEX IF NOT EXISTS "idx_compra_sire_id"
  ON "compra" ("sire_id")
  WHERE "sire_id" IS NOT NULL;

-- 2. Enriquecer `compra_detalle` (R67, R87)
ALTER TABLE "compra_detalle"
  ADD COLUMN IF NOT EXISTS "tipo_afectacion_igv_id" varchar(5) DEFAULT '10',
  ADD COLUMN IF NOT EXISTS "es_bonificacion" boolean DEFAULT false NOT NULL,
  ADD COLUMN IF NOT EXISTS "cantidad_recibida" bigint DEFAULT 0 NOT NULL;

CREATE INDEX IF NOT EXISTS "idx_compra_detalle_compra"
  ON "compra_detalle" ("id_compra");

-- 3. Índice de cruce rápido para `compras_sire` (R41, R69)
CREATE INDEX IF NOT EXISTS "idx_compras_sire_cruce"
  ON "compras_sire" ("branch_id", "proveedor_ruc", "tipo_comprobante", "serie", "correlativo");

CREATE INDEX IF NOT EXISTS "idx_compras_sire_periodo_estado"
  ON "compras_sire" ("branch_id", "periodo", "estado_reconciliacion");

-- 4. Auditoría inmutable de Compras (R86)
CREATE TABLE IF NOT EXISTS "auditoria_compras" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "branch_id" uuid NOT NULL,
  "compra_id" uuid NOT NULL REFERENCES "compra"("id"),
  "usuario_id" uuid NOT NULL,
  "accion" varchar(40) NOT NULL,
  "estado_anterior" varchar(30),
  "estado_nuevo" varchar(30),
  "estado_recepcion_anterior" varchar(20),
  "estado_recepcion_nuevo" varchar(20),
  "datos_anteriores" jsonb,
  "datos_nuevos" jsonb,
  "motivo" text,
  "ip_origen" varchar(45),
  "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_aud_compras_compra"
  ON "auditoria_compras" ("compra_id", "created_at");

CREATE INDEX IF NOT EXISTS "idx_aud_compras_branch_accion"
  ON "auditoria_compras" ("branch_id", "accion", "created_at");

-- 5. Permisos granulares oficiales bajo módulo existente LISTCOMPRAS (R65, R67, R69, R74)
INSERT INTO "permisos" ("modulo_id", "codigo", "nombre", "descripcion")
SELECT m.id, p.codigo, p.nombre, p.descripcion
FROM (SELECT id FROM "modulos" WHERE codigo = 'LISTCOMPRAS' LIMIT 1) m
CROSS JOIN (
  VALUES
    ('listcompras.anular', 'Anular compras y emitir NC', 'Permite anular compras sin recepciones/pagos o registrar Notas de Crédito de compra (07)'),
    ('listcompras.sire_sync', 'Sincronizar y conciliar SIRE', 'Permite importar, conciliar y convertir registros de compras_sire SUNAT'),
    ('listcompras.recepcionar', 'Recepcionar compras en almacén', 'Permite generar ingresos a almacén desde compras o vincular guías en flujo inverso')
) AS p(codigo, nombre, descripcion)
ON CONFLICT ("codigo") DO NOTHING;
