-- Fase 1: Módulo Movimiento de Almacén (Migración + Seeds Idempotentes)

-- 1. Ampliación de sucursales
ALTER TABLE "sucursales" ADD COLUMN IF NOT EXISTS "abastecimiento" boolean DEFAULT false;

-- 2. Ampliación de movimiento_almacen
ALTER TABLE "movimiento_almacen" ADD COLUMN IF NOT EXISTS "id_orden_compra" uuid;
ALTER TABLE "movimiento_almacen" ADD COLUMN IF NOT EXISTS "id_compra_externa" uuid;
ALTER TABLE "movimiento_almacen" ADD COLUMN IF NOT EXISTS "numero" varchar(30);
ALTER TABLE "movimiento_almacen" ADD COLUMN IF NOT EXISTS "tipo_comprobante_id" varchar(2);
ALTER TABLE "movimiento_almacen" ADD COLUMN IF NOT EXISTS "serie" varchar(10);
ALTER TABLE "movimiento_almacen" ADD COLUMN IF NOT EXISTS "correlativo" varchar(20);
ALTER TABLE "movimiento_almacen" ADD COLUMN IF NOT EXISTS "nro_documento_sunat" varchar(35);
ALTER TABLE "movimiento_almacen" ADD COLUMN IF NOT EXISTS "id_tipo_pago" varchar(5);
ALTER TABLE "movimiento_almacen" ADD COLUMN IF NOT EXISTS "total_gravadas" bigint DEFAULT 0 NOT NULL;
ALTER TABLE "movimiento_almacen" ADD COLUMN IF NOT EXISTS "total_igv" bigint DEFAULT 0 NOT NULL;
ALTER TABLE "movimiento_almacen" ADD COLUMN IF NOT EXISTS "total_inafectos" bigint DEFAULT 0 NOT NULL;
ALTER TABLE "movimiento_almacen" ADD COLUMN IF NOT EXISTS "total_exoneradas" bigint DEFAULT 0 NOT NULL;
ALTER TABLE "movimiento_almacen" ADD COLUMN IF NOT EXISTS "total" bigint DEFAULT 0 NOT NULL;
ALTER TABLE "movimiento_almacen" ALTER COLUMN "estado" SET DEFAULT 'Sin procesar';

CREATE UNIQUE INDEX IF NOT EXISTS "uq_mov_almacen_comprobante_activo"
  ON "movimiento_almacen" ("id_almacen_destino", "nro_documento_sunat", "id_proveedor")
  WHERE "estado" <> 'Anulado'
    AND "tipo_comprobante_id" NOT IN ('52', '53')
    AND "nro_documento_sunat" IS NOT NULL
    AND "nro_documento_sunat" <> ''
    AND "nro_documento_sunat" <> '-';

-- 3. Ampliación de movimiento_almacen_detalle
ALTER TABLE "movimiento_almacen_detalle" ADD COLUMN IF NOT EXISTS "id_tipo_transaccion" varchar(10) DEFAULT '1' NOT NULL;
ALTER TABLE "movimiento_almacen_detalle" ADD COLUMN IF NOT EXISTS "precio_costo" bigint DEFAULT 0 NOT NULL;
ALTER TABLE "movimiento_almacen_detalle" ADD COLUMN IF NOT EXISTS "precio_venta" bigint DEFAULT 0 NOT NULL;
ALTER TABLE "movimiento_almacen_detalle" ADD COLUMN IF NOT EXISTS "porcentaje_flete" bigint DEFAULT 0 NOT NULL;
ALTER TABLE "movimiento_almacen_detalle" ADD COLUMN IF NOT EXISTS "monto_flete" bigint DEFAULT 0 NOT NULL;
ALTER TABLE "movimiento_almacen_detalle" ADD COLUMN IF NOT EXISTS "tipo_afectacion_igv_id" varchar(5) DEFAULT '10';
ALTER TABLE "movimiento_almacen_detalle" ADD COLUMN IF NOT EXISTS "codigo_lote" varchar(100);
ALTER TABLE "movimiento_almacen_detalle" ADD COLUMN IF NOT EXISTS "fecha_vencimiento" date;
ALTER TABLE "movimiento_almacen_detalle" ADD COLUMN IF NOT EXISTS "activo" boolean DEFAULT true NOT NULL;

DROP INDEX IF EXISTS "uq_mov_almacen_det_pres_transaccion";
CREATE UNIQUE INDEX IF NOT EXISTS "uq_mov_almacen_det_pres_transaccion"
  ON "movimiento_almacen_detalle" ("movimiento_almacen_id", "presentacion_id", "id_tipo_transaccion")
  WHERE "activo" = true;

-- 4. Ampliación de lotes
ALTER TABLE "lotes" ADD COLUMN IF NOT EXISTS "almacen_id" uuid;
ALTER TABLE "lotes" ADD COLUMN IF NOT EXISTS "movimiento_almacen_id" uuid;
ALTER TABLE "lotes" ADD COLUMN IF NOT EXISTS "movimiento_almacen_detalle_id" uuid;
ALTER TABLE "lotes" ADD COLUMN IF NOT EXISTS "cantidad_inicial" bigint DEFAULT 0 NOT NULL;
ALTER TABLE "lotes" ADD COLUMN IF NOT EXISTS "cantidad_disponible" bigint DEFAULT 0 NOT NULL;

-- 5. Nuevas tablas propias del módulo
CREATE TABLE IF NOT EXISTS "tipo_transaccion_almacen" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "codigo" varchar(10) NOT NULL UNIQUE,
  "nombre" varchar(100) NOT NULL,
  "tipo_movimiento" integer NOT NULL,
  "tipos_comprobante_permitidos" varchar(100) NOT NULL,
  "afecta_total" boolean DEFAULT true NOT NULL,
  "activo" boolean DEFAULT true NOT NULL,
  "created_at" timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "movimiento_almacen_pagos" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "branch_id" uuid NOT NULL,
  "movimiento_almacen_id" uuid NOT NULL,
  "id_usuario" uuid NOT NULL,
  "numero_cuota" integer DEFAULT 1 NOT NULL,
  "tipo_pago_id" varchar(5) NOT NULL,
  "metodo_pago_id" varchar(5),
  "monto" bigint DEFAULT 0 NOT NULL,
  "fecha_programada" date,
  "fecha_pago" timestamp,
  "estado" varchar(20) DEFAULT 'PAGADO' NOT NULL,
  "sincronizado" boolean DEFAULT false,
  "created_at" timestamp DEFAULT now(),
  "updated_at" timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "auditoria_movimiento_stock" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "movimiento_almacen_id" uuid NOT NULL,
  "movimiento_detalle_id" uuid NOT NULL,
  "almacen_id" uuid NOT NULL,
  "producto_id" uuid NOT NULL,
  "presentacion_id" uuid,
  "lote_id" uuid,
  "cantidad_anterior" bigint DEFAULT 0 NOT NULL,
  "cantidad_modificada" bigint DEFAULT 0 NOT NULL,
  "cantidad_actual" bigint DEFAULT 0 NOT NULL,
  "cantidad_grabada" bigint DEFAULT 0 NOT NULL,
  "created_at" timestamp DEFAULT now()
);

-- 6. Seeds idempotentes de catálogos, módulo, permisos y configuraciones
INSERT INTO "tipo_comprobante" ("id", "descripcion", "abreviatura")
VALUES
  ('52', 'NOTA DE INGRESO', 'NI'),
  ('53', 'NOTA DE EGRESO', 'NE')
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "tipo_transaccion_almacen" ("codigo", "nombre", "tipo_movimiento", "tipos_comprobante_permitidos", "afecta_total")
VALUES
  ('1', 'COMPRA NACIONAL', 1, '01,03,09,52', true),
  ('2', 'DEVOLUCIÓN RECIBIDA', 1, '01,03,09,52', true),
  ('3', 'ENTRADA POR IDENTIFICACIÓN ERRÓNEA', 1, '01,03,09,52', true),
  ('4', 'SALIDA A PRODUCCIÓN', 2, '53', true),
  ('5', 'SALIDA POR TRANSFERENCIA ENTRE ALMACENES', 2, '53', true),
  ('6', 'RETIRO', 2, '53', true),
  ('8', 'MERMAS', 2, '53', true),
  ('9', 'DESMEDROS', 2, '53', true),
  ('10', 'SALIDA POR IDENTIFICACIÓN ERRÓNEA', 2, '53', true),
  ('11', 'AJUSTE POR DIFERENCIA DE INVENTARIO', 2, '53', true)
ON CONFLICT ("codigo") DO UPDATE SET
  "nombre" = EXCLUDED."nombre",
  "tipos_comprobante_permitidos" = EXCLUDED."tipos_comprobante_permitidos",
  "afecta_total" = EXCLUDED."afecta_total",
  "activo" = true;
UPDATE "tipo_transaccion_almacen" SET "activo" = false WHERE "codigo" = '7';

-- Módulo MOVALMACEN bajo ADMINISTRACION (GESTION LOGISTICA)
INSERT INTO "modulos" ("codigo", "nombre", "tipo", "padre_id", "ruta", "activo")
SELECT 'MOVALMACEN', 'MOVIMIENTOS DE ALMACÉN', 'MENU', m.id, '/movimientos-almacen', true
FROM "modulos" m
WHERE m.codigo = 'ADMINISTRACION'
  AND NOT EXISTS (SELECT 1 FROM "modulos" WHERE "codigo" = 'MOVALMACEN');

-- Permisos del módulo MOVALMACEN
INSERT INTO "permisos" ("modulo_id", "codigo", "nombre", "descripcion")
SELECT m.id, p.codigo, p.nombre, p.descripcion
FROM "modulos" m
CROSS JOIN (
  VALUES
    ('movalmacen.ver', 'Ver movimientos de almacén', 'Permite listar y consultar movimientos de almacén'),
    ('movalmacen.crear', 'Crear movimientos de almacén', 'Permite registrar cabeceras de ingreso y salida'),
    ('movalmacen.editar', 'Editar movimientos de almacén', 'Permite editar cabecera y detalles sin procesar'),
    ('movalmacen.eliminar', 'Anular movimientos de almacén', 'Permite anular movimientos sin procesar'),
    ('movalmacen.procesar', 'Procesar movimientos de almacén', 'Permite procesar stock, lotes y pagos de movimiento'),
    ('movalmacen.modificar_precio_costo', 'Modificar precio costo en ingreso', 'Permite editar P. Costo en ítems de ingreso'),
    ('movalmacen.modificar_precio_venta', 'Modificar precio venta en ingreso', 'Permite editar P. Venta en ítems de ingreso'),
    ('movalmacen.filtrar_sucursal', 'Filtrar almacén/sucursal en movimientos', 'Permite seleccionar almacén o sucursal en el listado')
) AS p(codigo, nombre, descripcion)
WHERE m.codigo = 'MOVALMACEN'
  AND NOT EXISTS (SELECT 1 FROM "permisos" ex WHERE ex.codigo = p.codigo);

-- Configuraciones de empresa para Movimiento de Almacén
INSERT INTO "configuraciones" ("codigo", "nombre", "modulo", "descripcion")
VALUES
  ('MOV_ALMACEN_TICKET_PRECIOS', 'Imprimir precios en ticket de notas de almacén', 'MOVALMACEN', 'Controla si el ticket 80mm de Notas 52/53 muestra precios'),
  ('MOV_ALMACEN_SOLO_PRECIO_VENTA', 'Mostrar solo precio de venta en ingreso', 'MOVALMACEN', 'Oculta P. Costo y calcula Total con P. Venta en ítems de ingreso'),
  ('MOV_ALMACEN_PRECIO_VENTA_NOTA_EGRESO', 'Usar precio de venta en nota de egreso', 'MOVALMACEN', 'Usa precio menor IGV en lugar de precio costo en salidas'),
  ('MOV_ALMACEN_ACTUALIZAR_PORC_COSTO', 'Recalcular precio manteniendo margen porcentual', 'MOVALMACEN', 'Actualiza precios de presentaciones en transacción tipo 2 por porcentaje'),
  ('MOV_ALMACEN_ACTUALIZAR_DIF_COSTO', 'Ajustar precio sumando diferencia de costo', 'MOVALMACEN', 'Actualiza precios de presentaciones en transacción tipo 2 por diferencia'),
  ('MOV_ALMACEN_ACTUALIZAR_PRECIOS', 'Actualizar precios y propagar a presentaciones', 'MOVALMACEN', 'Actualiza precio costo/venta al procesar ingreso y propaga por factor'),
  ('MOV_ALMACEN_DESACTIVAR_VAL_MONTO', 'Desactivar validación de monto total en ingreso', 'MOVALMACEN', 'Permite guardar y procesar ingresos sin exigir cuadre exacto de total')
ON CONFLICT ("codigo") DO NOTHING;
