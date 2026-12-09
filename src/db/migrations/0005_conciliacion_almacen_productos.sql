-- ============================================================================
-- Migración 0005: Conciliación de Productos, Presentaciones, Lotes/Series,
--                 Stock, Almacén, Restricciones de Unicidad y Kárdex Tributario
-- Reglas cubiertas: R97-R141 (ERPEstructuraDB.txt)
-- Idempotente y segura sobre PostgreSQL 18
-- ============================================================================

-- 1. Factor de precisión para costo unitario (4 decimales: x10,000)
SELECT setval(
  pg_get_serial_sequence('"tipo_factores"', 'id'),
  COALESCE((SELECT MAX("id") FROM "tipo_factores"), 1),
  true
);
INSERT INTO "tipo_factores" ("codigo", "valor", "descripcion")
VALUES ('COSTO_UNITARIO', 10000, 'Factor de precisión de 4 decimales para costo unitario base en Kárdex Valorizado')
ON CONFLICT ("codigo") DO NOTHING;

-- 2. Ampliación de productos (R136, R137, R138, R141)
ALTER TABLE "productos" ADD COLUMN IF NOT EXISTS "maneja_lotes" boolean DEFAULT false NOT NULL;
ALTER TABLE "productos" ADD COLUMN IF NOT EXISTS "maneja_series" boolean DEFAULT false NOT NULL;
ALTER TABLE "productos" ADD COLUMN IF NOT EXISTS "dias_alerta_vencimiento" integer DEFAULT 30 NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_productos_empresa_codigo"
  ON "productos" ("empresa_id", UPPER(TRIM("codigo")))
  WHERE "activo" = true AND "codigo" IS NOT NULL AND TRIM("codigo") <> '';

CREATE UNIQUE INDEX IF NOT EXISTS "uq_productos_empresa_cod_barra"
  ON "productos" ("empresa_id", UPPER(TRIM("codigo_barra")))
  WHERE "activo" = true AND "codigo_barra" IS NOT NULL AND TRIM("codigo_barra") <> '';

-- 3. Ampliación y normalización canónica de presentaciones (R115, R116, R117, R122, R127)
ALTER TABLE "presentaciones" ADD COLUMN IF NOT EXISTS "fecha_inicio_descuento" timestamptz;
ALTER TABLE "presentaciones" ADD COLUMN IF NOT EXISTS "fecha_fin_descuento" timestamptz;
ALTER TABLE "presentaciones" ADD COLUMN IF NOT EXISTS "margen_minimo_porcentaje" numeric(6,2) DEFAULT 0;

-- Normalizar presentaciones base legacy llamadas 'PRINCIPAL' -> 'UNIDAD' si no genera colisión
UPDATE "presentaciones" p
SET "nombre" = 'UNIDAD', "updated_at" = NOW()
WHERE UPPER(TRIM(p."nombre")) = 'PRINCIPAL'
  AND COALESCE(p."multiplica_por", 1) = 1
  AND NOT EXISTS (
    SELECT 1 FROM "presentaciones" p2
    WHERE p2."producto_uuid" = p."producto_uuid"
      AND p2."id" <> p."id"
      AND p2."activo" = true
      AND UPPER(TRIM(p2."nombre")) = 'UNIDAD'
  );

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_presentaciones_multiplica_por') THEN
    ALTER TABLE "presentaciones"
      ADD CONSTRAINT "chk_presentaciones_multiplica_por" CHECK ("multiplica_por" >= 1) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_presentaciones_precios_no_neg') THEN
    ALTER TABLE "presentaciones"
      ADD CONSTRAINT "chk_presentaciones_precios_no_neg"
      CHECK ("precio_costo" >= 0 AND "precio_venta" >= 0 AND "precio_mayor" >= 0 AND "precio_especial" >= 0 AND "precio_otros" >= 0) NOT VALID;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_presentaciones_prod_nombre_activo"
  ON "presentaciones" ("producto_uuid", UPPER(TRIM("nombre")))
  WHERE "activo" = true;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_presentaciones_prod_um_mult_activo"
  ON "presentaciones" ("producto_uuid", COALESCE("unidad_medida_id", 'NIU'), "multiplica_por")
  WHERE "activo" = true;

-- 4. Ampliación de lotes para control unificado de Lotes (FEFO) y Series/IMEI (R121, R136, R137, R138)
ALTER TABLE "lotes" ADD COLUMN IF NOT EXISTS "empresa_id" uuid;
ALTER TABLE "lotes" ADD COLUMN IF NOT EXISTS "es_serie" boolean DEFAULT false NOT NULL;
ALTER TABLE "lotes" ADD COLUMN IF NOT EXISTS "documento_salida_id" uuid;

UPDATE "lotes" l
SET "empresa_id" = s."empresa_id"
FROM "sucursales" s
WHERE l."branch_id" = s."id" AND l."empresa_id" IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_lotes_cantidades') THEN
    ALTER TABLE "lotes"
      ADD CONSTRAINT "chk_lotes_cantidades"
      CHECK ("cantidad_disponible" >= 0 AND "cantidad_disponible" <= "cantidad_inicial") NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_lotes_fechas') THEN
    ALTER TABLE "lotes"
      ADD CONSTRAINT "chk_lotes_fechas"
      CHECK ("fecha_vencimiento" IS NULL OR "fecha_fabricacion" IS NULL OR "fecha_vencimiento" >= "fecha_fabricacion") NOT VALID;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_lotes_almacen_producto_codigo"
  ON "lotes" ("branch_id", "almacen_id", "producto_id", UPPER(TRIM("codigo_lote")));

CREATE UNIQUE INDEX IF NOT EXISTS "uq_lotes_serie_empresa"
  ON "lotes" ("empresa_id", "producto_id", UPPER(TRIM("codigo_lote")))
  WHERE "es_serie" = true;

CREATE INDEX IF NOT EXISTS "idx_lotes_fefo"
  ON "lotes" ("branch_id", "almacen_id", "producto_id", "fecha_vencimiento");

-- 5. Stock Operativo e Idempotencia directa (R113, R120)
ALTER TABLE "stock" ADD COLUMN IF NOT EXISTS "idempotency_key" varchar(128);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_stock_branch_idempotency"
  ON "stock" ("branch_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_stock_actual_unico"
  ON "stock_actual" ("branch_id", "almacen_id", "producto_id", "presentacion_id", "lotes_id")
  NULLS NOT DISTINCT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_stock_actual_no_negativo') THEN
    ALTER TABLE "stock_actual"
      ADD CONSTRAINT "chk_stock_actual_no_negativo" CHECK ("saldo_actual" >= 0) NOT VALID;
  END IF;
END $$;

-- 6. Movimiento de Almacén, Detalles e Idempotencia (R113, R124, R136, R139)
ALTER TABLE "movimiento_almacen" ADD COLUMN IF NOT EXISTS "idempotency_key" varchar(128);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_mov_almacen_branch_idempotency"
  ON "movimiento_almacen" ("branch_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_mov_almacen_origen_distinto_destino') THEN
    ALTER TABLE "movimiento_almacen"
      ADD CONSTRAINT "chk_mov_almacen_origen_distinto_destino"
      CHECK ("id_almacen_origen" IS NULL OR "id_almacen_origen" <> "id_almacen_destino") NOT VALID;
  END IF;
END $$;

-- Permitir múltiples lotes distintos del mismo producto en un mismo movimiento (R136)
DROP INDEX IF EXISTS "uq_mov_almacen_det_pres_transaccion";
CREATE UNIQUE INDEX IF NOT EXISTS "uq_mov_almacen_det_pres_transaccion"
  ON "movimiento_almacen_detalle" ("movimiento_almacen_id", "presentacion_id", "id_tipo_transaccion", COALESCE("codigo_lote", ''))
  WHERE "activo" = true;

-- 7. Ampliación de auditoria_movimiento_stock (R114)
ALTER TABLE "auditoria_movimiento_stock" ALTER COLUMN "movimiento_almacen_id" DROP NOT NULL;
ALTER TABLE "auditoria_movimiento_stock" ALTER COLUMN "movimiento_detalle_id" DROP NOT NULL;
ALTER TABLE "auditoria_movimiento_stock" ADD COLUMN IF NOT EXISTS "tipo_evento" varchar(30) DEFAULT 'MOVIMIENTO_ALMACEN' NOT NULL;
ALTER TABLE "auditoria_movimiento_stock" ADD COLUMN IF NOT EXISTS "usuario_id" uuid;
ALTER TABLE "auditoria_movimiento_stock" ADD COLUMN IF NOT EXISTS "token_autorizacion_id" uuid;
ALTER TABLE "auditoria_movimiento_stock" ADD COLUMN IF NOT EXISTS "precio_anterior" bigint;
ALTER TABLE "auditoria_movimiento_stock" ADD COLUMN IF NOT EXISTS "precio_nuevo" bigint;
ALTER TABLE "auditoria_movimiento_stock" ADD COLUMN IF NOT EXISTS "motivo" text;
ALTER TABLE "auditoria_movimiento_stock" ADD COLUMN IF NOT EXISTS "ip_origen" varchar(45);

CREATE INDEX IF NOT EXISTS "idx_aud_mov_stock_prod_fecha"
  ON "auditoria_movimiento_stock" ("almacen_id", "producto_id", "created_at");
CREATE INDEX IF NOT EXISTS "idx_aud_mov_stock_tipo"
  ON "auditoria_movimiento_stock" ("tipo_evento", "created_at");
CREATE INDEX IF NOT EXISTS "idx_aud_mov_stock_usuario"
  ON "auditoria_movimiento_stock" ("usuario_id", "created_at");

-- 8. Restricciones en Ventas, Almacenes, Categorías y Combos (R113, R122, R123, R124, R128)
ALTER TABLE "ventas" ADD COLUMN IF NOT EXISTS "idempotency_key" varchar(128);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_ventas_branch_idempotency"
  ON "ventas" ("branch_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_almacenes_principal_activo"
  ON "almacenes" ("branch_id")
  WHERE "es_principal" = true AND "activo" = true;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_categorias_empresa_nombre"
  ON "categorias" ("empresa_id", LOWER(TRIM("nombre")))
  WHERE "activo" = true;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_combo_detalles_activo"
  ON "combo_detalles" ("presentacion_combo_id", "presentacion_componente_id")
  WHERE "activo" = true;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_combo_detalles_no_auto') THEN
    ALTER TABLE "combo_detalles"
      ADD CONSTRAINT "chk_combo_detalles_no_auto"
      CHECK ("presentacion_combo_id" <> "presentacion_componente_id" AND "cantidad" > 0) NOT VALID;
  END IF;
END $$;

-- 9. Tablas de Kárdex Tributario Valorizado (Sección 4B — R97 a R112)
CREATE TABLE IF NOT EXISTS "kardex_tributario_outbox" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "empresa_id" uuid NOT NULL,
  "branch_id" uuid NOT NULL,
  "almacen_id" uuid NOT NULL,
  "producto_id" uuid NOT NULL,
  "stock_operativo_id" uuid,
  "documento_id" uuid NOT NULL,
  "tipo_origen" varchar(30) NOT NULL,
  "fecha_documento" timestamp NOT NULL,
  "payload_jsonb" jsonb NOT NULL,
  "estado" varchar(25) DEFAULT 'PENDIENTE' NOT NULL,
  "intentos" integer DEFAULT 0 NOT NULL,
  "ultimo_error" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "processed_at" timestamptz
);

CREATE INDEX IF NOT EXISTS "idx_kardex_outbox_cola"
  ON "kardex_tributario_outbox" ("estado", "fecha_documento", "id");
CREATE INDEX IF NOT EXISTS "idx_kardex_outbox_producto"
  ON "kardex_tributario_outbox" ("branch_id", "almacen_id", "producto_id", "estado");
CREATE UNIQUE INDEX IF NOT EXISTS "uq_kardex_outbox_stock_op"
  ON "kardex_tributario_outbox" ("stock_operativo_id")
  WHERE "stock_operativo_id" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "kardex_tributario_saldo" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "empresa_id" uuid NOT NULL,
  "branch_id" uuid NOT NULL,
  "almacen_id" uuid NOT NULL,
  "producto_id" uuid NOT NULL,
  "saldo_fisico_tributario" bigint DEFAULT 0 NOT NULL,
  "costo_promedio_actual" bigint DEFAULT 0 NOT NULL,
  "costo_total_actual" bigint DEFAULT 0 NOT NULL,
  "ultima_fecha_documento" timestamp,
  "ultima_secuencia_kardex" bigint DEFAULT 0 NOT NULL,
  "requiere_recalculo" boolean DEFAULT false NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_kardex_trib_saldo_clave"
  ON "kardex_tributario_saldo" ("branch_id", "almacen_id", "producto_id");
CREATE INDEX IF NOT EXISTS "idx_kardex_trib_saldo_recalculo"
  ON "kardex_tributario_saldo" ("requiere_recalculo")
  WHERE "requiere_recalculo" = true;

CREATE TABLE IF NOT EXISTS "kardex_tributario" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "secuencia_kardex" bigserial NOT NULL,
  "empresa_id" uuid NOT NULL,
  "branch_id" uuid NOT NULL,
  "almacen_id" uuid NOT NULL,
  "producto_id" uuid NOT NULL,
  "presentacion_id" uuid,
  "multiplica_por" integer DEFAULT 1 NOT NULL,
  "lotes_id" uuid,
  "stock_operativo_id" uuid,
  "outbox_id" bigint NOT NULL,
  "kardex_origen_id" uuid,
  "documento_id" uuid,
  "fecha_documento" timestamp NOT NULL,
  "tipo_comprobante_id" varchar(2) NOT NULL,
  "serie_documento" varchar(10),
  "numero_documento" varchar(20),
  "codigo_operacion_sunat" varchar(2) NOT NULL,
  "tipo_mov" integer NOT NULL,
  "metodo_valuacion" varchar(20) DEFAULT 'PROMEDIO_PONDERADO' NOT NULL,
  "cantidad_presentacion" bigint DEFAULT 0 NOT NULL,
  "cantidad_base" bigint DEFAULT 0 NOT NULL,
  "costo_unitario_base" bigint DEFAULT 0 NOT NULL,
  "costo_total" bigint DEFAULT 0 NOT NULL,
  "saldo_fisico_tributario" bigint DEFAULT 0 NOT NULL,
  "saldo_costo_unitario" bigint DEFAULT 0 NOT NULL,
  "saldo_costo_total" bigint DEFAULT 0 NOT NULL,
  "moneda_funcional" varchar(3) DEFAULT 'PEN' NOT NULL,
  "concepto" varchar(255),
  "usuario_id" uuid,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY ("id", "fecha_documento")
);

CREATE INDEX IF NOT EXISTS "idx_kardex_trib_13_1"
  ON "kardex_tributario" ("branch_id", "almacen_id", "producto_id", "fecha_documento", "secuencia_kardex");
CREATE UNIQUE INDEX IF NOT EXISTS "uq_kardex_trib_outbox"
  ON "kardex_tributario" ("outbox_id", "fecha_documento");
CREATE INDEX IF NOT EXISTS "idx_kardex_trib_documento"
  ON "kardex_tributario" ("documento_id");

CREATE TABLE IF NOT EXISTS "kardex_capas_fifo" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "empresa_id" uuid NOT NULL,
  "branch_id" uuid NOT NULL,
  "almacen_id" uuid NOT NULL,
  "producto_id" uuid NOT NULL,
  "lote_id" uuid,
  "kardex_entrada_id" uuid NOT NULL,
  "fecha_ingreso" timestamp DEFAULT now() NOT NULL,
  "secuencia_kardex" bigint NOT NULL,
  "cantidad_inicial_base" bigint DEFAULT 0 NOT NULL,
  "cantidad_disponible_base" bigint DEFAULT 0 NOT NULL,
  "costo_unitario_base" bigint DEFAULT 0 NOT NULL,
  "costo_total_inicial" bigint DEFAULT 0 NOT NULL,
  "costo_total_disponible" bigint DEFAULT 0 NOT NULL,
  "estado" varchar(20) DEFAULT 'ACTIVA' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_kardex_capas_fifo_activas"
  ON "kardex_capas_fifo" ("branch_id", "almacen_id", "producto_id", "fecha_ingreso", "secuencia_kardex")
  WHERE "estado" = 'ACTIVA';
CREATE INDEX IF NOT EXISTS "idx_kardex_capas_fifo_entrada"
  ON "kardex_capas_fifo" ("kardex_entrada_id");

CREATE TABLE IF NOT EXISTS "kardex_consumo_capas" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "kardex_salida_id" uuid NOT NULL,
  "capa_id" uuid NOT NULL,
  "cantidad_consumida_base" bigint DEFAULT 0 NOT NULL,
  "costo_unitario_base" bigint DEFAULT 0 NOT NULL,
  "costo_total" bigint DEFAULT 0 NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_kardex_consumo_salida"
  ON "kardex_consumo_capas" ("kardex_salida_id");
CREATE INDEX IF NOT EXISTS "idx_kardex_consumo_capa"
  ON "kardex_consumo_capas" ("capa_id");

CREATE TABLE IF NOT EXISTS "kardex_periodos" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "empresa_id" uuid NOT NULL,
  "branch_id" uuid NOT NULL,
  "ejercicio_anio" integer NOT NULL,
  "periodo_mes" integer NOT NULL,
  "periodo_sunat" varchar(8) NOT NULL,
  "metodo_valuacion" varchar(20) DEFAULT 'PROMEDIO_PONDERADO' NOT NULL,
  "estado" varchar(20) DEFAULT 'ABIERTO' NOT NULL,
  "usuario_cierre_id" uuid,
  "fecha_cierre" timestamptz,
  "hash_integridad" varchar(128),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_kardex_periodo_branch"
  ON "kardex_periodos" ("empresa_id", "branch_id", "ejercicio_anio", "periodo_mes");
CREATE INDEX IF NOT EXISTS "idx_kardex_periodo_ejercicio"
  ON "kardex_periodos" ("empresa_id", "ejercicio_anio");

-- 10. Permisos adicionales RBAC (R115, R118, R139)
INSERT INTO "permisos" ("modulo_id", "codigo", "nombre", "descripcion")
SELECT m.id, p.codigo, p.nombre, p.descripcion
FROM "modulos" m
CROSS JOIN (
  VALUES
    ('movalmacen.aprobar', 'Aprobar/Recepcionar transferencias', 'Permite recepcionar o revertir transferencias en tránsito')
) AS p(codigo, nombre, descripcion)
WHERE m.codigo = 'MOVALMACEN'
  AND NOT EXISTS (SELECT 1 FROM "permisos" ex WHERE ex.codigo = p.codigo);
