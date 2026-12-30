-- Migración 0009: Permiso especial para aplicar/modificar descuentos en Pagar (R240)
-- Inserta de forma idempotente el permiso vender.aplicar_descuento en el módulo VENDER (o VENTAS si aplica).

INSERT INTO permisos (modulo_id, codigo, nombre, descripcion)
SELECT
  m.id,
  'vender.aplicar_descuento',
  'Aplicar Descuento',
  'Permite aplicar o modificar descuentos por ítem en la vista de Pagar (R240)'
FROM (
  SELECT id
  FROM modulos
  WHERE UPPER(codigo) IN ('VENDER', 'VENTAS')
  ORDER BY CASE WHEN UPPER(codigo) = 'VENDER' THEN 0 ELSE 1 END
  LIMIT 1
) m
ON CONFLICT (codigo) DO NOTHING;
