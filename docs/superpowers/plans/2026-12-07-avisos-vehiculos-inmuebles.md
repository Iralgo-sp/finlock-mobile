# Avisos de Vehículos e Inmuebles — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tarjeta «Avisos (n)» encima del patrimonio neto en Cuentas con los avisos de Vehículos e Inmuebles del hub de Homecore.

**Architecture:** `getAvisos(db, hoy)` en `js/queries.js` traduce `getVehiculosAlertas` (Homecore `db/vehiculos.js:815`) y `getInmueblesAlertas` (`db/inmuebles.js:944`, con `getPeriodosPendientesFacturacion` `:1406` y `getFacturacionConfig` `:1293`) a consultas de solo lectura sobre sql.js. `renderCuentas` en `js/app.js` la pinta.

**Tech Stack:** JS clásico sin módulos en el navegador, sql.js 1.10.3; prueba en Node 24 que carga el código de Homecore de `../FinLock`.

**Spec:** `docs/superpowers/specs/2026-12-07-avisos-vehiculos-inmuebles-design.md`

## Global Constraints
- Solo lectura: ninguna sentencia que escriba en la BD (no traducir `_aplicarRevisionesVencidas`).
- Textos idénticos a los del escritorio (mismas plantillas, `trim()` incluido).
- Vehículos y contratos: horizonte 60 días. Revisión de renta: `aviso_revision_dias` (por defecto 60). Facturación: `antelacion_dias` (por defecto 0), ambos de `app_meta` clave `inmuebles_facturacion_config` (JSON; si falta o no parsea, por defecto).
- «Urgente» = `vencido` o faltan ≤ 7 días (igual que `diasHasta(a.fecha) <= 7` del hub, que incluye fechas pasadas).
- UI, nombres y comentarios en español.

## Review Focus
- Archivo sin tablas de Vehículos/Inmuebles (BD antigua) → `getAvisos` devuelve `[]` y Cuentas se pinta igual. (Test en Tarea 1.)
- `inmuebles_facturacion_config` con JSON roto → valores por defecto, no excepción. (Test en Tarea 1.)
- Contrato activo con `facturacion_desde` antiguo y muchos meses pendientes → un único aviso «N meses (enero – diciembre)». (Cubierto por la comparación con el escritorio, Tarea 1.)
- Póliza renovada: la vencida anterior no avisa. (Cubierto por la comparación, Tarea 1.)
- Texto con `<` o `&` en nombres → se escapa con `esc()` al pintar. (Verificación en Tarea 2.)

---

### Task 1: `getAvisos` y su prueba contra el escritorio

**Files:**
- Modify: `js/queries.js` (añadir al final)
- Create: `test/avisos.test.js`

**Interfaces:**
- Produces: `getAvisos(db, hoy = new Date()) → Array<{ modulo: 'vehiculos'|'inmuebles', tipo: string, texto: string, fecha: 'AAAA-MM-DD', vencido: boolean, urgente: boolean, importe_cents?: number }>`, ordenado por `fecha` ascendente (empate: orden de aparición). `tipo` como en el escritorio (`itv`, `seguro`, `contrato`, `incidencia`, `revision_renta`, `factura`). `vencido` = `fecha < hoy` para todos los tipos (en incidencias y facturas el escritorio no lo pone; aquí sirve para pintar en rojo y es coherente con `urgente`).

- [ ] **Step 1: Escribir la prueba** `test/avisos.test.js` (Node, `node:test` + `node:assert`). Carga `db.js` de Homecore desde `process.env.HOMECORE_DIR || '../../FinLock'` (relativo al archivo), `initEmpty()`, inserta con SQL directo datos con fechas relativas a hoy y evalúa `js/queries.js` en un `vm` context. Casos:
  - `coincide con el escritorio`: con datos que cubran cada tipo — vehículo activo con ITV caducada (vía `vehicle_itv.fecha_proxima`) y otro con `itv_proxima` manual a +30 días; vehículo de baja con ITV caducada (no avisa); póliza renovada (anterior vencida + nueva a +20 días, `definitivo=1`) con 3 pagos sin `fecha_pago` (uno vencido, dos futuros: solo avisa el primero futuro); contrato activo que vence a +40 días con revisión a +10 días y `facturacion_desde` hace 3 meses sin facturas; incidencia abierta `urgente` y otra `normal` (no avisa); `app_meta` con `{"aviso_revision_dias":15,"antelacion_dias":0}`. Asserción: `getAvisos(db).map(a => [a.texto, a.fecha, a.importe_cents ?? null])` ordenado igual que `[...getVehiculosAlertas(), ...getInmueblesAlertas()]` mapeado igual y ordenado por fecha y texto.
  - `sin tablas de Homecore`: BD sql.js con solo `CREATE TABLE accounts(id TEXT)` → `deepEqual(getAvisos(db), [])`.
  - `config rota`: `app_meta` con `'{roto'` → no lanza y la revisión a +50 días sí avisa (por defecto 60).
- [ ] **Step 2: Ejecutar y ver que falla** — `node --test test/avisos.test.js` → FAIL «getAvisos is not defined».
- [ ] **Step 3: Implementar `getAvisos(db, hoy)`** en `js/queries.js`: un bloque por consulta del escritorio, cada uno en su `try/catch` (tabla ausente → sin avisos de ese bloque). `hoy`/horizontes como cadenas `AAAA-MM-DD` en hora local. Para facturación, replicar `_getLeasesActivosFacturables` (sin la llamada que escribe), `_periodosEntre`, el corte por `fecha_fin`, la agrupación por contrato y `nombrePeriodo` (año solo si ≠ año actual).
- [ ] **Step 4: Ejecutar** — `node --test test/avisos.test.js` → 3 pass.
- [ ] **Step 5: Commit** — `git add js/queries.js test/avisos.test.js && git commit -m "feat: avisos de vehículos e inmuebles calculados en el móvil"`

### Task 2: Tarjeta de avisos en Cuentas

**Files:**
- Create: `js/avisos.js` (pintado de la tarjeta; sin dependencias del DOM al cargar)
- Modify: `index.html` (cargar `js/avisos.js` antes de `js/app.js`)
- Modify: `js/app.js` (`renderCuentas`, ~línea 192: antes de `networth-card`)
- Modify: `css/style.css` (junto a `.networth-card`, línea ~260)
- Modify: `sw.js` (`CACHE` → `'finlock-mobile-v3'`, añadir `'./js/avisos.js'` a `SHELL`)
- Modify: `test/avisos.test.js`

**Interfaces:**
- Consumes: `getAvisos(db)` de la Tarea 1; `esc`, `eur`, `fecha` de `app.js` (globales; en la prueba se definen en el contexto).
- Produces: `htmlAvisos(avisos) → string` (vacío si no hay avisos) y `activarAvisos(contenedor)` (engancha «Ver todos»), en `js/avisos.js`.

- [ ] **Step 1: Prueba** en `test/avisos.test.js`, caso `htmlAvisos`: con 6 avisos (uno `urgente`, uno con texto `'<b>x</b> & y'`, uno con `importe_cents: -12000`): contiene `Avisos (6)`, 6 `aviso-row`, 2 `aviso-row--extra`, `Ver todos (6)`, 1 `aviso-row--urgente`, `&lt;b&gt;x&lt;/b&gt; &amp; y`, `-120,00 €`; `htmlAvisos([]) === ''`.
- [ ] **Step 2: Ejecutar** `node --test test/avisos.test.js` → FAIL «htmlAvisos is not defined».
- [ ] **Step 3: Implementar** `js/avisos.js`: `<div class="avisos-card">` con cabecera «Avisos (n)», filas `.aviso-row` (icono SVG en línea de coche o casa según `modulo`, `esc(texto)`, `fecha(a.fecha)`, `eur(importe_cents)` si existe; `.aviso-row--urgente` si `urgente`), de la 5.ª en adelante `.aviso-row--extra` (ocultas por CSS), botón `.avisos-ver-todos` «Ver todos (n)» solo si n > 4. `activarAvisos` añade `.is-open` a la tarjeta y quita el botón. Filas no clicables. En `renderCuentas`: `try { avisos = getAvisos(_db) } catch { avisos = [] }`, insertar `htmlAvisos(avisos)` antes de la tarjeta de patrimonio y llamar a `activarAvisos(lista)`.
- [ ] **Step 4: Estilos**: `.avisos-card` con el mismo fondo, borde, radio y márgenes que `.networth-card`; urgente en `var(--negative)`; resto `var(--text)`/`var(--text-muted)`; `.aviso-row--extra { display:none }` salvo dentro de `.avisos-card.is-open`.
- [ ] **Step 5: Ejecutar** `node --test test/avisos.test.js` → 4 pass.
- [ ] **Step 6: Ver en navegador**: página de prueba en el scratchpad (fuera del repo) que carga `css/style.css`, sql.js, `js/queries.js` y `js/avisos.js` del repo servidos con `python -m http.server`, monta una BD con los datos de la Tarea 1 y pinta la tarjeta; captura de pantalla a ancho móvil (390 px): 4 filas + «Ver todos», rojas las urgentes, al pulsar aparecen todas.
- [ ] **Step 7: Commit** — `git add js/avisos.js index.html js/app.js css/style.css sw.js test/avisos.test.js && git commit -m "feat: tarjeta de avisos de vehículos e inmuebles en Cuentas"`
