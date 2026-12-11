# 📋 Historial de Módulos Desarrollados y Matriz de Conciliación RBAC (pERP-2027)

> **Propósito:** Registro vivo de todos los módulos desarrollados, migraciones aplicadas, permisos reales en PostgreSQL y desfases detectados entre código y BD.  
> **Uso:** Consultar antes de crear nuevos permisos, rutas o módulos para evitar código duplicado o permisos seteados en duro sin respaldo en la tabla `permisos`.  
> **Última auditoría contra PostgreSQL 18.7:** `2026-12-09` (`27` módulos · `110` permisos en BD).

---

## 1. Historial de Módulos Desarrollados

| # | Módulo / Bloque | Prefijo API (`BACK`) | Ruta UI (`FRONT`) | Migraciones Aplicadas | Workers | Tests Unitarios | Estado |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| 1 | **Auth y Sesiones Multi-Tenant** | `/api/auth` | `/login` | `0000`–`0002` | — | `auth_service.test.js`, `rbac.permissions.test.js`, `rls.isolation.test.js` | ✅ Operativo |
| 2 | **Manager (Empresas, Sucursales, Almacenes, Cajas, Usuarios, Roles, Módulos)** | `/api/empresas`, `/api/sucursales`, `/api/almacenes`, `/api/cajas`, `/api/usuarios`, `/api/roles`, `/api/modulos`, `/api/permisos`, `/api/configuraciones` | `/empresas`, `/sucursales`, `/almacenes`, `/cajas`, `/usuarios`, `/roles`, `/modulos`, `/configuracion` | `0000`–`0002` | — | `usuarios.security.test.js` | ✅ Operativo |
| 3 | **Clientes y Proveedores** | `/api/clientes`, `/api/proveedores` | `/clientes`, `/proveedores` | `0000`–`0002` | — | — | ✅ Operativo |
| 4 | **Productos, Presentaciones y Precios Masivos** | `/api/productos` (`/precios`, `/precios/masivo`) | `/productos`, `/precios`, `/consulta-precios` | `0000`–`0002`, **`0005`** | — | `conciliacion.almacen_productos.test.js` | ✅ Conciliado (`R114–R127`, `R134–R141`) |
| 5 | **Combos Promocionales** | `/api/combos` | `/combos` | `0003`, **`0005`** | — | — | ✅ Conciliado (`R18–R19`, `R123`, `R138`) |
| 6 | **Stock Operativo y Kárdex Físico** | `/api/stock` (`/ajuste`, `/carga-masiva`, `/reiniciar-masivo`, `/kardex`) | `/stock` | `0000`–`0002`, **`0005`** | — | `conciliacion.almacen_productos.test.js` | ✅ Conciliado (`R20–R23`, `R113–R120`) |
| 7 | **Movimientos de Almacén, Lotes/Series y Transferencias** | `/api/movalmacen` (`/procesar`, `/despachar`, `/recepcionar`, `/revertir-transito`) | `/movalmacen` | **`0004`**, **`0005`**, **`0009`** | — | `conciliacion.almacen_productos.test.js` | ✅ Conciliado (migrado a `cuentas_por_pagar`, `R49`, `R55`, `R64`) |
| 8 | **Kárdex Tributario Valorizado (Formato 13.1 SUNAT)** | `/api/stock/tributario/*` (`/conciliacion`, `/excepciones`, `/periodos`, `/exportar-ple`) | *(Pendiente UI)* | **`0005`**, **`0008`** | `kardexTributarioWorker.js` | `kardex.tributario.test.js` | ✅ Backend completo (`R97–R112`) |
| 9 | **Pre-Ventas, Ventas y Facturación** | `/api/preventas`, `/api/ventas` | `/vender`, `/pagar`, `/gespreventas`, `/listventas`, `/vales`, `/facturacion` | `0000`–`0002`, **`0005`** | `preventasExpirationWorker.js` | — | ✅ Operativo (encola Outbox Tributario; falta envío XML/CDR SUNAT) |
| 10 | **Caja, Turnos y Arqueos** | `/api/cajas/turnos/*` | `/caja` | `0000`–`0002` | — | — | ✅ Operativo (`R31–R38`) |
| 11 | **Notificaciones Enterprise + WhatsApp Evolution API v1/v2** | `/api/notificaciones/*` (`/envios/*`, `/configuracion-whatsapp`, `/webhook/evolution`, `/evaluar-inventario`) | `NotificacionesBell.jsx` *(pendiente vista Monitor WhatsApp)* | **`0006`**, **`0007`** | `inventarioAlertasWorker.js` | `notificaciones.engine.test.js`, `whatsapp.evolution.test.js` | ✅ Backend completo (`R142–R156`) |
| 12 | **Cuentas por Pagar Centralizadas (`CUEPAGAR`)** | `/api/cuepagar` (alias `/api/cuentas-por-pagar`) | *(Pendiente UI)* | **`0009`** | — | `cuentasPorPagar.test.js` | ✅ Backend completo (`R64`, `R76–R86`, usa `cuepagar.*`) |
| 13 | **Compras y SIRE (`LISTCOMPRAS`)** | `/api/compras` (alias `/api/listcompras`) | *(Carpeta vacía)* | Tablas base en `0000`, **`0011`** | — | `compras.test.js` | ✅ Backend completo (`R40–R41`, `R65–R75`, `R86–R88`, usa `listcompras.*`) |
| 14 | **Caja Chica (`CAJA_CHICA`)** | `/api/caja-chica` | *(Pendiente UI)* | Tablas base en `0000`, **`0010`** | — | `cajaChica.test.js` | ✅ Backend completo (`R89–R96`, usa `caja_chica.*`) |
| 15 | **Guías de Remisión (`GUIAS`) y Notas de Crédito** | *(Pendiente)* | *(Pendiente)* | Tablas base en `0000` | — | — | ❌ Diseñado (`R43–R44`) |

---

## 2. Catálogo Real de Módulos y Permisos en PostgreSQL 18.7

> **Fuente:** Consulta directa a `public.modulos` (27 filas) y `public.permisos` (110 filas).

| Código Módulo BD | Tipo | Ruta en BD | Permisos Existentes en `public.permisos` |
| :--- | :---: | :--- | :--- |
| `ADMINISTRACION` | `MODULO` | *(contenedor)* | — |
| `CONFIGURACION` | `MODULO` | *(contenedor)* | — |
| `GESCOMPRAS` | `MODULO` | *(contenedor)* | — |
| `GESVENTAS` | `MODULO` | *(contenedor)* | — |
| `ALMACENES` | `MENU` | — | `almacenes.ver`, `almacenes.crear`, `almacenes.editar`, `almacenes.eliminar` |
| `CAJA` | `MENU` | — | `caja.ver`, `caja.crear`, `caja.editar`, `caja.eliminar`, `caja.ver_totales_cierre` |
| `CAJA_CHICA` | `MENU` | `/caja-chica` | `caja_chica.ver`, `caja_chica.aperturar`, `caja_chica.gastar`, `caja_chica.reembolsar`, `caja_chica.cerrar`, `caja_chica.anular`, `caja_chica.administrar` |
| `CAJAS` | `MENU` | — | `cajas.ver`, `cajas.crear`, `cajas.editar`, `cajas.eliminar` |
| `CLIENTES` | `MENU` | — | `clientes.ver`, `clientes.crear`, `clientes.editar`, `clientes.eliminar` |
| `COMBOS` | `MENU` | — | `combos.ver`, `combos.crear`, `combos.editar`, `combos.eliminar` |
| `CUEPAGAR` | `MENU` | — | `cuepagar.ver`, `cuepagar.crear`, `cuepagar.editar`, `cuepagar.eliminar`, `cuepagar.pagar`, `cuepagar.reprogramar`, `cuepagar.extornar`, `cuepagar.pagar_desde_caja_turno` |
| `EMPRESAS` | `MENU` | — | `empresas.ver`, `empresas.crear`, `empresas.editar`, `empresas.eliminar` |
| `FACTURACION` | `MENU` | — | `facturacion.ver`, `facturacion.crear`, `facturacion.editar`, `facturacion.eliminar` |
| `GESPREVENTAS` | `MENU` | — | `gespreventas.ver`, `gespreventas.crear`, `gespreventas.editar`, `gespreventas.eliminar` |
| `GUIAS` | `MENU` | — | `guias.ver`, `guias.crear`, `guias.editar`, `guias.eliminar` |
| `LISTCOMPRAS` | `MENU` | — | `listcompras.ver`, `listcompras.crear`, `listcompras.editar`, `listcompras.eliminar`, `listcompras.anular`, `listcompras.sire_sync`, `listcompras.recepcionar` |
| `LISTVALES` | `MENU` | — | `listvales.ver`, `listvales.crear`, `listvales.editar`, `listvales.eliminar` |
| `LISTVENTAS` | `MENU` | — | `listventas.ver`, `listventas.crear`, `listventas.editar`, `listventas.eliminar` |
| `MODULOS` | `MENU` | — | `modulos.ver`, `modulos.crear`, `modulos.editar`, `modulos.eliminar` |
| `MOVALMACEN` | `MENU` | `/movimientos-almacen` ⚠️ | `movalmacen.ver`, `movalmacen.crear`, `movalmacen.editar`, `movalmacen.eliminar`, `movalmacen.procesar`, `movalmacen.aprobar`, `movalmacen.filtrar_sucursal`, `movalmacen.modificar_precio_costo`, `movalmacen.modificar_precio_venta` |
| `PRODUCTOS` | `MENU` | — | `productos.ver`, `productos.crear`, `productos.editar`, `productos.eliminar`, `productos.vender_bajo_costo`, `productos.carga_masiva` |
| `PROVEEDORES` | `MENU` | — | `proveedores.ver`, `proveedores.crear`, `proveedores.editar`, `proveedores.eliminar` |
| `ROLES` | `MENU` | — | `roles.ver`, `roles.crear`, `roles.editar`, `roles.eliminar` |
| `STOCK` | `MENU` | — | `stock.ver`, `stock.crear`, `stock.editar`, `stock.eliminar`, `kardex.ver_valorizado`, `kardex.exportar_sunat`, `kardex.cerrar_periodo`, `kardex.recalcular`, `kardex.configurar_metodo`, `kardex.conciliar` |
| `SUCURSALES` | `MENU` | — | `sucursales.ver`, `sucursales.crear`, `sucursales.editar`, `sucursales.eliminar` |
| `USUARIOS` | `MENU` | — | `usuarios.ver`, `usuarios.crear`, `usuarios.editar`, `usuarios.eliminar` |
| `VENDER` | `MENU` | — | `vender.ver`, `vender.crear`, `vender.editar`, `vender.eliminar` |

---

## 3. Desfases RBAC Detectados (Pendientes de Conciliación Limpia)

> [!WARNING]
> Los siguientes permisos o rutas están referenciados en código o documentación, pero **difieren** de la tabla `public.permisos` / `public.modulos`. Conciliarlos en una migración única antes de asignar roles en producción:

| Elemento en Código / Spec | Dónde aparece | Estado en BD | Acción Recomendada al Conciliar |
| :--- | :--- | :--- | :--- |
| `empresas.modulos` | `empresas.routes.js` (L32, L39, L46, L53) | ❌ No existe en `permisos` | Sembrar `empresas.modulos` bajo módulo `EMPRESAS` (hoy solo pasa SuperAdmin o quien tenga `empresas.editar`). |
| `productos.vender_bajo_costo` | `productos.service.js` (`R115`) | ❌ No existe en `permisos` | Sembrar `productos.vender_bajo_costo` bajo módulo `PRODUCTOS`. |
| `configuracion.editar` | `notificaciones.routes.js` (L45–L60) | ❌ No existe en `permisos` | Unificar a `empresas.editar` o sembrar módulo/permiso `COMUNICACIONES` (`comunicaciones.configurar`). |
| `kardexprod.*` | `stock.routes.js` (L24–L71) | ❌ Módulo en BD es `STOCK` | Deprecar alias `kardexprod.*` una vez verificado que ningún rol legacy lo usa; dejar solo `stock.*` y `kardex.*`. |
| `ventas.anular` | `ventas.routes.js` (L30) | ❌ Módulos en BD son `LISTVENTAS`/`VENDER`/`FACTURACION` | Sembrar `listventas.anular` (o mantener `listventas.eliminar`) y quitar alias huérfanos. |
| `cuentas_pagar.*` vs `cuepagar.*` | `ERPEstructuraDB.txt` (`R81`, `R85`) vs `public.permisos` | ⚠️ En BD ya existe `CUEPAGAR` (`cuepagar.*`) | Al implementar Cuentas por Pagar, usar **`cuepagar.*`** (ej. `cuepagar.pagar`, `cuepagar.extornar`, `cuepagar.reprogramar`, `cuepagar.pagar_desde_caja_turno`) en lugar de crear un módulo duplicado `cuentas_pagar`. |
| `MOVALMACEN.ruta` | `public.modulos` (`/movimientos-almacen`) vs `FRONT/src/router/index.jsx` (`/movalmacen`) | ⚠️ Ruta distinta | Actualizar `UPDATE modulos SET ruta = '/movalmacen' WHERE codigo = 'MOVALMACEN'` para que coincida con el router de React. |
| Módulo `COMUNICACIONES` | Pendiente en `public.modulos` | ❌ No existe | Cuando se implemente la pantalla Frontend de Monitor WhatsApp + Evolution API, crear el menú `COMUNICACIONES` bajo `CONFIGURACION` con `comunicaciones.ver`, `comunicaciones.enviar`, `comunicaciones.configurar`. |

---

## 4. Reglas de Oro para Evitar Permisos Huérfanos en Futuros Módulos
1. **BD primero, código después:** Ninguna ruta en `BACK/src/modules/*/*.routes.js` puede declarar `{ config: { permission: 'x.y' } }` si `'x.y'` no está sembrado en una migración SQL (`INSERT INTO permisos ... ON CONFLICT DO NOTHING`) y registrado en este archivo.
2. **Reutilizar el código exacto de `public.modulos`:** Antes de nombrar permisos nuevos, revisar la tabla de la Sección 2 (ej. usar `cuepagar.*` para `CUEPAGAR`, `listcompras.*` para `LISTCOMPRAS`, `guias.*` para `GUIAS`).
3. **Un solo archivo de sincronización:** Cada vez que se termine un módulo nuevo, actualizar la Sección 1 y Sección 2 de este documento junto con `BACK/backend_index.md`.
