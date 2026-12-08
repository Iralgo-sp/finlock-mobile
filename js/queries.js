// Consultas SQL sobre la BD de FinLock cargada con sql.js

function rows(db, sql, params = []) {
  const result = db.exec(sql, params)
  if (!result.length) return []
  const { columns, values } = result[0]
  return values.map(row => Object.fromEntries(columns.map((c, i) => [c, row[i]])))
}

// Para cuentas de inversión (security_id IS NOT NULL) el balance es
// acciones × precio más reciente, NO el coste de compra (amount_cents).
function buildBalanceMap(db) {
  const balMap = {}

  // 1. Saldo base para todas las cuentas en su divisa nativa
  const br = db.exec('SELECT account_id, SUM(amount_cents) FROM splits GROUP BY account_id')
  if (br.length) for (const [id, bal] of br[0].values) balMap[id] = bal || 0

  // 1b. Convertir saldos de cuentas no-EUR a EUR usando el tipo de cambio más reciente.
  //     fx_rates.rate_micro = unidades de divisa por 1 €, en millonésimas.
  //     EUR_cents = native_cents × 1 000 000 / rate_micro
  try {
    const nonEur = rows(db, `
      SELECT a.id, f.rate_micro
      FROM accounts a
      JOIN fx_rates f ON f.currency = a.currency
      WHERE a.account_class IN ('activo','pasivo') AND COALESCE(a.is_closed,0) = 0
        AND a.currency IS NOT NULL AND a.currency != '' AND a.currency != 'EUR'
        AND a.security_id IS NULL
        AND f.fecha = (SELECT MAX(f2.fecha) FROM fx_rates f2 WHERE f2.currency = a.currency)
    `)
    for (const a of nonEur) {
      if (a.rate_micro && balMap[a.id] != null)
        balMap[a.id] = Math.round(balMap[a.id] * 1e6 / a.rate_micro)
    }
  } catch (_) {}

  // 2. Sobrescribir cuentas de inversión con valor de mercado actual.
  //    Posiciones residuales (< 1 €) se tratan como cero para no mostrar
  //    títulos prácticamente vendidos.
  try {
    const inv = rows(db, `
      SELECT a.id,
        COALESCE((SELECT SUM(s.shares_micro) FROM splits s WHERE s.account_id = a.id), 0) AS shares_micro,
        (SELECT COALESCE(p.eur_price_micro, p.price_micro)
         FROM prices p WHERE p.security_id = a.security_id
         ORDER BY p.price_date DESC LIMIT 1) AS price_micro
      FROM accounts a
      WHERE a.security_id IS NOT NULL
    `)
    for (const acc of inv) {
      if (acc.price_micro != null && acc.shares_micro) {
        const val = Math.round((acc.shares_micro / 1e6) * (acc.price_micro / 1e6) * 100)
        balMap[acc.id] = Math.abs(val) >= 100 ? val : 0  // residuos < 1 € → 0
      } else {
        balMap[acc.id] = 0
      }
    }
  } catch (_) {}

  return balMap
}

// Patrimonio neto: suma de todos los saldos activo/pasivo convertidos a EUR.
// Reutiliza buildBalanceMap para consistencia con la vista de cuentas.
function getNetWorth(db) {
  const balMap = rows(db, `
    SELECT id FROM accounts
    WHERE account_class IN ('activo','pasivo') AND COALESCE(is_closed,0) = 0
  `)
  const bm = buildBalanceMap(db)
  let neto = 0
  balMap.forEach(a => { neto += bm[a.id] || 0 })
  return neto / 100
}

// Estadísticas de inicio: num cuentas abiertas, num entidades
function getStatsInicio(db) {
  const nc = rows(db, `SELECT COUNT(*) as n FROM accounts WHERE account_class IN ('activo','pasivo') AND COALESCE(is_closed,0) = 0`)[0]?.n || 0
  const ne = rows(db, `SELECT COUNT(DISTINCT institution) as n FROM accounts WHERE institution IS NOT NULL AND institution != ''`)[0]?.n || 0
  return { numCuentas: nc, numEntidades: ne }
}

// Lista de cuentas para el dashboard: árbol jerárquico colapsable.
// Los padres (BBVA, CaixaBank, brokers…) aparecen como filas con chevron;
// los hijos se muestran al expandir. Las posiciones con valor < 1 € se ocultan.
function getCuentasDashboard(db) {
  const balMap = buildBalanceMap(db)

  const all = rows(db, `
    SELECT a.id, a.name, a.account_class, a.institution, a.type_name,
           COALESCE(a.currency,'EUR') AS currency, a.is_favorite, a.iban, a.number,
           a.security_id, a.parent_id
    FROM accounts a
    WHERE a.account_class IN ('activo','pasivo') AND COALESCE(a.is_closed,0) = 0
    ORDER BY a.account_class,
      CASE WHEN a.institution IS NULL OR a.institution = '' THEN 1 ELSE 0 END,
      COALESCE(a.institution,''), a.name
  `).map(c => ({ ...c, balance: balMap[c.id] || 0 }))

  const byId = {}
  all.forEach(a => { byId[a.id] = a })

  // Mapa de hijos (solo dentro de las cuentas abiertas cargadas)
  const childrenOf = {}
  const childIds = new Set()
  all.forEach(a => {
    if (a.parent_id && byId[a.parent_id]) {
      ;(childrenOf[a.parent_id] = childrenOf[a.parent_id] || []).push(a)
      childIds.add(a.id)
    }
  })

  // Raíces: cuentas que no son hijas de ninguna otra en `all`
  const roots = all.filter(a => !childIds.has(a.id))

  function buildNode(acc) {
    const kids = (childrenOf[acc.id] || []).map(buildNode).filter(Boolean)
    // Ocultar posiciones de inversión con valor residual (< 1 €)
    if (acc.security_id && Math.abs(acc.balance) < 100) return null
    // El balance del grupo es la suma de sus hijos visibles
    const balance = kids.length ? kids.reduce((s, c) => s + c.balance, 0) : acc.balance
    return { ...acc, balance, children: kids, isGroup: kids.length > 0 }
  }

  const nodes = roots.map(buildNode).filter(Boolean)

  return {
    activo: nodes.filter(n => n.account_class === 'activo'),
    pasivo: nodes.filter(n => n.account_class === 'pasivo')
  }
}

// Árbol jerárquico de cuentas para la pestaña Cuentas
function getCuentasArbol(db) {
  const balMap = buildBalanceMap(db)

  const list = rows(db, `
    SELECT a.id, a.name, a.parent_id, a.account_class, COALESCE(a.currency,'EUR') AS currency,
           a.security_id
    FROM accounts a
    WHERE a.account_class IN ('activo','pasivo') AND COALESCE(a.is_closed,0) = 0
    ORDER BY
      CASE a.account_class WHEN 'activo' THEN 1 WHEN 'pasivo' THEN 2 ELSE 3 END,
      a.name
  `).filter(c => !(c.security_id && (balMap[c.id] || 0) === 0))

  const map = {}
  list.forEach(c => {
    map[c.id] = { ...c, balance: balMap[c.id] || 0, children: [], hasMov: c.id in balMap }
  })

  const roots = []
  list.forEach(c => {
    const n = map[c.id]
    if (n.parent_id && map[n.parent_id]) map[n.parent_id].children.push(n)
    else roots.push(n)
  })

  function calcTotal(n) {
    let t = n.balance
    n.children.forEach(c => { t += calcTotal(c) })
    n.balanceTotal = t
    return t
  }
  roots.forEach(calcTotal)
  return roots
}

// Próximas transacciones planificadas
function getPlanificados(db, limit = 10) {
  return rows(db, `
    SELECT s.name, s.amount_cents, s.next_date, s.frequency,
           a.name as cuenta_nombre, a.institution
    FROM scheduled s
    LEFT JOIN accounts a ON a.id = s.account_id
    WHERE s.active = 1 AND s.next_date IS NOT NULL
    ORDER BY s.next_date ASC
    LIMIT ${limit}
  `)
}

// Presupuesto efectivo + gastos reales para un mes 'AAAA-MM'
// Lógica: 'solo' para el mes concreto tiene prioridad; si no, el 'desde' más reciente ≤ mes
function getPresupuesto(db, mes) {
  const mesInicio = mes + '-01'
  const d = new Date(mes + '-01')
  d.setMonth(d.getMonth() + 1)
  d.setDate(0)
  const mesFin = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`

  const presup = rows(db, `
    SELECT a.id, a.name, a.account_class,
      COALESCE(
        (SELECT b.amount_cents FROM budget b WHERE b.category_id = a.id AND b.modo = 'solo'  AND b.mes = ?),
        (SELECT b.amount_cents FROM budget b WHERE b.category_id = a.id AND b.modo = 'desde' AND b.mes <= ? ORDER BY b.mes DESC LIMIT 1)
      ) AS budget_cents
    FROM accounts a
    WHERE a.account_class IN ('gasto','ingreso') AND COALESCE(a.is_closed,0) = 0
    ORDER BY a.account_class, a.name
  `, [mes, mes])

  const actuales = {}
  rows(db, `
    SELECT s.account_id, SUM(s.amount_cents) as actual
    FROM splits s
    JOIN transactions t ON t.id = s.transaction_id
    JOIN accounts a ON a.id = s.account_id
    WHERE a.account_class IN ('gasto','ingreso')
      AND t.postdate >= ? AND t.postdate <= ?
    GROUP BY s.account_id
  `, [mesInicio, mesFin]).forEach(r => { actuales[r.account_id] = r.actual })

  return presup
    .filter(p => p.budget_cents !== null)
    .map(p => ({ ...p, actual_cents: actuales[p.id] || 0 }))
}

// Informe de gastos/ingresos por categoría entre dos fechas
function getInformeCategorias(db, desde, hasta) {
  return rows(db, `
    SELECT a.id, a.name, a.account_class,
           SUM(s.amount_cents) as total,
           COUNT(DISTINCT s.transaction_id) as num
    FROM splits s
    JOIN transactions t ON t.id = s.transaction_id
    JOIN accounts a ON a.id = s.account_id
    WHERE a.account_class IN ('gasto','ingreso')
      AND t.postdate >= ? AND t.postdate <= ?
    GROUP BY a.id
    ORDER BY ABS(total) DESC
  `, [desde, hasta])
}

// Informe de gastos por pagador entre dos fechas
function getInformePayees(db, desde, hasta) {
  return rows(db, `
    SELECT COALESCE(p.name, s.payee_hint, '(Sin pagador)') as name,
           SUM(s.amount_cents) as total,
           COUNT(DISTINCT s.transaction_id) as num
    FROM splits s
    JOIN transactions t ON t.id = s.transaction_id
    JOIN accounts a ON a.id = s.account_id
    LEFT JOIN payees p ON p.id = s.payee_id
    WHERE a.account_class IN ('activo','pasivo') AND s.amount_cents < 0
      AND t.postdate >= ? AND t.postdate <= ?
    GROUP BY COALESCE(p.id, s.payee_hint, s.memo, '—')
    ORDER BY total ASC
    LIMIT 50
  `, [desde, hasta])
}

// Evolución patrimonial mensual: saldo acumulado a fin de cada mes
function getEvolucionPatrimonio(db) {
  const mensuales = rows(db, `
    SELECT substr(t.postdate,1,7) as mes, SUM(s.amount_cents) as delta
    FROM splits s
    JOIN transactions t ON t.id = s.transaction_id
    JOIN accounts a ON a.id = s.account_id
    WHERE a.account_class IN ('activo','pasivo') AND COALESCE(a.is_closed,0) = 0
    GROUP BY mes ORDER BY mes
  `)
  let acum = 0
  return mensuales.map(m => {
    acum += m.delta
    return { mes: m.mes, saldo: acum }
  })
}

// Resumen del mes actual para una cuenta
function getResumenMensual(db, accountId) {
  const hoy   = new Date()
  const desde = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-01`
  return rows(db, `
    SELECT
      SUM(CASE WHEN s.amount_cents > 0 THEN s.amount_cents ELSE 0 END) AS ingresos,
      SUM(CASE WHEN s.amount_cents < 0 THEN s.amount_cents ELSE 0 END) AS gastos,
      COUNT(*) AS num_tx
    FROM splits s
    JOIN transactions t ON t.id = s.transaction_id
    WHERE s.account_id = ? AND t.postdate >= ?
  `, [accountId, desde])
}

// Transacciones de una cuenta con filtros de período y signo (incluye categoría)
function getTransacciones(db, accountId, signo = '', periodo = 'mes') {
  let condSigno = ''
  if (signo === 'gasto')   condSigno = 'AND s.amount_cents < 0'
  if (signo === 'ingreso') condSigno = 'AND s.amount_cents > 0'

  let condFecha = ''
  const hoy = new Date()
  const yy  = hoy.getFullYear()
  const mm  = String(hoy.getMonth() + 1).padStart(2, '0')
  if (periodo === 'mes')       condFecha = `AND t.postdate >= '${yy}-${mm}-01'`
  else if (periodo === 'trim') condFecha = `AND t.postdate >= '${yy}-${String(Math.floor(hoy.getMonth()/3)*3+1).padStart(2,'0')}-01'`
  else if (periodo === 'anio') condFecha = `AND t.postdate >= '${yy}-01-01'`

  return rows(db, `
    SELECT t.postdate,
           COALESCE(p.name, s.payee_hint, t.memo, s.memo, '—') AS concepto,
           s.amount_cents, s.reconcile_flag,
           (SELECT cat.name FROM splits s2
            JOIN accounts cat ON cat.id = s2.account_id
            WHERE s2.transaction_id = s.transaction_id
              AND cat.account_class IN ('ingreso','gasto')
            LIMIT 1) AS categoria
    FROM splits s
    JOIN transactions t ON t.id = s.transaction_id
    LEFT JOIN payees p ON p.id = s.payee_id
    WHERE s.account_id = ? ${condSigno} ${condFecha}
    ORDER BY t.postdate DESC, t.id DESC
    LIMIT 500
  `, [accountId])
}

// ── Avisos de Vehículos e Inmuebles ───────────────────────────────────────────
// Los mismos que el hub de Homecore: traducción de getVehiculosAlertas
// (db/vehiculos.js) y getInmueblesAlertas (db/inmuebles.js) del escritorio, sin
// escribir nada en la BD. Si cambian allí, hay que cambiarlos aquí también.
// Cada bloque va en su try/catch: un archivo sin las tablas de Homecore
// (o con algo inesperado) simplemente no da avisos de esa parte.
// Devuelve [{ modulo, tipo, texto, fecha, vencido, urgente, importe_cents? }]
// ordenados por fecha.
function getAvisos(db, hoy = new Date()) {
  const isoDia = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const masDias = n => { const d = new Date(hoy); d.setDate(d.getDate() + n); return isoDia(d) }
  const hoyStr = isoDia(hoy)
  const en7    = masDias(7)
  const hasta  = masDias(60)
  const avisos = []
  const add = (modulo, a) => avisos.push({
    modulo, ...a, vencido: a.fecha < hoyStr, urgente: a.fecha <= en7,
  })
  const bloque = fn => { try { fn() } catch (_) {} }
  const coche = (mat, marca, modelo) => `${mat} ${marca || ''} ${modelo || ''}`

  // ITV: del último registro de inspección o, sin ninguno, de vehicles.itv_proxima
  bloque(() => rows(db, `SELECT matricula, marca, modelo, proxima FROM (
      SELECT v.matricula, v.marca, v.modelo,
        COALESCE((SELECT fecha_proxima FROM vehicle_itv WHERE vehicle_id=v.id ORDER BY fecha DESC LIMIT 1), v.itv_proxima) AS proxima
      FROM vehicles v WHERE v.estado='activo'
    ) WHERE proxima IS NOT NULL AND proxima <= ?`, [hasta]).forEach(r =>
    add('vehiculos', { tipo: 'itv', fecha: r.proxima,
      texto: `${r.proxima < hoyStr ? 'ITV caducada' : 'ITV'}: ${coche(r.matricula, r.marca, r.modelo)}`.trim() })))

  // Seguros: solo la última póliza de cada vehículo
  bloque(() => rows(db, `SELECT v.matricula, v.marca, v.modelo, s.fecha_vencimiento AS venc, s.compania
    FROM vehicle_insurance s JOIN vehicles v ON v.id=s.vehicle_id
    WHERE s.fecha_vencimiento IS NOT NULL AND s.fecha_vencimiento <= ?
      AND s.fecha_vencimiento = (SELECT MAX(x.fecha_vencimiento) FROM vehicle_insurance x WHERE x.vehicle_id = v.id)
      AND v.estado='activo'`, [hasta]).forEach(r =>
    add('vehiculos', { tipo: 'seguro', fecha: r.venc,
      texto: `${r.venc < hoyStr ? 'Seguro vencido' : 'Seguro'} (${r.compania || '—'}): ${coche(r.matricula, r.marca, r.modelo)}`.trim() })))

  // Pagos del seguro sin registrar (póliza contratada): todos los vencidos y,
  // de cada póliza, el siguiente dentro del plazo
  bloque(() => {
    const conSiguiente = new Set()
    rows(db, `SELECT p.insurance_id, v.matricula, v.marca, v.modelo, s.compania, p.numero,
        (SELECT COUNT(*) FROM vehicle_insurance_payments x WHERE x.insurance_id = p.insurance_id) AS total,
        p.fecha, p.importe_cents
      FROM vehicle_insurance_payments p
      JOIN vehicle_insurance s ON s.id = p.insurance_id
      JOIN vehicles v ON v.id = s.vehicle_id
      WHERE p.fecha_pago IS NULL AND p.fecha <= ? AND s.definitivo = 1 AND v.estado = 'activo'
      ORDER BY p.fecha, p.numero`, [hasta]).forEach(r => {
      if (r.fecha >= hoyStr) {
        if (conSiguiente.has(r.insurance_id)) return
        conSiguiente.add(r.insurance_id)
      }
      add('vehiculos', { tipo: 'seguro', fecha: r.fecha, importe_cents: -(r.importe_cents || 0),
        texto: `Pago seguro ${r.numero}/${r.total} (${r.compania || '—'}): ${coche(r.matricula, r.marca, r.modelo)}`.trim() })
    })
  })

  // Próxima revisión que marca el coche (anotada en Mantenimiento): la de la última
  // intervención que la tenga, medida con la última lectura del cuentakilómetros.
  // Vencida, o a ≤ 1.500 km, o con la fecha en los próximos 60 días. Si solo avisa
  // por km lleva la fecha de hoy, y es urgente solo si ya ha pasado o su fecha está cerca.
  bloque(() => {
    const fmtKm = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
    rows(db, `SELECT v.matricula, v.marca, v.modelo,
        (SELECT m.proxima_revision_km FROM vehicle_maintenance m WHERE m.vehicle_id = v.id
          AND (m.proxima_revision_km IS NOT NULL OR m.proxima_revision_fecha IS NOT NULL)
          ORDER BY m.fecha DESC, m.id DESC LIMIT 1) AS km,
        (SELECT m.proxima_revision_fecha FROM vehicle_maintenance m WHERE m.vehicle_id = v.id
          AND (m.proxima_revision_km IS NOT NULL OR m.proxima_revision_fecha IS NOT NULL)
          ORDER BY m.fecha DESC, m.id DESC LIMIT 1) AS fecha,
        (SELECT o.km FROM vehicle_odometer o WHERE o.vehicle_id = v.id ORDER BY o.fecha DESC, o.id DESC LIMIT 1) AS km_actual
      FROM vehicles v WHERE v.estado = 'activo'`).forEach(r => {
      if (r.km == null && !r.fecha) return
      const faltan = r.km != null && r.km_actual != null ? r.km - r.km_actual : null
      const dias = r.fecha ? Math.round((new Date(r.fecha + 'T12:00:00') - new Date(hoyStr + 'T12:00:00')) / 86400000) : null
      const vencido = (faltan != null && faltan <= 0) || (dias != null && dias < 0)
      const proximo = (faltan != null && faltan <= 1500) || (dias != null && dias <= 60)
      if (!vencido && !proximo) return
      const c = coche(r.matricula, r.marca, r.modelo).trim()
      // Fecha: la de la revisión si es la fecha lo que avisa; si avisan los km, hoy
      const porKm = faltan != null && faltan <= 1500
      const fecha = dias != null && (dias < 0 || (!porKm && dias <= 60)) ? r.fecha : hoyStr
      avisos.push({ modulo: 'vehiculos', tipo: 'revision', fecha, vencido,
        urgente: vencido || (dias != null && dias <= 7),
        texto: vencido ? `Revisión pasada: ${c}`
          : `Revisión: ${c}${faltan != null && faltan <= 1500 ? ` — faltan ${fmtKm(faltan)} km` : ''}` })
    })
  })

  // Impuesto de circulación (coches activos) y multas pendientes (aunque el coche se
  // haya vendido), igual que _alertasImpuestoMultas del escritorio: el impuesto avisa
  // desde 15 días antes del cargo, no avisa la semana siguiente y después, urgente,
  // «no consta el cargo»; la multa, hasta el último día del 50 % (urgente los 5
  // últimos) y, pasado o sin reducción, urgente con el importe completo.
  const sumarDias = (f, n) => { const [a, m, d] = f.split('-').map(Number); return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10) }
  const ddmm = f => `${f.slice(8, 10)}/${f.slice(5, 7)}`
  const eur = c => { const [e, d] = (Math.abs(c) / 100).toFixed(2).split('.'); return `${c < 0 ? '-' : ''}${e.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${d} €` }
  const cocheJunto = (mat, marca, modelo) => coche(mat, marca, modelo).trim().replace(/\s+/g, ' ')
  bloque(() => rows(db, `SELECT v.matricula, v.marca, v.modelo, t.fecha_cargo, t.importe_cents
      FROM vehicle_taxes t JOIN vehicles v ON v.id = t.vehicle_id
      WHERE t.fecha_pago IS NULL AND v.estado = 'activo' AND t.fecha_cargo <= ?`, [sumarDias(hoyStr, 15)]).forEach(r => {
    const c = cocheJunto(r.matricula, r.marca, r.modelo)
    if (r.fecha_cargo >= hoyStr) avisos.push({ modulo: 'vehiculos', tipo: 'impuesto', fecha: r.fecha_cargo, vencido: false, urgente: false,
      texto: `Impuesto de circulación: ${c} — se cobra el ${ddmm(r.fecha_cargo)} · ${eur(r.importe_cents)}` })
    else if (sumarDias(r.fecha_cargo, 7) < hoyStr) avisos.push({ modulo: 'vehiculos', tipo: 'impuesto', fecha: r.fecha_cargo,
      vencido: true, urgente: true, texto: `Impuesto de circulación: ${c} — no consta el cargo del ${ddmm(r.fecha_cargo)}` })
  }))
  bloque(() => rows(db, `SELECT v.matricula, v.marca, v.modelo, f.fecha_notificacion, f.importe_cents, f.reducible
      FROM vehicle_fines f JOIN vehicles v ON v.id = f.vehicle_id
      WHERE f.fecha_pago IS NULL AND f.estado = 'pendiente'`).forEach(r => {
    const c = cocheJunto(r.matricula, r.marca, r.modelo)
    const limite = r.reducible ? sumarDias(r.fecha_notificacion, 20) : null
    if (limite && limite >= hoyStr) avisos.push({ modulo: 'vehiculos', tipo: 'multa', fecha: limite, vencido: false,
      urgente: limite <= sumarDias(hoyStr, 5),
      texto: `Multa: ${c} — paga ${eur(Math.round(r.importe_cents / 2))} (50 %) hasta el ${ddmm(limite)}` })
    else avisos.push({ modulo: 'vehiculos', tipo: 'multa', fecha: limite || r.fecha_notificacion, vencido: true, urgente: true,
      texto: `Multa sin pagar: ${c} — ${eur(r.importe_cents)}` })
  }))

  // Configuración de Inmuebles (Configuración > Inmuebles en el escritorio)
  let cfg = { antelacion_dias: 0, aviso_revision_dias: 60 }
  bloque(() => {
    const v = rows(db, `SELECT valor FROM app_meta WHERE clave = 'inmuebles_facturacion_config'`)[0]?.valor
    if (v) cfg = { ...cfg, ...JSON.parse(v) }
  })

  // Contratos que vencen o ya vencidos y aún activos
  bloque(() => rows(db, `SELECT p.nombre, l.fecha_fin, t.nombre AS inquilino
    FROM property_leases l
    JOIN properties p ON p.id=l.property_id
    JOIN property_tenants t ON t.id=l.tenant_id
    WHERE l.estado='activo' AND l.fecha_fin IS NOT NULL AND l.fecha_fin <= ?`, [hasta]).forEach(r =>
    add('inmuebles', { tipo: 'contrato', fecha: r.fecha_fin,
      texto: `Contrato de ${r.nombre} (${r.inquilino}) ${r.fecha_fin < hoyStr ? 'vencido' : 'vence'}` })))

  // Incidencias abiertas de prioridad alta o urgente
  bloque(() => rows(db, `SELECT p.nombre, i.titulo, i.fecha_apertura
    FROM property_incidents i JOIN properties p ON p.id=i.property_id
    WHERE i.estado='abierta' AND i.prioridad IN ('alta','urgente')`).forEach(r =>
    add('inmuebles', { tipo: 'incidencia', fecha: r.fecha_apertura, texto: `${r.nombre}: ${r.titulo}` })))

  // Revisiones de renta, con su propia antelación
  bloque(() => {
    const hastaRev = masDias(Math.max(0, Number(cfg.aviso_revision_dias ?? 60) || 0))
    rows(db, `SELECT p.nombre, l.proxima_revision_fecha AS fecha, t.nombre AS inquilino
      FROM property_leases l
      JOIN properties p ON p.id=l.property_id
      JOIN property_tenants t ON t.id=l.tenant_id
      WHERE l.estado='activo' AND l.proxima_revision_fecha IS NOT NULL
        AND l.proxima_revision_fecha <= ?`, [hastaRev]).forEach(r =>
      add('inmuebles', { tipo: 'revision_renta', fecha: r.fecha,
        texto: `${r.fecha < hoyStr ? 'Revisión de renta atrasada' : 'Toca revisar la renta'} de ${r.inquilino} (${r.nombre})` }))
  })

  // Certificado energético y revisión del gas: el registro vigente (el más
  // reciente) de cada tipo e inmueble, si caduca en 60 días o ya ha caducado
  bloque(() => rows(db, `SELECT p.nombre, r.tipo, r.valido_hasta AS fecha FROM property_inspections r
    JOIN properties p ON p.id = r.property_id
    WHERE r.valido_hasta IS NOT NULL AND r.valido_hasta <= ?
      AND r.id = (SELECT x.id FROM property_inspections x WHERE x.property_id = r.property_id AND x.tipo = r.tipo
                  ORDER BY x.fecha DESC, x.id DESC LIMIT 1)`, [hasta]).forEach(r => {
    const pasada = r.fecha < hoyStr
    add('inmuebles', { tipo: 'revision_inmueble', fecha: r.fecha,
      texto: r.tipo === 'gas' ? `Revisión del gas de ${r.nombre}${pasada ? ' pasada' : ': toca'}`
        : `Certificado energético de ${r.nombre} ${pasada ? 'caducado' : 'caduca'}` })
  }))

  // Seguro del hogar: renovación de la definitiva más reciente de cada inmueble
  bloque(() => rows(db, `SELECT p.nombre, s.compania, s.fecha_vencimiento AS fecha FROM property_insurance s
    JOIN properties p ON p.id = s.property_id
    WHERE s.definitivo = 1 AND s.fecha_vencimiento IS NOT NULL AND s.fecha_vencimiento <= ?
      AND s.id = (SELECT x.id FROM property_insurance x WHERE x.property_id = s.property_id AND x.definitivo = 1
                  ORDER BY x.fecha_inicio DESC, x.id DESC LIMIT 1)`, [hasta]).forEach(r =>
    add('inmuebles', { tipo: 'seguro_hogar', fecha: r.fecha,
      texto: `Seguro de hogar (${r.compania || '—'}) de ${r.nombre} renueva el ${ddmm(r.fecha)}` })))

  // Plazos del seguro del hogar (gastos del inmueble) sin pagar: todos los
  // vencidos y, de cada póliza, el siguiente por llegar
  bloque(() => {
    const conSiguiente = new Set()
    rows(db, `SELECT e.insurance_id, p.nombre, s.compania, e.plazo_numero,
        (SELECT COUNT(*) FROM property_expenses x WHERE x.insurance_id = e.insurance_id) AS total,
        e.fecha_doc AS fecha, e.total_cents
      FROM property_expenses e
      JOIN property_insurance s ON s.id = e.insurance_id
      JOIN properties p ON p.id = s.property_id
      WHERE e.fecha_pago IS NULL AND s.definitivo = 1 AND e.fecha_doc <= ?
      ORDER BY e.fecha_doc, e.plazo_numero`, [hasta]).forEach(r => {
      if (r.fecha >= hoyStr) {
        if (conSiguiente.has(r.insurance_id)) return
        conSiguiente.add(r.insurance_id)
      }
      add('inmuebles', { tipo: 'seguro_hogar', fecha: r.fecha, importe_cents: -(r.total_cents || 0),
        texto: `Pago seguro hogar ${r.plazo_numero}/${r.total} (${r.compania || '—'}): ${r.nombre}` })
    })
  })

  // Meses pendientes de facturar: un aviso por contrato, con la fecha (fin de
  // mes) del periodo más antiguo
  bloque(() => {
    const limite = masDias(Number(cfg.antelacion_dias) || 0)
    const mesesNombre = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
      'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
    const nombrePeriodo = periodo => {
      const [anio, mes] = periodo.split('-').map(Number)
      return `${mesesNombre[mes - 1]}${anio !== hoy.getFullYear() ? ' ' + anio : ''}`
    }
    const periodosEntre = (desde, hastaP) => {
      const [y1, m1] = desde.split('-').map(Number)
      const [y2, m2] = hastaP.split('-').map(Number)
      const out = []
      let y = y1, m = m1
      while (y < y2 || (y === y2 && m <= m2)) {
        out.push(`${y}-${String(m).padStart(2, '0')}`)
        m++; if (m > 12) { m = 1; y++ }
      }
      return out
    }
    rows(db, `SELECT l.id, l.fecha_inicio, l.fecha_fin, l.facturacion_desde,
        p.nombre AS inmueble, t.nombre AS inquilino
      FROM property_leases l
      JOIN properties p ON p.id=l.property_id
      JOIN property_tenants t ON t.id=l.tenant_id
      WHERE l.estado='activo'`).forEach(l => {
      const emitidos = new Set(rows(db, 'SELECT periodo FROM property_invoices WHERE lease_id=?', [l.id]).map(r => r.periodo))
      const fin = l.fecha_fin && l.fecha_fin < limite ? l.fecha_fin : limite
      const periodos = periodosEntre(l.facturacion_desde || l.fecha_inicio, fin).filter(p => !emitidos.has(p))
      if (!periodos.length) return
      const [anio, mes] = periodos[0].split('-').map(Number)
      const queFacturar = periodos.length === 1
        ? nombrePeriodo(periodos[0])
        : `${periodos.length} meses (${nombrePeriodo(periodos[0])} – ${nombrePeriodo(periodos[periodos.length - 1])})`
      add('inmuebles', { tipo: 'factura', fecha: isoDia(new Date(anio, mes, 0)),
        texto: `Toca facturar ${queFacturar} de ${l.inquilino} (${l.inmueble})` })
    })
  })

  return avisos.sort((a, b) => a.fecha.localeCompare(b.fecha))
}
