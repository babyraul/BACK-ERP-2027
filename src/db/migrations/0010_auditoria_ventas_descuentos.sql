-- Migración 0010: Tabla de auditoría de descuentos en ventas (R242)
-- Registra trazabilidad completa de descuentos aplicados por ítem en ventas.

CREATE TABLE IF NOT EXISTS auditoria_ventas_descuentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid,
  branch_id uuid NOT NULL,
  venta_id uuid REFERENCES ventas(id) ON DELETE CASCADE,
  preventa_id uuid REFERENCES pre_ventas(id) ON DELETE SET NULL,
  detalle_venta_id uuid,
  producto_id uuid NOT NULL,
  presentacion_id uuid,
  usuario_id uuid NOT NULL,
  origen varchar(30) NOT NULL DEFAULT 'MANUAL',
  tipo_calculo varchar(20) NOT NULL DEFAULT 'MONTO',
  cantidad bigint NOT NULL DEFAULT 0,
  precio_unitario bigint NOT NULL DEFAULT 0,
  descuento_total bigint NOT NULL DEFAULT 0,
  porcentaje_efectivo numeric(6,2) NOT NULL DEFAULT 0,
  motivo text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_aud_ventas_desc_empresa_branch_fecha
  ON auditoria_ventas_descuentos (empresa_id, branch_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_aud_ventas_desc_venta_id
  ON auditoria_ventas_descuentos (venta_id);

CREATE INDEX IF NOT EXISTS idx_aud_ventas_desc_usuario_id
  ON auditoria_ventas_descuentos (usuario_id);
