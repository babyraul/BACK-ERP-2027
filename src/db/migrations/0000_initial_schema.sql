CREATE TABLE IF NOT EXISTS "almacenes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"nombre" varchar(200) NOT NULL,
	"direccion" varchar(260),
	"codigo" varchar(50),
	"es_principal" boolean DEFAULT false,
	"activo" boolean DEFAULT true,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auditoria_caja_chica" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"caja_chica_id" uuid NOT NULL,
	"caja_chica_sesion_id" uuid,
	"movimiento_id" uuid,
	"usuario_id" uuid NOT NULL,
	"accion" varchar(40) NOT NULL,
	"saldo_anterior" bigint DEFAULT 0 NOT NULL,
	"monto_afectado" bigint DEFAULT 0 NOT NULL,
	"saldo_nuevo" bigint DEFAULT 0 NOT NULL,
	"estado_anterior" varchar(30),
	"estado_nuevo" varchar(30),
	"motivo" text,
	"metadata" jsonb,
	"ip_origen" varchar(45),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auditoria_caja_turnos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"caja_turno_id" uuid NOT NULL,
	"movimiento_id" uuid,
	"usuario_id" uuid NOT NULL,
	"accion" varchar(40) NOT NULL,
	"saldo_anterior" bigint DEFAULT 0 NOT NULL,
	"monto_afectado" bigint DEFAULT 0 NOT NULL,
	"saldo_nuevo" bigint DEFAULT 0 NOT NULL,
	"estado_anterior" varchar(30),
	"estado_nuevo" varchar(30),
	"motivo" text,
	"metadata" jsonb,
	"ip_origen" varchar(45),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auditoria_compras" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"compra_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"accion" varchar(40) NOT NULL,
	"estado_anterior" varchar(30),
	"estado_nuevo" varchar(30),
	"estado_recepcion_anterior" varchar(20),
	"estado_recepcion_nuevo" varchar(20),
	"datos_anteriores" jsonb,
	"datos_nuevos" jsonb,
	"motivo" text,
	"ip_origen" varchar(45),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auditoria_cuentas_por_cobrar" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"cuenta_por_cobrar_id" uuid NOT NULL,
	"detalle_id" uuid,
	"usuario_id" uuid NOT NULL,
	"accion" varchar(40) NOT NULL,
	"saldo_anterior" bigint DEFAULT 0 NOT NULL,
	"monto_afectado" bigint DEFAULT 0 NOT NULL,
	"saldo_nuevo" bigint DEFAULT 0 NOT NULL,
	"estado_anterior" varchar(30),
	"estado_nuevo" varchar(30),
	"destino_fondo" varchar(20),
	"banco_id" uuid,
	"numero_operacion" varchar(100),
	"motivo" text,
	"metadata" jsonb,
	"ip_origen" varchar(45),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auditoria_cuentas_por_pagar" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"cuenta_por_pagar_id" uuid NOT NULL,
	"detalle_id" uuid,
	"usuario_id" uuid NOT NULL,
	"accion" varchar(40) NOT NULL,
	"saldo_anterior" bigint DEFAULT 0 NOT NULL,
	"monto_afectado" bigint DEFAULT 0 NOT NULL,
	"saldo_nuevo" bigint DEFAULT 0 NOT NULL,
	"estado_anterior" varchar(30),
	"estado_nuevo" varchar(30),
	"origen_fondo" varchar(20),
	"banco_id" uuid,
	"numero_operacion" varchar(100),
	"motivo" text,
	"metadata" jsonb,
	"ip_origen" varchar(45),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auditoria_guias_remision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"guia_remision_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"accion" varchar(40) NOT NULL,
	"estado_anterior" varchar(20),
	"estado_nuevo" varchar(20),
	"estado_sunat_anterior" varchar(30),
	"estado_sunat_nuevo" varchar(30),
	"motivo" text,
	"metadata" jsonb,
	"ip_origen" varchar(45),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auditoria_movimiento_stock" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tipo_evento" varchar(30) DEFAULT 'MOVIMIENTO_ALMACEN' NOT NULL,
	"movimiento_almacen_id" uuid,
	"movimiento_detalle_id" uuid,
	"almacen_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"presentacion_id" uuid,
	"lote_id" uuid,
	"usuario_id" uuid,
	"token_autorizacion_id" uuid,
	"cantidad_anterior" bigint DEFAULT 0 NOT NULL,
	"cantidad_modificada" bigint DEFAULT 0 NOT NULL,
	"cantidad_actual" bigint DEFAULT 0 NOT NULL,
	"cantidad_grabada" bigint DEFAULT 0 NOT NULL,
	"precio_anterior" bigint,
	"precio_nuevo" bigint,
	"motivo" text,
	"ip_origen" varchar(45),
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bancos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid,
	"banco" varchar(100) NOT NULL,
	"titular" varchar(150),
	"numero_cuenta" varchar(100) NOT NULL,
	"cci" varchar(100),
	"tipo_moneda" varchar(10) DEFAULT 'PEN' NOT NULL,
	"es_detraccion" boolean DEFAULT false,
	"activo" boolean DEFAULT true NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "caja_arqueos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"caja_turno_id" uuid,
	"caja_movimiento_id" uuid,
	"subtotal" bigint DEFAULT 0 NOT NULL,
	"billete_200" integer DEFAULT 0 NOT NULL,
	"billete_100" integer DEFAULT 0 NOT NULL,
	"billete_50" integer DEFAULT 0 NOT NULL,
	"billete_20" integer DEFAULT 0 NOT NULL,
	"billete_10" integer DEFAULT 0 NOT NULL,
	"moneda_5" integer DEFAULT 0 NOT NULL,
	"moneda_2" integer DEFAULT 0 NOT NULL,
	"moneda_1" integer DEFAULT 0 NOT NULL,
	"moneda_050" integer DEFAULT 0 NOT NULL,
	"moneda_020" integer DEFAULT 0 NOT NULL,
	"moneda_010" integer DEFAULT 0 NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "caja_chica" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"identificador_caja" varchar(30) NOT NULL,
	"nombre" varchar(150) NOT NULL,
	"usuario_id" uuid NOT NULL,
	"moneda_id" varchar(5) DEFAULT 'PEN' NOT NULL,
	"monto_fondo_fijo" bigint DEFAULT 0 NOT NULL,
	"monto_actual" bigint DEFAULT 0 NOT NULL,
	"monto_maximo_gasto" bigint DEFAULT 0 NOT NULL,
	"monto_minimo_sustento" bigint DEFAULT 0 NOT NULL,
	"porcentaje_alerta_reposicion" integer DEFAULT 20 NOT NULL,
	"activo" boolean DEFAULT true,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "caja_chica_saldos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"caja_chica_id" uuid NOT NULL,
	"metodo_pago_id" varchar(5) NOT NULL,
	"saldo_actual" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "caja_chica_arqueos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"caja_chica_sesion_id" uuid NOT NULL,
	"denominacion" bigint NOT NULL,
	"cantidad" integer DEFAULT 0 NOT NULL,
	"subtotal" bigint DEFAULT 0 NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "caja_chica_categorias" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"nombre" varchar(100) NOT NULL,
	"descripcion" text,
	"requiere_sustento" boolean DEFAULT false NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "caja_chica_movimientos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"caja_chica_sesion_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"tipo_movimiento" varchar(20) NOT NULL,
	"comprobante_id" uuid,
	"tipo_comprobante_id" varchar(2),
	"serie" varchar(10),
	"correlativo" varchar(20),
	"metodo_pago_id" varchar(5) DEFAULT '01' NOT NULL,
	"banco_id" uuid,
	"numero_operacion" varchar(100),
	"proveedor_id" uuid,
	"proveedor_ruc" varchar(20),
	"proveedor_nombre" varchar(200),
	"categoria_id" uuid,
	"area_destino" varchar(80),
	"fecha_comprobante" date,
	"origen_reposicion" varchar(20),
	"caja_movimiento_origen_id" uuid,
	"vale_id" uuid,
	"compra_id" uuid,
	"estado_revision" varchar(25) DEFAULT 'PENDIENTE_REVISION' NOT NULL,
	"nota_revision" text,
	"revisado_por" uuid,
	"revisado_at" timestamp with time zone,
	"resolucion_diferencia" varchar(30),
	"subtotal" bigint DEFAULT 0 NOT NULL,
	"igv" bigint DEFAULT 0 NOT NULL,
	"total" bigint DEFAULT 0 NOT NULL,
	"concepto" varchar(200) NOT NULL,
	"foto_comprobante" text,
	"archivo_pdf" text,
	"observacion" text,
	"idempotency_key" varchar(128),
	"estado" varchar(30) DEFAULT 'APROBADO' NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "caja_chica_sesiones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"caja_chica_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"fecha_apertura" timestamp DEFAULT now() NOT NULL,
	"fecha_cierre" timestamp,
	"monto_inicial" bigint DEFAULT 0 NOT NULL,
	"saldos_apertura" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"monto_gastado" bigint DEFAULT 0 NOT NULL,
	"monto_reembolsado" bigint DEFAULT 0 NOT NULL,
	"estado" varchar(20) DEFAULT 'ABIERTA' NOT NULL,
	"observacion" text,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "caja_chica_totales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"caja_chica_sesion_id" uuid NOT NULL,
	"metodo_pago_id" varchar(5) NOT NULL,
	"monto_sistema" bigint DEFAULT 0 NOT NULL,
	"monto_declarado" bigint DEFAULT 0 NOT NULL,
	"diferencia" bigint DEFAULT 0 NOT NULL,
	"monto_vales_pendientes" bigint DEFAULT 0 NOT NULL,
	"resolucion_diferencia" varchar(30),
	"observacion" text,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "caja_chica_vales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"caja_chica_id" uuid NOT NULL,
	"caja_chica_sesion_id" uuid NOT NULL,
	"correlativo" varchar(25) NOT NULL,
	"usuario_entrega_id" uuid NOT NULL,
	"beneficiario_usuario_id" uuid,
	"beneficiario_nombre" varchar(150) NOT NULL,
	"concepto" varchar(250) NOT NULL,
	"monto_entregado" bigint NOT NULL,
	"monto_rendido" bigint DEFAULT 0 NOT NULL,
	"monto_vuelto" bigint DEFAULT 0 NOT NULL,
	"monto_reembolso_adicional" bigint DEFAULT 0 NOT NULL,
	"fecha_entrega" timestamp with time zone DEFAULT now() NOT NULL,
	"fecha_limite" date NOT NULL,
	"fecha_rendicion" timestamp with time zone,
	"estado" varchar(20) DEFAULT 'ENTREGADO' NOT NULL,
	"observacion" text,
	"idempotency_key" varchar(128),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "caja_movimientos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"caja_turno_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"tipo_movimiento" varchar(20) NOT NULL,
	"metodo_pago_id" varchar(5) DEFAULT '01' NOT NULL,
	"concepto" varchar(150) NOT NULL,
	"monto_total" bigint DEFAULT 0 NOT NULL,
	"observacion" text,
	"estado" varchar(20) DEFAULT 'APROBADO' NOT NULL,
	"motivo_anulacion" text,
	"anulado_por" uuid,
	"anulado_at" timestamp with time zone,
	"idempotency_key" varchar(100),
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "caja_serie_correlativo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"identificador_caja" varchar(50),
	"nombre" varchar(50) NOT NULL,
	"serie" varchar(10) NOT NULL,
	"correlativo" integer DEFAULT 0,
	"branch_id" uuid,
	"tipo_comprobante_id" varchar(10),
	"sincronizado" boolean DEFAULT false,
	"activo" boolean DEFAULT true,
	"tipo_caja" varchar(20) DEFAULT 'ADMINISTRATIVA',
	"usuario_id" uuid,
	"usuarios_asignados" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now(),
	CONSTRAINT "uq_cajas_comprobante_serie" UNIQUE("branch_id","serie","tipo_comprobante_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "caja_turno_pagos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"caja_turno_id" uuid NOT NULL,
	"metodo_pago_id" varchar(5) NOT NULL,
	"monto_sistema" bigint DEFAULT 0 NOT NULL,
	"monto_declarado" bigint DEFAULT 0 NOT NULL,
	"diferencia" bigint DEFAULT 0 NOT NULL,
	"monto_vales_pendientes" bigint DEFAULT 0 NOT NULL,
	"resolucion_diferencia" varchar(30),
	"observacion" text,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "caja_turnos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"usuario_id" uuid NOT NULL,
	"identificador_caja" varchar(10) NOT NULL,
	"branch_id" uuid NOT NULL,
	"fecha_apertura" timestamp DEFAULT now(),
	"fecha_cierre_f" timestamp,
	"estado" varchar(20) DEFAULT 'ABIERTA',
	"observacion_apertura" text,
	"idempotency_key" varchar(100),
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "caja_turnos_resumen" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"caja_turno_id" uuid NOT NULL,
	"total_ventas_brutas" bigint DEFAULT 0 NOT NULL,
	"total_ventas_netas" bigint DEFAULT 0 NOT NULL,
	"total_ingresos" bigint DEFAULT 0 NOT NULL,
	"total_egresos" bigint DEFAULT 0 NOT NULL,
	"total_ventas_credito" bigint DEFAULT 0 NOT NULL,
	"total_ventas_contado" bigint DEFAULT 0 NOT NULL,
	"total_facturas" bigint DEFAULT 0 NOT NULL,
	"cantidad_facturas" integer DEFAULT 0 NOT NULL,
	"total_boletas" bigint DEFAULT 0 NOT NULL,
	"cantidad_boletas" integer DEFAULT 0 NOT NULL,
	"total_vales" bigint DEFAULT 0 NOT NULL,
	"cantidad_vales" integer DEFAULT 0 NOT NULL,
	"total_notas_credito" bigint DEFAULT 0 NOT NULL,
	"total_notas_debito" bigint DEFAULT 0 NOT NULL,
	"total_aceptados" bigint DEFAULT 0 NOT NULL,
	"total_observados" bigint DEFAULT 0 NOT NULL,
	"total_rechazados" bigint DEFAULT 0 NOT NULL,
	"total_pendientes_envio" bigint DEFAULT 0 NOT NULL,
	"cantidad_pendientes_envio" integer DEFAULT 0 NOT NULL,
	"total_anulaciones" bigint DEFAULT 0 NOT NULL,
	"cantidad_anulaciones" integer DEFAULT 0 NOT NULL,
	"total_descuentos" bigint DEFAULT 0 NOT NULL,
	"cantidad_descuentos" integer DEFAULT 0 NOT NULL,
	"total_impuestos" bigint DEFAULT 0 NOT NULL,
	"total_gravado" bigint DEFAULT 0 NOT NULL,
	"total_exonerado" bigint DEFAULT 0 NOT NULL,
	"total_inafecto" bigint DEFAULT 0 NOT NULL,
	"monto_apertura" bigint DEFAULT 0 NOT NULL,
	"monto_sistema" bigint DEFAULT 0 NOT NULL,
	"monto_declarado" bigint DEFAULT 0 NOT NULL,
	"diferencia" bigint DEFAULT 0 NOT NULL,
	"cantidad_transacciones" integer DEFAULT 0 NOT NULL,
	"cantidad_documentos_emitidos" integer DEFAULT 0 NOT NULL,
	"desglose_metodos_pago_jsonb" jsonb NOT NULL,
	"desglose_tipos_pago_jsonb" jsonb NOT NULL,
	"desglose_anulaciones_jsonb" jsonb NOT NULL,
	"observacion" text,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "categorias" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid,
	"nombre" varchar(50) NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"sincronizado" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clientes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tipo_documento_id" varchar(2),
	"numero_documento" varchar(20) NOT NULL,
	"nombre_razon_social" text NOT NULL,
	"direccion_1" text,
	"direccion_2" text,
	"direccion_3" text,
	"email_1" text,
	"email_2" text,
	"email_3" text,
	"telefono_1" varchar(20),
	"telefono_2" varchar(20),
	"telefono_3" varchar(20),
	"empresa_id" uuid,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	"limite_credito_int" bigint DEFAULT 0,
	"saldo_utilizado_int" bigint DEFAULT 0,
	"dias_credito_pactado" integer DEFAULT 30,
	"cantidad_cuotas" integer DEFAULT 1,
	"estado_credito" varchar(20) DEFAULT 'NORMAL',
	"descuento_porcentaje" numeric(5, 2) DEFAULT 0 NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"dias_credito_max" integer DEFAULT 0 NOT NULL,
	"cuotas_max" integer DEFAULT 0 NOT NULL,
	"bloquear_con_vencidos" boolean DEFAULT false NOT NULL,
	"dias_gracia_mora" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "combo_detalle_pre_ventas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"detalle_pre_venta_id" uuid NOT NULL,
	"producto_componente_id" uuid NOT NULL,
	"presentacion_componente_id" uuid,
	"producto_nombre_snapshot" varchar(150) NOT NULL,
	"presentacion_nombre_snapshot" varchar(150) NOT NULL,
	"cantidad_base_prevista" bigint NOT NULL,
	"multiplica_por_snapshot" bigint NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "combo_detalle_ventas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"detalle_venta_id" uuid NOT NULL,
	"producto_componente_id" uuid NOT NULL,
	"presentacion_componente_id" uuid,
	"producto_nombre_snapshot" varchar(150) NOT NULL,
	"presentacion_nombre_snapshot" varchar(150) NOT NULL,
	"lote_id" uuid,
	"stock_movimiento_id" uuid NOT NULL,
	"cantidad_base" bigint NOT NULL,
	"multiplica_por_snapshot" bigint NOT NULL,
	"costo_unitario_base_snapshot" numeric(20, 6) NOT NULL,
	"costo_total_snapshot" bigint NOT NULL,
	"precio_proporcional_historico" bigint DEFAULT 0 NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "combo_detalle_ventas_stock_movimiento_id_key" UNIQUE("stock_movimiento_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "combo_detalles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"presentacion_combo_id" uuid NOT NULL,
	"presentacion_componente_id" uuid NOT NULL,
	"cantidad" bigint DEFAULT 1 NOT NULL,
	"tipo_ajuste" varchar(20) DEFAULT 'MARGEN' NOT NULL,
	"valor_ajuste" numeric(12, 4) DEFAULT '0.0000' NOT NULL,
	"precio_final" bigint DEFAULT 0 NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"sincronizado" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "compra" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid,
	"id_orden_compra" uuid,
	"id_proveedor" uuid NOT NULL,
	"id_usuario" uuid NOT NULL,
	"tipo_comprobante_id" varchar(2) NOT NULL,
	"serie" varchar(10) NOT NULL,
	"id_moneda" varchar(3) DEFAULT 'PEN',
	"correlativo" varchar(20) NOT NULL,
	"fecha_emision" date NOT NULL,
	"fecha_vencimiento" date,
	"fecha_registro" timestamp DEFAULT now() NOT NULL,
	"tipo_cambio" bigint DEFAULT 1,
	"subtotal" bigint DEFAULT 0 NOT NULL,
	"igv" bigint DEFAULT 0 NOT NULL,
	"monto_flete" bigint DEFAULT 0 NOT NULL,
	"ajuste_redondeo" bigint DEFAULT 0 NOT NULL,
	"total" bigint DEFAULT 0 NOT NULL,
	"tipo_pago" varchar(5) DEFAULT '12' NOT NULL,
	"aplica_detraccion" boolean DEFAULT false NOT NULL,
	"codigo_detraccion" varchar(10),
	"monto_detraccion" bigint DEFAULT 0 NOT NULL,
	"compra_referencia_id" uuid,
	"es_formal" boolean DEFAULT true NOT NULL,
	"tipo_origen" varchar(20) DEFAULT 'MANUAL' NOT NULL,
	"estado" varchar(30) DEFAULT 'ACEPTADO' NOT NULL,
	"estado_pago" varchar(30) DEFAULT 'PENDIENTE' NOT NULL,
	"estado_recepcion" varchar(20) DEFAULT 'PENDIENTE' NOT NULL,
	"estado_sunat" varchar(30) DEFAULT 'REGISTRADO' NOT NULL,
	"archivo_xml" text,
	"archivo_cdr" text,
	"archivo_pdf" text,
	"observacion" text,
	"idempotency_key" varchar(128),
	"sire_id" uuid,
	"periodo" varchar(6),
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "compra_cotizacion" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid,
	"id_requerimiento" uuid,
	"id_proveedor" uuid NOT NULL,
	"codigo_cotizacion" varchar(50) NOT NULL,
	"fecha_cotizacion" date NOT NULL,
	"id_moneda" varchar(3),
	"tipo_cambio" bigint DEFAULT 1,
	"subtotal" bigint DEFAULT 0 NOT NULL,
	"impuesto" bigint DEFAULT 0 NOT NULL,
	"total" bigint DEFAULT 0 NOT NULL,
	"estado" varchar(30) NOT NULL,
	"observaciones" text,
	"archivo_xml" text,
	"archivo_cdr" text,
	"archivo_pdf" text,
	"texto_extraido" text,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "compra_cotizacion_detalle" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"id_cotizacion" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"presentacion_id" uuid,
	"cantidad" bigint DEFAULT 0 NOT NULL,
	"precio_unitario" bigint DEFAULT 0 NOT NULL,
	"subtotal" bigint DEFAULT 0 NOT NULL,
	"codigo_sku_proveedor" varchar(100),
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "compra_detalle" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"id_compra" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"presentacion_id" uuid,
	"tipo_afectacion_igv_id" varchar(5) DEFAULT '10',
	"es_bonificacion" boolean DEFAULT false NOT NULL,
	"cantidad" bigint DEFAULT 0 NOT NULL,
	"cantidad_recibida" bigint DEFAULT 0 NOT NULL,
	"precio_unitario" bigint DEFAULT 0 NOT NULL,
	"precio_venta" bigint DEFAULT 0 NOT NULL,
	"subtotal" bigint DEFAULT 0 NOT NULL,
	"igv" bigint DEFAULT 0 NOT NULL,
	"total" bigint DEFAULT 0 NOT NULL,
	"descripcion_proveedor" varchar(255),
	"codigo_sku_proveedor" varchar(100),
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "compra_flujo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"id_requerimiento" uuid,
	"id_cotizacion" uuid,
	"id_orden_compra" uuid,
	"id_compra" uuid,
	"id_movimiento_almacen" uuid,
	"tipo_flujo_id" smallint NOT NULL,
	"indicador_pasos" smallint DEFAULT 0 NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "compra_orden" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid,
	"id_cotizacion" uuid,
	"id_proveedor" uuid NOT NULL,
	"id_usuario" uuid NOT NULL,
	"contacto" varchar(50),
	"serie" varchar(20) NOT NULL,
	"correlativo" varchar(20) NOT NULL,
	"fecha_emision" date NOT NULL,
	"fecha_entrega_esperada" date,
	"condicion_pago" varchar(50) NOT NULL,
	"id_moneda" varchar(3),
	"tipo_cambio" bigint DEFAULT 1,
	"subtotal" bigint DEFAULT 0 NOT NULL,
	"impuesto" bigint DEFAULT 0 NOT NULL,
	"total" bigint DEFAULT 0 NOT NULL,
	"estado" varchar(30) NOT NULL,
	"observaciones" text,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "compra_orden_detalle" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"id_orden_compra" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"presentacion_id" uuid,
	"cantidad" bigint DEFAULT 0 NOT NULL,
	"cantidad_recibida" bigint DEFAULT 0 NOT NULL,
	"precio_unitario" bigint DEFAULT 0 NOT NULL,
	"subtotal" bigint DEFAULT 0 NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "compra_requerimiento" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid,
	"serie" varchar(20) NOT NULL,
	"correlativo" varchar(20) NOT NULL,
	"id_usuario" uuid NOT NULL,
	"fecha_emision" timestamp DEFAULT now() NOT NULL,
	"estado" varchar(30) NOT NULL,
	"observaciones" text,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "compra_requerimiento_detalle" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"id_requerimiento" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"presentacion_id" uuid,
	"cantidad" bigint DEFAULT 0 NOT NULL,
	"cantidad_aprobada" bigint DEFAULT 0,
	"observacion" varchar(255),
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "compras_sire" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"proveedor_ruc" varchar(20) NOT NULL,
	"proveedor_nombre" varchar(250) NOT NULL,
	"tipo_comprobante" varchar(5) NOT NULL,
	"serie" varchar(20) NOT NULL,
	"correlativo" varchar(20) NOT NULL,
	"fecha_emision" date NOT NULL,
	"fecha_vencimiento" date,
	"monto_neto" bigint DEFAULT 0 NOT NULL,
	"monto_igv" bigint DEFAULT 0 NOT NULL,
	"monto_total" bigint DEFAULT 0 NOT NULL,
	"moneda" varchar(5) DEFAULT 'PEN',
	"estado_reconciliacion" varchar(20) DEFAULT 'PENDIENTE',
	"orden_compra_id" uuid,
	"periodo" varchar(6) NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now(),
	"tipo_adquisicion" varchar(30) DEFAULT 'MERCADERIA',
	"aplica_detraccion" boolean DEFAULT false,
	"tasa_detraccion" numeric(5, 2) DEFAULT '0.00',
	"monto_detraccion" numeric(12, 4) DEFAULT '0.0000',
	"comisiones" numeric(10, 2) DEFAULT '0',
	"archivo_xml" text,
	"archivo_pdf" text,
	"estado_descarga_archivos" varchar(20) DEFAULT 'PENDIENTE'
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "conductores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid,
	"numero_documento" varchar(20) NOT NULL,
	"nombres" varchar(200) NOT NULL,
	"licencia_conducir" varchar(50),
	"tipo_licencia" varchar(50),
	"fecha_vencimiento_licencia" date,
	"estado" varchar(20),
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "conf_envio_whatsapp" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid,
	"branch_id" uuid,
	"instancia" varchar(100) DEFAULT 'admin',
	"url" varchar(255) NOT NULL,
	"apikey" varchar(255) NOT NULL,
	"plantillas_jsonb" jsonb,
	"rate_limit_por_minuto" integer DEFAULT 15 NOT NULL,
	"ventana_anti_spam_horas" integer DEFAULT 48 NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"fecharegistro" timestamp DEFAULT now(),
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "configuraciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"codigo" varchar(80) NOT NULL,
	"nombre" varchar(120) NOT NULL,
	"modulo" varchar(50) NOT NULL,
	"descripcion" text,
	"activo" boolean DEFAULT true,
	"created_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "configuraciones_codigo_key" UNIQUE("codigo")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "empresa_configuraciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"configuracion_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "uq_empresa_configuracion" UNIQUE("empresa_id","configuracion_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cotizaciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"almacen_id" uuid,
	"serie" varchar(10) DEFAULT 'COT1',
	"correlativo" integer NOT NULL,
	"fecha_emision" timestamp DEFAULT now() NOT NULL,
	"fecha_vencimiento" date NOT NULL,
	"moneda" varchar(3) DEFAULT 'PEN',
	"tipo_cambio" bigint DEFAULT 1,
	"gravadas" bigint DEFAULT 0 NOT NULL,
	"exoneradas" bigint DEFAULT 0 NOT NULL,
	"inafectas" bigint DEFAULT 0 NOT NULL,
	"igv" bigint DEFAULT 0 NOT NULL,
	"total" bigint DEFAULT 0 NOT NULL,
	"descuento" bigint DEFAULT 0,
	"estado" varchar(30) DEFAULT 'PENDIENTE',
	"observacion" text,
	"condicion_pago" varchar(30) DEFAULT 'CONTADO' NOT NULL,
	"dias_validez" integer DEFAULT 7 NOT NULL,
	"tiempo_entrega" varchar(120),
	"atencion" varchar(150),
	"terminos" text,
	"venta_id" uuid,
	"preventa_id" uuid,
	"motivo_anulacion" text,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cuentas_por_cobrar" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"venta_id" uuid NOT NULL,
	"tipo_pago_id" varchar(2) DEFAULT '2' NOT NULL,
	"moneda" varchar(3) DEFAULT 'PEN' NOT NULL,
	"tipo_cambio" bigint DEFAULT 1,
	"monto_total" bigint DEFAULT 0 NOT NULL,
	"monto_cobrado" bigint DEFAULT 0 NOT NULL,
	"saldo_pendiente" bigint DEFAULT 0 NOT NULL,
	"cant_dias_credito" integer DEFAULT 1 NOT NULL,
	"cant_cuotas" integer DEFAULT 1 NOT NULL,
	"fecha_emision" date NOT NULL,
	"fecha_vencimiento" date NOT NULL,
	"estado" varchar(30) DEFAULT 'PENDIENTE' NOT NULL,
	"motivo_anulacion" text,
	"usuario_anulacion_id" uuid,
	"fecha_anulacion" timestamp,
	"observacion" text,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cuentas_por_cobrar_detalle" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"cuenta_por_cobrar_id" uuid NOT NULL,
	"cuota_padre_id" uuid,
	"usuario_id" uuid NOT NULL,
	"numero_cuota" integer DEFAULT 1 NOT NULL,
	"subcuota" integer DEFAULT 0 NOT NULL,
	"metodo_pago_id" varchar(5),
	"destino_fondo" varchar(20) DEFAULT 'BANCO',
	"caja_movimiento_id" uuid,
	"banco_id" uuid,
	"monto" bigint DEFAULT 0 NOT NULL,
	"monto_cobrado" bigint DEFAULT 0 NOT NULL,
	"fecha_programada" date NOT NULL,
	"fecha_pago" timestamp,
	"numero_operacion" varchar(100),
	"grupo_pago_id" uuid,
	"idempotency_key" varchar(100),
	"motivo_anulacion" text,
	"observacion" text,
	"estado" varchar(30) DEFAULT 'PENDIENTE' NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cuentas_por_pagar" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"id_usuario" uuid NOT NULL,
	"id_proveedor" uuid NOT NULL,
	"origen" varchar(30) NOT NULL,
	"compra_id" uuid,
	"movimiento_almacen_id" uuid,
	"tipo_pago_id" varchar(5) NOT NULL,
	"id_moneda" varchar(3) DEFAULT 'PEN' NOT NULL,
	"tipo_cambio" bigint DEFAULT 1,
	"monto_total" bigint DEFAULT 0 NOT NULL,
	"monto_pagado" bigint DEFAULT 0 NOT NULL,
	"saldo_pendiente" bigint DEFAULT 0 NOT NULL,
	"cant_cuotas" integer DEFAULT 1 NOT NULL,
	"fecha_emision" date NOT NULL,
	"fecha_vencimiento" date,
	"estado" varchar(30) DEFAULT 'PENDIENTE' NOT NULL,
	"motivo_anulacion" text,
	"usuario_anulacion_id" uuid,
	"fecha_anulacion" timestamp,
	"observacion" text,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cuentas_por_pagar_detalle" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"cuenta_por_pagar_id" uuid NOT NULL,
	"cuota_padre_id" uuid,
	"id_usuario" uuid NOT NULL,
	"numero_cuota" integer DEFAULT 1 NOT NULL,
	"subcuota" integer DEFAULT 0 NOT NULL,
	"metodo_pago_id" varchar(5),
	"origen_fondo" varchar(20) DEFAULT 'BANCO',
	"caja_movimiento_id" uuid,
	"banco_id" uuid,
	"monto" bigint DEFAULT 0 NOT NULL,
	"monto_pagado" bigint DEFAULT 0 NOT NULL,
	"fecha_programada" date,
	"fecha_pago" timestamp,
	"numero_operacion" varchar(100),
	"grupo_pago_id" uuid,
	"idempotency_key" varchar(128),
	"motivo_anulacion" text,
	"observacion" text,
	"estado" varchar(30) DEFAULT 'PENDIENTE' NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "detalle_cotizaciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cotizacion_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"presentacion_id" uuid,
	"cantidad" bigint DEFAULT 0 NOT NULL,
	"precio_unitario" bigint DEFAULT 0 NOT NULL,
	"subtotal" bigint DEFAULT 0 NOT NULL,
	"igv" bigint DEFAULT 0 NOT NULL,
	"total" bigint DEFAULT 0 NOT NULL,
	"descuento" bigint DEFAULT 0,
	"tarifa_aplicada" varchar(20) DEFAULT 'MENOR' NOT NULL,
	"descuento_origen" varchar(30) DEFAULT 'MANUAL',
	"descuento_tipo" varchar(20) DEFAULT 'MONTO',
	"descuento_motivo" text,
	"tipo_afectacion_igv" smallint DEFAULT 10 NOT NULL,
	"gratuito" boolean DEFAULT false NOT NULL,
	"descripcion_adicional" text,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "detalle_guias_remision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"guia_remision_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"presentacion_id" uuid,
	"lote_id" uuid,
	"cantidad" bigint DEFAULT 0 NOT NULL,
	"peso_total" bigint DEFAULT 0,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "detalle_notas_credito" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nota_credito_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"presentacion_id" uuid,
	"lote_id" uuid,
	"cantidad" bigint DEFAULT 0 NOT NULL,
	"precio_unitario" bigint DEFAULT 0 NOT NULL,
	"subtotal" bigint DEFAULT 0 NOT NULL,
	"igv" bigint DEFAULT 0 NOT NULL,
	"total" bigint DEFAULT 0 NOT NULL,
	"descuento" bigint DEFAULT 0,
	"tipo_afectacion_igv" smallint DEFAULT 10,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "detalle_pre_ventas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"preventa_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"presentacion_id" uuid NOT NULL,
	"lote_id" uuid,
	"cantidad" bigint DEFAULT 0 NOT NULL,
	"precio_unitario" bigint DEFAULT 0 NOT NULL,
	"tarifa_aplicada" varchar(20) DEFAULT 'MENOR' NOT NULL,
	"subtotal" bigint DEFAULT 0 NOT NULL,
	"igv" bigint DEFAULT 0 NOT NULL,
	"total" bigint DEFAULT 0 NOT NULL,
	"descuento" bigint DEFAULT 0 NOT NULL,
	"descuento_origen" varchar(30) DEFAULT 'MANUAL',
	"descuento_tipo" varchar(20) DEFAULT 'MONTO',
	"descuento_motivo" text,
	"tipo_afectacion_igv" smallint DEFAULT 10,
	"gratuito" boolean DEFAULT false NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "detalle_ventas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venta_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"presentacion_id" uuid,
	"lote_id" uuid,
	"cantidad" bigint DEFAULT 0 NOT NULL,
	"precio_unitario" bigint DEFAULT 0 NOT NULL,
	"tarifa_aplicada" varchar(20) DEFAULT 'MENOR' NOT NULL,
	"subtotal" bigint DEFAULT 0 NOT NULL,
	"igv" bigint DEFAULT 0 NOT NULL,
	"total" bigint DEFAULT 0 NOT NULL,
	"descuento" bigint DEFAULT 0,
	"tipo_afectacion_igv" smallint DEFAULT 10,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "empresa_modulos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"modulo_id" uuid NOT NULL,
	"activo" boolean DEFAULT true,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "empresas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ruc" varchar(11) NOT NULL,
	"razon_social" varchar(150) NOT NULL,
	"nombre_comercial" varchar(200),
	"ubigeo" varchar(6),
	"direccion" varchar(255),
	"telefono1" varchar(20),
	"telefono2" varchar(20),
	"email1" varchar(150),
	"email2" varchar(150),
	"distrito" varchar(100),
	"codigo_anexo" varchar(4) DEFAULT '0000',
	"sunat_api_email" varchar(150),
	"sunat_api_password_enc" varchar(500),
	"envio_sunat_activo" boolean DEFAULT false NOT NULL,
	"descuento_libre_max_porcentaje" numeric(5, 2) DEFAULT 10 NOT NULL,
	"activo" boolean DEFAULT true,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "guias_remision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"venta_id" uuid,
	"cliente_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"almacen_origen_id" uuid NOT NULL,
	"caja_turno_id" uuid,
	"vehiculo_id" uuid,
	"conductor_id" uuid,
	"transportista_id" uuid,
	"tipo_comprobante_id" varchar(2) DEFAULT '09',
	"serie" varchar(10) NOT NULL,
	"correlativo" integer NOT NULL,
	"fecha_emision" timestamp DEFAULT now() NOT NULL,
	"fecha_traslado" date NOT NULL,
	"peso" varchar(10),
	"num_bultos" integer,
	"motivo_traslado_id" varchar(5),
	"descripcion_traslado" varchar(255),
	"modalidad_transporte" varchar(5) NOT NULL,
	"ubigeo_partida" varchar(6) NOT NULL,
	"direccion_partida" varchar(255) NOT NULL,
	"ubigeo_llegada" varchar(6) NOT NULL,
	"direccion_llegada" varchar(255) NOT NULL,
	"transportista_mtc" varchar(50),
	"estado" varchar(20) DEFAULT 'EMITIDO',
	"estado_sunat" varchar(30) DEFAULT 'REGISTRADO',
	"xml_url" varchar(500),
	"cdr_url" varchar(500),
	"pdf_url" varchar(500),
	"observacion" text,
	"idempotency_key" varchar(128),
	"motivo_anulacion" text,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "kardex_capas_fifo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"almacen_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"lote_id" uuid,
	"kardex_entrada_id" uuid NOT NULL,
	"fecha_ingreso" timestamp DEFAULT now() NOT NULL,
	"secuencia_kardex" bigint NOT NULL,
	"cantidad_inicial_base" bigint DEFAULT 0 NOT NULL,
	"cantidad_disponible_base" bigint DEFAULT 0 NOT NULL,
	"costo_unitario_base" bigint DEFAULT 0 NOT NULL,
	"costo_total_inicial" bigint DEFAULT 0 NOT NULL,
	"costo_total_disponible" bigint DEFAULT 0 NOT NULL,
	"estado" varchar(20) DEFAULT 'ACTIVA' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "kardex_consumo_capas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kardex_salida_id" uuid NOT NULL,
	"capa_id" uuid NOT NULL,
	"cantidad_consumida_base" bigint DEFAULT 0 NOT NULL,
	"costo_unitario_base" bigint DEFAULT 0 NOT NULL,
	"costo_total" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "kardex_periodos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"ejercicio_anio" integer NOT NULL,
	"periodo_mes" integer NOT NULL,
	"periodo_sunat" varchar(8) NOT NULL,
	"metodo_valuacion" varchar(20) DEFAULT 'PROMEDIO_PONDERADO' NOT NULL,
	"estado" varchar(20) DEFAULT 'ABIERTO' NOT NULL,
	"usuario_cierre_id" uuid,
	"fecha_cierre" timestamp with time zone,
	"hash_integridad" varchar(128),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "kardex_tributario" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"secuencia_kardex" bigserial NOT NULL,
	"empresa_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"almacen_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"presentacion_id" uuid,
	"multiplica_por" integer DEFAULT 1 NOT NULL,
	"lotes_id" uuid,
	"stock_operativo_id" uuid,
	"outbox_id" bigint NOT NULL,
	"kardex_origen_id" uuid,
	"documento_id" uuid,
	"fecha_documento" timestamp NOT NULL,
	"tipo_comprobante_id" varchar(2) NOT NULL,
	"serie_documento" varchar(10),
	"numero_documento" varchar(20),
	"codigo_operacion_sunat" varchar(2) NOT NULL,
	"tipo_mov" integer NOT NULL,
	"metodo_valuacion" varchar(20) DEFAULT 'PROMEDIO_PONDERADO' NOT NULL,
	"cantidad_presentacion" bigint DEFAULT 0 NOT NULL,
	"cantidad_base" bigint DEFAULT 0 NOT NULL,
	"costo_unitario_base" bigint DEFAULT 0 NOT NULL,
	"costo_total" bigint DEFAULT 0 NOT NULL,
	"saldo_fisico_tributario" bigint DEFAULT 0 NOT NULL,
	"saldo_costo_unitario" bigint DEFAULT 0 NOT NULL,
	"saldo_costo_total" bigint DEFAULT 0 NOT NULL,
	"moneda_funcional" varchar(3) DEFAULT 'PEN' NOT NULL,
	"concepto" varchar(255),
	"usuario_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kardex_tributario_id_fecha_documento_pk" PRIMARY KEY("id","fecha_documento")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "kardex_tributario_outbox" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"empresa_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"almacen_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"stock_operativo_id" uuid,
	"documento_id" uuid NOT NULL,
	"tipo_origen" varchar(30) NOT NULL,
	"fecha_documento" timestamp NOT NULL,
	"payload_jsonb" jsonb NOT NULL,
	"estado" varchar(25) DEFAULT 'PENDIENTE' NOT NULL,
	"intentos" integer DEFAULT 0 NOT NULL,
	"ultimo_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "kardex_tributario_saldo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"almacen_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"saldo_fisico_tributario" bigint DEFAULT 0 NOT NULL,
	"costo_promedio_actual" bigint DEFAULT 0 NOT NULL,
	"costo_total_actual" bigint DEFAULT 0 NOT NULL,
	"ultima_fecha_documento" timestamp,
	"ultima_secuencia_kardex" bigint DEFAULT 0 NOT NULL,
	"requiere_recalculo" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid,
	"branch_id" uuid NOT NULL,
	"almacen_id" uuid,
	"producto_id" uuid NOT NULL,
	"id_usuario" uuid NOT NULL,
	"movimiento_almacen_id" uuid,
	"movimiento_almacen_detalle_id" uuid,
	"codigo_lote" varchar(100) NOT NULL,
	"es_serie" boolean DEFAULT false NOT NULL,
	"documento_salida_id" uuid,
	"fecha_fabricacion" date,
	"fecha_vencimiento" date,
	"costo_unitario" bigint DEFAULT 0 NOT NULL,
	"cantidad_inicial" bigint DEFAULT 0 NOT NULL,
	"cantidad_disponible" bigint DEFAULT 0 NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mensajeticket" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid,
	"mensaje" varchar(250) NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "modulos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"padre_id" uuid,
	"codigo" varchar(50) NOT NULL,
	"nombre" varchar(100) NOT NULL,
	"descripcion" text,
	"ruta" varchar(255),
	"tipo" varchar(50) DEFAULT 'MODULO' NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	"icon" varchar(50),
	"activo" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "modulos_codigo_key" UNIQUE("codigo")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "movimiento_almacen" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"id_almacen_destino" uuid NOT NULL,
	"id_almacen_origen" uuid,
	"id_usuario" uuid NOT NULL,
	"id_usuario_aprobador" uuid,
	"id_proveedor" uuid,
	"id_tipo_transaccion" varchar(10) NOT NULL,
	"id_compra" uuid,
	"id_orden_compra" uuid,
	"id_compra_externa" uuid,
	"id_nota_egreso" uuid,
	"id_guia_remision" uuid,
	"numero" varchar(30),
	"tipo_comprobante_id" varchar(2),
	"serie" varchar(10),
	"correlativo" varchar(20),
	"nro_documento_sunat" varchar(35),
	"id_tipo_pago" varchar(5),
	"fecha_movimiento" timestamp DEFAULT now() NOT NULL,
	"fecha_registro" timestamp DEFAULT now() NOT NULL,
	"tipo_movimiento" bigint,
	"total_gravadas" bigint DEFAULT 0 NOT NULL,
	"total_igv" bigint DEFAULT 0 NOT NULL,
	"total_inafectos" bigint DEFAULT 0 NOT NULL,
	"total_exoneradas" bigint DEFAULT 0 NOT NULL,
	"total" bigint DEFAULT 0 NOT NULL,
	"observacion" text,
	"estado" varchar(30) DEFAULT 'Sin procesar' NOT NULL,
	"idempotency_key" varchar(128),
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "movimiento_almacen_detalle" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"movimiento_almacen_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"presentacion_id" uuid,
	"lote_id" uuid,
	"id_tipo_transaccion" varchar(10) DEFAULT '1' NOT NULL,
	"cantidad" bigint DEFAULT 0 NOT NULL,
	"precio_unitario" bigint DEFAULT 0 NOT NULL,
	"precio_costo" bigint DEFAULT 0 NOT NULL,
	"precio_venta" bigint DEFAULT 0 NOT NULL,
	"porcentaje_flete" bigint DEFAULT 0 NOT NULL,
	"monto_flete" bigint DEFAULT 0 NOT NULL,
	"tipo_afectacion_igv_id" varchar(5) DEFAULT '10',
	"codigo_lote" varchar(100),
	"fecha_vencimiento" date,
	"subtotal" bigint DEFAULT 0 NOT NULL,
	"igv" bigint DEFAULT 0 NOT NULL,
	"total" bigint DEFAULT 0 NOT NULL,
	"observacion" varchar(255),
	"activo" boolean DEFAULT true NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "notas_credito" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"venta_id" uuid NOT NULL,
	"caja_id" uuid,
	"caja_turno_id" uuid,
	"usuario_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"tipo_comprobante_id" varchar(2) DEFAULT '07',
	"serie" varchar(10) NOT NULL,
	"correlativo" integer NOT NULL,
	"fecha_emision" timestamp DEFAULT now() NOT NULL,
	"tipo_nota_credito_id" varchar(2) NOT NULL,
	"sustento" text NOT NULL,
	"moneda" varchar(3) DEFAULT 'PEN',
	"tipo_cambio" bigint DEFAULT 1,
	"gravadas" bigint DEFAULT 0 NOT NULL,
	"exoneradas" bigint DEFAULT 0 NOT NULL,
	"inafectas" bigint DEFAULT 0 NOT NULL,
	"igv" bigint DEFAULT 0 NOT NULL,
	"total" bigint DEFAULT 0 NOT NULL,
	"descuento" bigint DEFAULT 0,
	"estado" varchar(20) DEFAULT 'EMITIDO',
	"estado_sunat" varchar(30) DEFAULT 'REGISTRADO',
	"xml_url" varchar(500),
	"cdr_url" varchar(500),
	"pdf_url" varchar(500),
	"intentos_envio" integer DEFAULT 0,
	"ultimo_intento_envio_at" timestamp with time zone,
	"codigo_respuesta_sunat" varchar(50),
	"observacion_sunat" text,
	"fecha_aceptacion_sunat" timestamp with time zone,
	"baja_ticket" varchar(250),
	"baja_xml_url" varchar(500),
	"baja_cdr_url" varchar(500),
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "notificaciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid,
	"branch_id" uuid,
	"usuario_id" uuid,
	"categoria" varchar(40) DEFAULT 'SISTEMA' NOT NULL,
	"severidad" varchar(20) DEFAULT 'INFO' NOT NULL,
	"tipo" varchar(50) DEFAULT 'info',
	"canal" varchar(20) DEFAULT 'IN_APP' NOT NULL,
	"titulo" varchar(255) NOT NULL,
	"mensaje" text NOT NULL,
	"entidad_tipo" varchar(40),
	"entidad_id" uuid,
	"clave_deduplicacion" varchar(150),
	"estado" varchar(20) DEFAULT 'ACTIVA' NOT NULL,
	"destinatario_whatsapp" varchar(30),
	"estado_envio" varchar(20),
	"numero_intento" integer DEFAULT 0 NOT NULL,
	"proveedor_referencia" varchar(150),
	"contenido_snapshot" text,
	"error_codigo" varchar(50),
	"error_resumen" text,
	"programado_para" timestamp with time zone,
	"fecha_envio" timestamp with time zone,
	"fecha_entrega" timestamp with time zone,
	"fecha_lectura" timestamp with time zone,
	"accion_url" varchar(255),
	"metadata" jsonb,
	"leido" boolean DEFAULT false,
	"leido_at" timestamp with time zone,
	"atendida_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "permisos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"modulo_id" uuid NOT NULL,
	"codigo" varchar(100) NOT NULL,
	"nombre" varchar(150) NOT NULL,
	"descripcion" text,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "permisos_codigo_key" UNIQUE("codigo")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "pre_ventas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"estado" varchar(20),
	"caja_turno_id" uuid,
	"usuario_id" uuid,
	"cliente_id" uuid,
	"correo_cliente" varchar(120),
	"alias" varchar(15),
	"tipo_comprobante_id" varchar(2),
	"tipo_pago_id" varchar(2) DEFAULT '1',
	"moneda" varchar(3),
	"tipo_cambio" bigint DEFAULT 1,
	"fecha_emision" timestamp DEFAULT now(),
	"fecha_vencimiento" timestamp DEFAULT now(),
	"gravadas" bigint,
	"exoneradas" bigint,
	"inafectas" bigint,
	"igv" bigint,
	"total_venta" bigint,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "presentaciones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"producto_uuid" uuid,
	"nombre" varchar(250) NOT NULL,
	"cod_barra" varchar(200),
	"palabra_clave" varchar(255),
	"unidad_medida_id" varchar(6),
	"multiplica_por" bigint DEFAULT 1,
	"ubicacion" varchar(100),
	"precio_costo" bigint DEFAULT 0,
	"precio_venta" bigint DEFAULT 0,
	"precio_mayor" bigint DEFAULT 0,
	"cantidad_minima_mayor" integer DEFAULT 0 NOT NULL,
	"precio_especial" bigint DEFAULT 0,
	"cantidad_minima_especial" integer DEFAULT 0 NOT NULL,
	"precio_otros" bigint DEFAULT 0,
	"descuento_predefinido" bigint DEFAULT 0,
	"fecha_inicio_descuento" timestamp with time zone,
	"fecha_fin_descuento" timestamp with time zone,
	"margen_minimo_porcentaje" numeric(6, 2) DEFAULT '0',
	"imagen_url" text,
	"activo" boolean DEFAULT true,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "productos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid,
	"nombre" varchar(150) NOT NULL,
	"descripcion" text,
	"palabra_clave" varchar(255),
	"codigo_barra" varchar(100),
	"es_facturable" boolean DEFAULT true,
	"es_vendible" boolean DEFAULT true,
	"es_insumo" boolean DEFAULT false,
	"es_producido" boolean DEFAULT false,
	"es_combo" boolean DEFAULT false,
	"maneja_lotes" boolean DEFAULT false NOT NULL,
	"maneja_series" boolean DEFAULT false NOT NULL,
	"dias_alerta_vencimiento" integer DEFAULT 30 NOT NULL,
	"unidad_medida_id" varchar(5),
	"activo" boolean DEFAULT true,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	"codigo_sunat" varchar(50),
	"codigo" varchar(8),
	"stock_minimo" integer DEFAULT 0,
	"categoria" uuid,
	"sub_categoria" uuid,
	"tipo_existencia" varchar(5),
	"tipo_tributo" varchar(5)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "productos_proveedores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"IdProducto" uuid NOT NULL,
	"IdProveedor" uuid NOT NULL,
	"presentacion_id" uuid,
	"codigo_sku_proveedor" varchar(100),
	"descripcion_proveedor" varchar(255),
	"sincronizado" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "proveedores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid,
	"ruc" varchar(11) NOT NULL,
	"razon_social" varchar(200) NOT NULL,
	"nombre_comercial" varchar(200),
	"direccion" varchar(255),
	"ubigeo" varchar(6),
	"email" varchar(150),
	"telefono" varchar(50),
	"persona_contacto" varchar(150),
	"es_mercaderia" boolean DEFAULT false,
	"es_servicio" boolean DEFAULT false,
	"es_activo" boolean DEFAULT false,
	"es_comisiones" boolean DEFAULT false,
	"activo" boolean DEFAULT true,
	"sincronizado" boolean DEFAULT true,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "recetas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"nombre" varchar(150) NOT NULL,
	"cantidad_producida" bigint DEFAULT 1 NOT NULL,
	"observacion" text,
	"activo" boolean DEFAULT true,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "recetas_detalles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receta_id" uuid NOT NULL,
	"producto_insumo_id" uuid NOT NULL,
	"presentacion_id" uuid,
	"cantidad" bigint DEFAULT 0 NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "rol_permisos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rol_id" uuid NOT NULL,
	"permiso_id" uuid NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid,
	"empresa_id" uuid NOT NULL,
	"nombre" varchar(100) NOT NULL,
	"descripcion" text,
	"nivel" integer DEFAULT 100 NOT NULL,
	"es_sistema" boolean DEFAULT false,
	"activo" boolean DEFAULT true,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stock" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"producto_id" uuid,
	"presentacion_id" uuid,
	"lotes_id" uuid,
	"cantidad" bigint DEFAULT 0 NOT NULL,
	"multiplica_por" integer DEFAULT 1,
	"cantidad_base" bigint DEFAULT 0,
	"saldo" bigint DEFAULT 0,
	"documento_id" uuid,
	"documento" varchar(100),
	"tipo_mov" integer,
	"concepto" varchar(255),
	"usuario_id" uuid,
	"branch_id" uuid,
	"almacen_id" uuid,
	"idempotency_key" varchar(128),
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stock_actual" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"almacen_id" uuid NOT NULL,
	"producto_id" uuid NOT NULL,
	"presentacion_id" uuid NOT NULL,
	"lotes_id" uuid,
	"saldo_actual" bigint DEFAULT 0 NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "subcategoria" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"idcategoria" uuid NOT NULL,
	"Nombre" varchar(50) NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"sincronizado" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sucursales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid,
	"ruc" varchar(11) NOT NULL,
	"razon_social" varchar(150) NOT NULL,
	"nombre_comercial" varchar(150),
	"sucursal_nombre" varchar(150),
	"direccion" varchar(255),
	"ubigeo" varchar(6),
	"codigo_anexo" varchar(4),
	"telefono1" varchar(20),
	"telefono2" varchar(20),
	"email1" varchar(150),
	"email2" varchar(150),
	"sire_ruc" varchar(11),
	"sire_usuario_sol" varchar(50),
	"sire_clave_sol" varchar(100),
	"sire_client_id" varchar(250),
	"sire_client_secret" varchar(250),
	"sire_ultimo_sync" timestamp with time zone DEFAULT now(),
	"abastecimiento" boolean DEFAULT false,
	"activo" boolean DEFAULT true,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tipo_afectacion_igv" (
	"codigo" smallint PRIMARY KEY NOT NULL,
	"descripcion" varchar(120) NOT NULL,
	"codigo_tributo" varchar(10) NOT NULL,
	"activo" boolean DEFAULT true
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tipo_cambio" (
	"id" serial PRIMARY KEY NOT NULL,
	"fecha" date NOT NULL,
	"compra" numeric(10, 3) NOT NULL,
	"venta" numeric(10, 3) NOT NULL,
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "tipo_cambio_fecha_key" UNIQUE("fecha")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tipo_codigos_detraccion" (
	"codigo" varchar(10) PRIMARY KEY NOT NULL,
	"codigo_sunat" varchar(10) NOT NULL,
	"descripcion" varchar(255) NOT NULL,
	"porcentaje" numeric(5, 2) NOT NULL,
	"activo" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tipo_comprobante" (
	"id" varchar(2) PRIMARY KEY NOT NULL,
	"descripcion" varchar(100) NOT NULL,
	"abreviatura" varchar(10),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tipo_documento" (
	"id" varchar(2) PRIMARY KEY NOT NULL,
	"descripcion" varchar(255) NOT NULL,
	"updated_at" timestamp DEFAULT now(),
	"abreviatura" varchar(10)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tipo_existencia" (
	"id" varchar(10) PRIMARY KEY NOT NULL,
	"codigo" varchar(10) NOT NULL,
	"descripcion" varchar(255) NOT NULL,
	"estado" boolean DEFAULT true
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tipo_factores" (
	"id" serial PRIMARY KEY NOT NULL,
	"codigo" varchar(50) NOT NULL,
	"valor" integer NOT NULL,
	"descripcion" text,
	"updated_at" timestamp DEFAULT now(),
	CONSTRAINT "factores_codigo_key" UNIQUE("codigo")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tipo_impuesto" (
	"id" varchar(10) PRIMARY KEY NOT NULL,
	"nombre" varchar(100) NOT NULL,
	"valor" bigint NOT NULL,
	"descripcion" varchar(255)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tipo_metodo_pago" (
	"id" varchar(5) PRIMARY KEY NOT NULL,
	"nombre" varchar(50) NOT NULL,
	"codigo" varchar(50),
	"imagen_url" text,
	"color" varchar(30) DEFAULT 'teal' NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tipo_moneda" (
	"id" varchar(3) PRIMARY KEY NOT NULL,
	"iso" varchar(3) NOT NULL,
	"descripcion" varchar(50) NOT NULL,
	"updated_at" timestamp DEFAULT now(),
	CONSTRAINT "uq_tipomoneda_iso" UNIQUE("iso")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tipo_motivo_traslado" (
	"id" varchar(5) PRIMARY KEY NOT NULL,
	"codigo_sunat" varchar(5) NOT NULL,
	"descripcion" varchar(250) NOT NULL,
	"mueve_stock" boolean DEFAULT true,
	"activo" boolean DEFAULT true,
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tipo_operacion" (
	"id" varchar(5) PRIMARY KEY NOT NULL,
	"codigo" varchar(5) NOT NULL,
	"descripcion" varchar(255) NOT NULL,
	"estado" boolean DEFAULT true
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tipo_pago" (
	"id" varchar(2) PRIMARY KEY NOT NULL,
	"nombre" varchar(50) NOT NULL,
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tipo_stock" (
	"id" varchar(50) PRIMARY KEY NOT NULL,
	"descripcion" varchar(150) NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tipo_transaccion_almacen" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"codigo" varchar(10) NOT NULL,
	"nombre" varchar(100) NOT NULL,
	"tipo_movimiento" integer NOT NULL,
	"tipos_comprobante_permitidos" varchar(100) NOT NULL,
	"afecta_total" boolean DEFAULT true NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "tipo_transaccion_almacen_codigo_key" UNIQUE("codigo")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tipo_tributos" (
	"id" varchar(10) PRIMARY KEY NOT NULL,
	"codigo" varchar(10) NOT NULL,
	"descripcion" varchar(255) NOT NULL,
	"codigo_internacional" varchar(10),
	"nombre" varchar(20)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tipo_unidades_medida" (
	"id" varchar(5) PRIMARY KEY NOT NULL,
	"codigo" varchar(5) NOT NULL,
	"descripcion" varchar(100) NOT NULL,
	"estado" boolean DEFAULT true,
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tokens_autorizacion" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid,
	"branch_id" uuid,
	"token" varchar(10) NOT NULL,
	"tipo_uso" varchar(30) NOT NULL,
	"usuario_autorizador_id" uuid,
	"usuario_solicitante_id" uuid,
	"usuario_dirigido_id" uuid,
	"estado" varchar(20) DEFAULT 'SOLICITADO' NOT NULL,
	"es_fijo" boolean DEFAULT false NOT NULL,
	"max_usos" integer,
	"usos_actuales" integer DEFAULT 0 NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"fecha_expiracion" timestamp with time zone,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	"used_at" timestamp with time zone,
	"sincronizado" boolean DEFAULT false
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "transportistas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid,
	"ruc" varchar(11) NOT NULL,
	"razon_social" varchar(250) NOT NULL,
	"nombre_comercial" varchar(200),
	"registro_mtc" varchar(50),
	"direccion" varchar(255),
	"telefono" varchar(50),
	"email" varchar(150),
	"activo" boolean DEFAULT true,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now(),
	CONSTRAINT "transportistas_ruc_key" UNIQUE("ruc")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ubigeo" (
	"codigo" varchar(6) PRIMARY KEY NOT NULL,
	"departamento" varchar(100) NOT NULL,
	"provincia" varchar(100) NOT NULL,
	"distrito" varchar(100) NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "usuario_accesos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"usuario_id" uuid NOT NULL,
	"empresa_id" uuid NOT NULL,
	"rol_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"es_predeterminado" boolean DEFAULT false,
	"activo" boolean DEFAULT true,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "uq_usuario_accesos_usuario_empresa_branch" UNIQUE("usuario_id","empresa_id","branch_id"),
	CONSTRAINT "chk_usuario_accesos_inactivo_no_predeterminado" CHECK ("activo" = true OR "es_predeterminado" = false)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "usuario_permisos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"acceso_id" uuid NOT NULL,
	"permiso_id" uuid NOT NULL,
	"permitido" boolean DEFAULT true NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "usuarios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nombre" varchar(100) NOT NULL,
	"usuario" varchar(100) NOT NULL,
	"password" varchar(255) NOT NULL,
	"activo" boolean DEFAULT true,
	"es_super_admin" boolean DEFAULT false,
	"telefono" varchar(20),
	"id_telegram" bigint,
	"current_session_id" varchar(255) NOT NULL,
	"last_activity_at" timestamp,
	"intentos_fallidos" integer DEFAULT 0,
	"bloqueado" boolean DEFAULT false,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "usuarios_current_session_id_key" UNIQUE("current_session_id"),
	CONSTRAINT "usuarios_usuario_key" UNIQUE("usuario")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "vehiculos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid,
	"placa" varchar(50) NOT NULL,
	"descripcion" varchar(150),
	"es_propio" boolean DEFAULT true,
	"tipo_vehiculo" varchar(50) DEFAULT 'CAMION',
	"sincronizado" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now(),
	CONSTRAINT "vehiculos_placa_key" UNIQUE("placa")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ventas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"preventa_id" uuid,
	"caja_turno_id" uuid,
	"usuario_id" uuid,
	"cliente_id" uuid,
	"correo_cliente" varchar(120),
	"alias" varchar(15),
	"tipo_comprobante_id" varchar(2),
	"serie" varchar(10),
	"correlativo" integer,
	"fecha_emision" timestamp DEFAULT now(),
	"fecha_vencimiento" timestamp DEFAULT now(),
	"moneda" varchar(3),
	"tipo_cambio" bigint DEFAULT 1,
	"gravadas" bigint,
	"exoneradas" bigint,
	"inafectas" bigint,
	"igv" bigint,
	"total_venta" bigint,
	"descuento" bigint DEFAULT 0,
	"gratuitas" bigint DEFAULT 0,
	"observacion_venta" text,
	"orden_compra" varchar(100),
	"guia_remision" varchar(100),
	"estado" varchar(20) DEFAULT 'EMITIDO',
	"tipo_pago_id" varchar(2) DEFAULT '1',
	"impuesto_id" varchar(10),
	"tipo_operacion_id" varchar(5) DEFAULT '1',
	"estado_pago" varchar(20) DEFAULT 'PAGADO',
	"estado_sunat" varchar(30) DEFAULT 'PENDIENTE' NOT NULL,
	"facturado" boolean DEFAULT false,
	"ventas_facturacion_id" uuid,
	"xml_url" varchar(500),
	"cdr_url" varchar(500),
	"pdf_url" varchar(500),
	"intentos_envio" integer DEFAULT 0,
	"ultimo_intento_envio_at" timestamp with time zone,
	"codigo_respuesta_sunat" varchar(50),
	"observacion_sunat" text,
	"fecha_aceptacion_sunat" timestamp with time zone,
	"payment_info" jsonb,
	"detraccion_info" jsonb,
	"baja_ticket" varchar(250),
	"baja_cdr_url" varchar(500),
	"baja_xml_url" varchar(500),
	"idempotency_key" varchar(128),
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now(),
	CONSTRAINT "ventas_preventa_id_key" UNIQUE("preventa_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ventas_pagos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"venta_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"numero_cuota" integer DEFAULT 1 NOT NULL,
	"metodo_pago_id" varchar(5) NOT NULL,
	"banco_id" uuid,
	"monto" bigint DEFAULT 0 NOT NULL,
	"fecha_programada" date,
	"fecha_pago" timestamp DEFAULT now(),
	"numero_operacion" varchar(100),
	"observacion" text,
	"estado" varchar(30) DEFAULT 'PAGADO' NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ventas_sire" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"cliente_tipo_documento" varchar(5),
	"cliente_ruc" varchar(20),
	"cliente_nombre" varchar(250),
	"tipo_comprobante" varchar(2) NOT NULL,
	"serie" varchar(10) NOT NULL,
	"correlativo" varchar(20) NOT NULL,
	"fecha_emision" date NOT NULL,
	"fecha_vencimiento" date,
	"monto_neto" bigint DEFAULT 0 NOT NULL,
	"monto_igv" bigint DEFAULT 0 NOT NULL,
	"monto_total" bigint DEFAULT 0 NOT NULL,
	"moneda" varchar(5) DEFAULT 'PEN',
	"estado_reconciliacion" varchar(20) DEFAULT 'PENDIENTE',
	"periodo" varchar(6) NOT NULL,
	"sincronizado" boolean DEFAULT false,
	"venta_id" uuid,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auditoria_ventas_descuentos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid,
	"branch_id" uuid NOT NULL,
	"venta_id" uuid,
	"preventa_id" uuid,
	"detalle_venta_id" uuid,
	"producto_id" uuid NOT NULL,
	"presentacion_id" uuid,
	"usuario_id" uuid NOT NULL,
	"token_autorizacion_id" uuid,
	"usuario_autorizador_id" uuid,
	"origen" varchar(30) DEFAULT 'MANUAL' NOT NULL,
	"tipo_calculo" varchar(20) DEFAULT 'MONTO' NOT NULL,
	"cantidad" bigint DEFAULT 0 NOT NULL,
	"precio_unitario" bigint DEFAULT 0 NOT NULL,
	"descuento_total" bigint DEFAULT 0 NOT NULL,
	"porcentaje_efectivo" numeric(6, 2) DEFAULT 0 NOT NULL,
	"motivo" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "presentaciones_descuentos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid,
	"branch_id" uuid,
	"cliente_id" uuid,
	"presentacion_id" uuid NOT NULL,
	"tipo_calculo" varchar(20) DEFAULT 'MONTO' NOT NULL,
	"valor" numeric(12, 4) DEFAULT 0 NOT NULL,
	"cantidad_minima" numeric(12, 4) DEFAULT 1 NOT NULL,
	"aplica_en_tarifa_mayor" boolean DEFAULT false NOT NULL,
	"fecha_inicio" timestamp with time zone,
	"fecha_fin" timestamp with time zone,
	"motivo" text,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sire_sync_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"branch_id" uuid NOT NULL,
	"periodo" varchar(6) NOT NULL,
	"estado" varchar(30) DEFAULT 'EN_COLA' NOT NULL,
	"num_ticket" varchar(100),
	"total_descargados" integer DEFAULT 0 NOT NULL,
	"ingresados" integer DEFAULT 0 NOT NULL,
	"actualizados" integer DEFAULT 0 NOT NULL,
	"error_mensaje" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "caja_serie_correlativo" ADD CONSTRAINT "caja_serie_correlativo_tipo_comprobante_id_tipo_comprobante_id_fk" FOREIGN KEY ("tipo_comprobante_id") REFERENCES "public"."tipo_comprobante"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "caja_turno_pagos" ADD CONSTRAINT "caja_turno_pagos_caja_turno_id_caja_turnos_id_fk" FOREIGN KEY ("caja_turno_id") REFERENCES "public"."caja_turnos"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "caja_turnos_resumen" ADD CONSTRAINT "caja_turnos_resumen_caja_turno_id_caja_turnos_id_fk" FOREIGN KEY ("caja_turno_id") REFERENCES "public"."caja_turnos"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_caja_serie_correlativo_activas" ON "caja_serie_correlativo" USING btree ("branch_id","tipo_caja") WHERE (activo = true);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_caja_serie_correlativo_activo" ON "caja_serie_correlativo" USING btree ("activo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_caja_serie_correlativo_branch" ON "caja_serie_correlativo" USING btree ("branch_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_caja_serie_correlativo_identificador" ON "caja_serie_correlativo" USING btree ("identificador_caja");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_caja_serie_correlativo_tipo_caja" ON "caja_serie_correlativo" USING btree ("tipo_caja");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_caja_serie_correlativo_tipo_comprobante" ON "caja_serie_correlativo" USING btree ("tipo_comprobante_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_caja_serie_correlativo_tipo_serie_corr" ON "caja_serie_correlativo" USING btree ("tipo_comprobante_id","serie","correlativo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_caja_serie_correlativo_usuario" ON "caja_serie_correlativo" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_clientes_empresa" ON "clientes" USING btree ("empresa_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_clientes_email1" ON "clientes" USING btree ("email_1");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_clientes_email2" ON "clientes" USING btree ("email_2");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_clientes_email3" ON "clientes" USING btree ("email_3");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_clientes_estado_credito" ON "clientes" USING btree ("estado_credito");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_clientes_limite_saldo" ON "clientes" USING btree ("limite_credito_int","saldo_utilizado_int");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_clientes_tel1" ON "clientes" USING btree ("telefono_1");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_clientes_tel2" ON "clientes" USING btree ("telefono_2");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_clientes_tel3" ON "clientes" USING btree ("telefono_3");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_clientes_empresa_tipo_dni_num" ON "clientes" USING btree ("empresa_id","tipo_documento_id","numero_documento");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_proveedores_empresa_ruc" ON "proveedores" USING btree ("empresa_id","ruc");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_configuraciones_modulo" ON "configuraciones" USING btree ("modulo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_configuraciones_activo" ON "configuraciones" USING btree ("activo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_empresa_configuraciones_empresa" ON "empresa_configuraciones" USING btree ("empresa_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_empresa_configuraciones_configuracion" ON "empresa_configuraciones" USING btree ("configuracion_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_empresas_ruc" ON "empresas" USING btree ("ruc");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_notificaciones_branch" ON "notificaciones" USING btree ("branch_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_notificaciones_leido" ON "notificaciones" USING btree ("leido");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_notificaciones_usuario" ON "notificaciones" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_sucursales_empresa_id" ON "sucursales" USING btree ("empresa_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_sucursales_ruc" ON "sucursales" USING btree ("ruc");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tipo_afectacion_igv_activo" ON "tipo_afectacion_igv" USING btree ("activo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tipo_afectacion_igv_activo_tributo" ON "tipo_afectacion_igv" USING btree ("codigo_tributo","activo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tipo_afectacion_igv_descripcion" ON "tipo_afectacion_igv" USING btree ("descripcion");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tipo_afectacion_igv_tributo" ON "tipo_afectacion_igv" USING btree ("codigo_tributo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tipo_cambio_compra" ON "tipo_cambio" USING btree ("compra");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tipo_cambio_fecha_compra" ON "tipo_cambio" USING btree ("fecha","compra");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tipo_cambio_venta" ON "tipo_cambio" USING btree ("venta");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_codigos_detraccion_activo" ON "tipo_codigos_detraccion" USING btree ("activo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_codigos_detraccion_desc" ON "tipo_codigos_detraccion" USING btree ("descripcion");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_codigos_detraccion_porcentaje" ON "tipo_codigos_detraccion" USING btree ("porcentaje");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_codigos_detraccion_sunat" ON "tipo_codigos_detraccion" USING btree ("codigo_sunat");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_codigos_detraccion_sunat_activo" ON "tipo_codigos_detraccion" USING btree ("codigo_sunat","activo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tipo_tributos_ci" ON "tipo_tributos" USING btree ("codigo_internacional");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tipo_tributos_codigo" ON "tipo_tributos" USING btree ("codigo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tipo_tributos_codigo_nombre" ON "tipo_tributos" USING btree ("codigo","nombre");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tipo_tributos_id_codigo" ON "tipo_tributos" USING btree ("id","codigo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tipo_tributos_nombre" ON "tipo_tributos" USING btree ("nombre");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tipo_unidades_medida_codigo" ON "tipo_unidades_medida" USING btree ("codigo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tipo_unidades_medida_descripcion" ON "tipo_unidades_medida" USING btree ("descripcion");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tipo_unidades_medida_estado_codigo" ON "tipo_unidades_medida" USING btree ("estado","codigo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ubigeo_departamento" ON "ubigeo" USING btree ("departamento");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ubigeo_distrito" ON "ubigeo" USING btree ("distrito");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ubigeo_full" ON "ubigeo" USING btree ("departamento","provincia","distrito");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ubigeo_provincia" ON "ubigeo" USING btree ("provincia");--> statement-breakpoint
-- ============================================================================
-- Restricciones CHECK, Claves Foráneas e Índices Avanzados (Consolidado 0001..0015)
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
CREATE INDEX IF NOT EXISTS "idx_ventas_facturacion_listado"
  ON "ventas" ("branch_id", "tipo_comprobante_id", "fecha_emision" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_notas_credito_estado_sunat"
  ON "notas_credito" ("branch_id", "estado_sunat");
--> statement-breakpoint

-- 14. SIRE RCE Sync Jobs (0002)
CREATE INDEX IF NOT EXISTS "idx_sire_sync_jobs_branch_periodo"
  ON "sire_sync_jobs" ("branch_id", "periodo");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_sire_sync_jobs_created_at"
  ON "sire_sync_jobs" ("created_at" DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_compras_sire_comprobante"
  ON "compras_sire" ("branch_id", "proveedor_ruc", "tipo_comprobante", "serie", "correlativo");
--> statement-breakpoint

-- 15. Productos Proveedores Unicidad (0007)
CREATE UNIQUE INDEX IF NOT EXISTS "uq_productos_proveedores_rel"
  ON "productos_proveedores" ("IdProveedor", "IdProducto", COALESCE("presentacion_id", '00000000-0000-0000-0000-000000000000'::uuid));
--> statement-breakpoint

-- 16. Auditoría Ventas Descuentos (0010, 0012)
ALTER TABLE "auditoria_ventas_descuentos"
  ADD CONSTRAINT "fk_aud_ventas_desc_venta"
  FOREIGN KEY ("venta_id") REFERENCES "public"."ventas"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "auditoria_ventas_descuentos"
  ADD CONSTRAINT "fk_aud_ventas_desc_preventa"
  FOREIGN KEY ("preventa_id") REFERENCES "public"."pre_ventas"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "auditoria_ventas_descuentos"
  ADD CONSTRAINT "fk_aud_ventas_desc_token"
  FOREIGN KEY ("token_autorizacion_id") REFERENCES "public"."tokens_autorizacion"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_ventas_desc_empresa_branch_fecha"
  ON "auditoria_ventas_descuentos" ("empresa_id", "branch_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_ventas_desc_venta_id"
  ON "auditoria_ventas_descuentos" ("venta_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_ventas_desc_usuario_id"
  ON "auditoria_ventas_descuentos" ("usuario_id");
--> statement-breakpoint

-- 17. Descuentos Automáticos por Presentación (0011)
ALTER TABLE "presentaciones_descuentos"
  ADD CONSTRAINT "fk_pres_desc_presentacion"
  FOREIGN KEY ("presentacion_id") REFERENCES "public"."presentaciones"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "presentaciones_descuentos"
  ADD CONSTRAINT "fk_pres_desc_cliente"
  FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pres_desc_presentacion_activo"
  ON "presentaciones_descuentos" ("presentacion_id", "activo");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pres_desc_empresa_branch_activo"
  ON "presentaciones_descuentos" ("empresa_id", "branch_id", "activo");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pres_desc_cliente_activo"
  ON "presentaciones_descuentos" ("cliente_id", "presentacion_id", "activo")
  WHERE "cliente_id" IS NOT NULL;
--> statement-breakpoint

-- 18. Tokens de Autorización (0012, 0014)
ALTER TABLE "tokens_autorizacion"
  ADD CONSTRAINT "fk_tokens_autorizacion_usuario_dirigido"
  FOREIGN KEY ("usuario_dirigido_id") REFERENCES "public"."usuarios"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tokens_auth_empresa_activo"
  ON "tokens_autorizacion" ("empresa_id", "activo");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tokens_auth_token_upper"
  ON "tokens_autorizacion" (UPPER("token"), "activo");
--> statement-breakpoint

-- 19. Gobierno de Líneas de Crédito de Clientes (Fase 1)
CREATE INDEX IF NOT EXISTS "idx_clientes_activo"
  ON "clientes" ("activo");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auditoria_clientes_credito" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"accion" varchar(40) NOT NULL,
	"limite_anterior_int" bigint DEFAULT 0 NOT NULL,
	"limite_nuevo_int" bigint DEFAULT 0 NOT NULL,
	"estado_anterior" varchar(20),
	"estado_nuevo" varchar(20),
	"dias_max_anterior" integer DEFAULT 0 NOT NULL,
	"dias_max_nuevo" integer DEFAULT 0 NOT NULL,
	"cuotas_max_anterior" integer DEFAULT 0 NOT NULL,
	"cuotas_max_nuevo" integer DEFAULT 0 NOT NULL,
	"bloquear_vencidos_anterior" boolean DEFAULT false NOT NULL,
	"bloquear_vencidos_nuevo" boolean DEFAULT false NOT NULL,
	"dias_gracia_anterior" integer DEFAULT 0 NOT NULL,
	"dias_gracia_nuevo" integer DEFAULT 0 NOT NULL,
	"motivo" text NOT NULL,
	"metadata" jsonb,
	"ip_origen" varchar(45),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "auditoria_clientes_credito"
  ADD CONSTRAINT "fk_aud_cli_cred_empresa"
  FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "auditoria_clientes_credito"
  ADD CONSTRAINT "fk_aud_cli_cred_cliente"
  FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint
ALTER TABLE "auditoria_clientes_credito"
  ADD CONSTRAINT "fk_aud_cli_cred_usuario"
  FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_cli_cred_cliente_fecha"
  ON "auditoria_clientes_credito" ("cliente_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_aud_cli_cred_empresa"
  ON "auditoria_clientes_credito" ("empresa_id");
--> statement-breakpoint

-- 20. Módulo de Cotizaciones Comerciales
CREATE INDEX IF NOT EXISTS "idx_cotizaciones_branch_fecha"
  ON "cotizaciones" ("branch_id", "fecha_emision");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cotizaciones_cliente"
  ON "cotizaciones" ("cliente_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cotizaciones_estado"
  ON "cotizaciones" ("estado");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_cotizaciones_branch_serie_corr"
  ON "cotizaciones" ("branch_id", "serie", "correlativo");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_detalle_cotizaciones_cotizacion"
  ON "detalle_cotizaciones" ("cotizacion_id");
--> statement-breakpoint
ALTER TABLE "detalle_cotizaciones"
  ADD CONSTRAINT "fk_det_cot_cotizacion"
  FOREIGN KEY ("cotizacion_id") REFERENCES "public"."cotizaciones"("id") ON DELETE CASCADE ON UPDATE NO ACTION;