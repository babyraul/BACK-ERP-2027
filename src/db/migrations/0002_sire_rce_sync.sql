-- Migración SIRE RCE: Tabla de trabajos de sincronización y restricción única de comprobantes
-- Fecha: 2026-12-17

CREATE TABLE IF NOT EXISTS sire_sync_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL,
  periodo VARCHAR(6) NOT NULL,
  estado VARCHAR(30) NOT NULL DEFAULT 'EN_COLA',
  num_ticket VARCHAR(100),
  total_descargados INTEGER NOT NULL DEFAULT 0,
  ingresados INTEGER NOT NULL DEFAULT 0,
  actualizados INTEGER NOT NULL DEFAULT 0,
  error_mensaje TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sire_sync_jobs_branch_periodo
  ON sire_sync_jobs (branch_id, periodo);

CREATE INDEX IF NOT EXISTS idx_sire_sync_jobs_created_at
  ON sire_sync_jobs (created_at DESC);

-- Restricción única crítica para UPSERT idempotente de comprobantes SIRE
CREATE UNIQUE INDEX IF NOT EXISTS uq_compras_sire_comprobante
  ON compras_sire (branch_id, proveedor_ruc, tipo_comprobante, serie, correlativo);
