ALTER TABLE "caja_chica" ADD COLUMN IF NOT EXISTS "identificador_caja" varchar(30);
--> statement-breakpoint
UPDATE "caja_chica"
SET "identificador_caja" = 'CC-' || UPPER(SUBSTRING(REPLACE("id"::text, '-', ''), 1, 6))
WHERE "identificador_caja" IS NULL OR TRIM("identificador_caja") = '';
--> statement-breakpoint
ALTER TABLE "caja_chica" ALTER COLUMN "identificador_caja" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "caja_chica" ADD COLUMN IF NOT EXISTS "moneda_id" varchar(5) DEFAULT 'PEN' NOT NULL;
--> statement-breakpoint
ALTER TABLE "caja_chica" ADD COLUMN IF NOT EXISTS "monto_maximo_gasto" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "caja_chica" ADD COLUMN IF NOT EXISTS "monto_minimo_sustento" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "caja_chica" ADD COLUMN IF NOT EXISTS "porcentaje_alerta_reposicion" integer DEFAULT 20 NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_caja_chica_branch_identificador" ON "caja_chica" ("branch_id", UPPER(TRIM("identificador_caja")));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "caja_chica_categorias" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"nombre" varchar(100) NOT NULL,
	"descripcion" text,
	"requiere_sustento" boolean DEFAULT false NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_cc_cat_empresa_nombre" ON "caja_chica_categorias" ("empresa_id", LOWER(TRIM("nombre"))) WHERE ("activo" = true);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "caja_chica_vales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"caja_chica_id" uuid NOT NULL,
	"caja_chica_sesion_id" uuid NOT NULL,
	"correlativo" varchar(25) NOT NULL,
	"usuario_entrega_id" uuid NOT NULL,
	"beneficiario_usuario_id" uuid,
	"beneficiario_nombre" varchar(150) NOT NULL,
	"concepto" varchar(250) NOT NULL,
	"monto_entregado" bigint NOT NULL,
	"monto_rendido" bigint DEFAULT 0 NOT NULL,
	"monto_vuelto" bigint DEFAULT 0 NOT NULL,
	"monto_reembolso_adicional" bigint DEFAULT 0 NOT NULL,
	"fecha_entrega" timestamp with time zone DEFAULT now() NOT NULL,
	"fecha_limite" date NOT NULL,
	"fecha_rendicion" timestamp with time zone,
	"estado" varchar(20) DEFAULT 'ENTREGADO' NOT NULL,
	"observacion" text,
	"idempotency_key" varchar(128),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fk_cc_vales_caja" FOREIGN KEY ("caja_chica_id") REFERENCES "public"."caja_chica"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "fk_cc_vales_sesion" FOREIGN KEY ("caja_chica_sesion_id") REFERENCES "public"."caja_chica_sesiones"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_cc_vales_branch_idempotency" ON "caja_chica_vales" ("branch_id", "idempotency_key") WHERE ("idempotency_key" IS NOT NULL);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cc_vales_sesion_estado" ON "caja_chica_vales" ("caja_chica_sesion_id", "estado");
--> statement-breakpoint
ALTER TABLE "caja_chica_movimientos" ADD COLUMN IF NOT EXISTS "categoria_id" uuid;
--> statement-breakpoint
ALTER TABLE "caja_chica_movimientos" ADD COLUMN IF NOT EXISTS "area_destino" varchar(80);
--> statement-breakpoint
ALTER TABLE "caja_chica_movimientos" ADD COLUMN IF NOT EXISTS "fecha_comprobante" date;
--> statement-breakpoint
ALTER TABLE "caja_chica_movimientos" ADD COLUMN IF NOT EXISTS "proveedor_ruc" varchar(20);
--> statement-breakpoint
ALTER TABLE "caja_chica_movimientos" ADD COLUMN IF NOT EXISTS "origen_reposicion" varchar(20);
--> statement-breakpoint
ALTER TABLE "caja_chica_movimientos" ADD COLUMN IF NOT EXISTS "caja_movimiento_origen_id" uuid;
--> statement-breakpoint
ALTER TABLE "caja_chica_movimientos" ADD COLUMN IF NOT EXISTS "vale_id" uuid;
--> statement-breakpoint
ALTER TABLE "caja_chica_movimientos" ADD COLUMN IF NOT EXISTS "compra_id" uuid;
--> statement-breakpoint
ALTER TABLE "caja_chica_movimientos" ADD COLUMN IF NOT EXISTS "estado_revision" varchar(25) DEFAULT 'PENDIENTE_REVISION' NOT NULL;
--> statement-breakpoint
ALTER TABLE "caja_chica_movimientos" ADD COLUMN IF NOT EXISTS "nota_revision" text;
--> statement-breakpoint
ALTER TABLE "caja_chica_movimientos" ADD COLUMN IF NOT EXISTS "revisado_por" uuid;
--> statement-breakpoint
ALTER TABLE "caja_chica_movimientos" ADD COLUMN IF NOT EXISTS "revisado_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "caja_chica_movimientos" ADD COLUMN IF NOT EXISTS "resolucion_diferencia" varchar(30);
--> statement-breakpoint
UPDATE "caja_chica_movimientos" SET "estado" = 'APROBADO' WHERE "estado" = 'ACTIVO';
--> statement-breakpoint
UPDATE "caja_chica_movimientos" SET "tipo_movimiento" = 'EXTORNO' WHERE "tipo_movimiento" = 'INGRESO' AND "concepto" ILIKE 'EXTORNO%';
--> statement-breakpoint
UPDATE "caja_chica_movimientos" SET "tipo_movimiento" = 'DEVOLUCION' WHERE "tipo_movimiento" = 'INGRESO';
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "caja_chica_movimientos"
    ADD CONSTRAINT "chk_cc_mov_estado"
    CHECK ("estado" IN ('APROBADO', 'ANULADO', 'BORRADOR', 'PENDIENTE_APROBACION', 'OBSERVADO', 'RENDIDO'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "caja_chica_movimientos"
    ADD CONSTRAINT "chk_cc_mov_tipo"
    CHECK ("tipo_movimiento" IN ('EGRESO', 'REEMBOLSO', 'DEVOLUCION', 'EXTORNO', 'AJUSTE_FALTANTE', 'AJUSTE_SOBRANTE'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cc_mov_comprobante_lookup" ON "caja_chica_movimientos" ("branch_id", "proveedor_ruc", "tipo_comprobante_id", UPPER(TRIM("serie")), TRIM("correlativo")) WHERE ("estado" <> 'ANULADO');
--> statement-breakpoint
ALTER TABLE "caja_chica_totales" ADD COLUMN IF NOT EXISTS "monto_vales_pendientes" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "caja_chica_totales" ADD COLUMN IF NOT EXISTS "resolucion_diferencia" varchar(30);
--> statement-breakpoint
INSERT INTO "modulos" ("codigo", "nombre", "descripcion", "padre_id", "ruta", "tipo", "orden", "icon", "activo")
SELECT 'CAJAS_CHICAS', 'Cajas Chicas', 'Administración de fondos fijos, responsables y categorías de caja chica', p."id", '/cajas-chicas', 'MENU', 5, NULL, true
FROM "modulos" p
WHERE p."codigo" = 'CONFIGURACION'
ON CONFLICT ("codigo") DO NOTHING;
--> statement-breakpoint
INSERT INTO "permisos" ("modulo_id", "codigo", "nombre", "descripcion")
SELECT m."id", LOWER(REPLACE(m."codigo", '-', '_')) || '.' || a."accion", a."verbo" || ' ' || LOWER(m."nombre"), 'Permiso base CRUD del módulo ' || m."codigo"
FROM "modulos" m
CROSS JOIN (VALUES ('ver', 'Ver'), ('crear', 'Crear'), ('editar', 'Editar'), ('eliminar', 'Inactivar')) AS a("accion", "verbo")
WHERE m."codigo" = 'CAJAS_CHICAS'
ON CONFLICT ("codigo") DO NOTHING;
--> statement-breakpoint
INSERT INTO "permisos" ("modulo_id", "codigo", "nombre", "descripcion")
SELECT m."id", 'caja_chica.ver_totales_cierre', 'Ver totales teóricos al cerrar caja chica', 'Sin este permiso el responsable realiza Cierre a Ciegas en Caja Chica (R194)'
FROM "modulos" m
WHERE m."codigo" IN ('CAJA-CHICA', 'CAJA_CHICA')
LIMIT 1
ON CONFLICT ("codigo") DO NOTHING;
--> statement-breakpoint
INSERT INTO "configuraciones" ("codigo", "nombre", "modulo", "descripcion", "activo")
VALUES
  ('CAJA_CHICA_BLOQUEAR_BANCARIZACION', 'Bloquear egresos en efectivo >= S/ 2,000 en Caja Chica', 'CAJA_CHICA', 'Si está activo bloquea egresos en efectivo que superen el umbral de bancarización (R201)', true),
  ('CAJA_CHICA_PERMITIR_COBRO_CXC', 'Permitir ingresar cobranzas CxC hacia Caja Chica', 'CAJA_CHICA', 'Habilita destino_fondo = CAJA_CHICA en Cuentas por Cobrar (por defecto deshabilitado por R192)', true)
ON CONFLICT ("codigo") DO NOTHING;
--> statement-breakpoint
INSERT INTO "caja_chica_categorias" ("empresa_id", "nombre", "descripcion", "requiere_sustento", "orden", "activo")
SELECT e."id", c."nombre", c."descripcion", c."requiere_sustento", c."orden", true
FROM "empresas" e
CROSS JOIN (
  VALUES
    ('Movilidad', 'Pasajes, taxis y traslados locales', false, 1),
    ('Limpieza', 'Insumos y artículos de limpieza', false, 2),
    ('Útiles', 'Papelería y útiles de oficina', false, 3),
    ('Servicios', 'Servicios menores o reparaciones rápidas', true, 4),
    ('Mantenimiento', 'Mantenimiento preventivo o correctivo menor', true, 5),
    ('Flete/Envío', 'Envíos, encomiendas y delivery externo', false, 6),
    ('Compra menor', 'Compras menores operativas o urgentes', false, 7),
    ('Otros', 'Gastos menores varios', false, 8)
) AS c("nombre", "descripcion", "requiere_sustento", "orden")
ON CONFLICT DO NOTHING;
