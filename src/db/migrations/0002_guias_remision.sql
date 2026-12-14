ALTER TABLE "guias_remision" ALTER COLUMN "caja_turno_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "guias_remision" ADD COLUMN IF NOT EXISTS "idempotency_key" varchar(128);
--> statement-breakpoint
ALTER TABLE "guias_remision" ADD COLUMN IF NOT EXISTS "motivo_anulacion" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_guias_remision_numero" ON "guias_remision" USING btree ("branch_id","tipo_comprobante_id","serie","correlativo");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_guias_remision_branch_idempotency" ON "guias_remision" USING btree ("branch_id","idempotency_key") WHERE ("idempotency_key" IS NOT NULL);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_guias_remision_branch_fecha" ON "guias_remision" USING btree ("branch_id","fecha_emision");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_detalle_guias_guia" ON "detalle_guias_remision" USING btree ("guia_remision_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auditoria_guias_remision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"guia_remision_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"accion" varchar(40) NOT NULL,
	"estado_anterior" varchar(20),
	"estado_nuevo" varchar(20),
	"estado_sunat_anterior" varchar(30),
	"estado_sunat_nuevo" varchar(30),
	"motivo" text,
	"metadata" jsonb,
	"ip_origen" varchar(45),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fk_aud_guia_remision" FOREIGN KEY ("guia_remision_id") REFERENCES "public"."guias_remision"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_guias_branch_guia" ON "auditoria_guias_remision" USING btree ("branch_id","guia_remision_id","created_at");
--> statement-breakpoint
UPDATE "modulos" SET "ruta" = '/guias' WHERE "codigo" = 'GUIAS' AND ("ruta" IS NULL OR TRIM("ruta") = '');
