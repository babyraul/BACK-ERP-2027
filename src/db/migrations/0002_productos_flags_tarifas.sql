-- Migración 0002: Tarifas escalonadas por cantidad, trazabilidad tarifa_aplicada y backfill PRINCIPAL (R206-R209)

ALTER TABLE public.presentaciones
  ADD COLUMN IF NOT EXISTS cantidad_minima_mayor integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cantidad_minima_especial integer NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_presentaciones_cantidad_minima_mayor_nonneg'
  ) THEN
    ALTER TABLE public.presentaciones
      ADD CONSTRAINT chk_presentaciones_cantidad_minima_mayor_nonneg CHECK (cantidad_minima_mayor >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_presentaciones_cantidad_minima_especial_nonneg'
  ) THEN
    ALTER TABLE public.presentaciones
      ADD CONSTRAINT chk_presentaciones_cantidad_minima_especial_nonneg CHECK (cantidad_minima_especial >= 0);
  END IF;
END $$;

ALTER TABLE public.detalle_ventas
  ADD COLUMN IF NOT EXISTS tarifa_aplicada varchar(20) NOT NULL DEFAULT 'MENOR';

ALTER TABLE public.detalle_pre_ventas
  ADD COLUMN IF NOT EXISTS tarifa_aplicada varchar(20) NOT NULL DEFAULT 'MENOR';

-- Backfill idempotente: garantizar presentación base 'PRINCIPAL' en todo producto activo sin presentaciones activas (R127, R209)
INSERT INTO public.presentaciones (
  producto_uuid,
  nombre,
  cod_barra,
  unidad_medida_id,
  multiplica_por,
  precio_costo,
  precio_venta,
  precio_mayor,
  precio_especial,
  precio_otros,
  cantidad_minima_mayor,
  cantidad_minima_especial,
  activo
)
SELECT
  p.id,
  'PRINCIPAL',
  p.codigo_barra,
  COALESCE(p.unidad_medida_id, 'NIU'),
  1,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  true
FROM public.productos p
WHERE COALESCE(p.activo, true) = true
  AND NOT EXISTS (
    SELECT 1
    FROM public.presentaciones pr
    WHERE pr.producto_uuid = p.id
      AND COALESCE(pr.activo, true) = true
  );
