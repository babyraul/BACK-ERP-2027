-- Migración 0014: Separar usuario_dirigido_id (destinatario opcional) de usuario_solicitante_id (quien consumió el token)

ALTER TABLE tokens_autorizacion
  ADD COLUMN IF NOT EXISTS usuario_dirigido_id uuid REFERENCES usuarios(id) ON DELETE SET NULL;

UPDATE tokens_autorizacion
SET usuario_solicitante_id = NULL
WHERE usos_actuales = 0
  AND usuario_solicitante_id = usuario_autorizador_id;
