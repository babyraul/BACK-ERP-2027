-- Migración 0012: Expansión de tokens_autorizacion (tokens fijos/temporales por usuario) y trazabilidad en auditoria_ventas_descuentos (R244)

ALTER TABLE tokens_autorizacion
  ADD COLUMN IF NOT EXISTS empresa_id uuid,
  ADD COLUMN IF NOT EXISTS es_fijo boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS max_usos integer,
  ADD COLUMN IF NOT EXISTS usos_actuales integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;

ALTER TABLE tokens_autorizacion
  ALTER COLUMN branch_id DROP NOT NULL;

ALTER TABLE tokens_autorizacion
  ALTER COLUMN usuario_solicitante_id DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tokens_auth_empresa_activo
  ON tokens_autorizacion (empresa_id, activo);

CREATE INDEX IF NOT EXISTS idx_tokens_auth_token_upper
  ON tokens_autorizacion (UPPER(token), activo);

ALTER TABLE auditoria_ventas_descuentos
  ADD COLUMN IF NOT EXISTS token_autorizacion_id uuid REFERENCES tokens_autorizacion(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS usuario_autorizador_id uuid;
