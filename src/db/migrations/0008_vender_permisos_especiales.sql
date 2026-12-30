-- Migración 0008: Permisos especiales del módulo VENDER (R240)
-- Inserta de forma idempotente los 5 permisos especiales en el módulo VENDER (o VENTAS si aplica).

INSERT INTO permisos (modulo_id, codigo, nombre, descripcion)
SELECT
  m.id,
  v.codigo,
  v.nombre,
  v.descripcion
FROM (
  SELECT id
  FROM modulos
  WHERE UPPER(codigo) IN ('VENDER', 'VENTAS')
  ORDER BY CASE WHEN UPPER(codigo) = 'VENDER' THEN 0 ELSE 1 END
  LIMIT 1
) m
CROSS JOIN (
  VALUES
    (
      'vender.modificar_precio_venta',
      'Modificar Precio Venta',
      'Permite modificar la columna de precio unitario del producto en Vender y Pagar (R240)'
    ),
    (
      'vender.modificar_precio_final',
      'Modificar Precio Final',
      'Permite modificar la columna total de la venta del producto en Vender y Pagar (R240)'
    ),
    (
      'vender.ver_precio_costo',
      'Ver Precio Costo',
      'Permite visualizar el tag de precio de costo del producto en el carrito de Vender (R240)'
    ),
    (
      'vender.imprimir_preventa',
      'Imprimir Preventa',
      'Permite imprimir la pre-venta en formato A4 o Ticket antes de finalizar la venta (R240)'
    ),
    (
      'vender.vender_credito',
      'Puede Vender al Crédito',
      'Habilita el método de pago Crédito en el flujo de venta (R240)'
    )
) AS v(codigo, nombre, descripcion)
ON CONFLICT (codigo) DO NOTHING;
