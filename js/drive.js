// Google Drive: la app solo puede ver el .enc que la persona elige.
// El permiso «drive.file» no abarca todo el Drive: únicamente los archivos
// señalados en el selector de Google, que es una ventana de Google y no de la app.

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file'
const CLAVE_ARCHIVO = 'finlock.archivoDrive'

let _token = null
let _tokenCaduca = 0

function tokenVigente() {
  return _token && Date.now() < _tokenCaduca ? _token : null
}

function authorize(clientId) {
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      // Sin esto, Google añade al token los permisos concedidos antes a la app,
      // incluido el de leer todo el Drive que pedían las versiones anteriores
      include_granted_scopes: false,
      callback: resp => {
        if (resp.error) { reject(new Error(resp.error_description || resp.error)); return }
        _token = resp.access_token
        _tokenCaduca = Date.now() + (Number(resp.expires_in || 3600) - 60) * 1000
        resolve(_token)
      },
      error_callback: err => reject(new Error(
        err?.type === 'popup_closed' ? 'se cerró la ventana de Google' :
        err?.type === 'popup_failed_to_open' ? 'el navegador bloqueó la ventana de Google' :
        err?.message || 'error desconocido'
      ))
    })
    client.requestAccessToken()
  })
}

// ── Archivo elegido (se recuerda en este dispositivo: solo id y nombre) ───────
function archivoRecordado() {
  try {
    const a = JSON.parse(localStorage.getItem(CLAVE_ARCHIVO))
    return a?.id ? a : null
  } catch (_) { return null }
}

function recordarArchivo(archivo) {
  try { localStorage.setItem(CLAVE_ARCHIVO, JSON.stringify({ id: archivo.id, name: archivo.name })) } catch (_) {}
}

// Devuelve { id, name } si el archivo sigue accesible; null si hay que volver a elegirlo.
// Uno en la papelera no vale: si Drive lo sustituyó por otro, tendría datos antiguos.
async function comprobarArchivo(token, fileId) {
  const r = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,trashed&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } }
  )
  if (r.status === 404) return null
  if (!r.ok) throw new Error(`Drive API error: ${r.status}`)
  const f = await r.json()
  return f.trashed ? null : { id: f.id, name: f.name }
}

// ── Selector de Google ────────────────────────────────────────────────────────
function cargarSelector() {
  return new Promise((resolve, reject) => {
    if (typeof gapi === 'undefined') {
      reject(new Error('no se pudo cargar el selector de Google; comprueba la conexión'))
      return
    }
    gapi.load('picker', {
      callback: resolve,
      onerror: () => reject(new Error('no se pudo cargar el selector de Google'))
    })
  })
}

// Abre el selector en «Mi unidad», con carpetas. Devuelve { id, name } o null si se cancela.
async function elegirArchivo(token) {
  await cargarSelector()
  return new Promise(resolve => {
    const vista = new google.picker.DocsView(google.picker.ViewId.DOCS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(false)
      .setParent('root')
      .setMode(google.picker.DocsViewMode.LIST)

    const constructor = new google.picker.PickerBuilder()
      .setAppId(CONFIG.GOOGLE_CLIENT_ID.split('-')[0])   // número del proyecto de Google Cloud
      .setOAuthToken(token)
      .setOrigin(location.origin)
      .setLocale('es')
      .setTitle('Elige tu archivo .enc')
      .addView(vista)
      .setCallback(datos => {
        if (datos.action === google.picker.Action.PICKED) {
          const doc = datos.docs[0]
          selector.dispose()
          resolve({ id: doc.id, name: doc.name })
        } else if (datos.action === google.picker.Action.CANCEL) {
          selector.dispose()
          resolve(null)
        }
      })
    if (CONFIG.GOOGLE_API_KEY) constructor.setDeveloperKey(CONFIG.GOOGLE_API_KEY)

    const selector = constructor.build()
    selector.setVisible(true)
  })
}

async function descargarArchivo(token, fileId) {
  const r = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } }
  )
  if (!r.ok) throw new Error(`Error descargando archivo: ${r.status}`)
  return new Uint8Array(await r.arrayBuffer())
}
