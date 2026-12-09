-- ============================================================================
-- Migración 0010: Caja Chica Enterprise — Auditoría, Unicidad e Idempotencia (R89 - R96)
-- Idempotente y segura sobre PostgreSQL 18
-- ============================================================================

-- 1. Auditoría inmutable de Caja Chica (R96)
CREATE TABLE IF NOT EXISTS "auditoria_caja_chica" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "branch_id" uuid NOT NULL,
  "caja_chica_id" uuid NOT NULL REFERENCES "caja_chica"("id"),
  "caja_chica_sesion_id" uuid REFERENCES "caja_chica_sesiones"("id"),
  "movimiento_id" uuid REFERENCES "caja_chica_movimientos"("id"),
  "usuario_id" uuid NOT NULL,
  "accion" varchar(40) NOT NULL,
  "saldo_anterior" bigint DEFAULT 0 NOT NULL,
  "monto_afectado" bigint DEFAULT 0 NOT NULL,
  "saldo_nuevo" bigint DEFAULT 0 NOT NULL,
  "estado_anterior" varchar(30),
  "estado_nuevo" varchar(30),
  "motivo" text,
  "metadata" jsonb,
  "ip_origen" varchar(45),
  "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_aud_caja_chica_caja"
  ON "auditoria_caja_chica" ("caja_chica_id", "created_at");

CREATE INDEX IF NOT EXISTS "idx_aud_caja_chica_sesion"
  ON "auditoria_caja_chica" ("caja_chica_sesion_id", "created_at");

CREATE INDEX IF NOT EXISTS "idx_aud_caja_chica_branch_accion"
  ON "auditoria_caja_chica" ("branch_id", "accion", "created_at");

-- 2. Restricción de sesión única ABIERTA por caja chica (R89)
CREATE UNIQUE INDEX IF NOT EXISTS "uq_caja_chica_sesion_abierta"
  ON "caja_chica_sesiones" ("caja_chica_id")
  WHERE "estado" = 'ABIERTA';

-- 3. Idempotencia en movimientos de caja chica (R30 / R113)
ALTER TABLE "caja_chica_movimientos"
  ADD COLUMN IF NOT EXISTS "idempotency_key" varchar(128);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_caja_chica_mov_idempotency"
  ON "caja_chica_movimientos" ("branch_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "idx_caja_chica_mov_sesion_estado"
  ON "caja_chica_movimientos" ("caja_chica_sesion_id", "estado", "created_at");

-- 4. Registro oficial del menú CAJA_CHICA bajo ADMINISTRACION
INSERT INTO "modulos" ("codigo", "nombre", "descripcion", "padre_id", "ruta", "tipo", "orden", "icon", "activo")
SELECT
  'CAJA_CHICA',
  'CAJA CHICA',
  'Gestión de fondo fijo, sesiones, egresos, reposiciones, arqueos y rendición de caja chica (R89-R96)',
  p.id,
  '/caja-chica',
  'MENU',
  15,
  'wallet',
  true
FROM (SELECT id FROM "modulos" WHERE codigo = 'ADMINISTRACION' LIMIT 1) p
ON CONFLICT ("codigo") DO NOTHING;

-- 5. Permisos granulares oficiales de Caja Chica (R94)
INSERT INTO "permisos" ("modulo_id", "codigo", "nombre", "descripcion")
SELECT m.id, p.codigo, p.nombre, p.descripcion
FROM (SELECT id FROM "modulos" WHERE codigo = 'CAJA_CHICA' LIMIT 1) m
CROSS JOIN (
  VALUES
    ('caja_chica.ver', 'Ver cajas chicas y reportes', 'Permite consultar cajas chicas, sesiones, movimientos, arqueos, auditoría y reportes'),
    ('caja_chica.aperturar', 'Aperturar sesión de caja chica', 'Permite aperturar sesión de caja chica heredando saldo vigente'),
    ('caja_chica.gastar', 'Registrar egresos de caja chica', 'Permite registrar gastos y egresos operativos con sustento en sesión abierta'),
    ('caja_chica.reembolsar', 'Registrar reposiciones y devoluciones', 'Permite registrar reembolsos, reposiciones de fondo fijo y devoluciones de vuelto'),
    ('caja_chica.cerrar', 'Cerrar y arquear sesión de caja chica', 'Permite registrar arqueo físico y cerrar la sesión con rendición de gastos'),
    ('caja_chica.anular', 'Anular movimientos de caja chica', 'Permite anular lógicamente movimientos directos mientras la sesión permanezca abierta'),
    ('caja_chica.administrar', 'Administrar fondos fijos de caja chica', 'Permite crear cajas chicas, ajustar topes de fondo fijo, operar cualquier caja y autorizar reposiciones sobre tope')
) AS p(codigo, nombre, descripcion)
ON CONFLICT ("codigo") DO NOTHING;
