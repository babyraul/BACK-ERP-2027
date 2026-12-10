CREATE TABLE IF NOT EXISTS "auditoria_cuentas_por_cobrar" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"cuenta_por_cobrar_id" uuid NOT NULL,
	"detalle_id" uuid,
	"usuario_id" uuid NOT NULL,
	"accion" varchar(40) NOT NULL,
	"saldo_anterior" bigint DEFAULT 0 NOT NULL,
	"monto_afectado" bigint DEFAULT 0 NOT NULL,
	"saldo_nuevo" bigint DEFAULT 0 NOT NULL,
	"estado_anterior" varchar(30),
	"estado_nuevo" varchar(30),
	"destino_fondo" varchar(20),
	"banco_id" uuid,
	"numero_operacion" varchar(100),
	"motivo" text,
	"metadata" jsonb,
	"ip_origen" varchar(45),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cuentas_por_cobrar" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"venta_id" uuid NOT NULL,
	"tipo_pago_id" varchar(2) DEFAULT '2' NOT NULL,
	"moneda" varchar(3) DEFAULT 'PEN' NOT NULL,
	"tipo_cambio" bigint DEFAULT 1,
	"monto_total" bigint DEFAULT 0 NOT NULL,
	"monto_cobrado" bigint DEFAULT 0 NOT NULL,
	"saldo_pendiente" bigint DEFAULT 0 NOT NULL,
	"cant_dias_credito" integer DEFAULT 1 NOT NULL,
	"cant_cuotas" integer DEFAULT 1 NOT NULL,
	"fecha_emision" date NOT NULL,
	"fecha_vencimiento" date NOT NULL,
	"estado" varchar(30) DEFAULT 'PENDIENTE' NOT NULL,
	"motivo_anulacion" text,
	"usuario_anulacion_id" uuid,
	"fecha_anulacion" timestamp,
	"observacion" text,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cuentas_por_cobrar_detalle" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"cuenta_por_cobrar_id" uuid NOT NULL,
	"cuota_padre_id" uuid,
	"usuario_id" uuid NOT NULL,
	"numero_cuota" integer DEFAULT 1 NOT NULL,
	"subcuota" integer DEFAULT 0 NOT NULL,
	"metodo_pago_id" varchar(5),
	"destino_fondo" varchar(20) DEFAULT 'BANCO',
	"caja_movimiento_id" uuid,
	"banco_id" uuid,
	"monto" bigint DEFAULT 0 NOT NULL,
	"monto_cobrado" bigint DEFAULT 0 NOT NULL,
	"fecha_programada" date NOT NULL,
	"fecha_pago" timestamp,
	"numero_operacion" varchar(100),
	"grupo_pago_id" uuid,
	"idempotency_key" varchar(100),
	"motivo_anulacion" text,
	"observacion" text,
	"estado" varchar(30) DEFAULT 'PENDIENTE' NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "cuentas_por_cobrar"
  ADD CONSTRAINT "fk_cxc_cliente"
  FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "cuentas_por_cobrar"
  ADD CONSTRAINT "fk_cxc_venta"
  FOREIGN KEY ("venta_id") REFERENCES "public"."ventas"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "cuentas_por_cobrar"
  ADD CONSTRAINT "chk_cxc_saldos_invariante" CHECK (
    "monto_total" >= 0 AND "monto_cobrado" >= 0 AND "saldo_pendiente" >= 0
    AND "cant_dias_credito" >= 1 AND "cant_cuotas" >= 1
  );
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_cxc_venta_id"
  ON "cuentas_por_cobrar" ("venta_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cxc_branch_estado"
  ON "cuentas_por_cobrar" ("branch_id", "estado");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cxc_cliente_estado"
  ON "cuentas_por_cobrar" ("cliente_id", "estado");
--> statement-breakpoint
ALTER TABLE "cuentas_por_cobrar_detalle"
  ADD CONSTRAINT "fk_cxc_det_cuenta"
  FOREIGN KEY ("cuenta_por_cobrar_id") REFERENCES "public"."cuentas_por_cobrar"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "cuentas_por_cobrar_detalle"
  ADD CONSTRAINT "fk_cxc_det_cuota_padre"
  FOREIGN KEY ("cuota_padre_id") REFERENCES "public"."cuentas_por_cobrar_detalle"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "cuentas_por_cobrar_detalle"
  ADD CONSTRAINT "chk_cxc_det_montos" CHECK (
    "monto" >= 0 AND "monto_cobrado" >= 0
  );
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cxc_det_cuenta_cuota"
  ON "cuentas_por_cobrar_detalle" ("cuenta_por_cobrar_id", "numero_cuota", "subcuota");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cxc_det_vencimientos"
  ON "cuentas_por_cobrar_detalle" ("branch_id", "estado", "fecha_programada");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_cxc_det_idempotency"
  ON "cuentas_por_cobrar_detalle" ("branch_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "auditoria_cuentas_por_cobrar"
  ADD CONSTRAINT "fk_aud_cxc_cuenta"
  FOREIGN KEY ("cuenta_por_cobrar_id") REFERENCES "public"."cuentas_por_cobrar"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "auditoria_cuentas_por_cobrar"
  ADD CONSTRAINT "fk_aud_cxc_detalle"
  FOREIGN KEY ("detalle_id") REFERENCES "public"."cuentas_por_cobrar_detalle"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_cxc_cuenta"
  ON "auditoria_cuentas_por_cobrar" ("cuenta_por_cobrar_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_cxc_branch_accion"
  ON "auditoria_cuentas_por_cobrar" ("branch_id", "accion", "created_at");
