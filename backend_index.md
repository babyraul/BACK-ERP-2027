# 🗺️ Índice y Mapa de Referencia Técnica — Backend (SERVER_NUBE)

> **Documento:** Mapa conceptual, catálogo de endpoints, arquitectura modular DDD y variables de entorno.  
> **Proyecto:** pERP-2027 · Backend (`BACK`)  
> **Stack Principal:** Node.js (CommonJS) · Fastify v5 · Drizzle ORM · PostgreSQL 18 (`postgres.js`) · Zod v4 · fastify-type-provider-zod · @fastify/swagger · Vitest v5 · PM2 · node-cron · Nodemailer · Puppeteer · adm-zip  
> **Arquitectura:** Vertical Slice Architecture / Domain-Driven Design (DDD)

---

## 📋 Tabla de Contenidos
1. [Estructura del Árbol de Directorios](#1-estructura-del-árbol-de-directorios)
2. [Catálogo Exhaustivo de Endpoints de la API](#2-catálogo-exhaustivo-de-endpoints-de-la-api)
   - [2.1 Salud y Diagnóstico (`/api/health`)](#21-salud-y-diagnóstico-apihealth)
   - [2.2 Autenticación y Sesión (`/api/auth`)](#22-autenticación-y-sesión-apiauth)
   - [2.3 Usuarios y Accesos Multi-Tenant (`/api/usuarios`)](#23-usuarios-y-accesos-multi-tenant-apiusuarios)
   - [2.4 Empresas y Asignación de Módulos (`/api/empresas`)](#24-empresas-y-asignación-de-módulos-apiempresas)
   - [2.5 Sucursales (`/api/sucursales`)](#25-sucursales-apisucursales)
   - [2.6 Almacenes (`/api/almacenes`)](#26-almacenes-apialmacenes)
   - [2.7 Cajas, Turnos y Conciliación (`/api/cajas`)](#27-cajas-turnos-y-conciliación-apicajas)
   - [2.8 Catálogos Fijos SUNAT y Maestros (`/api/tipos-*`, `/api/categorias`, `/api/subcategorias`)](#28-catálogos-fijos-sunat-y-maestros-apitipos--apicategorias-apisubcategorias)
   - [2.9 Módulos del Sistema y Backfill (`/api/modulos`)](#29-módulos-del-sistema-y-backfill-apimodulos)
   - [2.10 Roles y Permisos Granulares (`/api/roles`)](#210-roles-y-permisos-granulares-apiroles)
   - [2.11 Permisos del Sistema y Permisos Especiales (`/api/permisos`)](#211-permisos-del-sistema-y-permisos-especiales-apipermisos)
   - [2.12 Clientes (`/api/clientes`)](#212-clientes-apiclientes)
   - [2.13 Productos y Catálogo Comercial (`/api/productos`)](#213-productos-y-catálogo-comercial-apiproductos)
   - [2.14 Proveedores (`/api/proveedores`)](#214-proveedores-apiproveedores)
   - [2.15 Control de Stock y Kárdex Físico (`/api/stock`)](#215-control-de-stock-y-kárdex-físico-apistock)
   - [2.16 Combos Promocionales (`/api/combos`)](#216-combos-promocionales-apicombos)
   - [2.17 Pre-Ventas (`/api/preventas`)](#217-pre-ventas-apipreventas-alias-apigespreventas)
   - [2.18 Ventas y Facturación (`/api/ventas`)](#218-ventas-y-facturación-apiventas-alias-apilistventas-apivender)
   - [2.19 Sincronización Servidor-a-Servidor (`/api/sync`)](#219-sincronización-servidor-a-servidor-apisync)
   - [2.20 Utilidades, Ubigeo y Consulta RUC/DNI (`/api/utils`)](#220-utilidades-ubigeo-y-consulta-rucdni-apiutils)
   - [2.21 Movimientos de Almacén y Transferencias (`/api/movalmacen`)](#221-movimientos-de-almacén-y-transferencias-apimovalmacen)
   - [2.22 Notificaciones In-App y WhatsApp Evolution API (`/api/notificaciones`)](#222-notificaciones-in-app-y-whatsapp-evolution-api-apinotificaciones)
   - [2.23 Cuentas por Pagar Centralizadas (`/api/cuepagar`)](#223-cuentas-por-pagar-centralizadas-apicuepagar-alias-apicuentas-por-pagar)
   - [2.24 Caja Chica Enterprise (`/api/caja-chica`)](#224-caja-chica-enterprise-apicaja-chica)
   - [2.25 Compras Enterprise y Conciliación SIRE (`/api/compras`)](#225-compras-enterprise-y-conciliación-sire-apicompras-alias-apilistcompras)
   - [2.26 Cuentas por Cobrar Centralizadas (`/api/cuecobrar`)](#226-cuentas-por-cobrar-centralizadas-apicuecobrar-alias-apicuentas-por-cobrar)
   - [2.27 Guías de Remisión Electrónica (`/api/guias`)](#227-guías-de-remisión-electrónica-apiguias-alias-apiguias-remision)
   - [2.28 Facturación Electrónica SUNAT / OSE (`/api/facturacion`)](#228-facturación-electrónica-sunat--ose-apifacturacion-alias-apilistfacturacion)
   - [2.29 Bancos y Cuentas Bancarias (`/api/bancos`)](#229-bancos-y-cuentas-bancarias-apibancos)
   - [2.30 Compras SIRE RCE SUNAT (`/api/compras-sire`)](#230-compras-sire-rce-sunat-apicompras-sire)
   - [2.31 Kárdex Tributario Valorizado 13.1 (`/api/kardex-tributario`)](#231-kárdex-tributario-valorizado-131-apikardex-tributario)
   - [2.32 Catálogo Proveedor – Producto (`/api/productos-proveedores`)](#232-catálogo-proveedor--producto-apiproductos-proveedores)
   - [2.33 Promociones y Descuentos (`/api/promociones`)](#233-promociones-y-descuentos-apipromociones)
   - [2.34 Tokens de Autorización (`/api/tokens-autorizacion`)](#234-tokens-de-autorización-apitokens-autorizacion)
   - [2.35 Dashboard y Reportes (`/api/reportes`)](#235-dashboard-y-reportes-apireportes)
   - [2.36 Correo Electrónico Integrado (`/api/email`)](#236-correo-electrónico-integrado-apiemail)
   - [2.37 Archivos Media y OpenAPI (`/api/media`, `/docs`)](#237-archivos-media-y-openapi-apimedia-docs)
   - [2.38 Cotizaciones Comerciales (`/api/cotizaciones`)](#238-cotizaciones-comerciales-apicotizaciones)
3. [Ubicación de Módulos, Controladores, Servicios y Repositorios](#3-ubicación-de-módulos-controladores-servicios-y-repositorios)
   - [3.1 Capa de Módulos de Dominio (`src/modules/`)](#31-capa-de-módulos-de-dominio-srcmodules)
   - [3.2 Regla de Negocio Crítica: Inactivación Visual (No Physical Delete)](#32-regla-de-negocio-crítica-inactivación-visual-no-physical-delete)
   - [3.3 Capa de Modelos y Base de Datos (`src/db/`)](#33-capa-de-modelos-y-base-de-datos-srcdb)
   - [3.4 Capa de Plugins Fastify (`src/plugins/`)](#34-capa-de-plugins-fastify-srcplugins)
   - [3.5 Capa de Workers en Segundo Plano (`src/workers/`)](#35-capa-de-workers-en-segundo-plano-srcworkers)
4. [Variables de Entorno Requeridas](#4-variables-de-entorno-requeridas)
5. [Mecanismos Clave de Seguridad y Arquitectura](#5-mecanismos-clave-de-seguridad-y-arquitectura)
6. [Referencias Técnicas Complementarias](#6-referencias-técnicas-complementarias)

---

## 1. Estructura del Árbol de Directorios

El siguiente diagrama detalla la jerarquía consolidada del backend bajo **Vertical Slice Architecture**:

```text
BACK/
├── .env                              # Variables de entorno activas (ignorado en git)
├── .env.example                      # Plantilla documentada de variables de entorno
├── .gitignore                        # Exclusiones de control de versiones
├── package.json                      # Metadatos del proyecto, dependencias y scripts npm
├── package-lock.json                 # Bloqueo de versiones determinista de dependencias
├── drizzle.config.js                 # Configuración de Drizzle Kit para PostgreSQL
├── ecosystem.config.js               # Configuración de despliegue en clúster para PM2
├── eslint.config.js                  # Configuración de ESLint (flat config para Node.js CommonJS)
├── server.js                         # Entrypoint HTTP e inicialización de workers en segundo plano
├── sync_permisos.js                  # Script de backfill CLI para sincronizar permisos de menús
├── run-init.sh                       # Script bash para creación y sembrado de la BD
├── db-seed.sql                       # Datos semilla (SuperAdmin, catálogos SUNAT, afectaciones)
├── AGENTS.md                         # Instrucciones y convenciones para agentes
├── ARQUITECTURA_ESCALABILIDAD.md     # Especificación de arquitectura DDD vertical y fases
├── HISTORIAL_MODULOS_PERMISOS.md     # Registro vivo de módulos desarrollados, migraciones y matriz RBAC
├── backend_index.md                  # Este documento de índice y arquitectura
├── README.md                         # Documento de bienvenida del backend
│
├── tests/                            # Pruebas automatizadas con Vitest
│   └── unit/
│       ├── auth_service.test.js              # Pruebas del servicio de autenticación y árbol de menú (buildTree)
│       ├── cajaChica.test.js                 # Pruebas de Caja Chica Enterprise (R89–R96)
│       ├── clientes.flow.test.js             # Pruebas de flujo CRUD, unicidad, baja lógica y reactivación de clientes (R17)
│       ├── compras.test.js                   # Pruebas de Compras Enterprise y SIRE (R40–R41, R65–R75, R86–R88)
│       ├── conciliacion.almacen_productos.test.js # Pruebas de conciliación de productos/presentaciones (R117, R122, R127, R135) e Idempotencia HTTP (R30/R113)
│       ├── cotizaciones.flow.test.js         # Pruebas de cotizaciones comerciales, vigencia, duplicación y conversión (R248–R251)
│       ├── crud.factory.test.js              # Pruebas del generador CRUD genérico con RBAC y RLS
│       ├── cuentasPorPagar.test.js           # Pruebas de Cuentas por Pagar Centralizadas (R64, R76–R86)
│       ├── db.pool.test.js                   # Pruebas de configuración y pool de conexión PostgreSQL
│       ├── guias.test.js                     # Pruebas de Guías de Remisión Electrónica (R181–R188)
│       ├── kardex.tributario.test.js         # Pruebas de Kárdex Tributario Valorizado PEPS/FIFO, Promedio Ponderado y PLE 13.1 (R97–R112)
│       ├── lineasCredito.flow.test.js        # Pruebas de líneas de crédito y auditoría en clientes/CxC (R173)
│       ├── notificaciones.engine.test.js     # Pruebas del motor de notificaciones In-App (R142–R148)
│       ├── promociones.flow.test.js          # Pruebas de promociones por presentación, descuentos y política libre (R243)
│       ├── rbac.permissions.test.js          # Pruebas de autorización RBAC dinámica por módulo
│       ├── rls.isolation.test.js             # Pruebas de aislamiento multi-tenant (RLS)
│       ├── usuarios.security.test.js         # Pruebas de jerarquía de niveles y seguridad en usuarios
│       ├── ventas.vender.flow.test.js        # Pruebas end-to-end del flujo de ventas, pagos mixtos, tokens y descuentos
│       ├── whatsapp.evolution.test.js        # Pruebas del cliente Evolution API y reglas WhatsApp (R149–R156)
│       └── zod.swagger.test.js               # Pruebas de validación Zod v4 y generación OpenAPI/Swagger
│
└── src/                              # Código fuente del servidor
    ├── app.js                        # Factoría Fastify y registro central de plugins/rutas
    │
    ├── core/                         # Módulos transversales y utilidades base del framework
    │   ├── crud.factory.js           # Generador automatizado de rutas CRUD estándar con RBAC y RLS
    │   ├── generic.service.js        # Servicio genérico reutilizable sobre tablas Drizzle ORM
    │   ├── idempotency.hook.js       # Middleware de idempotencia HTTP (Idempotency-Key + SHA-256)
    │   └── permissions.hook.js       # Hook preHandler recursivo para validación SQL de permisos
    │
    ├── db/                           # Capa de persistencia y esquemas ORM
    │   ├── index.js                  # Inicialización de Drizzle con cliente Postgres y esquemas
    │   ├── schema.js                 # Definición completa de tablas Drizzle (PostgreSQL 18)
    │   ├── relations.js              # Relaciones entre tablas Drizzle
    │   └── migrations/               # Migración consolidada (0000_initial_schema.sql) y meta/ (0000_snapshot.json, _journal.json)
    │
    ├── plugins/                      # Plugins modulares de Fastify
    │   ├── auth.js                   # Plugin JWT, decorators: authenticate, authenticateApiKey, authorize
    │   ├── cors.js                   # Configuración de CORS dinámico por orígenes permitidos
    │   ├── db.js                     # Conexión pool a PostgreSQL 18 con verificación al arranque
    │   ├── sensible.js               # Integración de @fastify/sensible (HTTP status helpers)
    │   └── swagger.js                # Documentación OpenAPI 3.0.3 / Swagger UI en /docs (Zod v4)
    │
    ├── routes/                       # Rutas transversales, hubs y catálogos fijos
    │   ├── email.routes.js           # Envío autenticado de correo electrónico (/api/email)
    │   ├── gestion.routes.js         # Hub agrupador administrativo (/api)
    │   ├── health.routes.js          # Diagnóstico de salud (/api/health)
    │   ├── media.routes.js           # Servicio público de imágenes respaldadas (/api/media)
    │   ├── sync.routes.js            # Sincronización servidor-a-servidor (/api/sync)
    │   └── tablasFijas.routes.js     # Catálogos SUNAT y maestros fijos (/api/tipos-*)
    │
    ├── utils/                        # Utilidades globales del servidor
    │   ├── cryptoSunat.js            # Cifrado/descifrado compatible con Fernet para credenciales SUNAT/OSE
    │   ├── factores.js               # Conversión de factores de precio (x100) y volumen (x1,000,000)
    │   ├── fechaLima.js              # Helper de fecha calendario YYYY-MM-DD en zona horaria America/Lima (R223)
    │   ├── Operaciones.js            # Utilidades de operaciones aritméticas/comerciales
    │   └── sunatConfig.js            # Configuración de entorno, flags y endpoints de Facturación Electrónica SUNAT/OSE
    │
    ├── services/                     # Servicios transversales de infraestructura
    │   ├── api_peru_service.js       # Consumo de API externa de RUC/DNI con fallback resiliente
    │   ├── auth_service.js           # Lógica de login, refresh, permisos O(1), conmutación de sede y árbol
    │   └── mediaStorage.service.js   # Almacenamiento dual local/remoto de imágenes de presentaciones (R245)
    │
    ├── workers/                      # Procesos en segundo plano iniciados por server.js
    │   ├── inventarioAlertasWorker.js   # Alertas de vencimientos de lotes, stock mínimo y purga (>90d)
    │   ├── kardexTributarioWorker.js    # Procesamiento asíncrono Outbox (SKIP LOCKED) PEPS / Promedio 13.1
    │   ├── preventasExpirationWorker.js # Expiración automática de preventas vencidas (1h / 3h)
    │   └── sunatWorker.js               # Transmisión automática de comprobantes pendientes y consulta de tickets de baja SUNAT/OSE
    │
    └── modules/                      # 🏛️ Vertical Slices / Dominios de Negocio (DDD)
        ├── auth/                     # Módulo de Autenticación y Sesiones
        │   └── auth.routes.js        # Rutas de login, refresh, logout, me, switch-branch y menu (lógica en src/services/auth_service.js)
        │
        ├── caja/                     # Dominio de Caja, Arqueos y Turnos
        │   ├── cajas.routes.js
        │   ├── controllers/
        │   │   └── cajas.controller.js
        │   ├── services/
        │   │   ├── cajas.service.js
        │   │   ├── aperturaTurno.service.js   # Caso de uso: Apertura atómica
        │   │   └── cierreTurno.service.js     # Caso de uso: Cierre analítico y arqueo
        │   └── repositories/
        │       └── cajas.repository.js
        │
        ├── cajaChica/                # Dominio de Caja Chica Enterprise (Fondos Fijos y Sesiones)
        │   ├── cajaChica.routes.js
        │   ├── controllers/
        │   │   └── cajaChica.controller.js
        │   ├── services/
        │   │   ├── cajaChica.service.js            # Fachada unificada
        │   │   ├── cajaChicaCajas.service.js       # Cajas chicas y categorías operativas
        │   │   ├── cajaChicaSesiones.service.js    # Sesiones, arqueo, reportes y auditoría
        │   │   ├── cajaChicaMovimientos.service.js # Egresos, ingresos, revisión y puente a Compras
        │   │   ├── cajaChicaVales.service.js       # Vales provisionales / entregas a rendir
        │   │   └── cajaChica.helpers.js            # Helpers de cierre, denominaciones y autorizaciones
        │   └── repositories/
        │       └── cajaChica.repository.js
        │
        ├── clientes/                 # Dominio de Clientes y Límites de Crédito
        │   ├── clientes.routes.js
        │   ├── controllers/
        │   │   └── clientes.controller.js
        │   ├── services/
        │   │   └── clientes.service.js
        │   └── repositories/
        │       └── clientes.repository.js
        │
        ├── combos/                   # Dominio de Combos Promocionales
        │   ├── combos.routes.js
        │   ├── controllers/
        │   │   └── combos.controller.js
        │   ├── services/
        │   │   └── combos.service.js
        │   └── repositories/
        │       └── combos.repository.js
        │
        ├── cotizaciones/             # Dominio de Cotizaciones Comerciales y Conversión a Venta (R248–R251)
        │   ├── cotizaciones.routes.js
        │   ├── controllers/
        │   │   └── cotizaciones.controller.js
        │   ├── services/
        │   │   └── cotizaciones.service.js
        │   └── repositories/
        │       └── cotizaciones.repository.js
        │
        ├── compras/                  # Dominio de Compras Enterprise y Conciliación SIRE SUNAT
        │   ├── compras.routes.js
        │   ├── sire.routes.js
        │   ├── controllers/
        │   │   ├── compras.controller.js
        │   │   └── sire.controller.js
        │   ├── jobs/
        │   │   └── sireSync.scheduler.js        # Cron job opcional con node-cron en America/Lima
        │   ├── services/
        │   │   ├── compras.service.js
        │   │   ├── pdfGeminiParser.service.js   # Extracción inteligente de comprobantes PDF vía Gemini AI
        │   │   ├── sireConfig.service.js        # Resolución de credenciales SIRE (PERFIL_SIRE_DEVOPS / sucursales)
        │   │   ├── sireParser.service.js        # Parseo de propuesta RCE (ZIP/TXT) y detección SPOT
        │   │   ├── sireSunat.service.js         # Cliente OAuth2 y flujo oficial de 4 pasos API SIRE SUNAT
        │   │   ├── sireSync.service.js          # Orquestación asíncrona, locks y UPSERT idempotente
        │   │   └── sunatScraper.service.js      # Descarga de PDF/XML desde SUNAT SOL con Puppeteer
        │   └── repositories/
        │       ├── compras.repository.js
        │       └── sire.repository.js
        │
        ├── cuentasPorCobrar/         # Dominio de Cuentas por Cobrar Centralizadas (Cuotas, Cobros, Extornos)
        │   ├── cuentasPorCobrar.routes.js
        │   ├── controllers/
        │   │   └── cuentasPorCobrar.controller.js
        │   ├── services/
        │   │   └── cuentasPorCobrar.service.js
        │   └── repositories/
        │       └── cuentasPorCobrar.repository.js
        │
        ├── cuentasPorPagar/          # Dominio de Cuentas por Pagar Centralizadas (Cuotas, Pagos, Extornos)
        │   ├── cuentasPorPagar.routes.js
        │   ├── controllers/
        │   │   └── cuentasPorPagar.controller.js
        │   ├── services/
        │   │   └── cuentasPorPagar.service.js
        │   └── repositories/
        │       └── cuentasPorPagar.repository.js
        │
        ├── facturacion/              # Dominio de Facturación Electrónica SUNAT / OSE (MiFacturaPerú)
        │   ├── facturacion.routes.js
        │   ├── controllers/
        │   │   └── facturacion.controller.js
        │   ├── services/
        │   │   ├── sunat.service.js           # Transmisión, reintentos, bajas y consulta de tickets SUNAT/OSE
        │   │   └── sunatPayload.builder.js    # Construcción de payloads JSON UBL/OSE y notas electrónicas
        │   └── repositories/
        │       └── facturacion.repository.js
        │
        ├── guias/                    # Dominio de Guías de Remisión Electrónica (GRE 09/31)
        │   ├── guias.routes.js
        │   ├── controllers/
        │   │   └── guias.controller.js
        │   ├── services/
        │   │   └── guias.service.js
        │   └── repositories/
        │       └── guias.repository.js
        │
        ├── kardexTributario/         # Dominio Independiente Kárdex Tributario Valorizado 13.1 SUNAT (R97–R112, R247)
        │   ├── kardexTributario.routes.js
        │   ├── controllers/
        │   │   └── kardexTributario.controller.js
        │   ├── services/
        │   │   └── kardexTributario.service.js    # Valorización PEPS / Promedio y PLE 13.1
        │   └── repositories/
        │       └── kardexTributario.repository.js
        │
        ├── manager/                  # Dominio de Gestión y Administración Enterprise
        │   ├── bancos.routes.js, empresas.routes.js, sucursales.routes.js, roles.routes.js, permisos.routes.js, modulos.routes.js, usuarios.routes.js, tokensAutorizacion.routes.js, utils.routes.js
        │   ├── controllers/
        │   │   ├── bancos.controller.js, empresas.controller.js, sucursales.controller.js, roles.controller.js, permisos.controller.js
        │   │   ├── modulos.controller.js, usuarios.controller.js
        │   ├── services/
        │   │   ├── bancos.service.js, empresas.service.js, sucursales.service.js, roles.service.js, permisos.service.js
        │   │   ├── modulos.service.js, usuarios.service.js
        │   └── repositories/
        │       ├── bancos.repository.js, empresas.repository.js, sucursales.repository.js, roles.repository.js, permisos.repository.js
        │       ├── modulos.repository.js, usuarios.repository.js
        │
        ├── movimientosAlmacen/       # Dominio de Movimientos de Almacén y Transferencias en Tránsito
        │   ├── movimientosAlmacen.routes.js
        │   ├── controllers/
        │   │   └── movimientosAlmacen.controller.js
        │   ├── services/
        │   │   ├── movimientosAlmacen.service.js
        │   │   └── procesamiento.service.js   # Caso de uso: Procesamiento atómico, despacho/recepción, CxP y auditoría
        │   └── repositories/
        │       └── movimientosAlmacen.repository.js
        │
        ├── notificaciones/           # Dominio de Notificaciones In-App + WhatsApp Evolution API + Email
        │   ├── notificaciones.routes.js
        │   ├── controllers/
        │   │   ├── notificaciones.controller.js
        │   │   └── whatsapp.controller.js
        │   ├── services/
        │   │   ├── email.service.js             # Envío de correos transaccionales vía Nodemailer
        │   │   ├── notificaciones.service.js
        │   │   ├── whatsapp.service.js
        │   │   └── evolutionClient.service.js   # Cliente HTTP resiliente para Evolution API v1/v2
        │   └── repositories/
        │       ├── notificaciones.repository.js
        │       └── whatsapp.repository.js
        │
        ├── productos/                # Dominio de Catálogo de Productos, Presentaciones y Carga Masiva
        │   ├── productos.routes.js
        │   ├── controllers/
        │   │   └── productos.controller.js
        │   ├── services/
        │   │   ├── productos.service.js
        │   │   ├── productos.domain.js       # Validador centralizado de matriz de flags y tarifas escalonadas (R206–R209)
        │   │   └── cargaMasivaProductos.service.js
        │   └── repositories/
        │       └── productos.repository.js
        │
        ├── productosProveedores/     # Dominio Catálogo y Análisis Proveedor – Producto (R235–R239)
        │   ├── productosProveedores.routes.js
        │   ├── controllers/
        │   │   └── productosProveedores.controller.js
        │   ├── services/
        │   │   └── productosProveedores.service.js
        │   └── repositories/
        │       └── productosProveedores.repository.js
        │
        ├── promociones/              # Dominio Promociones, Descuentos y Política Libre (R243)
        │   ├── promociones.routes.js
        │   ├── controllers/
        │   │   └── promociones.controller.js
        │   ├── services/
        │   │   └── promociones.service.js
        │   └── repositories/
        │       └── promociones.repository.js
        │
        ├── proveedores/              # Dominio de Proveedores
        │   ├── proveedores.routes.js
        │   ├── controllers/
        │   │   └── proveedores.controller.js
        │   ├── services/
        │   │   └── proveedores.service.js
        │   └── repositories/
        │       └── proveedores.repository.js
        │
        ├── reportes/                 # Dominio de Dashboard y Reportes Agregados en Servidor (R246)
        │   ├── reportes.routes.js
        │   └── services/
        │       └── reportes.service.js
        │
        ├── stock/                    # Dominio de Stock Operativo y Kárdex Físico
        │   ├── stock.routes.js
        │   ├── controllers/
        │   │   └── stock.controller.js
        │   ├── services/
        │   │   ├── stock.service.js
        │   │   ├── reinicioStock.service.js       # Caso de uso: Reinicio masivo a cero
        │   │   └── cargaMasiva.service.js         # Caso de uso: Inventario inicial por lotes
        │   └── repositories/
        │       ├── stock.repository.js
        │       └── kardex.repository.js
        │
        └── ventas/                   # Dominio de Ventas y Pre-Ventas
            ├── ventas.routes.js
            ├── preventas.routes.js
            ├── controllers/
            │   ├── ventas.controller.js
            │   └── preventas.controller.js
            ├── services/
            │   ├── ventas.service.js
            │   ├── registrarVenta.service.js  # Caso de uso: Emisión, cobro atómico y encolado Outbox
            │   ├── anularVenta.service.js     # Caso de uso: Anulación y reversión de stock
            │   └── preventas.service.js       # Caso de uso: Pedidos previos y combos
            └── repositories/
                ├── ventas.repository.js
                └── preventas.repository.js
```

---

## 2. Catálogo Exhaustivo de Endpoints de la API

### 2.1 Salud y Diagnóstico (`/api/health`)
*Archivo: `src/routes/health.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Pública | Ninguno | Diagnóstico de estado del proceso Node.js y latencia de conexión a PostgreSQL. |

---

### 2.2 Autenticación y Sesión (`/api/auth`)
*Módulo: `src/modules/auth/auth.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/login` | Pública | Ninguno | Inicio de sesión con usuario y password. Valida bloqueo por intentos y emite par JWT (`access_token` y `refresh_token`). |
| `POST` | `/api/auth/refresh` | Pública | Ninguno | Emisión de nuevo token de acceso a partir de un refresh token válido. |
| `GET` | `/api/auth/me` | Bearer JWT | Autenticado | Devuelve perfil del usuario activo, acceso actual, empresa y branch. |
| `POST` | `/api/auth/switch-branch` | Bearer JWT | Autenticado | Conmuta la sede activa del usuario, regenera el JWT con los nuevos permisos asignados. |
| `POST` | `/api/auth/sync-session` | Bearer JWT | Autenticado | Sincroniza en caliente permisos y configuraciones del JWT de la sesión activa sin re-login (`R246`). |
| `GET` | `/api/auth/menu` | Bearer JWT | Autenticado | Retorna el árbol recursivo de módulos y menús autorizados para la sesión actual. |
| `POST` | `/api/auth/logout` | Bearer JWT | Autenticado | Cierre de sesión e invalidación de token activo. |

---

### 2.3 Usuarios y Accesos Multi-Tenant (`/api/usuarios`)
*Módulo: `src/modules/manager/usuarios.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/usuarios` | Bearer JWT | `usuarios.ver` | Lista usuarios filtrados por RLS de empresa. |
| `GET` | `/api/usuarios/:id` | Bearer JWT | `usuarios.ver` | Obtiene el detalle de un usuario y sus accesos asignados. |
| `POST` | `/api/usuarios` | Bearer JWT | `usuarios.crear` | Crea un usuario con hashing bcrypt y asigna su acceso por defecto bajo jerarquía de nivel. |
| `PUT` | `/api/usuarios/:id` | Bearer JWT | `usuarios.editar` | Actualiza datos del usuario, password (si aplica) y roles respetando jerarquía. |
| `DELETE` | `/api/usuarios/:id` | Bearer JWT | `usuarios.eliminar` | **Inactivación visual:** Cambia `activo = false` en `usuarios` y `usuario_accesos`. |
| `GET` | `/api/usuarios/:id/accesos` | Bearer JWT | `usuarios.ver` | Lista accesos asignados (empresa, sucursal, rol) del usuario. |
| `POST` | `/api/usuarios/:id/accesos` | Bearer JWT | `usuarios.editar` | Asigna un nuevo acceso multi-tenant al usuario. |
| `PUT` | `/api/usuarios/:id/accesos/:accesoId` | Bearer JWT | `usuarios.editar` | Actualiza rol o estado de un acceso específico. |
| `DELETE` | `/api/usuarios/:id/accesos/:accesoId` | Bearer JWT | `usuarios.editar` | Inactiva/elimina un acceso específico del usuario. |

---

### 2.4 Empresas y Asignación de Módulos (`/api/empresas`)
*Módulo: `src/modules/manager/empresas.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/empresas` | Bearer JWT | `empresas.ver` | Lista empresas activas. SuperAdmin visualiza todas; tenant solo la suya. |
| `GET` | `/api/empresas/:id` | Bearer JWT | `empresas.ver` | Detalle de empresa con módulos habilitados. |
| `POST` | `/api/empresas` | Bearer JWT | `empresas.crear` | Crea empresa en transacción atómica generando automáticamente sucursal principal y almacén base. |
| `PUT` | `/api/empresas/:id` | Bearer JWT | `empresas.editar` | Actualiza datos fiscales y configuración de módulos asignados. |
| `DELETE` | `/api/empresas/:id` | Bearer JWT | `empresas.eliminar` | **Inactivación visual:** Cambia `activo = false` en la empresa y sus sedes vinculadas. |
| `GET` | `/api/empresas/:id/modulos` | Bearer JWT | `empresas.modulos` | Lista los módulos habilitados para la empresa. |
| `POST` | `/api/empresas/:id/modulos` | Bearer JWT | `empresas.modulos` | Asigna/sincroniza módulos habilitados para la empresa. |
| `GET` | `/api/empresas/:id/configuraciones` | Bearer JWT | `empresas.editar` / `empresas.modulos` | Obtiene flags y configuraciones activas de la empresa. |
| `POST` | `/api/empresas/:id/configuraciones` | Bearer JWT | `empresas.editar` / `empresas.modulos` | Asigna/actualiza configuraciones de la empresa. |

*Nota: Además, `src/routes/gestion.routes.js` expone el catálogo maestro `/api/configuraciones` (`buildCrudRoutes` con permisos `empresas.ver` / `empresas.editar` / `empresas.eliminar`).*

---

### 2.5 Sucursales (`/api/sucursales`)
*Módulo: `src/modules/manager/sucursales.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/sucursales` | Bearer JWT | `sucursales.ver` | Lista sucursales por empresa con credenciales SIRE y ubigeo. |
| `GET` | `/api/sucursales/:id` | Bearer JWT | `sucursales.ver` | Detalle de una sucursal específica. |
| `POST` | `/api/sucursales` | Bearer JWT | `sucursales.crear` | Registra atómicamente una nueva sucursal y su almacén principal por defecto (`ALMACÉN <SUCURSAL>`, `ALM01`, `R230`). |
| `PUT` | `/api/sucursales/:id` | Bearer JWT | `sucursales.editar` | Actualiza datos de la sucursal y configuración SIRE SUNAT. |
| `DELETE` | `/api/sucursales/:id` | Bearer JWT | `sucursales.eliminar` | **Inactivación visual:** Cambia `activo = false` en la sucursal. |

---

### 2.6 Almacenes (`/api/almacenes`)
*Hub: `src/routes/gestion.routes.js` (`buildCrudRoutes` con `requireAdmin: true`)*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/almacenes` | Bearer JWT | Admin (`requireAdmin`) | Lista almacenes físicos por sucursal. |
| `GET` | `/api/almacenes/:id` | Bearer JWT | Admin (`requireAdmin`) | Obtiene el detalle de un almacén. |
| `POST` | `/api/almacenes` | Bearer JWT | Admin (`requireAdmin`) | Registra un nuevo almacén. |
| `PUT` | `/api/almacenes/:id` | Bearer JWT | Admin (`requireAdmin`) | Actualiza nombre, dirección o estado del almacén. |
| `DELETE` | `/api/almacenes/:id` | Bearer JWT | Admin (`requireAdmin`) | Eliminación/inactivación vía `generic.service`. |

---

### 2.7 Cajas, Turnos y Conciliación (`/api/cajas`)
*Módulo: `src/modules/caja/cajas.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/cajas` | Bearer JWT | `caja.ver` / `cajas.ver` | Lista series de facturación y correlativos por caja/sucursal. |
| `GET` | `/api/cajas/configuradas` | Bearer JWT | `cajas.ver` / `caja.ver` | Agrupación estructurada de cajas físicas, series activas y asignación multi-usuario (`usuarios_asignados`, `R232`). |
| `GET` | `/api/cajas/validar-serie` | Bearer JWT | `caja.ver` / `caja.crear` / `caja.editar` | Valida disponibilidad y unicidad de serie por tipo de comprobante y sucursal. |
| `GET` | `/api/cajas/validar-identificador` | Bearer JWT | `caja.ver` / `caja.crear` / `caja.editar` | Valida unicidad en tiempo real de `identificador_caja` a nivel de sucursal y empresa (`R233`). |
| `POST` | `/api/cajas` | Bearer JWT | `caja.crear` | Registra una serie y correlativo asignado a caja. |
| `PUT` | `/api/cajas/:id` | Bearer JWT | `caja.editar` | Actualiza parámetros de la serie de caja. |
| `PATCH` | `/api/cajas/grupo/estado` | Bearer JWT | `caja.eliminar` / `caja.editar` | Inactiva o reactiva en bloque todas las series agrupadas de una caja física (`identificador_caja`). |
| `DELETE` | `/api/cajas/:id` | Bearer JWT | `caja.eliminar` | **Inactivación visual:** Cambia `activo = false` en la serie. |
| `GET` | `/api/cajas/turnos` | Bearer JWT | `cajas.ver` | Listado histórico de turnos con montos formateados. |
| `GET` | `/api/cajas/turnos/abiertos` | Bearer JWT | `caja.listar_cajas_abiertas` | Lista sesiones activas (`ABIERTA`) de la sucursal actual (`identificador_caja`, responsable y apertura, `R218`). |
| `GET` | `/api/cajas/turnos/activo` | Bearer JWT | `cajas.ver` / `vender.ver` / `vender.crear` / `movalmacen.ver` / `movalmacen.procesar` | Consulta el turno abierto del usuario actual; enmascara `monto_sistema` y totales teóricos mientras esté `'ABIERTA'` sin `caja.ver_totales_cierre` (`R213`). |
| `GET` | `/api/cajas/turnos/:id` | Bearer JWT | `cajas.ver` | Detalle analítico del turno (ventas, pagos, arqueos, resumen) aplicando Cierre a Ciegas en backend si permanece `'ABIERTA'` (`R213`). |
| `GET` | `/api/cajas/turnos/:id/auditoria` | Bearer JWT | `cajas.ver` | Consulta la bitácora inmutable `auditoria_caja_turnos` con enmascaramiento de saldos si el turno está `'ABIERTA'` y falta `caja.ver_totales_cierre` (`R215`). |
| `POST` | `/api/cajas/turnos/apertura` | Bearer JWT | `caja.aperturar_caja` | **Apertura de turno:** Inserción atómica en `caja_turnos`, `caja_turnos_resumen` y `caja_turno_pagos`; valida asignación multi-usuario (`R232`, `R217`). **Exige `Idempotency-Key` (`R211`).** |
| `GET` | `/api/cajas/turnos/:id/movimientos` | Bearer JWT | `cajas.ver` | Lista ingresos y egresos manuales de efectivo. |
| `POST` | `/api/cajas/turnos/:id/movimientos` | Bearer JWT | `cajas.crear` / `cajas.editar` | Registra movimiento manual con bloqueo `FOR UPDATE`, validación de saldo disponible y desglose de arqueo. **Exige `Idempotency-Key` (`R211`).** |
| `POST` | `/api/cajas/movimientos/:movimientoId/anular` | Bearer JWT | `cajas.editar` / `cajas.crear` | Anulación lógica de movimiento manual (`motivo_anulacion` obligatorio, `FOR UPDATE`, bloquea vínculos con Caja Chica/CxP/CxC, `R212`). **Exige `Idempotency-Key` (`R211`).** |
| `GET` | `/api/cajas/movimientos/:movimientoId/arqueo` | Bearer JWT | `cajas.ver` | Obtiene el conteo de billetes/monedas del movimiento. |
| `GET` | `/api/cajas/turnos/:id/arqueos` | Bearer JWT | `cajas.ver` | Lista arqueos físicos realizados en el turno. |
| `POST` | `/api/cajas/turnos/:id/cierre` | Bearer JWT | `cajas.editar` / `cajas.crear` | **Cierre y Conciliación:** Cierre condicional `WHERE estado = 'ABIERTA'`, valida `VAL-DUR-02`, exige `resolucion_diferencia` ante diferencias (`R214`), genera resumen fiscal y asienta denominaciones. **Exige `Idempotency-Key` (`R211`).** |

---

### 2.8 Catálogos Fijos SUNAT y Maestros (`/api/tipos-*`, `/api/categorias`, `/api/subcategorias`)
*Tablas Fijas: `src/routes/tablasFijas.routes.js` · Categorías: `src/routes/gestion.routes.js`*

Todos usan `buildCrudRoutes(..., { publicRead: true })` (lectura autenticada sin permiso específico; escritura con RBAC estándar):

| Método | Endpoint Base | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET/POST/PUT/DELETE` | `/api/tipos-comprobante` | Bearer JWT | Lectura: Autenticado | Catálogo SUNAT (01 Factura, 03 Boleta, 07 NC, 08 ND, 09 Guía, VL Vale). |
| `GET/POST/PUT/DELETE` | `/api/tipos-documento`, `/api/tipos-afectacion-igv`, `/api/tipos-unidades-medida`, `/api/tipos-moneda`, `/api/tipos-metodo-pago`, `/api/tipos-pago`, `/api/tipos-operacion`, `/api/tipos-tributos`, `/api/tipos-existencia`, `/api/tipos-impuesto`, `/api/tipos-factores`, `/api/tipos-stock`, `/api/tipos-motivo-traslado`, `/api/tipos-detraccion`, `/api/tipos-cambio` | Bearer JWT | Lectura: Autenticado | Catálogos maestros y tablas fijas SUNAT expuestos por `tablasFijas.routes.js`. |
| `GET/POST/PUT/DELETE` | `/api/categorias`, `/api/subcategorias` | Bearer JWT | Lectura: Autenticado | Catálogos de categorías y subcategorías de productos (`gestion.routes.js`). |

---

### 2.9 Módulos del Sistema y Backfill (`/api/modulos`)
*Módulo: `src/modules/manager/modulos.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/modulos` | Bearer JWT | `roles.ver` o SuperAdmin | Lista módulos en orden jerárquico / árbol para asignación de permisos. |
| `GET` | `/api/modulos/:id` | Bearer JWT | SuperAdmin (`es_super_admin`) | Obtiene el detalle de un módulo específico. |
| `POST` | `/api/modulos` | Bearer JWT | SuperAdmin (`es_super_admin`) | Crea módulo o acción e inserta automáticamente permisos CRUD asociados. |
| `PUT` | `/api/modulos/:id` | Bearer JWT | SuperAdmin (`es_super_admin`) | Actualiza nombre, ruta, icono o posición en el menú. |
| `DELETE` | `/api/modulos/:id` | Bearer JWT | SuperAdmin (`es_super_admin`) | **Inactivación visual:** Cambia `activo = false` en cascada. |
| `POST` | `/api/modulos/sync-permisos` | Bearer JWT | SuperAdmin (`es_super_admin`) | Backfill de permisos CRUD para menús existentes. |

---

### 2.10 Roles y Permisos Granulares (`/api/roles`)
*Módulo: `src/modules/manager/roles.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/roles` | Bearer JWT | `roles.ver` | Lista roles de la empresa respetando jerarquía de nivel. |
| `GET` | `/api/roles/:id` | Bearer JWT | `roles.ver` | Detalle del rol y array de `permisos_ids` asignados. |
| `POST` | `/api/roles` | Bearer JWT | `roles.crear` | Crea rol con validación de nivel de jerarquía y asigna permisos. |
| `PUT` | `/api/roles/:id` | Bearer JWT | `roles.editar` | Actualiza datos del rol y sincroniza tabla `rol_permisos`. |
| `DELETE` | `/api/roles/:id` | Bearer JWT | `roles.eliminar` | **Inactivación visual:** Cambia `activo = false` (impide borrar roles del sistema). |
| `GET` | `/api/roles/:id/permisos` | Bearer JWT | `roles.ver` | Lista permisos asignados al rol. |
| `POST` | `/api/roles/:id/permisos` | Bearer JWT | `roles.editar` | Asigna/sincroniza permisos del rol. |

---

### 2.11 Permisos del Sistema y Permisos Especiales (`/api/permisos`)
*Módulo: `src/modules/manager/permisos.routes.js` (`R10B`)*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/permisos` y `/:id` | Bearer JWT | `roles.ver` | Catálogo enriquecido de permisos (`es_especial`, `modulo_codigo`, `roles_asignados`, filtros `modulo_id`, `solo_especiales`, `q`). |
| `POST` | `/api/permisos` | Bearer JWT | `roles.editar` | Registra un permiso especial validando formato `<prefijo>.<accion>` y unicidad (`HTTP 409`). |
| `POST` | `/api/permisos/sync-especiales` | Bearer JWT | `roles.editar` | Sincroniza idempotentemente en BD el catálogo oficial de permisos especiales del ERP. |
| `PUT` | `/api/permisos/:id` | Bearer JWT | `roles.editar` | Actualiza nombre/descripción (protege código y módulo de los 4 permisos CRUD base). |
| `DELETE` | `/api/permisos/:id` | Bearer JWT | `roles.eliminar` / `roles.editar` | Elimina permisos especiales limpiando `rol_permisos` y `usuario_permisos` en transacción (bloquea borrar CRUD base). |

---

### 2.12 Clientes (`/api/clientes`)
*Módulo: `src/modules/clientes/clientes.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/clientes` | Bearer JWT | `clientes.ver` | Listado de clientes con RLS, cálculo de crédito disponible y filtros. |
| `GET` | `/api/clientes/:id` | Bearer JWT | `clientes.ver` | Obtiene cliente específico con desglose de saldo utilizado y disponible. |
| `POST` | `/api/clientes` | Bearer JWT | `clientes.crear` | Registra cliente validando unicidad de documento y convirtiendo montos a céntimos. |
| `PUT` | `/api/clientes/:id` | Bearer JWT | `clientes.editar` | Actualiza datos de contacto y condiciones comerciales de crédito. |
| `PATCH` | `/api/clientes/:id/reactivar` | Bearer JWT | `clientes.editar` | Reactiva un cliente suspendido (`activo = true`) preservando su `estado_credito` (`R17`). |
| `DELETE` | `/api/clientes/:id` | Bearer JWT | `clientes.eliminar` | **Inactivación visual:** Asigna `activo = false` preservando `estado_credito`; bloquea (`HTTP 409`) si `saldo_utilizado_int > 0` y protege al cliente genérico `VARIOS` (`HTTP 403`, `R17`). |

---

### 2.13 Productos y Catálogo Comercial (`/api/productos`)
*Módulo: `src/modules/productos/productos.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/productos` | Bearer JWT | `productos.ver` | Lista productos con sus presentaciones y stocks por sede en tiempo real. |
| `GET` | `/api/productos/precios` | Bearer JWT | `precios.ver` / `productos.ver` | Lista precios por presentación para el consultador rápido de precios. |
| `GET` | `/api/productos/carga-masiva/catalogos` | Bearer JWT | `productos.carga_masiva` | Retorna almacenes activos, unidades, categorías, subcategorías, tipos de existencia y afectación IGV para la plantilla Excel. |
| `POST` | `/api/productos/carga-masiva/validar` | Bearer JWT | `productos.carga_masiva` | Simulación (dry-run) de carga masiva: valida reglas, conciliación de catálogos y retorna filas válidas vs rechazadas con detalle. |
| `POST` | `/api/productos/carga-masiva` | Bearer JWT | `productos.carga_masiva` | Ejecuta creación atómica de filas válidas con código autogenerado (`P0000001`) y stock inicial opcional en Kárdex. Soporta `Idempotency-Key`. |
| `GET` | `/api/productos/:id` | Bearer JWT | `productos.ver` | Detalle completo de producto y desglose de presentaciones comerciales. |
| `GET` | `/api/productos/:id/kardex` | Bearer JWT | `productos.ver` | Consulta kárdex histórico de movimientos del producto. |
| `POST` | `/api/productos` | Bearer JWT | `productos.crear` | Crea producto y presentaciones en transacción atómica con validación de código de barras. |
| `PUT` | `/api/productos/:id` | Bearer JWT | `productos.editar` | Actualiza cabecera de producto y sincroniza presentaciones. |
| `DELETE` | `/api/productos/:id` | Bearer JWT | `productos.eliminar` | **Inactivación visual:** Cambia `activo = false` en `productos` y `presentaciones`. |
| `POST` | `/api/productos/:id/presentaciones/:presentacionId/imagen` | Bearer JWT | `productos.editar` | Sube imagen de presentación en base64 (máx. 5 MB, valida MIME y magic bytes) con respaldo local y replicación externa opcional (`R245`). |
| `DELETE` | `/api/productos/:id/presentaciones/:presentacionId/imagen` | Bearer JWT | `productos.editar` | Elimina respaldo local y copia externa (si aplica) de la imagen de la presentación (`R245`). |

---

### 2.14 Proveedores (`/api/proveedores`)
*Módulo: `src/modules/proveedores/proveedores.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/proveedores` | Bearer JWT | `proveedores.ver` | Lista proveedores con joins a tabla `ubigeo`. |
| `GET` | `/api/proveedores/:id` | Bearer JWT | `proveedores.ver` | Detalle individual de proveedor. |
| `POST` | `/api/proveedores` | Bearer JWT | `proveedores.crear` | Registra proveedor validando formato y unicidad de RUC. |
| `PUT` | `/api/proveedores/:id` | Bearer JWT | `proveedores.editar` | Actualiza datos comerciales y contacto del proveedor. |
| `DELETE` | `/api/proveedores/:id` | Bearer JWT | `proveedores.eliminar` | **Inactivación visual:** Cambia `activo = false`. |

---

### 2.15 Control de Stock y Kárdex Físico (`/api/stock`)
*Módulo: `src/modules/stock/stock.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/stock` | Bearer JWT | `stock.ver` / `kardexprod.ver` | Consulta consolidada de saldos en `stock_actual` formateada con factores visuales. |
| `GET` | `/api/stock/kardex` | Bearer JWT | `stock.ver_kardex` / `kardexprod.ver` | Historial de movimientos físicos de inventario (entradas, salidas, ajustes, ventas, compras). |
| `POST` | `/api/stock/ajuste` | Bearer JWT | `stock.crear` / `stock.editar` / `kardexprod.*` | Registra movimiento manual de ajuste de stock (Entrada/Salida). Soporta `Idempotency-Key`. |
| `POST` | `/api/stock/reiniciar-masivo` | Bearer JWT | `stock.editar` / `kardexprod.editar` | **Reinicio de Stock:** Asienta en cero el stock actual y registra compensación en Kárdex. Soporta `Idempotency-Key`. |
| `POST` | `/api/stock/carga-masiva` | Bearer JWT | `stock.crear` / `stock.editar` / `kardexprod.*` | **Carga Masiva:** Importación por lotes de saldos iniciales en presentación principal. Soporta `Idempotency-Key`. |

*Nota: Las rutas del Kárdex Tributario Valorizado Formato 13.1 SUNAT se movieron al módulo independiente `/api/kardex-tributario` (ver sección 2.31).*

---

### 2.16 Combos Promocionales (`/api/combos`)
*Módulo: `src/modules/combos/combos.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/combos` | Bearer JWT | `combos.ver` | Listado de combos con stock virtual dinámico calculado a partir de componentes. |
| `GET` | `/api/combos/:id` | Bearer JWT | `combos.ver` | Detalle del combo con desglose de sub-productos y fórmulas de precio. |
| `POST` | `/api/combos` | Bearer JWT | `combos.crear` | Registra combo virtual, crea presentación principal y asienta componentes en `combo_detalles`. |
| `PUT` | `/api/combos/:id` | Bearer JWT | `combos.editar` | Actualiza cabecera del combo y sustituye componentes atómicamente. |
| `PATCH` | `/api/combos/:id` | Bearer JWT | `combos.editar` | Alterna estado activo/inactivo del combo. |
| `DELETE` | `/api/combos/:id` | Bearer JWT | `combos.eliminar` | **Inactivación visual:** Cambia `activo = false` en combo y sus presentaciones. |

---

### 2.17 Pre-Ventas (`/api/preventas`, alias `/api/gespreventas`)
*Módulo: `src/modules/ventas/preventas.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/preventas` | Bearer JWT | `fastify.authorize` (`preventas.ver` / `gespreventas.ver` / `ventas.ver`) | Lista preventas de la sucursal (por defecto en estado `PENDIENTE`). |
| `GET` | `/api/preventas/:id` | Bearer JWT | `fastify.authorize` | Detalle completo de preventa con ítems y desglose previsto de combos. |
| `POST` | `/api/preventas` | Bearer JWT | `fastify.authorize` | Genera pedido previo sin afectar stock físico y registra `combo_detalle_pre_ventas`. |
| `PUT` | `/api/preventas/:id` | Bearer JWT | `fastify.authorize` | Modifica preventa mientras mantenga estado `PENDIENTE`. |
| `DELETE` | `/api/preventas/:id` | Bearer JWT | `fastify.authorize` | **Inactivación visual:** Actualiza `estado = 'ANULADO'` impidiendo borrado físico. |

---

### 2.18 Ventas y Facturación (`/api/ventas`, alias `/api/listventas`, `/api/vender`)
*Módulo: `src/modules/ventas/ventas.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/ventas` | Bearer JWT | `fastify.authorize` | Listado histórico de ventas con filtros de fecha, tipo de comprobante, cliente, búsqueda y `excluir_vales` (`listventas.incluir_vales`, `R220`). |
| `GET` | `/api/ventas/descuentos-predefinidos/:presentacionId` | Bearer JWT | `vender.ver` / `ventas.ver` / `facturacion.ver` / `listventas.ver` | Consulta la promoción/descuento predefinido vigente aplicable a la presentación (acepta `?cliente_id=<uuid>`, priorizando Cliente+Presentación sobre General y sede sobre regla global, `R243`). |
| `GET` | `/api/ventas/:id` | Bearer JWT | `fastify.authorize` | Consulta detallada de venta con desglose tributario, métodos de pago y combo detalle. |
| `POST` | `/api/ventas` | Bearer JWT | `fastify.authorize` | **Emisión y Cobro Atómico:** Bloqueo `FOR UPDATE` de serie/correlativo, matriz de flags (`R206`–`R209`), tarifas escalonadas (`ventas.aplicar_tarifa_sin_minimo`, `R208`), validaciones fiscales SUNAT ($\ge 700$), configuraciones de empresa (`VENDER_CON_STOCK_NEGATIVO`, `VENTAS_OCULTAR_BOTON_VALE`, `R222`, `R234`), turno de caja activo, descuento de stock, encolado en `kardex_tributario_outbox`, pagos y cierre de preventa. Soporta `Idempotency-Key`. |
| `POST` | `/api/ventas/:id/anular` | Bearer JWT | `ventas.anular` / `facturacion.eliminar` / `listventas.eliminar` / `vender.eliminar` | **Anulación y Reversión:** Marca `estado = 'ANULADO'`, restituye atómicamente el stock en `stock_actual` y `stock` (Kárdex `tipo_mov: 1 = Entrada`) y encola reversión tributaria. Soporta `Idempotency-Key`. |

---

### 2.19 Sincronización Servidor-a-Servidor (`/api/sync`)
*Archivo: `src/routes/sync.routes.js` (actualmente en estado stub con `// TODO: DB`)*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/sync/push` | API Key (`x-api-key`) | Servidor Nube/Local | Contrato preparado para aplicar modificaciones locales (Last-Write-Wins); pendiente de implementación en BD. |
| `GET` | `/api/sync/pull` | API Key (`x-api-key`) | Servidor Nube/Local | Contrato preparado para descargar cambios desde `?since=<timestamp>`; actualmente devuelve array vacío. |
| `GET` | `/api/sync/status` | Bearer JWT | Autenticado | Informa estado base (`idle`) y frecuencia configurada del motor de sincronización. |

---

### 2.20 Utilidades, Ubigeo y Consulta RUC/DNI (`/api/utils`)
*Archivo: `src/modules/manager/utils.routes.js`* · *Servicio: `src/services/api_peru_service.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/utils/ubigeo` | Bearer JWT | Autenticado | Devuelve el catálogo completo de `ubigeo` ordenado por departamento, provincia y distrito. |
| `GET` | `/api/utils/consulta-documento/:tipo/:numero` | Bearer JWT | Autenticado | Consulta en tiempo real los datos oficiales de un RUC (SUNAT) o DNI (RENIEC) con fallback automático. |

---

### 2.21 Movimientos de Almacén y Transferencias (`/api/movalmacen`)
*Módulo: `src/modules/movimientosAlmacen/movimientosAlmacen.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/movalmacen` | Bearer JWT | `movalmacen.ver` | Lista movimientos de almacén con filtros por rango de fechas, almacén y estado. |
| `GET` | `/api/movalmacen/catalogos` | Bearer JWT | `movalmacen.ver` | Obtiene catálogos auxiliares requeridos para el registro de movimientos (almacenes, tipos, etc.). |
| `GET` | `/api/movalmacen/:id` | Bearer JWT | `movalmacen.ver` | Obtiene la cabecera y el detalle completo de ítems de un movimiento de almacén. |
| `GET` | `/api/movalmacen/:id/auditoria` | Bearer JWT | `movalmacen.ver` | Consulta la trazabilidad y auditoría del procesamiento del movimiento (`auditoria_movimiento_stock`). |
| `POST` | `/api/movalmacen` | Bearer JWT | `movalmacen.crear` | Crea la cabecera de un nuevo movimiento de almacén (`tipo_movimiento` 1=Entrada / 2=Salida). |
| `POST` | `/api/movalmacen/desde-compra/:compraId` | Bearer JWT | `movalmacen.crear` | Genera automáticamente un movimiento de recepción en almacén a partir de una compra registrada. |
| `PUT` / `PATCH` | `/api/movalmacen/:id` | Bearer JWT | `movalmacen.editar` | Actualiza datos de la cabecera de un movimiento pendiente. |
| `DELETE` | `/api/movalmacen/:id` | Bearer JWT | `movalmacen.eliminar` | **Inactivación visual:** Cambia `estado = 'Anulado'` (impide anular movimientos ya procesados o anulados). |
| `POST` | `/api/movalmacen/:id/detalles` | Bearer JWT | `movalmacen.crear` | Agrega un ítem de detalle (producto, presentación, lote/serie, cantidad, tipo de transacción) al movimiento. |
| `PUT` | `/api/movalmacen/:id/detalles/bulk` | Bearer JWT | `movalmacen.editar` | Actualización masiva en lote de ítems de detalle del movimiento. |
| `DELETE` | `/api/movalmacen/:id/detalles/:detId` | Bearer JWT | `movalmacen.eliminar` | Elimina un ítem de detalle de un movimiento aún no procesado. |
| `POST` | `/api/movalmacen/:id/procesar` | Bearer JWT | `movalmacen.procesar` | **Procesamiento Atómico:** Ejecuta impacto definitivo en stock/lotes/Kárdex, encola Outbox Tributario y genera `cuentas_por_pagar` si aplica. Soporta `Idempotency-Key`. |
| `POST` | `/api/movalmacen/:id/despachar` | Bearer JWT | `movalmacen.procesar` | **Despacho de Transferencia:** Descuenta stock del almacén origen y coloca la mercadería en estado de tránsito. Soporta `Idempotency-Key`. |
| `POST` | `/api/movalmacen/:id/recepcionar` | Bearer JWT | `movalmacen.aprobar` / `movalmacen.procesar` | **Recepción de Transferencia:** Confirma ingreso físico de mercadería en tránsito en el almacén destino. Soporta `Idempotency-Key`. |
| `POST` | `/api/movalmacen/:id/revertir-transito` | Bearer JWT | `movalmacen.aprobar` / `movalmacen.eliminar` | **Reversión de Tránsito:** Revierte atómicamente una transferencia en tránsito restituyendo stock al almacén origen. Soporta `Idempotency-Key`. |

---

### 2.22 Notificaciones In-App y WhatsApp Evolution API (`/api/notificaciones`)
*Módulo: `src/modules/notificaciones/notificaciones.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/notificaciones/webhook/evolution` | API Key Webhook | `timingSafeEqual` | Webhook receptor de eventos de estado de entrega/lectura desde Evolution API v1/v2. |
| `GET` | `/api/notificaciones` | Bearer JWT | Autenticado | Lista las notificaciones in-app del usuario y sede activos (filtros `leido`, `tipo`, `limit`, `offset`). |
| `GET` | `/api/notificaciones/resumen` | Bearer JWT | Autenticado | Retorna el conteo resumido de notificaciones no leídas del usuario actual. |
| `POST` | `/api/notificaciones/marcar-todas-leidas` | Bearer JWT | Autenticado | Marca todas las notificaciones del usuario en la sede actual como leídas. |
| `POST` | `/api/notificaciones/:id/marcar-leida` | Bearer JWT | Autenticado | Marca una notificación específica del usuario como leída. |
| `POST` | `/api/notificaciones/evaluar-inventario` | Bearer JWT | `stock.ver` / `movalmacen.ver` | Dispara bajo demanda la evaluación de alertas de stock mínimo, quiebres y vencimiento de lotes. |
| `GET` | `/api/notificaciones/envios` | Bearer JWT | Autenticado | Lista el monitor e historial de envíos WhatsApp con filtros de estado, fechas y búsqueda. |
| `GET` | `/api/notificaciones/envios/resumen` | Bearer JWT | Autenticado | Métricas agrupadas de la cola de envíos WhatsApp (pendientes, enviados, entregados, fallidos). |
| `POST` | `/api/notificaciones/envios/procesar-cola` | Bearer JWT | Autenticado | Procesa lote pendiente de la cola de envíos WhatsApp hacia Evolution API. |
| `POST` | `/api/notificaciones/envios/sincronizar-pendientes` | Bearer JWT | Autenticado | Sincroniza estados pendientes consultando activamente la instancia de Evolution API. |
| `POST` | `/api/notificaciones/envios/:id/reintentar` | Bearer JWT | Autenticado | Reintenta un envío fallido validando que el comprobante origen no esté `ANULADO`. |
| `POST` | `/api/notificaciones/envios/:id/cancelar` | Bearer JWT | Autenticado | Cancela un envío en cola pendiente de despacho. |
| `POST` | `/api/notificaciones/envios/:id/sincronizar-estado` | Bearer JWT | Autenticado | Consulta y actualiza el estado remoto de un envío específico en Evolution API. |
| `POST` | `/api/notificaciones/whatsapp/enviar-texto` | Bearer JWT | Autenticado | Envío directo de mensaje de texto vía WhatsApp Evolution API. |
| `GET` | `/api/notificaciones/configuracion-whatsapp` | Bearer JWT | Autenticado | Lista configuraciones de instancias Evolution API y plantillas por empresa/sucursal. |
| `POST` | `/api/notificaciones/configuracion-whatsapp` | Bearer JWT | `comunicaciones.configurar` / `comunicaciones.crear` / `empresas.editar` / `configuracion.editar` | Registra nueva configuración de instancia Evolution API (`conf_envio_whatsapp`). |
| `PUT` / `PATCH` | `/api/notificaciones/configuracion-whatsapp/:id` | Bearer JWT | `comunicaciones.configurar` / `comunicaciones.editar` / `empresas.editar` / `configuracion.editar` | Actualiza credenciales, instancia o plantillas de mensajería WhatsApp. |
| `DELETE` | `/api/notificaciones/configuracion-whatsapp/:id` | Bearer JWT | `comunicaciones.configurar` / `comunicaciones.eliminar` / `empresas.editar` / `configuracion.editar` | Inactiva/elimina configuración de instancia WhatsApp. |

---

### 2.23 Cuentas por Pagar Centralizadas (`/api/cuepagar`, alias `/api/cuentas-por-pagar`)
*Módulo: `src/modules/cuentasPorPagar/cuentasPorPagar.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/cuepagar` | Bearer JWT | `cuepagar.ver` | Lista obligaciones y cuentas por pagar con filtros de estado, proveedor, origen, vencimiento y fechas. |
| `GET` | `/api/cuepagar/antiguedad` | Bearer JWT | `cuepagar.ver` | Reporte de aging / antigüedad de saldos pendientes por tramos de días vencidos. |
| `GET` | `/api/cuepagar/reporte-detallado` | Bearer JWT | `cuepagar.ver` | Reporte analítico detallado de cuentas por pagar, cuotas pagadas y saldos. |
| `GET` | `/api/cuepagar/bancos` | Bearer JWT | `cuepagar.ver` | Lista cuentas bancarias y catálogo de bancos disponibles para desembolsos. |
| `GET` | `/api/cuepagar/:id` | Bearer JWT | `cuepagar.ver` | Detalle completo de una cuenta por pagar y su cronograma de cuotas (`cuentas_por_pagar_detalle`). |
| `GET` | `/api/cuepagar/:id/auditoria` | Bearer JWT | `cuepagar.ver` | Historial inmutable de eventos y cambios (`auditoria_cuentas_por_pagar`). |
| `POST` | `/api/cuepagar/:id/cuotas/:detalleId/pagar` | Bearer JWT | `cuepagar.pagar` | **Pago de Cuota:** Amortización total o parcial con soporte de banco, caja chica o turno de caja. Soporta `Idempotency-Key`. |
| `POST` | `/api/cuepagar/pago-masivo` | Bearer JWT | `cuepagar.pagar` | **Pago Masivo:** Liquidación atómica en lote de múltiples cuotas de un proveedor. Soporta `Idempotency-Key`. |
| `PUT` | `/api/cuepagar/:id/reprogramar` | Bearer JWT | `cuepagar.reprogramar` | Reprogramación controlada de fechas de vencimiento y cuotas pendientes con auditoría. |
| `POST` | `/api/cuepagar/:id/cuotas/:detalleId/extornar` | Bearer JWT | `cuepagar.extornar` | **Extorno Contable:** Reversión trazable de pago aplicado restaurando saldo pendiente y fondos. Soporta `Idempotency-Key`. |

---

### 2.24 Caja Chica Enterprise (`/api/caja-chica`)
*Módulo: `src/modules/cajaChica/cajaChica.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/caja-chica/categorias` | Bearer JWT | `caja_chica.ver` | Lista categorías operativas de gasto por empresa (`R197`). |
| `POST/PUT/DELETE` | `/api/caja-chica/categorias` (`/:id`) | Bearer JWT | `caja_chica.administrar` | Crea, actualiza o inactiva categorías operativas de Caja Chica (`R197`, `R204`). |
| `GET` | `/api/caja-chica` | Bearer JWT | `caja_chica.ver` | Lista cajas chicas de la sucursal (`solo_operativas=true` filtra las cajas activas operables por el usuario). |
| `POST` | `/api/caja-chica` | Bearer JWT | `caja_chica.administrar` | Crea una caja chica desde Manager con identificador único (`identificador_caja`), responsable, fondo fijo y políticas (`R204`). |
| `PUT` | `/api/caja-chica/:id` | Bearer JWT | `caja_chica.administrar` | Ajusta identificador, fondo fijo, políticas, responsable o estado activo con motivo auditado. |
| `POST` | `/api/caja-chica/:id/sesiones/aperturar` | Bearer JWT | `caja_chica.aperturar` | Apertura una nueva sesión operativa de caja chica. Exige `Idempotency-Key` (`R189`). |
| `GET` | `/api/caja-chica/sesiones` | Bearer JWT | `caja_chica.ver` | Lista sesiones históricas y activas de caja chica. |
| `GET` | `/api/caja-chica/sesiones/:sesionId` | Bearer JWT | `caja_chica.ver` | Detalle completo de una sesión (enmascara `monto_sistema` en sesiones abiertas si falta `caja_chica.ver_totales_cierre`, `R194`). |
| `GET` | `/api/caja-chica/sesiones/:sesionId/rendicion` | Bearer JWT | `caja_chica.ver` | Hoja de Rendición consolidada para impresión A4 / 80mm / Excel (`R203`). |
| `POST` | `/api/caja-chica/sesiones/:sesionId/cerrar` | Bearer JWT | `caja_chica.cerrar` | Cierra, arquea por denominaciones (incluyendo vales por rendir) y sincroniza saldo físico real ante diferencias (`R193`, `R200`). Exige `Idempotency-Key`. |
| `GET` | `/api/caja-chica/vales`, `/sesiones/:sesionId/vales` | Bearer JWT | `caja_chica.ver` | Lista entregas a rendir / vales provisionales (`R200`). |
| `POST` | `/api/caja-chica/sesiones/:sesionId/vales` | Bearer JWT | `caja_chica.gastar` | Entrega un vale provisional descontando efectivo disponible (`R200`). Exige `Idempotency-Key`. |
| `POST` | `/api/caja-chica/vales/:valeId/rendir` | Bearer JWT | `caja_chica.gastar` | Liquida un vale asociando egresos/comprobantes y vuelto/reembolso (`R200`). Exige `Idempotency-Key`. |
| `POST` | `/api/caja-chica/vales/:valeId/anular` | Bearer JWT | `caja_chica.anular` | Anula lógicamente un vale `ENTREGADO` devolviendo efectivo al fondo (`R200`). Exige `Idempotency-Key`. |
| `GET` | `/api/caja-chica/movimientos` | Bearer JWT | `caja_chica.ver` | Lista movimientos (`EGRESO`, `REEMBOLSO`, `DEVOLUCION`, `EXTORNO`, `AJUSTE_*`) con filtros horarios `America/Lima` (`R196`). |
| `POST` | `/api/caja-chica/sesiones/:sesionId/egresos` | Bearer JWT | `caja_chica.gastar` | Registra gasto/egreso validando políticas, anti-duplicidad global y saldo (`R199`, `R201`). Exige `Idempotency-Key`. |
| `POST` | `/api/caja-chica/sesiones/:sesionId/ingresos` | Bearer JWT | `caja_chica.reembolsar` | Registra reposición o devolución (`CAJA_TURNO`, `BANCO`, `EXTERNO`, `R202`). Exige `Idempotency-Key`. |
| `PATCH` | `/api/caja-chica/movimientos/:movimientoId/revision` | Bearer JWT | `caja_chica.editar` | Marca revisión ligera (`PENDIENTE_REVISION`, `REVISADO`, `OBSERVADO`, `R201`). **Exige `Idempotency-Key`.** |
| `POST` | `/api/caja-chica/movimientos/:movimientoId/enviar-a-compras` | Bearer JWT | `listcompras.crear` | Puente opcional hacia `compra` + `cuentas_por_pagar` sin duplicar egreso (`R203`). **Exige `Idempotency-Key`.** |
| `POST` | `/api/caja-chica/movimientos/:movimientoId/anular` | Bearer JWT | `caja_chica.anular` | **Anulación lógica:** Marca `estado = 'ANULADO'` recalculando saldos (bloquea origen CxP y ajustes de cierre). Exige `Idempotency-Key`. |
| `GET` | `/api/caja-chica/reportes/resumen` | Bearer JWT | `caja_chica.ver` | Reporte ejecutivo resumido de ejecución de fondos de caja chica. |
| `GET` | `/api/caja-chica/reportes/detallado` | Bearer JWT | `caja_chica.ver` | Reporte detallado de movimientos, sustentos y responsables. |
| `GET` | `/api/caja-chica/auditoria` | Bearer JWT | `caja_chica.ver` | Consulta la bitácora inmutable de auditoría (`auditoria_caja_chica`). |

---

### 2.25 Compras Enterprise y Conciliación SIRE (`/api/compras`, alias `/api/listcompras`)
*Módulo: `src/modules/compras/compras.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/compras` | Bearer JWT | `fastify.authorize` (`listcompras.ver` / `compras.ver`) | Lista compras registradas con filtros por proveedor, estado, pago, recepción, formalidad, origen y periodo. |
| `GET` | `/api/compras/catalogos` | Bearer JWT | `fastify.authorize` (`listcompras.ver` / `compras.ver`) | Retorna almacenes activos de la sede, cuentas bancarias, códigos de detracción e ingresos procesados sin compra para flujo inverso. |
| `GET` | `/api/compras/detracciones` | Bearer JWT | `fastify.authorize` (`listcompras.ver` / `compras.ver`) | Lista catálogo SUNAT de códigos y porcentajes de detracción aplicables. |
| `GET` | `/api/compras/homologacion/:proveedorId` | Bearer JWT | `fastify.authorize` (`listcompras.ver` / `compras.ver`) | Lista equivalencias SKU de proveedor en `productos_proveedores` para auto-emparejamiento (`R67`). |
| `GET` | `/api/compras/auditoria` | Bearer JWT | `fastify.authorize` (`listcompras.ver` / `compras.ver`) | Consulta general de bitácora inmutable de compras (`auditoria_compras`). |
| `GET` | `/api/compras/sire` | Bearer JWT | `fastify.authorize` (`listcompras.ver` / `compras.ver`) | Lista propuestas de comprobantes importadas en `compras_sire` y su estado de conciliación. |
| `POST` | `/api/compras/sire/importar` | Bearer JWT | `fastify.authorize` (`listcompras.sire_sync` / `compras.sire_sync`) | Importa lote de registros del RVIE/RCE SIRE SUNAT para cruce tributario. |
| `POST` | `/api/compras/sire/:sireId/conciliar` | Bearer JWT | `fastify.authorize` (`listcompras.sire_sync` / `compras.sire_sync`) | Concilia manualmente o vincula un registro SIRE con una compra del ERP. |
| `POST` | `/api/compras/parsear-pdf` | Bearer JWT | `fastify.authorize` (`listcompras.crear` / `compras.crear`) | Extrae cabecera e ítems de comprobantes PDF SUNAT mediante Gemini AI (`pdfGeminiParser.service.js`, `bodyLimit: 15 MB`, caché 15 min y rate limit 10 req/min por sede). |
| `POST` | `/api/compras` | Bearer JWT | `fastify.authorize` (`listcompras.crear` / `compras.crear`) | **Registro de Compra (`PENDIENTE`):** Registra cabecera e ítems con `fecha_registro` de BD (`R64`, `R223`), valida no-combos (`R51`), cálculos (`Operaciones.js`), flete y detracción sin mover tesorería hasta procesar. Soporta `Idempotency-Key`. |
| `POST` | `/api/compras/:id/procesar` | Bearer JWT | `fastify.authorize` (`listcompras.pagar` / `compras.pagar`) | **Procesamiento Financiero:** Pasa compra `'PENDIENTE'` a `'ACEPTADO'`, aplica tesorería al contado y genera una única obligación en `cuentas_por_pagar` (`R64`). Soporta `Idempotency-Key`. |
| `GET` | `/api/compras/:id` | Bearer JWT | `fastify.authorize` (`listcompras.ver` / `compras.ver`) | Obtiene detalle integral de la compra, ítems, CxP vinculada y trazabilidad de almacén. |
| `PUT` | `/api/compras/:id` | Bearer JWT | `fastify.authorize` (`listcompras.editar` / `compras.editar`) | Edita cabecera, ítems y CxP de una compra mientras siga `PENDIENTE` de recepción y con 0 pagos (`R74`). |
| `GET` | `/api/compras/:id/auditoria` | Bearer JWT | `fastify.authorize` (`listcompras.ver` / `compras.ver`) | Historial de auditoría específico de una compra. |
| `POST` | `/api/compras/:id/anular` | Bearer JWT | `fastify.authorize` (`listcompras.anular` / `compras.anular`) | **Anulación lógica:** Marca `estado = 'ANULADO'` validando dependencias de recepción y pagos. Soporta `Idempotency-Key`. |
| `POST` | `/api/compras/:id/nota-credito` | Bearer JWT | `fastify.authorize` (`listcompras.anular` / `compras.anular`) | Registra Nota de Crédito de proveedor ajustando saldo pendiente y cuotas en CxP sin exceder saldo (`R80`). Soporta `Idempotency-Key`. |
| `POST` | `/api/compras/:id/recepcionar` | Bearer JWT | `fastify.authorize` (`listcompras.recepcionar` / `compras.recepcionar`) | Genera recepción física en `movimiento_almacen` (`tipo_movimiento=1`, `estado='Sin procesar'`) a partir de la compra. Soporta `Idempotency-Key`. |
| `POST` | `/api/compras/:id/vincular-movimiento` | Bearer JWT | `fastify.authorize` (`listcompras.recepcionar` / `compras.recepcionar`) | **Flujo Inverso:** Vincula un ingreso de almacén previo con la factura de compra recibida posteriormente, consolidando CxP. |

---

### 2.26 Cuentas por Cobrar Centralizadas (`/api/cuecobrar`, alias `/api/cuentas-por-cobrar`)
*Módulo: `src/modules/cuentasPorCobrar/cuentasPorCobrar.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/cuecobrar` | Bearer JWT | `cuecobrar.ver` | Lista créditos y cuentas por cobrar con filtros de estado, cliente, vencimiento y fechas. |
| `GET` | `/api/cuecobrar/antiguedad` | Bearer JWT | `cuecobrar.ver` | Reporte de aging / antigüedad de saldos pendientes por cliente y tramos vencidos. |
| `GET` | `/api/cuecobrar/reporte-detallado` | Bearer JWT | `cuecobrar.ver` | Reporte analítico detallado de cuentas por cobrar, cuotas cobradas y saldos. |
| `GET` | `/api/cuecobrar/bancos` | Bearer JWT | `cuecobrar.ver` | Lista cuentas bancarias y catálogo de bancos disponibles para recaudación. |
| `GET` | `/api/cuecobrar/lineas-credito` | Bearer JWT | `cuecobrar.ver` | Lista clientes con sus límites, saldos utilizados, plazos máximos y estado crediticio (`R173`). |
| `GET` | `/api/cuecobrar/lineas-credito/:clienteId/auditoria` | Bearer JWT | `cuecobrar.ver` | Consulta el historial inmutable `auditoria_clientes_credito` de un cliente (`R173`). |
| `PUT` | `/api/cuecobrar/lineas-credito/:clienteId` | Bearer JWT | `cuecobrar.gestionar_lineas_credito` | Actualiza línea de crédito, plazos, mora y estado crediticio registrando motivo obligatorio en auditoría (`R173`). |
| `GET` | `/api/cuecobrar/:id` | Bearer JWT | `cuecobrar.ver` | Detalle completo de una cuenta por cobrar y su cronograma de cuotas (`cuentas_por_cobrar_detalle`). |
| `GET` | `/api/cuecobrar/:id/auditoria` | Bearer JWT | `cuecobrar.ver` | Historial inmutable de eventos y cambios (`auditoria_cuentas_por_cobrar`). |
| `POST` | `/api/cuecobrar/:id/cuotas/:detalleId/cobrar` | Bearer JWT | `cuecobrar.cobrar` | **Cobro de Cuota:** Cobro total o abono parcial con soporte de banco, caja POS o caja chica. Soporta `Idempotency-Key`. |
| `POST` | `/api/cuecobrar/cobro-masivo` | Bearer JWT | `cuecobrar.cobrar` | **Cobro Masivo:** Liquidación atómica en lote de múltiples cuotas de un cliente. Soporta `Idempotency-Key`. |
| `PUT` | `/api/cuecobrar/:id/reprogramar` | Bearer JWT | `cuecobrar.reprogramar` | Reprogramación controlada de fechas de vencimiento y cuotas pendientes con auditoría. |
| `POST` | `/api/cuecobrar/:id/cuotas/:detalleId/extornar` | Bearer JWT | `cuecobrar.extornar` | **Extorno Contable:** Reversión trazable de cobro aplicado restaurando saldo pendiente. Soporta `Idempotency-Key`. |

---

### 2.27 Guías de Remisión Electrónica (`/api/guias`, alias `/api/guias-remision`)
*Módulo: `src/modules/guias/guias.routes.js` (`R42`, `R44`, `R181`–`R188`)*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/guias` | Bearer JWT | `guias.ver` | Lista guías de remisión (`09` Remitente / `31` Transportista) con filtros por fecha (`America/Lima`), tipo y estado. |
| `GET` | `/api/guias/catalogos` | Bearer JWT | `guias.ver` | Retorna sucursal, almacenes, motivos de traslado, series `09`/`31`, vehículos, conductores, transportistas, ventas recientes, clientes, productos y lotes. |
| `GET` | `/api/guias/ubigeo` | Bearer JWT | `guias.ver` | Búsqueda en catálogo INEI `ubigeo` por código, departamento, provincia o distrito. |
| `GET` | `/api/guias/venta/:ventaId` | Bearer JWT | `guias.ver` | Hidrata cliente e ítems desde una venta existente de la sucursal activa (`R185`). |
| `GET/POST` | `/api/guias/conductores`, `/vehiculos`, `/transportistas` | Bearer JWT | `guias.ver` / `guias.crear` | Consulta y alta rápida de catálogos operativos de transporte (`R183`). |
| `POST` | `/api/guias` | Bearer JWT | `guias.crear` | Emite GRE con numeración atómica en `caja_serie_correlativo`, sin alterar kárdex (`R185`). Soporta `Idempotency-Key`. |
| `GET` | `/api/guias/:id`, `/:id/auditoria`, `/auditoria` | Bearer JWT | `guias.ver` | Detalle completo de guía con ítems e historial inmutable `auditoria_guias_remision`. |
| `PUT` | `/api/guias/:id/estado` | Bearer JWT | `guias.editar` | Actualiza/sincroniza `estado_sunat` (`REGISTRADO`, `PENDIENTE`, `ACEPTADO`, `RECHAZADO`, `ERROR`). |
| `POST` | `/api/guias/:id/anular` | Bearer JWT | `guias.eliminar` | Anulación lógica (`estado = 'ANULADO'`) con motivo obligatorio sin afectar inventario (`R186`). Soporta `Idempotency-Key`. |

---

### 2.28 Facturación Electrónica SUNAT / OSE (`/api/facturacion`, alias `/api/listfacturacion`)
*Módulo: `src/modules/facturacion/facturacion.routes.js`*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/facturacion/estado-configuracion-sunat` | Bearer JWT | `facturacion.ver` / `listfacturacion.ver` / `ventas.ver` / `listventas.ver` | Verifica el estado de configuración, credenciales y flags de envío SUNAT / OSE. |
| `GET` | `/api/facturacion/resumen-sunat` | Bearer JWT | `facturacion.ver` / `listfacturacion.ver` / `ventas.ver` / `listventas.ver` | Retorna resumen de comprobantes electrónicos por estado SUNAT (pendientes, aceptados, rechazados, bajas). |
| `GET` | `/api/facturacion/:id/dry-run-sunat` | Bearer JWT | `facturacion.ver` / `listfacturacion.ver` / `ventas.ver` / `listventas.ver` | Simula y previsualiza el payload JSON que se enviará a SUNAT / OSE para una venta sin transmitirlo. |
| `POST` | `/api/facturacion/enviar-pendientes-sunat` | Bearer JWT | `facturacion.editar` / `facturacion.crear` / `listfacturacion.editar` / `ventas.editar` / `vender.crear` | Transmite en secuencia el lote de comprobantes pendientes hacia el servicio SUNAT / OSE. |
| `POST` | `/api/facturacion/:id/transmitir-sunat` | Bearer JWT | `facturacion.editar` / `facturacion.crear` / `listfacturacion.editar` / `ventas.editar` / `vender.crear` | Transmite individualmente un comprobante específico a SUNAT / OSE y actualiza su estado/CDR. |
| `POST` | `/api/facturacion/:id/comunicar-baja` | Bearer JWT | `facturacion.eliminar` / `listfacturacion.eliminar` / `ventas.anular` | Envía la comunicación de baja electrónica de un comprobante ante SUNAT / OSE. |
| `POST` | `/api/facturacion/:id/consultar-baja` | Bearer JWT | `facturacion.ver` / `listfacturacion.ver` / `ventas.ver` / `listventas.ver` | Consulta el ticket de comunicación de baja en SUNAT / OSE y actualiza `baja_cdr_url`. |

---

### 2.29 Bancos y Cuentas Bancarias (`/api/bancos`)
*Módulo: `src/modules/manager/bancos.routes.js` (`R203`–`R205`)*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/bancos` | Bearer JWT | `bancos.ver` | Lista cuentas bancarias aisladas por `branch_id` del JWT (`es_super_admin` puede filtrar globalmente). |
| `GET` | `/api/bancos/:id` | Bearer JWT | `bancos.ver` | Detalle de una cuenta bancaria específica de la sucursal. |
| `POST` | `/api/bancos` | Bearer JWT | `bancos.crear` | Registra cuenta bancaria validando `PEN`/`USD`, CCI de 20 dígitos, detracción solo en `PEN` y unicidad `(branch_id, banco, numero_cuenta)` (`HTTP 409`). |
| `PUT` | `/api/bancos/:id` | Bearer JWT | `bancos.editar` | Actualiza datos, valida reglas de moneda/CCI/unicidad y permite reactivar (`activo = true`). |
| `DELETE` | `/api/bancos/:id` | Bearer JWT | `bancos.eliminar` | **Inactivación visual:** Cambia `activo = false` preservando el historial referenciado por `banco_id`. |

---

### 2.30 Compras SIRE RCE SUNAT (`/api/compras-sire`)
*Módulo: `src/modules/compras/sire.routes.js` (`R224`–`R229`)*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/compras-sire` | Bearer JWT | `listcompras.ver` / `compras.ver` | Lista comprobantes almacenados en `compras_sire` filtrados por `periodo` (`AAAAMM`) y `estado`. |
| `POST` | `/api/compras-sire/sunat-descargar` | Bearer JWT | `listcompras.sire_sync` / `compras.sire_sync` | Inicia sincronización asíncrona con API SUNAT SIRE (lock de concurrencia por `branch_id + periodo` con `HTTP 409`); responde `202 Accepted` con `jobId` (`sire_sync_jobs`, `R225`). |
| `GET` | `/api/compras-sire/sync-jobs/:jobId` | Bearer JWT | `listcompras.ver` / `compras.ver` | Consulta estado de progreso (`EN_COLA` a `COMPLETADO`/`ERROR`) y métricas de un job SIRE. |
| `POST` | `/api/compras-sire/importar` | Bearer JWT | `listcompras.sire_sync` / `compras.sire_sync` | Importa lote JSON o archivo `.txt` delimitado por `\|` con UPSERT idempotente (`uq_compras_sire_comprobante`, `R226`). |
| `POST` | `/api/compras-sire/descargar-archivos` | Bearer JWT | `listcompras.sire_sync` / `compras.sire_sync` | Descarga PDF y XML desde SUNAT SOL usando Puppeteer bajo semáforo de concurrencia (`sunatScraper.service.js`, `R228`). |
| `GET` | `/api/compras-sire/:id/archivo` | Bearer JWT | `listcompras.ver` / `compras.ver` | Entrega el comprobante descargado (`?tipo=pdf` inline o `?tipo=xml` adjunto). |

---

### 2.31 Kárdex Tributario Valorizado 13.1 (`/api/kardex-tributario`)
*Módulo: `src/modules/kardexTributario/kardexTributario.routes.js` (`R97`–`R112`, `R247`)*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/kardex-tributario` | Bearer JWT | `kardex.ver_valorizado` | Lista movimientos valorizados del Kárdex Tributario (Formato 13.1 SUNAT) con filtros por almacén, producto y fechas. |
| `GET` | `/api/kardex-tributario/conciliacion` | Bearer JWT | `kardex.conciliar` / `kardex.ver_valorizado` | Concilia saldos físicos (`stock_actual`) frente a saldos valorizados (`kardex_tributario_saldo`). |
| `GET` | `/api/kardex-tributario/excepciones` | Bearer JWT | `kardex.recalcular` / `kardex.ver_valorizado` | Lista eventos del `kardex_tributario_outbox` detenidos por excepción contable/costo. |
| `POST` | `/api/kardex-tributario/excepciones/:outboxId/reprocesar` | Bearer JWT | `kardex.recalcular` | Reencola y reprocesa una excepción del Outbox Tributario tras corrección. |
| `POST` | `/api/kardex-tributario/procesar-outbox` | Bearer JWT | `kardex.recalcular` | Dispara manualmente el procesamiento por lotes de eventos pendientes en el Outbox Tributario. |
| `GET` | `/api/kardex-tributario/periodos` | Bearer JWT | `kardex.ver_valorizado` | Lista periodos contables de valorización y su estado (abierto/cerrado, método PEPS o Promedio). |
| `POST` | `/api/kardex-tributario/periodos/metodo` | Bearer JWT | `kardex.configurar_metodo` | Configura el método de valuación del ejercicio (`PEPS` / `PROMEDIO_PONDERADO`). |
| `POST` | `/api/kardex-tributario/periodos/cerrar` | Bearer JWT | `kardex.cerrar_periodo` | Ejecuta el cierre inmutable de un periodo mensual de Kárdex Tributario. |
| `GET` | `/api/kardex-tributario/exportar-ple` | Bearer JWT | `kardex.exportar_sunat` | Genera y exporta el archivo plano oficial PLE SUNAT Formato 13.1. |

---

### 2.32 Catálogo Proveedor – Producto (`/api/productos-proveedores`)
*Módulo: `src/modules/productosProveedores/productosProveedores.routes.js` (`R235`–`R239`)*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/productos-proveedores` | Bearer JWT | `productos_proveedores.ver` | Listado general consolidado de vínculos proveedor–producto con filtros y métricas analíticas. |
| `GET` | `/api/productos-proveedores/detalle` | Bearer JWT | `productos_proveedores.ver` | Obtiene el detalle histórico de compras e indicadores para un vínculo específico. |
| `GET` | `/api/productos-proveedores/por-proveedor/:proveedorId` | Bearer JWT | `productos_proveedores.ver` | Lista productos/presentaciones afiliados a un proveedor con métricas de costo. |
| `GET` | `/api/productos-proveedores/por-producto/:productoId` | Bearer JWT | `productos_proveedores.ver` | Comparativo de proveedores afiliados a un producto resaltando mejor costo vigente. |
| `POST` | `/api/productos-proveedores` | Bearer JWT | `productos_proveedores.crear` | Crea vínculo manual proveedor–producto validando unicidad y exclusión de combos. |
| `PUT` | `/api/productos-proveedores/:id` | Bearer JWT | `productos_proveedores.editar` | Actualiza SKU, descripción del proveedor o presentación asociada. |
| `DELETE` | `/api/productos-proveedores/:id` | Bearer JWT | `productos_proveedores.eliminar` | Desvincula la relación sin afectar compras ni kárdex históricos. |

---

### 2.33 Promociones y Descuentos (`/api/promociones`)
*Módulo: `src/modules/promociones/promociones.routes.js` (`R243`)*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/promociones` | Bearer JWT | `promociones.ver` | Lista promociones/descuentos predefinidos por presentación (`presentaciones_descuentos`). |
| `GET` | `/api/promociones/presentaciones-buscar` | Bearer JWT | `promociones.ver` | Busca presentaciones activas para configurar nuevas reglas promocionales. |
| `GET` | `/api/promociones/clientes` | Bearer JWT | `promociones.ver` | Lista clientes y su porcentaje de descuento automático (`clientes.descuento_porcentaje`). |
| `PUT` | `/api/promociones/clientes/:clienteId` | Bearer JWT | `promociones.editar` / `promociones.configurar_politica` | Actualiza el descuento porcentual automático de un cliente. |
| `GET` | `/api/promociones/politica` | Bearer JWT | `promociones.ver` / `vender.ver` | Consulta el tope `%` de descuento libre de la empresa (`empresas.descuento_libre_max_porcentaje`). |
| `PUT` | `/api/promociones/politica` | Bearer JWT | `promociones.configurar_politica` | Modifica el tope `%` de descuento libre sin token de supervisor para la empresa. |
| `GET` | `/api/promociones/auditoria` | Bearer JWT | `promociones.ver` | Consulta la bitácora inmutable `auditoria_ventas_descuentos`. |
| `POST` | `/api/promociones` | Bearer JWT | `promociones.crear` | Crea una promoción por presentación validando no traslape activo por ámbito. |
| `PUT` | `/api/promociones/:id` | Bearer JWT | `promociones.editar` | Edita valores, vigencia o condiciones de una promoción. |
| `PATCH` | `/api/promociones/:id/estado` | Bearer JWT | `promociones.editar` / `promociones.eliminar` | Activa o desactiva lógicamente una promoción. |

---

### 2.34 Tokens de Autorización (`/api/tokens-autorizacion`)
*Módulo: `src/modules/manager/tokensAutorizacion.routes.js` (`R244`)*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/tokens-autorizacion/validar` | Bearer JWT | Autenticado | Verifica validez, vigencia, destinatario y usos disponibles de un token de supervisor **sin consumirlo**. |
| `GET` | `/api/tokens-autorizacion` | Bearer JWT | `tokens_autorizacion.ver` | Lista tokens hexadecimales de autorización de la empresa (fijos y temporales). |
| `POST` | `/api/tokens-autorizacion` | Bearer JWT | `tokens_autorizacion.crear` | Crea token de supervisor (`tipo_uso`: `DESCUENTO` o `TODOS`), fijo o de un solo uso con expiración obligatoria. |
| `PATCH` | `/api/tokens-autorizacion/:id/toggle` | Bearer JWT | `tokens_autorizacion.editar` / `tokens_autorizacion.eliminar` | Activa o suspende un token de autorización existente. |
| `POST` | `/api/tokens-autorizacion/:id/regenerar` | Bearer JWT | `tokens_autorizacion.editar` | Regenera el código hexadecimal de un token existente manteniendo su configuración. |

---

### 2.35 Dashboard y Reportes (`/api/reportes`)
*Módulo: `src/modules/reportes/reportes.routes.js` (`R246`)*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/reportes/dashboard` | Bearer JWT | Autenticado | Retorna KPIs agregados y series temporales para `<Dashboard />` filtrados por RLS. |
| `GET` | `/api/reportes/ventas` | Bearer JWT | Autenticado | Reporte tabular de ventas en servidor (`?desde=&hasta=`). |
| `GET` | `/api/reportes/inventario` | Bearer JWT | Autenticado | Reporte consolidado de saldos y estado de inventario por sede/almacén. |
| `GET` | `/api/reportes/clientes` | Bearer JWT | Autenticado | Reporte consolidado de clientes, compras y exposición crediticia. |

---

### 2.36 Correo Electrónico Integrado (`/api/email`)
*Archivo: `src/routes/email.routes.js` · Servicio: `src/modules/notificaciones/services/email.service.js` (`R247`)*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/email/send` | Bearer JWT | Autenticado | Envía correo electrónico autenticado vía Nodemailer (`destinatario`, `asunto`, `mensaje`). |

---

### 2.37 Archivos Media y OpenAPI (`/api/media`, `/docs`)
*Archivo: `src/routes/media.routes.js` · Plugin: `src/plugins/swagger.js` (`R245`, `R247`)*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/media/productos/:empresaId/by-presentacion/:presentacionId` | Pública | Ninguno | Resuelve y sirve la imagen local de una presentación por ID desde `MEDIA_STORAGE_DIR`. |
| `GET` | `/api/media/productos/:empresaId/:filename` | Pública | Ninguno | Sirve una imagen respaldada localmente validando anti-path-traversal y MIME permitido. |
| `GET` | `/docs` | Pública | Ninguno | Interfaz interactiva Swagger UI / OpenAPI 3.0.3 autogenerada desde esquemas Zod v4. |

---

### 2.38 Cotizaciones Comerciales (`/api/cotizaciones`)
*Módulo: `src/modules/cotizaciones/cotizaciones.routes.js` (`R248`–`R251`)*

| Método | Endpoint | Autenticación | Permiso RBAC | Descripción |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/cotizaciones` | Bearer JWT | `cotizaciones.ver` | Lista cotizaciones de la sucursal filtrables por `desde`, `hasta`, `estado`, `cliente_id` y `q`. |
| `GET` | `/api/cotizaciones/:id` | Bearer JWT | `cotizaciones.ver` | Obtiene cabecera, ítems con stock/precios actuales y `analisis_conversion`. |
| `POST` | `/api/cotizaciones` | Bearer JWT | `cotizaciones.crear` | Crea cotización con correlativo atómico (`COT1-00000001`) sin afectar stock ni caja. |
| `PUT` | `/api/cotizaciones/:id` | Bearer JWT | `cotizaciones.editar` | Actualiza cotización en estado `PENDIENTE` o `APROBADA`. |
| `PATCH` | `/api/cotizaciones/:id/estado` | Bearer JWT | `cotizaciones.editar` / `cotizaciones.eliminar` | Cambia estado (`PENDIENTE`, `APROBADA`, `RECHAZADA`, `ANULADA`; motivo obligatorio `>= 5` chars al rechazar/anular). |
| `POST` | `/api/cotizaciones/:id/duplicar` | Bearer JWT | `cotizaciones.crear` | Clona una cotización con nueva vigencia y opción `recalcular_precios`. |
| `POST` | `/api/cotizaciones/:id/enviar-correo` | Bearer JWT | `cotizaciones.ver` | Envía resumen estructurado por correo electrónico vía `email.service.js`. |
| `POST` | `/api/cotizaciones/:id/enviar-whatsapp` | Bearer JWT | `cotizaciones.ver` | Envía resumen estructurado por WhatsApp vía `whatsapp.service.js`. |

---

## 3. Ubicación de Módulos, Controladores, Servicios y Repositorios

El backend implementa el patrón **Vertical Slice Architecture** por dominios delimitados:

```text
Fastify Router (module.routes.js) ──► Controller (HTTP/Status) ──► Service (Business Logic / Tx) ──► Repository (Drizzle ORM)
```

### 3.1 Capa de Módulos de Dominio (`src/modules/`)
Cada módulo encapsula sus responsabilidades sin acoplamientos horizontales rígidos:
1. **`routes.js`**: Declaración pura de rutas, esquemas de validación, middleware de idempotencia y hooks de autorización Fastify.
2. **`controllers/`**: Mapeo de parámetros HTTP, contexto de usuario/sede/IP, invocación al servicio y respuestas semánticas (`200`, `201`, `400`, `404`, `409`, `425`, `500`).
3. **`services/`**: Casos de uso especializados, reglas de cálculo, transacciones atómicas `db.transaction()`, encolado Outbox y orquestación entre dominios.
4. **`repositories/`**: Consultas Drizzle ORM parametrizadas con inyección segura de RLS y joins eficientes.

### 3.2 Regla de Negocio Crítica: Inactivación Visual (No Physical Delete)
> [!IMPORTANT]
> **En todo el ERP está terminantemente prohibido el borrado físico (`DELETE FROM`) en tablas maestras o transaccionales.**
> Todas las operaciones de eliminación operan como **Soft Delete / Inactivación Visual**:
> - En entidades con columna `activo`: `UPDATE ... SET activo = false, updated_at = NOW()` (incluye `bancos`, `clientes` —manteniendo `estado_credito` independiente—, `productos`, `presentaciones`, `proveedores`, `sucursales`, `empresas`, `usuarios`, `roles`, `tokens_autorizacion`, etc.).
> - En `ventas`, `pre_ventas`, `compra`, `cuentas_por_pagar`, `cuentas_por_cobrar`, `guias_remision`, `caja_movimientos`, `caja_chica_movimientos` y `caja_chica_vales`: `UPDATE ... SET estado = 'ANULADO', updated_at = NOW()`.
> - En `movimiento_almacen`: `UPDATE ... SET estado = 'Anulado', updated_at = NOW()`.
>
> *Excepción técnica:* Las tablas pivote o de detalle reemplazadas en bloque al editar una entidad padre (`rol_permisos`, `empresa_modulos`, `empresa_configuraciones`, `presentaciones`, `combo_detalles`, `detalle_pre_ventas`, `combo_detalle_pre_ventas`) y la purga programada de notificaciones efímeras antiguas (`> 90 días`) utilizan eliminación controlada dentro de su transacción.

### 3.3 Capa de Modelos y Base de Datos (`src/db/`)
- **`index.js`**: Inicializa el pool de conexión `postgres.js` (`max: 10`) y la instancia `db` de Drizzle ORM con `schema` y `relations`.
- **`schema.js`**: Definición declarativa de las **113 tablas** PostgreSQL 18 del ERP (100% sincronizadas con `FRONT/ERPEstructuraDB.txt`; en `schema.js`, `caja_totales` es únicamente un alias JS exportado que apunta a `caja_turno_pagos`; incluye dominios transaccionales, catálogos SUNAT, `bancos`, `sire_sync_jobs`, `auditoria_caja_turnos`, `auditoria_clientes_credito`, `auditoria_guias_remision`, `auditoria_ventas_descuentos`, `presentaciones_descuentos`, `tokens_autorizacion`, Kárdex Tributario PEPS/Promedio, Cuentas por Pagar/Cobrar, Caja Chica operativa, Guías de Remisión Electrónica y WhatsApp Evolution API).
- **`relations.js`**: Relaciones Drizzle ORM para consultas relacionales y joins tipados.
- **`migrations/`**: Migración SQL consolidada gestionada con `drizzle-kit` (`0000_initial_schema.sql` y `meta/0000_snapshot.json`, `meta/_journal.json`).

### 3.4 Capa de Plugins Fastify (`src/plugins/`)
- **`auth.js`**: Registra `@fastify/jwt` y decora `fastify.authenticate`, `fastify.authenticateApiKey` (para `/api/sync`) y `fastify.authorize` (validación RBAC $O(1)$ e inyección de `empresa_id`, `branch_id` y `rol_nivel`).
- **`cors.js`**: Configura `@fastify/cors` con orígenes dinámicos desde `CORS_ORIGINS`.
- **`db.js`**: Registra el pool de conexión a PostgreSQL 18 y verifica disponibilidad en el arranque.
- **`sensible.js`**: Integra `@fastify/sensible` para helpers estándar de respuestas y errores HTTP.
- **`swagger.js`**: Registra `@fastify/swagger` y `@fastify/swagger-ui` en `/docs` con transformadores `fastify-type-provider-zod`.

### 3.5 Capa de Workers en Segundo Plano (`src/workers/`)
Iniciados automáticamente en `server.js` con apagado limpio ante señales `SIGINT` / `SIGTERM`:
- **`preventasExpirationWorker.js`**: Expira automáticamente pre-ventas pendientes vencidas (1 hora flujo general; 3 horas mesas/delivery).
- **`inventarioAlertasWorker.js`**: Evalúa periódicamente vencimientos escalonados de lotes, productos en stock mínimo o quiebre (auto-resolviendo alertas recuperadas) y purga notificaciones con antigüedad mayor a 90 días, sincronizado mediante `pg_try_advisory_lock` para clústeres PM2.
- **`kardexTributarioWorker.js`**: Consume micro-lotes de `kardex_tributario_outbox` cada 3 segundos usando `FOR UPDATE SKIP LOCKED`, calculando capas FIFO/PEPS y Promedio Ponderado para el Formato 13.1 SUNAT fuera del camino crítico del POS.
- **`sunatWorker.js`**: Ejecuta cada 5 minutos la transmisión automática secuencial de comprobantes pendientes (cuando `SUNAT_ENVIO_AUTOMATICO=true`) y consulta periódicamente tickets de comunicación de baja pendientes de `baja_cdr_url` (cuando `SUNAT_ENVIO_ACTIVO=true`).

*Nota sobre scheduler opcional:* El módulo de Compras incluye `src/modules/compras/jobs/sireSync.scheduler.js` (`node-cron` en zona horaria `America/Lima`), activable opcionalmente mediante `SIRE_SYNC_CRON_ENABLED=true` y `SIRE_SYNC_CRON_EXPR` (por defecto `0 3 * * *`).

---

## 4. Variables de Entorno Requeridas

| Variable | Tipo | Requerida | Valor por Defecto / Ejemplo | Propósito y Descripción |
| :--- | :---: | :---: | :--- | :--- |
| `PORT` | Numérico | No | `5000` | Puerto TCP en el que escucha Fastify. |
| `NODE_ENV` | String | Sí | `production` / `development` | Entorno de ejecución de Node.js. |
| `LOG_LEVEL` | String | No | `info` | Nivel mínimo de detalle para Pino Logger. |
| `DATABASE_URL` | String | **Sí** | `postgresql://user:pass@host:5432/db` | Cadena de conexión para PostgreSQL 18 consumida por Drizzle ORM. |
| `JWT_SECRET` | String | **Sí** | *Cadena criptográfica extensa* | Clave secreta simétrica para firmar y verificar tokens JWT. |
| `JWT_EXPIRES_IN` | String | No | `15m` (o `8h` en dev) | Tiempo de expiración del token de acceso (`access_token`). |
| `REFRESH_TOKEN_EXPIRES_IN` | String | No | `7d` | Tiempo de vida útil del refresh token. |
| `CORS_ORIGINS` | String | **Sí** | `http://localhost:5175,http://127.0.0.1:5175` | Lista separada por comas de los orígenes frontend autorizados. |
| `SYNC_API_KEY` | String | **Sí** | *Clave secreta compartida* | Clave de cabecera `x-api-key` requerida por las rutas `/api/sync`. |
| `SYNC_INTERVAL_SECONDS` | Numérico | No | `30` | Intervalo de referencia en segundos para sincronización. |
| `API_PERU_URL` | String | No | `https://prorucdni.mifacturaperu.com` | URL base del microservicio primario para consulta RUC/DNI. |
| `API_PERU_TOKEN` | String | No | *Token de autenticación API* | Token Bearer de autorización para consultar la API de RUC/DNI. |
| `EVOLUTION_API_URL` | String | No | `https://evo.tudominio.com` | URL base fallback de Evolution API cuando la sede no define configuración propia en BD. |
| `EVOLUTION_API_KEY` | String | No | *API Key Evolution* | Clave fallback de Evolution API y verificación segura de webhooks entrantes. |
| `EVOLUTION_INSTANCE` | String | No | *Nombre de instancia* | Nombre de instancia fallback en Evolution API para despacho WhatsApp. |
| `WA_QUEUE_INTERVAL_SECONDS` | Numérico | No | `3` | Intervalo mínimo en segundos para el espaciado/procesamiento de la cola de envíos WhatsApp. |
| `SUNAT_ENVIO_ACTIVO` | Booleano | No | `false` | Habilita o deshabilita el envío de comprobantes y consulta de bajas hacia SUNAT / OSE. |
| `SUNAT_ENVIO_AUTOMATICO` | Booleano | No | `false` | Habilita la transmisión automática en segundo plano desde `SunatWorker`. |
| `SUNAT_API_URL` | String | No | `https://sunatmfp.mifacturaperu.com` | URL base de la API de Facturación Electrónica SUNAT / OSE (MiFacturaPerú). |
| `SUNAT_API_EMAIL` | String | No | *Email de cuenta OSE* | Correo de autenticación para la API SUNAT / OSE. |
| `SUNAT_API_PASSWORD` | String | No | *Password de cuenta OSE* | Contraseña de autenticación para la API SUNAT / OSE. |
| `SUNAT_TIMEOUT_AUTH_SECONDS` | Numérico | No | `8` | Tiempo máximo de espera (segundos) para autenticación contra la API SUNAT / OSE. |
| `SUNAT_TIMEOUT_TX_SECONDS` | Numérico | No | `10` | Tiempo máximo de espera (segundos) para transmisión de comprobantes y consultas SUNAT / OSE. |
| `FERNET_KEY` | String | No | *Clave Fernet Base64* | Llave simétrica Fernet para cifrado/descifrado de credenciales SUNAT/OSE en `cryptoSunat.js`. |
| `SUNAT_SECRET_KEY` | String | No | *Clave alternativa* | Alias fallback de `FERNET_KEY` en `cryptoSunat.js` cuando `FERNET_KEY` no está definida. |
| `ENDPOINT_GET_TOKEN` | String | No | *Ruta endpoint token* | Ruta personalizada para obtención de token en la API SUNAT / OSE. |
| `ENDPOINT_COMPROBANTES` | String | No | *Ruta endpoint comprobantes* | Ruta personalizada para envío de facturas y boletas en la API SUNAT / OSE. |
| `ENDPOINT_NOTAS` | String | No | *Ruta endpoint notas* | Ruta personalizada para envío de notas de crédito/débito en la API SUNAT / OSE. |
| `ENDPOINT_RESUMEN` | String | No | *Ruta endpoint resumen* | Ruta personalizada para envío de resúmenes diarios en la API SUNAT / OSE. |
| `ENDPOINT_BAJA` | String | No | *Ruta endpoint baja* | Ruta personalizada para comunicación y consulta de bajas en la API SUNAT / OSE. |
| `PERFIL_API_DEVOPS` | Booleano | No | `false` | Activa el modo de perfil emisor DevOps usando variables de entorno en lugar de datos en BD. |
| `PERFIL_API_RUC` | String | No | *RUC emisor* | RUC del emisor utilizado cuando `PERFIL_API_DEVOPS=true`. |
| `PERFIL_API_RAZON_SOCIAL` | String | No | *Razón social* | Razón social del emisor utilizada cuando `PERFIL_API_DEVOPS=true`. |
| `PERFIL_API_UBIGEO` | String | No | *Código ubigeo* | Código de ubigeo del emisor para perfil DevOps. |
| `PERFIL_API_DIRECCION` | String | No | *Dirección fiscal* | Dirección fiscal del emisor para perfil DevOps. |
| `PERFIL_API_ANEXO` | String | No | `0000` | Código de anexo/establecimiento SUNAT del emisor para perfil DevOps. |
| `PERFIL_API_DISTRITO` | String | No | *Distrito* | Distrito del domicilio fiscal del emisor para perfil DevOps. |
| `PERFIL_SIRE_DEVOPS` | Booleano | No | `false` | Cuando es `true`, `sireConfig.service.js` toma credenciales SIRE desde `.env` en lugar de `sucursales` (`R224`). |
| `PERFIL_SIRE_RUC` | String | No | *RUC SIRE* | RUC de 11 dígitos usado por SIRE cuando `PERFIL_SIRE_DEVOPS=true`. |
| `PERFIL_SIRE_USUARIO_SOL` | String | No | *Usuario SOL* | Usuario SOL de SUNAT usado por SIRE en modo DevOps. |
| `PERFIL_SIRE_CLAVE_SOL` | String | No | *Clave SOL* | Clave SOL de SUNAT usada por SIRE en modo DevOps. |
| `PERFIL_SIRE_CLIENT_ID` | String | No | *Client ID SIRE* | Client ID OAuth2 de SUNAT SIRE usado en modo DevOps. |
| `PERFIL_SIRE_SECRET` | String | No | *Client Secret SIRE* | Client Secret OAuth2 de SUNAT SIRE usado en modo DevOps. |
| `PERFIL_SIRE_SCOPE` | String | No | `https://api-sire.sunat.gob.pe` | Scope OAuth2 para autenticación contra la API SIRE de SUNAT. |
| `SIRE_SYNC_CRON_ENABLED` | Booleano | No | `false` | Habilita el cron job automático de sincronización SIRE (`sireSync.scheduler.js`). |
| `SIRE_SYNC_CRON_EXPR` | String | No | `0 3 * * *` | Expresión cron (zona `America/Lima`) para sincronización automática SIRE. |
| `SUNAT_SCRAPER_CONCURRENCY` | Numérico | No | `2` | Máximo de descargas simultáneas en Puppeteer para PDF/XML desde SUNAT SOL (`R228`). |
| `SUNAT_SCRAPER_HEADLESS` | Booleano | No | `true` | Ejecuta Chromium de Puppeteer en modo headless (`false` solo para depuración local). |
| `GEMINI_API_KEY` | String | No | *API Key Google AI* | Llave para extracción inteligente de comprobantes PDF en `POST /api/compras/parsear-pdf`. |
| `GEMINI_MODEL` | String | No | `gemini-2.5-flash` | Modelo Gemini utilizado por `pdfGeminiParser.service.js`. |
| `DB_POOL_MAX` | Numérico | No | `10` | Tamaño máximo del pool de conexiones PostgreSQL (`src/db/index.js`). |
| `DB_IDLE_TIMEOUT` | Numérico | No | `30` | Tiempo máximo (segundos) de conexión inactiva en el pool PostgreSQL. |
| `DB_CONNECT_TIMEOUT` | Numérico | No | `10` | Timeout (segundos) al establecer nuevas conexiones PostgreSQL. |
| `RUN_WORKERS_IN_API` | Booleano | No | `true` | Habilita o desactiva el arranque de workers en el proceso HTTP (`server.js`). |
| `EMAIL_HOST` | String | No | `smtp.gmail.com` | Host SMTP utilizado por `email.service.js` (`POST /api/email/send`). |
| `EMAIL_PORT` | Numérico | No | `587` | Puerto SMTP para Nodemailer en `BACK`. |
| `EMAIL_USER` | String | No | — | Usuario de autenticación SMTP en `BACK`. |
| `EMAIL_PASS` | String | No | — | Contraseña de autenticación SMTP en `BACK`. |
| `EMAIL_FROM` | String | No | `EMAIL_USER` | Remitente por defecto en correos enviados por `BACK`. |
| `MEDIA_STORAGE_DIR` | String | No | `BACK/storage/productos` | Directorio base de almacenamiento local de imágenes de presentaciones (`R245`). |
| `ENDPOINT_IMAGENES` | String | No | — | URL opcional de servicio externo para replicación de imágenes de presentaciones (`R245`). |
| `ENDPOINT_IMAGENES_DELETE_PATH` | String | No | `/api/delete` | Ruta relativa de eliminación en el servicio externo de imágenes (`R245`). |
| `TZ` | String | No | `America/Lima` | Variable de entorno de sistema para zona horaria. |

*Nota: `.env.example` documenta las variables núcleo (`PORT`, `NODE_ENV`, `LOG_LEVEL`, `DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `REFRESH_TOKEN_EXPIRES_IN`, `CORS_ORIGINS`, `SYNC_API_KEY`) junto con las variables de Facturación Electrónica SUNAT / OSE (`PERFIL_API_*`, `SUNAT_*`, `FERNET_KEY`, `ENDPOINT_*`); las demás variables de integraciones opcionales cuentan con valores por defecto o fallback en el código.*

---

## 5. Mecanismos Clave de Seguridad y Arquitectura

### 5.1 Aislamiento Multi-Tenant (Row-Level Security - RLS)
- Filtrado estricto por `empresa_id` y `branch_id` inyectados desde la sesión activa (`request.user`).
- El usuario `es_super_admin` tiene visibilidad global para tareas de soporte y gestión.

### 5.2 Jerarquía Inversa de Roles
- Nivel numérico donde a menor valor mayor jerarquía (`1` = Propietario / SuperAdmin, `50` = Administrador, `100` = Vendedor).
- Se prohíbe crear o modificar usuarios con nivel igual o superior al del usuario autenticado.

### 5.3 Autorización en Tiempo Constante $O(1)$
- El decorador `fastify.authorize` valida el conjunto de permisos precargado en memoria en el JWT, garantizando rendimiento extremo en operaciones de alta frecuencia.

### 5.4 Control de Concurrencia y Transacciones Atómicas
- Bloqueo pesimista `FOR UPDATE` en asignación de correlativos de comprobantes, saldos de stock, cuotas de CxP, sesiones de caja chica y `caja_turnos` (con índices parciales únicos `uq_caja_turnos_usuario_abierta` y `uq_caja_turnos_caja_abierta`, `R211`) para evitar condiciones de carrera ante ráfagas concurrentes.
- Lock en memoria por `branch_id + periodo` en sincronización SIRE RCE (`R225`) y semáforo de concurrencia para descargas Puppeteer (`R228`).
- Ejecución atómica de compras, ventas, movimientos de almacén, amortizaciones y aperturas/cierres en bloques `db.transaction()`.

### 5.5 Idempotencia HTTP (`Idempotency-Key`)
- El middleware `src/core/idempotency.hook.js` protege las mutaciones financieras e inventariables críticas (`cajas` en apertura/movimientos/anular/cierre, `caja-chica`, `ventas`, `productos` en `/carga-masiva`, `stock`, `movalmacen`, `compras`, `cuepagar`, `cuecobrar` y `guias` en `POST /` y `POST /:id/anular`). Tanto en `cajas` (`R211`) como en `caja-chica` la cabecera `Idempotency-Key` es obligatoria (`required: true`), mientras que en los demás módulos listados se valida cuando se envía (`required: false`).
- Calcula hash `SHA-256` del payload por tenant y ruta: rechaza reutilización de llave con distinto cuerpo (`HTTP 409 Conflict`), bloquea ejecuciones duplicadas en vuelo (`HTTP 425 Too Early`), responde con replay determinista (`X-Idempotent-Replayed: true`) y propaga `request.idempotencyKey` hacia índices únicos parciales en PostgreSQL.

### 5.6 Patrón Transactional Outbox y Advisory Locks
- Los movimientos físicos de ventas y almacén insertan eventos ligeros dentro de la misma transacción en `kardex_tributario_outbox`, mientras `KardexTributarioWorker` los procesa asíncronamente con `FOR UPDATE SKIP LOCKED`.
- Tareas periódicas globales como `InventarioAlertasWorker` utilizan `pg_try_advisory_lock` para garantizar ejecución única incluso en despliegues multi-proceso con PM2.

### 5.7 Bitácoras de Auditoría Inmutables
- Los dominios críticos registran trazabilidad append-only con estado previo/nuevo, usuario e IP de origen en `auditoria_caja_turnos`, `auditoria_movimiento_stock`, `auditoria_compras`, `auditoria_cuentas_por_pagar`, `auditoria_cuentas_por_cobrar`, `auditoria_caja_chica` y `auditoria_guias_remision`.

### 5.8 Zona Horaria y Timestamps de Base de Datos (`R223`)
- Todos los timestamps automáticos de registro, auditoría o movimiento (`created_at`, `updated_at`, `fecha_registro`, `fecha_anulacion`) se asignan en PostgreSQL mediante `DEFAULT now()` o `sql\`now()\``, evitando desfases UTC en Node.js.
- Para fallbacks de fecha calendario (`YYYY-MM-DD`, ej. `fecha_emision`), el backend utiliza `src/utils/fechaLima.js` (`America/Lima`).

---

## 6. Referencias Técnicas Complementarias

- 👉 **[ERPEstructuraDB.txt](../FRONT/ERPEstructuraDB.txt)** — Esquema DBML de referencia de tablas, índices y escalas del ERP.
- 👉 **[ReglasERP.txt](../FRONT/ReglasERP.txt)** — Catálogo completo de reglas de negocio y arquitectura (`R01`–`R252`).
- 👉 **[ARQUITECTURA_ESCALABILIDAD.md](ARQUITECTURA_ESCALABILIDAD.md)** — Especificaciones técnicas de arquitectura DDD vertical, escalabilidad y evolución modular.
- 👉 **[HISTORIAL_MODULOS_PERMISOS.md](HISTORIAL_MODULOS_PERMISOS.md)** — Registro vivo de módulos desarrollados, historial de migraciones y matriz real de permisos RBAC en PostgreSQL 18.
