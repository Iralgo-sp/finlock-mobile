# Avisos de Vehículos e Inmuebles en FinLock Mobile — diseño

## Qué y por qué
Ver de un vistazo, al abrir la app en el móvil, los mismos avisos que el hub de
Homecore muestra para Vehículos e Inmuebles, sin tener que abrir el ordenador.

## Objetivos
- Mismos avisos y mismas reglas que el escritorio (`getVehiculosAlertas` en
  `db/vehiculos.js` y `getInmueblesAlertas` en `db/inmuebles.js` de Homecore):
  - Vehículos (60 días): ITV próxima/caducada, seguro que vence/vencido (solo la
    última póliza), pagos del seguro sin registrar (los vencidos y el siguiente de
    cada póliza contratada).
  - Inmuebles: contrato que vence/vencido (60 días), incidencias abiertas alta/urgente,
    revisión de renta (antelación `aviso_revision_dias` de
    `app_meta.inmuebles_facturacion_config`, 60 por defecto), meses pendientes de
    facturar (antelación `antelacion_dias`; un aviso por contrato).
- Visibles sin tocar nada al abrir la app.

## No objetivos
- Ninguna acción sobre el aviso (el móvil es solo lectura y no tiene módulos de
  Vehículos/Inmuebles): tocar un aviso no hace nada.
- No se escribe nunca en la BD (el escritorio aplica revisiones de renta vencidas al
  calcular; en el móvil no hace falta, porque el aviso de facturar no muestra importes).

## Antiobjetivos
- Que la tarjeta estorbe la vista de cuentas cuando no hay nada que avisar.
- Que un archivo sin tablas de Homecore (o con un error) impida ver las cuentas.

## Enfoques considerados
- **A. Tarjeta de avisos encima del patrimonio neto en Cuentas** — elegido: se ve al
  abrir, Cuentas sigue siendo la pantalla de inicio, desaparece si no hay avisos.
- B. Pestaña «Avisos» como primera: más espacio, pero el saldo queda a un toque más.
- C. Contador en la barra inferior: no dice qué vence sin entrar.

## Diseño
- `queries.js`: `getAvisos(db)` → lista `{ modulo: 'vehiculos'|'inmuebles', texto,
  fecha, vencido, importe_cents? }` ordenada por fecha; traducción directa de las dos
  funciones del escritorio. Cada bloque en su propio try/catch: si falta una tabla, ese
  bloque no da avisos.
- `app.js` (`renderCuentas`): tarjeta «Avisos (n)» encima de la de patrimonio neto, con
  icono de coche o casa, texto, fecha corta («3 dic») e importe si lo hay. En rojo si
  está vencido o faltan ≤ 7 días (mismo criterio «urgente» del hub). Muestra los 4
  primeros y «Ver todos (n)» despliega el resto en la propia tarjeta. Sin avisos, no
  se pinta.
- `style.css`: estilos de la tarjeta con las variables y patrones existentes.
- Prueba: ampliar el script de prueba (BD de Homecore + cifrado del escritorio) con
  datos de vehículos/inmuebles y comparar `getAvisos` del móvil con
  `getVehiculosAlertas` + `getInmueblesAlertas` del escritorio.

## Decisiones mías (revisables)
- Límite de 4 visibles antes de «Ver todos».
- Iconos con SVG en línea, como el resto de la app, no emoji.
- Fecha de «hoy» del móvil, en hora local (igual que `hoyLocal` del escritorio).
