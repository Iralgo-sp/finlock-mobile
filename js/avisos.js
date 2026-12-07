// Tarjeta de avisos de Vehículos e Inmuebles (encima del patrimonio neto en Cuentas).
// Usa esc, eur y fecha de app.js; los avisos salen de getAvisos (queries.js).

const AVISOS_VISIBLES = 4

const ICONO_AVISO = {
  vehiculos: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17H3v-5l2-5h14l2 5v5h-2"/><path d="M3 12h18"/><circle cx="7.5" cy="17" r="2"/><circle cx="16.5" cy="17" r="2"/></svg>',
  inmuebles: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9v12h14V9"/><path d="M10 21v-6h4v6"/></svg>',
}

// Fecha corta; si en la BD hubiera una fecha mal formada se muestra tal cual
// (fecha() lanzaría RangeError y dejaría sin pintar la pestaña)
function fechaAviso(iso) {
  try { return fecha(iso) } catch (_) { return esc(iso) }
}

// HTML de la tarjeta; cadena vacía si no hay avisos
function htmlAvisos(avisos) {
  if (!avisos.length) return ''
  const filas = avisos.map((a, i) => {
    const clases = ['aviso-row']
    if (a.urgente) clases.push('aviso-row--urgente')
    if (i >= AVISOS_VISIBLES) clases.push('aviso-row--extra')
    return `
      <div class="${clases.join(' ')}">
        <span class="aviso-icono">${ICONO_AVISO[a.modulo] || ''}</span>
        <span class="aviso-texto">${esc(a.texto)}</span>
        <span class="aviso-meta">
          <span class="aviso-fecha">${fechaAviso(a.fecha)}</span>
          ${a.importe_cents != null ? `<span class="aviso-importe">${eur(a.importe_cents)}</span>` : ''}
        </span>
      </div>`
  }).join('')
  const verTodos = avisos.length > AVISOS_VISIBLES
    ? `<button class="avisos-ver-todos" type="button">Ver todos (${avisos.length})</button>`
    : ''
  return `
    <div class="avisos-card">
      <div class="avisos-titulo">Avisos (${avisos.length})</div>
      ${filas}
      ${verTodos}
    </div>`
}

// «Ver todos» despliega el resto en la propia tarjeta
function activarAvisos(contenedor) {
  const btn = contenedor.querySelector('.avisos-ver-todos')
  if (!btn) return
  btn.addEventListener('click', () => {
    btn.closest('.avisos-card').classList.add('is-open')
    btn.remove()
  })
}
