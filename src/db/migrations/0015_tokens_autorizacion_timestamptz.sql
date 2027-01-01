-- Migración 0015: Convertir timestamps de tokens_autorizacion a timestamptz (America/Lima / UTC-safe)

ALTER TABLE tokens_autorizacion
  ALTER COLUMN fecha_expiracion TYPE timestamptz USING fecha_expiracion AT TIME ZONE 'UTC',
  ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'America/Lima',
  ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'America/Lima',
  ALTER COLUMN used_at TYPE timestamptz USING used_at AT TIME ZONE 'America/Lima';

UPDATE tokens_autorizacion
SET estado = 'VENCIDO',
    activo = false,
    updated_at = NOW()
WHERE (activo = true OR estado = 'ACTIVO')
  AND fecha_expiracion IS NOT NULL
  AND fecha_expiracion <= NOW();
