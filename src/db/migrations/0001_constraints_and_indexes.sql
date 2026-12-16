-- ============================================================================
-- Migración 0001: Restricciones CHECK, Claves Foráneas e Índices Avanzados
-- Consolidado para PostgreSQL 18 (pERP-2027)
-- ============================================================================

-- 1. Movimiento de Almacén y Detalle
CREATE UNIQUE INDEX IF NOT EXISTS "uq_mov_almacen_comprobante_activo"
  ON "movimiento_almacen" ("id_almacen_destino", "nro_documento_sunat", "id_proveedor")
  WHERE "estado" <> 'Anulado'
    AND "tipo_comprobante_id" NOT IN ('52', '53')
    AND "nro_documento_sunat" IS NOT NULL
    AND "nro_documento_sunat" <> ''
    AND "nro_documento_sunat" <> '-';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_mov_almacen_branch_idempotency"
  ON "movimiento_almacen" ("branch_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "movimiento_almacen"
  ADD CONSTRAINT "chk_mov_almacen_origen_distinto_destino"
  CHECK ("id_almacen_origen" IS NULL OR "id_almacen_origen" <> "id_almacen_destino");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_mov_almacen_det_pres_transaccion"
  ON "movimiento_almacen_detalle" ("movimiento_almacen_id", "presentacion_id", "id_tipo_transaccion", COALESCE("codigo_lote", ''))
  WHERE "activo" = true;
--> statement-breakpoint

-- 2. Productos y Presentaciones
CREATE UNIQUE INDEX IF NOT EXISTS "uq_productos_empresa_codigo"
  ON "productos" ("empresa_id", UPPER(TRIM("codigo")))
  WHERE "activo" = true AND "codigo" IS NOT NULL AND TRIM("codigo") <> '';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_productos_empresa_cod_barra"
  ON "productos" ("empresa_id", UPPER(TRIM("codigo_barra")))
  WHERE "activo" = true AND "codigo_barra" IS NOT NULL AND TRIM("codigo_barra") <> '';
--> statement-breakpoint
ALTER TABLE "presentaciones"
  ADD CONSTRAINT "chk_presentaciones_multiplica_por" CHECK ("multiplica_por" >= 1);
--> statement-breakpoint
ALTER TABLE "presentaciones"
  ADD CONSTRAINT "chk_presentaciones_precios_no_neg"
  CHECK ("precio_costo" >= 0 AND "precio_venta" >= 0 AND "precio_mayor" >= 0 AND "precio_especial" >= 0 AND "precio_otros" >= 0);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_presentaciones_prod_nombre_activo"
  ON "presentaciones" ("producto_uuid", UPPER(TRIM("nombre")))
  WHERE "activo" = true;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_presentaciones_prod_um_mult_activo"
  ON "presentaciones" ("producto_uuid", COALESCE("unidad_medida_id", 'NIU'), "multiplica_por")
  WHERE "activo" = true;
--> statement-breakpoint

-- 3. Lotes y Series/IMEI
ALTER TABLE "lotes"
  ADD CONSTRAINT "chk_lotes_cantidades"
  CHECK ("cantidad_disponible" >= 0 AND "cantidad_disponible" <= "cantidad_inicial");
--> statement-breakpoint
ALTER TABLE "lotes"
  ADD CONSTRAINT "chk_lotes_fechas"
  CHECK ("fecha_vencimiento" IS NULL OR "fecha_fabricacion" IS NULL OR "fecha_vencimiento" >= "fecha_fabricacion");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_lotes_almacen_producto_codigo"
  ON "lotes" ("branch_id", "almacen_id", "producto_id", UPPER(TRIM("codigo_lote")));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_lotes_serie_empresa"
  ON "lotes" ("empresa_id", "producto_id", UPPER(TRIM("codigo_lote")))
  WHERE "es_serie" = true;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lotes_fefo"
  ON "lotes" ("branch_id", "almacen_id", "producto_id", "fecha_vencimiento");
--> statement-breakpoint

-- 4. Stock Operativo y Auditoría de Stock
CREATE UNIQUE INDEX IF NOT EXISTS "uq_stock_branch_idempotency"
  ON "stock" ("branch_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_stock_actual_unico"
  ON "stock_actual" ("branch_id", "almacen_id", "producto_id", "presentacion_id", "lotes_id")
  NULLS NOT DISTINCT;
--> statement-breakpoint
ALTER TABLE "stock_actual"
  ADD CONSTRAINT "chk_stock_actual_no_negativo" CHECK ("saldo_actual" >= 0);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_mov_stock_prod_fecha"
  ON "auditoria_movimiento_stock" ("almacen_id", "producto_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_mov_stock_tipo"
  ON "auditoria_movimiento_stock" ("tipo_evento", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_mov_stock_usuario"
  ON "auditoria_movimiento_stock" ("usuario_id", "created_at");
--> statement-breakpoint

-- 5. Ventas, Almacenes, Categorías y Combos
CREATE UNIQUE INDEX IF NOT EXISTS "uq_ventas_branch_idempotency"
  ON "ventas" ("branch_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_almacenes_principal_activo"
  ON "almacenes" ("branch_id")
  WHERE "es_principal" = true AND "activo" = true;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_categorias_empresa_nombre"
  ON "categorias" ("empresa_id", LOWER(TRIM("nombre")))
  WHERE "activo" = true;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_combo_detalles_activo"
  ON "combo_detalles" ("presentacion_combo_id", "presentacion_componente_id")
  WHERE "activo" = true;
--> statement-breakpoint
ALTER TABLE "combo_detalles"
  ADD CONSTRAINT "chk_combo_detalles_no_auto"
  CHECK ("presentacion_combo_id" <> "presentacion_componente_id" AND "cantidad" > 0);
--> statement-breakpoint

-- 6. Kárdex Tributario Valorizado (Formato 13.1 SUNAT)
CREATE INDEX IF NOT EXISTS "idx_kardex_outbox_cola"
  ON "kardex_tributario_outbox" ("estado", "fecha_documento", "id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_kardex_outbox_producto"
  ON "kardex_tributario_outbox" ("branch_id", "almacen_id", "producto_id", "estado");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_kardex_outbox_stock_op"
  ON "kardex_tributario_outbox" ("stock_operativo_id")
  WHERE "stock_operativo_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_kardex_trib_saldo_clave"
  ON "kardex_tributario_saldo" ("branch_id", "almacen_id", "producto_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_kardex_trib_saldo_recalculo"
  ON "kardex_tributario_saldo" ("requiere_recalculo")
  WHERE "requiere_recalculo" = true;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_kardex_trib_13_1"
  ON "kardex_tributario" ("branch_id", "almacen_id", "producto_id", "fecha_documento", "secuencia_kardex");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_kardex_trib_outbox"
  ON "kardex_tributario" ("outbox_id", "fecha_documento");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_kardex_trib_documento"
  ON "kardex_tributario" ("documento_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_kardex_capas_fifo_activas"
  ON "kardex_capas_fifo" ("branch_id", "almacen_id", "producto_id", "fecha_ingreso", "secuencia_kardex")
  WHERE "estado" = 'ACTIVA';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_kardex_capas_fifo_entrada"
  ON "kardex_capas_fifo" ("kardex_entrada_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_kardex_consumo_salida"
  ON "kardex_consumo_capas" ("kardex_salida_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_kardex_consumo_capa"
  ON "kardex_consumo_capas" ("capa_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_kardex_periodo_branch"
  ON "kardex_periodos" ("empresa_id", "branch_id", "ejercicio_anio", "periodo_mes");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_kardex_periodo_ejercicio"
  ON "kardex_periodos" ("empresa_id", "ejercicio_anio");
--> statement-breakpoint

-- 7. Notificaciones y WhatsApp Evolution API
CREATE UNIQUE INDEX IF NOT EXISTS "uq_notificaciones_dedup_activa"
  ON "notificaciones" ("branch_id", "usuario_id", "clave_deduplicacion")
  WHERE "estado" = 'ACTIVA' AND "clave_deduplicacion" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_notificaciones_activas_usuario"
  ON "notificaciones" ("usuario_id", "branch_id", "created_at" DESC)
  WHERE "leido" = false AND "estado" = 'ACTIVA';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_notificaciones_entidad_activa"
  ON "notificaciones" ("entidad_tipo", "entidad_id")
  WHERE "estado" = 'ACTIVA';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_notificaciones_wa_cola"
  ON "notificaciones" ("estado_envio", "programado_para", "created_at")
  WHERE "canal" IN ('WHATSAPP', 'AMBOS') AND "estado_envio" = 'PENDIENTE';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_notificaciones_wa_ref"
  ON "notificaciones" ("proveedor_referencia")
  WHERE "proveedor_referencia" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_conf_wa_tenant_activo"
  ON "conf_envio_whatsapp" ("empresa_id", "branch_id", "activo");
--> statement-breakpoint

-- 8. Cuentas por Pagar Centralizadas y Auditoría
ALTER TABLE "cuentas_por_pagar"
  ADD CONSTRAINT "chk_cxp_origen_exclusivo" CHECK (
    ("compra_id" IS NOT NULL AND "movimiento_almacen_id" IS NULL)
    OR ("compra_id" IS NULL AND "movimiento_almacen_id" IS NOT NULL)
  );
--> statement-breakpoint
ALTER TABLE "cuentas_por_pagar"
  ADD CONSTRAINT "chk_cxp_saldos_invariante" CHECK (
    "monto_total" >= 0 AND "monto_pagado" >= 0 AND "saldo_pendiente" >= 0
  );
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cxp_branch_estado"
  ON "cuentas_por_pagar" ("branch_id", "estado");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cxp_proveedor_estado"
  ON "cuentas_por_pagar" ("id_proveedor", "estado");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_cxp_compra_id"
  ON "cuentas_por_pagar" ("compra_id")
  WHERE "compra_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_cxp_movimiento_almacen_id"
  ON "cuentas_por_pagar" ("movimiento_almacen_id")
  WHERE "movimiento_almacen_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "cuentas_por_pagar_detalle"
  ADD CONSTRAINT "fk_cxp_det_cuenta"
  FOREIGN KEY ("cuenta_por_pagar_id") REFERENCES "public"."cuentas_por_pagar"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "cuentas_por_pagar_detalle"
  ADD CONSTRAINT "fk_cxp_det_cuota_padre"
  FOREIGN KEY ("cuota_padre_id") REFERENCES "public"."cuentas_por_pagar_detalle"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cxp_det_cuenta_cuota"
  ON "cuentas_por_pagar_detalle" ("cuenta_por_pagar_id", "numero_cuota", "subcuota");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cxp_det_vencimientos"
  ON "cuentas_por_pagar_detalle" ("branch_id", "estado", "fecha_programada");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_cxp_det_branch_idempotency"
  ON "cuentas_por_pagar_detalle" ("branch_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "auditoria_cuentas_por_pagar"
  ADD CONSTRAINT "fk_aud_cxp_cuenta"
  FOREIGN KEY ("cuenta_por_pagar_id") REFERENCES "public"."cuentas_por_pagar"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "auditoria_cuentas_por_pagar"
  ADD CONSTRAINT "fk_aud_cxp_detalle"
  FOREIGN KEY ("detalle_id") REFERENCES "public"."cuentas_por_pagar_detalle"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_cxp_cuenta"
  ON "auditoria_cuentas_por_pagar" ("cuenta_por_pagar_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_cxp_branch_accion"
  ON "auditoria_cuentas_por_pagar" ("branch_id", "accion", "created_at");
--> statement-breakpoint

-- 9. Caja Chica Enterprise, Categorías, Vales y Auditoría
CREATE UNIQUE INDEX IF NOT EXISTS "uq_caja_chica_branch_identificador"
  ON "caja_chica" ("branch_id", UPPER(TRIM("identificador_caja")));
--> statement-breakpoint
ALTER TABLE "caja_chica_saldos"
  ADD CONSTRAINT "fk_cc_saldos_caja"
  FOREIGN KEY ("caja_chica_id") REFERENCES "public"."caja_chica"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_caja_chica_saldos_metodo"
  ON "caja_chica_saldos" ("caja_chica_id", "metodo_pago_id");
--> statement-breakpoint
ALTER TABLE "caja_chica_saldos"
  ADD CONSTRAINT "chk_caja_chica_saldos_no_negativo"
  CHECK ("saldo_actual" >= 0);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_cc_cat_empresa_nombre"
  ON "caja_chica_categorias" ("empresa_id", LOWER(TRIM("nombre")))
  WHERE "activo" = true;
--> statement-breakpoint
ALTER TABLE "caja_chica_vales"
  ADD CONSTRAINT "fk_cc_vales_caja"
  FOREIGN KEY ("caja_chica_id") REFERENCES "public"."caja_chica"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "caja_chica_vales"
  ADD CONSTRAINT "fk_cc_vales_sesion"
  FOREIGN KEY ("caja_chica_sesion_id") REFERENCES "public"."caja_chica_sesiones"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_cc_vales_branch_idempotency"
  ON "caja_chica_vales" ("branch_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_cc_vales_branch_correlativo"
  ON "caja_chica_vales" ("branch_id", "correlativo");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cc_vales_sesion_estado"
  ON "caja_chica_vales" ("caja_chica_sesion_id", "estado");
--> statement-breakpoint
ALTER TABLE "auditoria_caja_chica"
  ADD CONSTRAINT "fk_aud_caja_chica_caja"
  FOREIGN KEY ("caja_chica_id") REFERENCES "public"."caja_chica"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "auditoria_caja_chica"
  ADD CONSTRAINT "fk_aud_caja_chica_sesion"
  FOREIGN KEY ("caja_chica_sesion_id") REFERENCES "public"."caja_chica_sesiones"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "auditoria_caja_chica"
  ADD CONSTRAINT "fk_aud_caja_chica_mov"
  FOREIGN KEY ("movimiento_id") REFERENCES "public"."caja_chica_movimientos"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_caja_chica_caja"
  ON "auditoria_caja_chica" ("caja_chica_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_caja_chica_sesion"
  ON "auditoria_caja_chica" ("caja_chica_sesion_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_caja_chica_branch_accion"
  ON "auditoria_caja_chica" ("branch_id", "accion", "created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_caja_chica_sesion_abierta"
  ON "caja_chica_sesiones" ("caja_chica_id")
  WHERE "estado" = 'ABIERTA';
--> statement-breakpoint
ALTER TABLE "caja_chica_movimientos"
  ADD CONSTRAINT "chk_cc_mov_estado"
  CHECK ("estado" IN ('APROBADO', 'ANULADO', 'BORRADOR', 'PENDIENTE_APROBACION', 'OBSERVADO', 'RENDIDO'));
--> statement-breakpoint
ALTER TABLE "caja_chica_movimientos"
  ADD CONSTRAINT "chk_cc_mov_tipo"
  CHECK ("tipo_movimiento" IN ('EGRESO', 'REEMBOLSO', 'INGRESO', 'DEVOLUCION', 'EXTORNO', 'AJUSTE_FALTANTE', 'AJUSTE_SOBRANTE'));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_caja_chica_mov_idempotency"
  ON "caja_chica_movimientos" ("branch_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_caja_chica_mov_sesion_estado"
  ON "caja_chica_movimientos" ("caja_chica_sesion_id", "estado", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cc_mov_comprobante_lookup"
  ON "caja_chica_movimientos" ("branch_id", "proveedor_ruc", "tipo_comprobante_id", UPPER(TRIM("serie")), TRIM("correlativo"))
  WHERE "estado" <> 'ANULADO';
--> statement-breakpoint

-- 10. Compras Enterprise, SIRE y Auditoría
ALTER TABLE "compra"
  ADD CONSTRAINT "fk_compra_referencia"
  FOREIGN KEY ("compra_referencia_id") REFERENCES "public"."compra"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_compra_formal_comprobante"
  ON "compra" ("branch_id", "id_proveedor", "tipo_comprobante_id", "serie", "correlativo")
  WHERE "es_formal" = true AND "estado" <> 'ANULADO';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_compra_idempotency"
  ON "compra" ("branch_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_compra_branch_estado_fecha"
  ON "compra" ("branch_id", "estado", "fecha_emision");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_compra_proveedor_estado"
  ON "compra" ("id_proveedor", "estado");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_compra_sire_id"
  ON "compra" ("sire_id")
  WHERE "sire_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_compra_detalle_compra"
  ON "compra_detalle" ("id_compra");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_compras_sire_cruce"
  ON "compras_sire" ("branch_id", "proveedor_ruc", "tipo_comprobante", "serie", "correlativo");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_compras_sire_periodo_estado"
  ON "compras_sire" ("branch_id", "periodo", "estado_reconciliacion");
--> statement-breakpoint
ALTER TABLE "auditoria_compras"
  ADD CONSTRAINT "fk_aud_compras_compra"
  FOREIGN KEY ("compra_id") REFERENCES "public"."compra"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_compras_compra"
  ON "auditoria_compras" ("compra_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_compras_branch_accion"
  ON "auditoria_compras" ("branch_id", "accion", "created_at");
--> statement-breakpoint

-- 11. Cuentas por Cobrar Centralizadas y Auditoría
ALTER TABLE "cuentas_por_cobrar"
  ADD CONSTRAINT "fk_cxc_cliente"
  FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "cuentas_por_cobrar"
  ADD CONSTRAINT "fk_cxc_venta"
  FOREIGN KEY ("venta_id") REFERENCES "public"."ventas"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "cuentas_por_cobrar"
  ADD CONSTRAINT "chk_cxc_saldos_invariante" CHECK (
    "monto_total" >= 0 AND "monto_cobrado" >= 0 AND "saldo_pendiente" >= 0
    AND "cant_dias_credito" >= 1 AND "cant_cuotas" >= 1
  );
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_cxc_venta_id"
  ON "cuentas_por_cobrar" ("venta_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cxc_branch_estado"
  ON "cuentas_por_cobrar" ("branch_id", "estado");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cxc_cliente_estado"
  ON "cuentas_por_cobrar" ("cliente_id", "estado");
--> statement-breakpoint
ALTER TABLE "cuentas_por_cobrar_detalle"
  ADD CONSTRAINT "fk_cxc_det_cuenta"
  FOREIGN KEY ("cuenta_por_cobrar_id") REFERENCES "public"."cuentas_por_cobrar"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "cuentas_por_cobrar_detalle"
  ADD CONSTRAINT "fk_cxc_det_cuota_padre"
  FOREIGN KEY ("cuota_padre_id") REFERENCES "public"."cuentas_por_cobrar_detalle"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "cuentas_por_cobrar_detalle"
  ADD CONSTRAINT "chk_cxc_det_montos" CHECK (
    "monto" >= 0 AND "monto_cobrado" >= 0
  );
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cxc_det_cuenta_cuota"
  ON "cuentas_por_cobrar_detalle" ("cuenta_por_cobrar_id", "numero_cuota", "subcuota");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cxc_det_vencimientos"
  ON "cuentas_por_cobrar_detalle" ("branch_id", "estado", "fecha_programada");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_cxc_det_idempotency"
  ON "cuentas_por_cobrar_detalle" ("branch_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "auditoria_cuentas_por_cobrar"
  ADD CONSTRAINT "fk_aud_cxc_cuenta"
  FOREIGN KEY ("cuenta_por_cobrar_id") REFERENCES "public"."cuentas_por_cobrar"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "auditoria_cuentas_por_cobrar"
  ADD CONSTRAINT "fk_aud_cxc_detalle"
  FOREIGN KEY ("detalle_id") REFERENCES "public"."cuentas_por_cobrar_detalle"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_cxc_cuenta"
  ON "auditoria_cuentas_por_cobrar" ("cuenta_por_cobrar_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_cxc_branch_accion"
  ON "auditoria_cuentas_por_cobrar" ("branch_id", "accion", "created_at");
--> statement-breakpoint

-- 12. Guías de Remisión Electrónica y Auditoría
CREATE UNIQUE INDEX IF NOT EXISTS "uq_guias_remision_numero"
  ON "guias_remision" ("branch_id", "tipo_comprobante_id", "serie", "correlativo");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_guias_remision_branch_idempotency"
  ON "guias_remision" ("branch_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_guias_remision_branch_fecha"
  ON "guias_remision" ("branch_id", "fecha_emision");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_detalle_guias_guia"
  ON "detalle_guias_remision" ("guia_remision_id");
--> statement-breakpoint
ALTER TABLE "auditoria_guias_remision"
  ADD CONSTRAINT "fk_aud_guia_remision"
  FOREIGN KEY ("guia_remision_id") REFERENCES "public"."guias_remision"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_guias_branch_guia"
  ON "auditoria_guias_remision" ("branch_id", "guia_remision_id", "created_at");
--> statement-breakpoint

-- 13. Tarifas Escalonadas (R206-R209) y Estado SUNAT / OSE
ALTER TABLE "presentaciones"
  ADD CONSTRAINT "chk_presentaciones_cantidad_minima_mayor_nonneg"
  CHECK ("cantidad_minima_mayor" >= 0);
--> statement-breakpoint
ALTER TABLE "presentaciones"
  ADD CONSTRAINT "chk_presentaciones_cantidad_minima_especial_nonneg"
  CHECK ("cantidad_minima_especial" >= 0);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ventas_estado_sunat"
  ON "ventas" ("branch_id", "estado_sunat");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_notas_credito_estado_sunat"
  ON "notas_credito" ("branch_id", "estado_sunat");
