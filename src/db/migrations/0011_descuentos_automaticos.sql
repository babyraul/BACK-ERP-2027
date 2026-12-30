-- Migración 0011: Descuentos automáticos por presentación y descuento por cliente (R243)

ALTER TABLE clientes
  ADD COLUMN IF NOT EXISTS descuento_porcentaje numeric(5,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS presentaciones_descuentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid,
  branch_id uuid,
  presentacion_id uuid NOT NULL REFERENCES presentaciones(id) ON DELETE CASCADE,
  tipo_calculo varchar(20) NOT NULL DEFAULT 'MONTO',
  valor numeric(12,4) NOT NULL DEFAULT 0,
  fecha_inicio timestamptz,
  fecha_fin timestamptz,
  motivo text,
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pres_desc_presentacion_activo
  ON presentaciones_descuentos (presentacion_id, activo);

CREATE INDEX IF NOT EXISTS idx_pres_desc_empresa_branch_activo
  ON presentaciones_descuentos (empresa_id, branch_id, activo);
