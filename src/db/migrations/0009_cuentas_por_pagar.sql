-- ============================================================================
-- Migración 0009: Cuentas por Pagar Centralizadas y Auditoría (R64, R76 - R86)
-- Idempotente y segura sobre PostgreSQL 18
-- ============================================================================

-- 1. Cabecera centralizada cuentas_por_pagar
CREATE TABLE IF NOT EXISTS "cuentas_por_pagar" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "branch_id" uuid NOT NULL,
  "id_usuario" uuid NOT NULL,
  "id_proveedor" uuid NOT NULL,
  "origen" varchar(30) NOT NULL,
  "compra_id" uuid,
  "movimiento_almacen_id" uuid,
  "tipo_pago_id" varchar(5) NOT NULL,
  "id_moneda" varchar(3) DEFAULT 'PEN' NOT NULL,
  "tipo_cambio" bigint DEFAULT 1,
  "monto_total" bigint DEFAULT 0 NOT NULL,
  "monto_pagado" bigint DEFAULT 0 NOT NULL,
  "saldo_pendiente" bigint DEFAULT 0 NOT NULL,
  "cant_cuotas" integer DEFAULT 1 NOT NULL,
  "fecha_emision" date NOT NULL,
  "fecha_vencimiento" date,
  "estado" varchar(30) DEFAULT 'PENDIENTE' NOT NULL,
  "motivo_anulacion" text,
  "usuario_anulacion_id" uuid,
  "fecha_anulacion" timestamp,
  "observacion" text,
  "sincronizado" boolean DEFAULT false,
  "created_at" timestamp DEFAULT now(),
  "updated_at" timestamp DEFAULT now(),
  CONSTRAINT "chk_cxp_origen_exclusivo" CHECK (
    ("compra_id" IS NOT NULL AND "movimiento_almacen_id" IS NULL)
    OR ("compra_id" IS NULL AND "movimiento_almacen_id" IS NOT NULL)
  ),
  CONSTRAINT "chk_cxp_saldos_invariante" CHECK (
    "monto_total" >= 0 AND "monto_pagado" >= 0 AND "saldo_pendiente" >= 0
  )
);

CREATE INDEX IF NOT EXISTS "idx_cxp_branch_estado"
  ON "cuentas_por_pagar" ("branch_id", "estado");
CREATE INDEX IF NOT EXISTS "idx_cxp_proveedor_estado"
  ON "cuentas_por_pagar" ("id_proveedor", "estado");
CREATE UNIQUE INDEX IF NOT EXISTS "uq_cxp_compra_id"
  ON "cuentas_por_pagar" ("compra_id")
  WHERE "compra_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "uq_cxp_movimiento_almacen_id"
  ON "cuentas_por_pagar" ("movimiento_almacen_id")
  WHERE "movimiento_almacen_id" IS NOT NULL;

-- 2. Detalle de cuotas y amortizaciones cuentas_por_pagar_detalle
CREATE TABLE IF NOT EXISTS "cuentas_por_pagar_detalle" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "branch_id" uuid NOT NULL,
  "cuenta_por_pagar_id" uuid NOT NULL REFERENCES "cuentas_por_pagar"("id"),
  "cuota_padre_id" uuid REFERENCES "cuentas_por_pagar_detalle"("id"),
  "id_usuario" uuid NOT NULL,
  "numero_cuota" integer DEFAULT 1 NOT NULL,
  "subcuota" integer DEFAULT 0 NOT NULL,
  "metodo_pago_id" varchar(5),
  "origen_fondo" varchar(20) DEFAULT 'BANCO',
  "caja_movimiento_id" uuid,
  "banco_id" uuid,
  "monto" bigint DEFAULT 0 NOT NULL,
  "monto_pagado" bigint DEFAULT 0 NOT NULL,
  "fecha_programada" date,
  "fecha_pago" timestamp,
  "numero_operacion" varchar(100),
  "grupo_pago_id" uuid,
  "idempotency_key" varchar(128),
  "motivo_anulacion" text,
  "observacion" text,
  "estado" varchar(30) DEFAULT 'PENDIENTE' NOT NULL,
  "sincronizado" boolean DEFAULT false,
  "created_at" timestamp DEFAULT now(),
  "updated_at" timestamp DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_cxp_det_cuenta_cuota"
  ON "cuentas_por_pagar_detalle" ("cuenta_por_pagar_id", "numero_cuota", "subcuota");
CREATE INDEX IF NOT EXISTS "idx_cxp_det_vencimientos"
  ON "cuentas_por_pagar_detalle" ("branch_id", "estado", "fecha_programada");
CREATE UNIQUE INDEX IF NOT EXISTS "uq_cxp_det_branch_idempotency"
  ON "cuentas_por_pagar_detalle" ("branch_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;

-- 3. Auditoría inmutable de Cuentas por Pagar (R86)
CREATE TABLE IF NOT EXISTS "auditoria_cuentas_por_pagar" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "branch_id" uuid NOT NULL,
  "cuenta_por_pagar_id" uuid NOT NULL REFERENCES "cuentas_por_pagar"("id"),
  "detalle_id" uuid REFERENCES "cuentas_por_pagar_detalle"("id"),
  "usuario_id" uuid NOT NULL,
  "accion" varchar(40) NOT NULL,
  "saldo_anterior" bigint DEFAULT 0 NOT NULL,
  "monto_afectado" bigint DEFAULT 0 NOT NULL,
  "saldo_nuevo" bigint DEFAULT 0 NOT NULL,
  "estado_anterior" varchar(30),
  "estado_nuevo" varchar(30),
  "origen_fondo" varchar(20),
  "banco_id" uuid,
  "numero_operacion" varchar(100),
  "motivo" text,
  "metadata" jsonb,
  "ip_origen" varchar(45),
  "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_aud_cxp_cuenta"
  ON "auditoria_cuentas_por_pagar" ("cuenta_por_pagar_id", "created_at");
CREATE INDEX IF NOT EXISTS "idx_aud_cxp_branch_accion"
  ON "auditoria_cuentas_por_pagar" ("branch_id", "accion", "created_at");

-- 4. Permisos granulares oficiales bajo módulo existente CUEPAGAR (R81, R85)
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
