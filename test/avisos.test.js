// Avisos de Vehículos e Inmuebles: el móvil (js/queries.js) debe sacar los mismos
// que el hub de Homecore. Carga el código del escritorio de ../FinLock (o de
// HOMECORE_DIR) para crear la BD con su esquema y comparar con sus funciones.
// Ejecutar desde la raíz del repo: node --test
const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const vm = require('vm')

const HOMECORE = path.resolve(process.env.HOMECORE_DIR || path.join(__dirname, '../../FinLock'))
const MOVIL = path.join(__dirname, '..')

// Código del móvil en su propio contexto, como en el navegador (scripts globales)
function cargarMovil(extra = {}) {
  const ctx = vm.createContext({ Date, Math, String, Number, Object, Array, JSON, Set, Map, console, ...extra })
  for (const f of ['js/queries.js', ...(extra._archivos || [])])
    vm.runInContext(fs.readFileSync(path.join(MOVIL, f), 'utf8'), ctx, { filename: f })
  return ctx
}
// Lo que devuelve el contexto vm es de otro «realm» (otro Array.prototype):
// se copia para poder compararlo con deepStrictEqual
const plano = x => JSON.parse(JSON.stringify(x))

const iso = dias => {
  const d = new Date(); d.setDate(d.getDate() + dias)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const mesIso = meses => {
  const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + meses)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

// BD vacía nueva con el esquema completo de Homecore (las funciones del
// escritorio trabajan siempre sobre la última abierta)
const escritorio = () => require(path.join(HOMECORE, 'db.js'))
const bdNueva = () => escritorio().initEmpty()

function poblar(db, config) {
  const run = (sql, p = []) => db.run(sql, p)
  // Vehículos
  run(`INSERT INTO vehicles (id,matricula,marca,modelo,estado) VALUES ('v1','1234ABC','Seat','León','activo')`)
  run(`INSERT INTO vehicle_itv (vehicle_id,fecha,fecha_proxima) VALUES ('v1',?,?)`, [iso(-400), iso(-5)])
  run(`INSERT INTO vehicles (id,matricula,marca,modelo,estado,itv_proxima) VALUES ('v2','5678DEF','Kia','<Ceed> & co','activo',?)`, [iso(30)])
  run(`INSERT INTO vehicles (id,matricula,marca,modelo,estado,itv_proxima) VALUES ('v3','9999ZZZ','Ford','Fiesta','baja',?)`, [iso(-10)])
  // Póliza renovada: la anterior vencida no avisa; la nueva vence en 20 días
  run(`INSERT INTO vehicle_insurance (id,vehicle_id,compania,fecha_vencimiento,definitivo) VALUES ('s0','v1','Mapfre',?,1)`, [iso(-345)])
  run(`INSERT INTO vehicle_insurance (id,vehicle_id,compania,fecha_vencimiento,definitivo) VALUES ('s1','v1','Mapfre',?,1)`, [iso(20)])
  run(`INSERT INTO vehicle_insurance_payments (id,insurance_id,numero,fecha,importe_cents) VALUES ('p1','s1',1,?,12000)`, [iso(-3)])
  run(`INSERT INTO vehicle_insurance_payments (id,insurance_id,numero,fecha,importe_cents) VALUES ('p2','s1',2,?,12000)`, [iso(10)])
  run(`INSERT INTO vehicle_insurance_payments (id,insurance_id,numero,fecha,importe_cents) VALUES ('p3','s1',3,?,12000)`, [iso(40)])
  // Presupuesto no contratado: sus pagos no avisan
  run(`INSERT INTO vehicle_insurance (id,vehicle_id,compania,fecha_vencimiento,definitivo) VALUES ('s2','v2','Otra',?,0)`, [iso(400)])
  run(`INSERT INTO vehicle_insurance_payments (id,insurance_id,numero,fecha,importe_cents) VALUES ('p4','s2',1,?,5000)`, [iso(5)])
  // Próxima revisión (Mantenimiento): v1 a 1.200 km según su última lectura; v2 con la fecha ya pasada
  run(`INSERT INTO vehicle_maintenance (id,vehicle_id,fecha,km,concepto,proxima_revision_km) VALUES ('m1','v1',?,80000,'Aceite',95000)`, [iso(-200)])
  run(`INSERT INTO vehicle_odometer (vehicle_id,fecha,km) VALUES ('v1',?,93800)`, [iso(-1)])
  run(`INSERT INTO vehicle_maintenance (id,vehicle_id,fecha,concepto,proxima_revision_fecha) VALUES ('m2','v2',?,'Aceite',?)`, [iso(-300), iso(-3)])
  // v4: pasada por km con la fecha de la revisión aún lejos (el aviso lleva la fecha de hoy)
  run(`INSERT INTO vehicles (id,matricula,marca,modelo,estado) VALUES ('v4','4444GHI','Opel','Corsa','activo')`)
  run(`INSERT INTO vehicle_maintenance (id,vehicle_id,fecha,concepto,proxima_revision_km,proxima_revision_fecha) VALUES ('m4','v4',?,'Aceite',50000,?)`, [iso(-100), iso(180)])
  run(`INSERT INTO vehicle_odometer (vehicle_id,fecha,km) VALUES ('v4',?,50100)`, [iso(0)])
  // Impuesto de circulación (uno por llegar, otro sin constar) y multas (en plazo y fuera)
  run(`INSERT INTO vehicle_taxes (id,vehicle_id,anio,fecha_cargo,importe_cents) VALUES ('t1','v4',2000,?,9500)`, [iso(10)])
  run(`INSERT INTO vehicle_taxes (id,vehicle_id,anio,fecha_cargo,importe_cents) VALUES ('t2','v1',2001,?,123456)`, [iso(-10)])
  run(`INSERT INTO vehicle_fines (id,vehicle_id,fecha_notificacion,importe_cents) VALUES ('mu1','v4',?,20000)`, [iso(-5)])
  run(`INSERT INTO vehicle_fines (id,vehicle_id,fecha_notificacion,importe_cents) VALUES ('mu2','v3',?,20000)`, [iso(-25)])
  // Inmuebles
  run(`INSERT INTO properties (id,nombre,direccion) VALUES ('i1','Piso Centro','C/ Mayor 1')`)
  run(`INSERT INTO properties (id,nombre,direccion) VALUES ('i2','Local','C/ Menor 2')`)
  run(`INSERT INTO property_tenants (id,nombre) VALUES ('t1','Ana')`)
  run(`INSERT INTO property_tenants (id,nombre) VALUES ('t2','Luis')`)
  run(`INSERT INTO property_leases (id,property_id,tenant_id,fecha_inicio,fecha_fin,renta_cents,estado,proxima_revision_fecha,facturacion_desde)
       VALUES ('l1','i1','t1',?,?,80000,'activo',?,?)`, [iso(-700), iso(40), iso(10), mesIso(-3)])
  run(`INSERT INTO property_leases (id,property_id,tenant_id,fecha_inicio,fecha_fin,renta_cents,estado,proxima_revision_fecha)
       VALUES ('l2','i2','t2',?,?,50000,'activo',?)`, [iso(-100), iso(-2), iso(50)])
  run(`INSERT INTO property_invoices (id,numero,lease_id,periodo,fecha_emision) VALUES ('f1','REC-1','l2',?,?)`, [mesIso(-3), iso(-90)])
  run(`INSERT INTO property_incidents (id,property_id,titulo,fecha_apertura,estado,prioridad) VALUES ('n1','i1','Fuga de agua',?,'abierta','urgente')`, [iso(-1)])
  run(`INSERT INTO property_incidents (id,property_id,titulo,fecha_apertura,estado,prioridad) VALUES ('n2','i1','Pintar',?,'abierta','normal')`, [iso(-1)])
  // Certificado (uno viejo caducado y el vigente, que caduca en 30 días) y gas pasado
  run(`INSERT INTO property_inspections (id,property_id,tipo,fecha,valido_hasta) VALUES ('r1','i1','certificado_energetico',?,?)`, [iso(-4000), iso(-400)])
  run(`INSERT INTO property_inspections (id,property_id,tipo,fecha,valido_hasta) VALUES ('r2','i1','certificado_energetico',?,?)`, [iso(-3600), iso(30)])
  run(`INSERT INTO property_inspections (id,property_id,tipo,fecha,valido_hasta) VALUES ('r3','i2','gas',?,?)`, [iso(-2000), iso(-3)])
  // Seguro del hogar: definitiva que vence en 20 días con plazos (uno vencido y dos por llegar)
  // y una oferta sin marcar con un gasto que no debe avisar
  run(`INSERT INTO property_insurance (id,property_id,compania,fecha_inicio,fecha_vencimiento,definitivo) VALUES ('h1','i1','Mapfre',?,?,1)`, [iso(-345), iso(20)])
  ;[[1, -5], [2, 10], [3, 40], [4, 100]].forEach(([k, d]) =>
    run(`INSERT INTO property_expenses (id,property_id,descripcion,fecha_doc,total_cents,insurance_id,plazo_numero) VALUES (?,'i1','Seguro hogar',?,10000,'h1',?)`, ['e' + k, iso(d), k]))
  run(`INSERT INTO property_insurance (id,property_id,compania,fecha_inicio,fecha_vencimiento,definitivo) VALUES ('h2','i2','Otra',?,?,0)`, [iso(-10), iso(5)])
  run(`INSERT INTO property_expenses (id,property_id,descripcion,fecha_doc,total_cents,insurance_id,plazo_numero) VALUES ('e9','i2','Seguro hogar',?,5000,'h2',1)`, [iso(2)])
  if (config !== undefined) run(`INSERT INTO app_meta (clave,valor) VALUES ('inmuebles_facturacion_config',?)`, [config])
}

const clave = a => [a.texto, a.fecha, a.importe_cents ?? null]
const ordenar = l => [...l].sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]))

test('coincide con el escritorio', async () => {
  const dbmod = escritorio()
  const db = await bdNueva()
  poblar(db, '{"aviso_revision_dias":15,"antelacion_dias":0}')
  const esperado = [...dbmod.getVehiculosAlertas(), ...dbmod.getInmueblesAlertas()]
  const movil = plano(cargarMovil().getAvisos(db))
  assert.ok(esperado.length >= 9, 'los datos de prueba deben generar avisos de todos los tipos')
  assert.ok(movil.some(a => a.texto === 'Revisión: 1234ABC Seat León — faltan 1.200 km'))
  assert.ok(movil.some(a => a.tipo === 'impuesto' && !a.urgente), 'impuesto por llegar')
  assert.ok(movil.some(a => a.tipo === 'impuesto' && a.urgente && a.texto.includes('no consta')), 'impuesto sin constar')
  assert.ok(movil.some(a => a.tipo === 'multa' && a.texto.includes('(50 %)')), 'multa en plazo')
  assert.ok(movil.some(a => a.tipo === 'multa' && a.texto.startsWith('Multa sin pagar')), 'multa fuera de plazo')
  assert.ok(movil.some(a => a.texto === 'Pago seguro hogar 1/4 (Mapfre): Piso Centro'), 'plazo del seguro vencido')
  assert.ok(movil.some(a => a.texto === 'Certificado energético de Piso Centro caduca'), 'certificado')
  assert.ok(movil.some(a => a.texto === 'Revisión del gas de Local pasada'), 'gas')
  assert.ok(movil.some(a => a.texto.startsWith('Seguro de hogar (Mapfre) de Piso Centro renueva el')), 'renovación')
  assert.deepStrictEqual(ordenar(movil.map(clave)), ordenar(esperado.map(clave)))
  // Ordenados por fecha
  const fechas = movil.map(a => a.fecha)
  assert.deepStrictEqual(fechas, [...fechas].sort())
  // Módulo y urgencia
  const itv = movil.find(a => a.tipo === 'itv' && a.vencido)
  assert.strictEqual(itv.modulo, 'vehiculos')
  assert.strictEqual(itv.urgente, true)
  const contrato = movil.find(a => a.tipo === 'contrato' && !a.vencido)
  assert.strictEqual(contrato.modulo, 'inmuebles')
  assert.strictEqual(contrato.urgente, false)
})

test('sin tablas de Homecore', async () => {
  const initSqlJs = require(path.join(HOMECORE, 'node_modules/sql.js'))
  const SQL = await initSqlJs()
  const db = new SQL.Database()
  db.run('CREATE TABLE accounts (id TEXT)')
  assert.deepStrictEqual(plano(cargarMovil().getAvisos(db)), [])
})

test('config rota', async () => {
  const db2 = await bdNueva()
  poblar(db2, '{roto')
  const avisos = cargarMovil().getAvisos(db2)
  // Revisión a +50 días: avisa con el valor por defecto (60)
  assert.ok(avisos.some(a => a.tipo === 'revision_renta' && a.texto.includes('Luis')))
})

test('htmlAvisos', () => {
  // esc, eur y fecha son globales de app.js; aquí, sus mismas definiciones
  const app = fs.readFileSync(path.join(MOVIL, 'js/app.js'), 'utf8')
  const def = nombre => app.match(new RegExp(`^function ${nombre}[(].*$`, 'm'))[0]
  const ctx = cargarMovil({ _archivos: ['js/avisos.js'],
    fmtFecha: new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' }) })
  vm.runInContext([def('esc'), def('fecha')].join('\n'), ctx)
  vm.runInContext(app.slice(app.indexOf('function eur('), app.indexOf('function fecha(')), ctx)

  const a = (texto, extra = {}) => ({ modulo: 'vehiculos', tipo: 'itv', texto, fecha: '2026-12-20', vencido: false, urgente: false, ...extra })
  const html = ctx.htmlAvisos([
    a('ITV caducada: 1234ABC', { urgente: true, vencido: true, fecha: '2026-12-01' }),
    a('<b>x</b> & y', { modulo: 'inmuebles', tipo: 'incidencia' }),
    a('Pago seguro 1/3', { tipo: 'seguro', importe_cents: -12000 }),
    a('cuatro'), a('cinco'), a('seis'),
  ])
  const cuenta = re => (html.match(re) || []).length
  assert.ok(html.includes('Avisos (6)'))
  assert.strictEqual(cuenta(/class="aviso-row[ "]/g), 6)
  assert.strictEqual(cuenta(/aviso-row--extra/g), 2)
  assert.strictEqual(cuenta(/aviso-row--urgente/g), 1)
  assert.ok(html.includes('Ver todos (6)'))
  assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt; &amp; y'))
  assert.ok(html.includes('-120,00 €'))  // eur() usa espacio de no separación
  assert.strictEqual(ctx.htmlAvisos([]), '')
  assert.ok(!ctx.htmlAvisos([a('uno')]).includes('Ver todos'))
})

test('htmlAvisos con una fecha mal formada no rompe la tarjeta', () => {
  const app = fs.readFileSync(path.join(MOVIL, 'js/app.js'), 'utf8')
  const ctx = cargarMovil({ _archivos: ['js/avisos.js'],
    fmtFecha: new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' }) })
  vm.runInContext(app.slice(app.indexOf('function eur('), app.indexOf('function formatMes(')), ctx)
  const avisos = [
    { modulo: 'vehiculos', tipo: 'itv', texto: 'ITV rara', fecha: '15/03/2027', vencido: false, urgente: false },
    { modulo: 'inmuebles', tipo: 'contrato', texto: 'Contrato bien', fecha: '2027-01-16', vencido: false, urgente: false },
  ]
  const html = ctx.htmlAvisos(avisos)
  assert.ok(html.includes('ITV rara'))
  assert.ok(html.includes('15/03/2027'))
  assert.ok(html.includes('Contrato bien'))
})
