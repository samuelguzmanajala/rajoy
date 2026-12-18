import { crearBombo } from './bombo.js'

const $ = (id) => document.getElementById(id)
const quieto = matchMedia('(prefers-reduced-motion: reduce)').matches
const guardado = (clave, defecto) => {
  try { return JSON.parse(localStorage.getItem(clave)) ?? defecto } catch { return defecto }
}
const guardar = (clave, valor) => localStorage.setItem(clave, JSON.stringify(valor))

const UNIDADES = { segundos: 1, minutos: 60, horas: 3600 }
const RITMOS = [
  { nombre: 'Sin tregua', min: [5, 'segundos'], max: [20, 'segundos'] },
  { nombre: 'A menudo', min: [1, 'minutos'], max: [5, 'minutos'] },
  { nombre: 'Olvídate', min: [2, 'minutos'], max: [30, 'minutos'] },
  { nombre: 'A traición', min: [20, 'minutos'], max: [2, 'horas'] },
]
const COLORES = ['#2a211b', '#c8281e', '#2442b8', '#17713f', '#0f6f78', '#8a2a5f', '#a84a12']
const MINIMO_EN_ESCENA = 2500 // ms; un grito dura medio segundo y no daría tiempo ni a girar la cabeza
const MAX_SUBIDA = 15 * 1024 * 1024 // el mismo límite que el servidor
const FORMATOS = /\.(mp3|ogg|opus|wav|m4a|flac|webm)$/i

let sonidos = []
let activo = false
let sonando = null          // id de lo que suena (o se está cargando)
let proximo = 0             // instante del siguiente sonido; nunca se enseña
let silencioDesde = 0
let ultimo = null           // para no repetir el mismo dos veces seguidas
let turno = 0               // invalida los avisos de un sonido que ya fue sustituido
// Lo guardado puede venir roto o de otra versión: se queda solo lo que tiene la forma esperada.
const apagados = new Set([guardado('apagados', [])].flat().filter((t) => typeof t === 'string'))
const colores = Object.create(null) // sin prototipo, por si una carpeta se llama __proto__
for (const [tipo, color] of Object.entries(Object(guardado('colores', {})))) {
  if (/^#[0-9a-f]{6}$/i.test(color)) colores[tipo] = color
}

const enBombo = () => sonidos.filter((s) => !apagados.has(s.tipo))
const mayuscula = (t) => t.charAt(0).toUpperCase() + t.slice(1)

// ---------- espera ----------
for (const id of ['minUnidad', 'maxUnidad']) $(id).append(...Object.keys(UNIDADES).map((u) => new Option(u)))
$('minUnidad').value = $('maxUnidad').value = 'minutos'
for (const id of ['min', 'minUnidad', 'max', 'maxUnidad', 'volumen']) {
  const defecto = $(id).value
  const valido = () => (id === 'min' || id === 'max' ? Number($(id).value) > 0 : $(id).value !== '')
  const leido = String(guardado(id, defecto))
  if (id !== 'min' && id !== 'max' || Number(leido) > 0) $(id).value = leido
  if (!valido()) $(id).value = defecto
  let anterior = $(id).value
  $(id).addEventListener('change', () => {
    if (!valido()) $(id).value = anterior // vacío o cero dejaría la oficina sonando sin parar
    anterior = $(id).value
    guardar(id, anterior)
    if (id !== 'volumen') cambioDeEspera()
  })
}
for (const ritmo of RITMOS) {
  const boton = Object.assign(document.createElement('button'), { type: 'button', className: 'ritmo', textContent: ritmo.nombre })
  boton.addEventListener('click', () => {
    for (const lado of ['min', 'max']) {
      ;[$(lado).value, $(lado + 'Unidad').value] = ritmo[lado]
      guardar(lado, $(lado).value)
      guardar(lado + 'Unidad', $(lado + 'Unidad').value)
    }
    cambioDeEspera()
  })
  ritmo.boton = boton
  $('ritmos').append(boton)
}

function cambioDeEspera() {
  for (const { boton, min, max } of RITMOS) {
    const igual = [['min', min], ['max', max]].every(([lado, [n, u]]) => Number($(lado).value) === n && $(lado + 'Unidad').value === u)
    boton.setAttribute('aria-pressed', igual)
  }
  if (activo) programar()
}

function programar() {
  const [a, b] = ['min', 'max'].map((lado) => Math.max(1, (Number($(lado).value) || 0) * UNIDADES[$(lado + 'Unidad').value]))
  proximo = Date.now() + (Math.min(a, b) + Math.random() * Math.abs(b - a)) * 1000
}

// ---------- audio ----------
let audio = null
function prepararAudio() {
  if (!audio) {
    const ctx = new AudioContext()
    const volumen = ctx.createGain()
    const limitador = new DynamicsCompressorNode(ctx, { threshold: -4, ratio: 20, attack: 0.002, release: 0.1, knee: 2 })
    const analizador = new AnalyserNode(ctx, { fftSize: 1024 })
    analizador.connect(limitador).connect(volumen).connect(ctx.destination)
    audio = { ctx, volumen, analizador, muestras: new Float32Array(1024), fuente: null }
  }
  audio.ctx.resume()
  audio.volumen.gain.value = Number($('volumen').value)
  return audio
}
$('volumen').addEventListener('input', () => { if (audio) audio.volumen.gain.value = Number($('volumen').value) })

// Cada sonido se lleva al mismo volumen medio, sin contar los silencios: así nada de lo que se suba pega un berrido.
function gananciaPara(buffer) {
  const datos = buffer.getChannelData(0)
  let suma = 0
  let cuenta = 0
  for (let i = 0; i < datos.length; i += 4) {
    const v = datos[i] * datos[i]
    if (v > 1e-5) { suma += v; cuenta++ }
  }
  return cuenta ? Math.min(0.16 / Math.sqrt(suma / cuenta), 8) : 1
}

let nivelActual = 0
function nivel() {
  let bruto = 0
  if (audio?.fuente) {
    audio.analizador.getFloatTimeDomainData(audio.muestras)
    bruto = Math.min(1, Math.sqrt(audio.muestras.reduce((s, v) => s + v * v, 0) / audio.muestras.length) * 3.6)
  } else if (speechSynthesis.speaking) {
    bruto = 0.35 + 0.3 * Math.sin(performance.now() / 70)
  }
  nivelActual += (bruto - nivelActual) * (bruto > nivelActual ? 0.6 : 0.18)
  document.querySelector('.cuenta.suena')?.style.setProperty('--nivel', nivelActual.toFixed(3))
  return nivelActual
}

function callar() {
  if (audio?.fuente) {
    audio.fuente.onended = null
    audio.fuente.stop()
    audio.fuente = null
  }
  speechSynthesis.cancel()
}

async function sonar(sonido, alAzar = false) {
  if (!sonido) return // una bola cuyo fichero ya no está en la lista
  const mio = ++turno
  callar()
  sonando = ultimo = sonido.id
  const terminar = (mensaje) => {
    if (mio !== turno) return
    turno++
    callar()
    acabar(mensaje)
  }
  const fallo = (error) => {
    console.error(error)
    terminar(`No se ha podido reproducir «${sonido.nombre}».`)
  }

  try {
    const { ctx, analizador } = prepararAudio()
    if (sonido.texto) {
      const frase = new SpeechSynthesisUtterance(sonido.texto)
      frase.lang = 'es-ES'
      frase.voice = speechSynthesis.getVoices().find((v) => v.lang.replace('_', '-') === 'es-ES') ?? null
      frase.volume = Number($('volumen').value)
      frase.onend = () => terminar()
      frase.onerror = fallo
      speechSynthesis.speak(frase)
      // Chrome a veces no avisa de que la voz ha terminado; sin esto no volvería a sonar nada.
      setTimeout(terminar, 30_000 + sonido.texto.length * 100)
      return anunciar(sonido, sonido.texto.length * 0.06, alAzar)
    }
    const respuesta = await fetch('/sonidos/' + sonido.id.split('/').map(encodeURIComponent).join('/'), { signal: AbortSignal.timeout(15_000) })
    if (!respuesta.ok) throw new Error(`${respuesta.status} al pedir ${sonido.id}`)
    const buffer = await ctx.decodeAudioData(await respuesta.arrayBuffer())
    if (mio !== turno) return
    const ganancia = new GainNode(ctx, { gain: gananciaPara(buffer) })
    const fuente = new AudioBufferSourceNode(ctx, { buffer })
    fuente.connect(ganancia).connect(analizador)
    fuente.onended = () => {
      const falta = document.hidden ? 0 : MINIMO_EN_ESCENA - buffer.duration * 1000
      if (falta > 0) setTimeout(terminar, falta)
      else terminar()
    }
    audio.fuente = fuente
    fuente.start()
    // Si onended no llega (contexto suspendido, dispositivo perdido), esto evita quedarse mudo para siempre.
    setTimeout(terminar, buffer.duration * 1000 + MINIMO_EN_ESCENA + 5000)
    anunciar(sonido, buffer.duration, alAzar)
  } catch (error) {
    fallo(error)
  }
}

// ---------- lo que se ve mientras suena ----------
let bombo = null

function anunciar(sonido, duracion, alAzar) {
  marcar(sonido.id)
  document.documentElement.classList.add('sonando')
  document.title = sonido.nombre
  $('estado').textContent = `${sonido.tipo}: ${sonido.nombre}`
  const palabras = sonido.nombre.split(/\s+/)
  // Las palabras caen a lo largo del sonido, como si se fueran cantando.
  const ritmo = Math.min(0.32, (duracion * 0.7) / palabras.length)
  $('frase').style.setProperty('--cuerpo', Math.max(3.6, 8.2 - sonido.nombre.length * 0.11).toFixed(2))
  $('frase').replaceChildren(...palabras.flatMap((palabra, i) => {
    const span = Object.assign(document.createElement('span'), { textContent: i ? palabra : mayuscula(palabra) })
    span.style.setProperty('--cuando', `${(i * ritmo).toFixed(2)}s`)
    return [span, ' ']
  }))
  bombo?.sacar({ ...sonido, color: colores[sonido.tipo] }, alAzar)
}

function acabar(mensaje) {
  sonando = null
  marcar(null)
  document.documentElement.classList.remove('sonando')
  document.title = 'Silencio'
  bombo?.devolver()
  silencioDesde = Date.now()
  if (activo) programar()
  $('estado').textContent = mensaje ?? textoEnReposo()
}

function textoEnReposo() {
  if (!sonidos.length) return 'No hay sonidos. Sube una carpeta con audios.'
  if (!enBombo().length) return 'El bombo está vacío. Enciende algún tipo.'
  return activo ? 'En silencio. De momento.' : 'Dale a empezar y olvídate. En algún momento sonará algo.'
}

function marcar(id) {
  for (const cuenta of document.querySelectorAll('.cuenta')) cuenta.classList.toggle('suena', cuenta.dataset.id === id)
}

function sonarAlAzar() {
  const dentro = enBombo()
  const candidatos = dentro.length > 1 ? dentro.filter((s) => s.id !== ultimo) : dentro
  if (candidatos.length) sonar(candidatos[Math.floor(Math.random() * candidatos.length)], true)
  else programar() // al encender un tipo, la espera empieza entonces y no salta al instante
}

// ---------- empezar y parar ----------
$('empezar').addEventListener('click', () => {
  activo = !activo
  prepararAudio()
  turno++
  callar()
  acabar()
  $('empezar').textContent = activo ? 'Parar' : 'Empezar'
  bombo?.girar(activo)
  pintarContador()
})
$('sacar').addEventListener('click', sonarAlAzar)
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !sonando) return
  turno++
  callar()
  acabar()
})

let pintado = ''
function pintarContador() {
  if (activo && sonando) return // se queda en el silencio que se acaba de romper
  const s = activo ? Math.floor((Date.now() - silencioDesde) / 1000) : 0
  const dos = (n) => String(n).padStart(2, '0')
  const texto = s < 3600 ? `${Math.floor(s / 60)}:${dos(s % 60)}` : `${Math.floor(s / 3600)}:${dos(Math.floor(s / 60) % 60)}:${dos(s % 60)}`
  if (texto === pintado) return
  pintado = texto
  $('contador').classList.toggle('largo', texto.length > 5)
  $('contador').replaceChildren(...[...texto].map((c) => Object.assign(document.createElement('span'), { textContent: c, className: c === ':' ? 'puntos' : '' })))
}
pintarContador()

// El reloj va en un worker porque, con la pestaña en segundo plano, el navegador frena los temporizadores
// de la página hasta uno por minuto y las esperas de segundos no se cumplirían.
const reloj = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 250)'], { type: 'text/javascript' })))
reloj.onmessage = () => {
  if (activo && !sonando && Date.now() >= proximo) sonarAlAzar()
  pintarContador()
}

// ---------- lista y tipos ----------
async function cargar() {
  const respuesta = await fetch('/api/sonidos')
  if (!respuesta.ok) throw new Error(`${respuesta.status} al pedir la lista`)
  const nuevos = await respuesta.json()
  if (JSON.stringify(nuevos) === JSON.stringify(sonidos) && sonidos.length) return
  sonidos = nuevos
  for (const { tipo } of sonidos) colores[tipo] ??= COLORES[Object.keys(colores).length % COLORES.length]
  guardar('colores', colores)

  const grupos = [...Map.groupBy(sonidos, (s) => s.tipo)]
  $('tipos').replaceChildren(...grupos.map(([tipo, lista]) => {
    const etiqueta = Object.assign(document.createElement('label'), { className: 'tipo' })
    const casilla = Object.assign(document.createElement('input'), { type: 'checkbox', checked: !apagados.has(tipo) })
    const bola = Object.assign(document.createElement('span'), { className: 'bola' })
    bola.style.setProperty('--color', colores[tipo])
    const nombre = Object.assign(document.createElement('span'), { textContent: tipo })
    const cuantos = Object.assign(document.createElement('span'), { className: 'cuantos', textContent: lista.length })
    casilla.addEventListener('change', () => {
      apagados[casilla.checked ? 'delete' : 'add'](tipo)
      guardar('apagados', [...apagados])
      alCambiarTipos()
    })
    etiqueta.append(casilla, bola, nombre, cuantos)
    return etiqueta
  }))
  $('alambres').replaceChildren(...grupos.map(([tipo, lista]) => {
    const seccion = Object.assign(document.createElement('section'), { className: 'alambre' })
    seccion.dataset.tipo = tipo
    const cuentas = Object.assign(document.createElement('div'), { className: 'cuentas' })
    cuentas.append(...lista.map((sonido) => {
      const cuenta = Object.assign(document.createElement('button'), { type: 'button', className: 'cuenta', textContent: sonido.nombre })
      cuenta.dataset.id = sonido.id
      cuenta.addEventListener('click', () => sonar(sonido))
      cuenta.addEventListener('pointerenter', () => bombo?.resaltar(sonido.id))
      cuenta.addEventListener('pointerleave', () => bombo?.resaltar(null))
      return cuenta
    }))
    seccion.append(Object.assign(document.createElement('h2'), { textContent: tipo }), cuentas)
    return seccion
  }))
  marcar(sonando)
  alCambiarTipos()
}

function alCambiarTipos() {
  const dentro = enBombo()
  for (const seccion of document.querySelectorAll('.alambre')) seccion.classList.toggle('fuera', apagados.has(seccion.dataset.tipo))
  bombo?.sincronizar(dentro.map((s) => ({ id: s.id, tipo: s.tipo, color: colores[s.tipo] })))
  $('sacar').disabled = !dentro.length
  $('empezar').disabled = !dentro.length && !activo
  if (!sonando) $('estado').textContent = textoEnReposo()
}

// ---------- subir carpetas ----------
$('subir').addEventListener('click', () => $('carpeta').click())
$('carpeta').addEventListener('change', () => {
  subir([...$('carpeta').files].map((fichero) => ({ fichero, ruta: fichero.webkitRelativePath })))
  $('carpeta').value = ''
})

const llevaFicheros = (e) => e.dataTransfer?.types.includes('Files')
let arrastres = 0
addEventListener('dragenter', (e) => { if (llevaFicheros(e)) { arrastres++; $('soltar').hidden = false } })
addEventListener('dragleave', (e) => { if (llevaFicheros(e) && --arrastres <= 0) { arrastres = 0; $('soltar').hidden = true } })
addEventListener('dragover', (e) => { if (llevaFicheros(e)) e.preventDefault() })
addEventListener('drop', async (e) => {
  if (!llevaFicheros(e)) return
  e.preventDefault()
  arrastres = 0
  $('soltar').hidden = true
  const entradas = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry()).filter(Boolean)
  try {
    subir((await Promise.all(entradas.map(recorrer))).flat())
  } catch (error) {
    console.error(error)
    $('aviso').textContent = 'No se ha podido leer lo que has soltado. Prueba con el botón.'
  }
})

async function recorrer(entrada) {
  if (entrada.isFile) {
    return [{ fichero: await new Promise((bien, mal) => entrada.file(bien, mal)), ruta: entrada.fullPath.slice(1) }]
  }
  const lector = entrada.createReader()
  const hijos = []
  for (;;) { // readEntries entrega como mucho 100 de cada vez
    const tanda = await new Promise((bien, mal) => lector.readEntries(bien, mal))
    if (!tanda.length) break
    hijos.push(...tanda)
  }
  return (await Promise.all(hijos.map(recorrer))).flat()
}

let subiendo = false
async function subir(lista) {
  if (subiendo) return
  const audios = lista.filter(({ ruta }) => FORMATOS.test(ruta) && !ruta.split('/').some((p) => /^\.[^.]/.test(p)))
  if (!audios.length) {
    $('aviso').textContent = 'Ahí no hay audios. Valen mp3, ogg, opus, wav, m4a, flac y webm.'
    return
  }
  subiendo = true
  $('subir').disabled = true
  const { ctx } = prepararAudio()
  const nuevos = new Map()
  let repetidos = 0
  const fallidos = []
  const grandes = []
  for (const [i, { fichero, ruta }] of audios.entries()) {
    $('aviso').textContent = `Subiendo ${i + 1} de ${audios.length}`
    const tipo = ruta.split('/').at(-2) ?? 'varios' // la carpeta que lo contiene
    if (fichero.size > MAX_SUBIDA) {
      grandes.push(fichero.name)
      continue
    }
    try {
      await ctx.decodeAudioData(await fichero.arrayBuffer()) // si el navegador no lo entiende, no entra
      const respuesta = await fetch(`/api/sonidos/${encodeURIComponent(tipo)}/${encodeURIComponent(fichero.name)}`, { method: 'PUT', body: fichero })
      if (!respuesta.ok) throw new Error(await respuesta.text())
      const resultado = await respuesta.json() // con el nombre de tipo ya limpio, que puede no ser el de la carpeta
      if (resultado.nuevo) nuevos.set(resultado.tipo, (nuevos.get(resultado.tipo) ?? 0) + 1)
      else repetidos++
    } catch (error) {
      console.error(ruta, error)
      fallidos.push(fichero.name)
    }
  }
  for (const tipo of nuevos.keys()) apagados.delete(tipo)
  guardar('apagados', [...apagados])
  await cargar().catch(avisarLista)
  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`
  $('aviso').textContent = [
    ...[...nuevos].map(([tipo, n]) => `${plural(n, 'sonido nuevo', 'sonidos nuevos')} en ${tipo}.`),
    repetidos && `${plural(repetidos, 'ya estaba', 'ya estaban')}.`,
    grandes.length && `${grandes.slice(0, 3).join(', ')}${grandes.length > 3 ? ` y ${grandes.length - 3} más` : ''} ${grandes.length === 1 ? 'pasa' : 'pasan'} de 15 MB.`,
    fallidos.length && `No se ha podido con ${fallidos.slice(0, 3).join(', ')}${fallidos.length > 3 ? ` y ${fallidos.length - 3} más` : ''}.`,
  ].filter(Boolean).join(' ')
  $('subir').disabled = false
  subiendo = false
}

// ---------- arranque ----------
const avisarLista = (error) => {
  console.error(error)
  $('estado').textContent = 'No se puede leer la lista de sonidos. ¿Está arrancado el servidor?'
}
cambioDeEspera()
await document.fonts.load('800 100px "Sansita Swashed"').catch(() => {}) // las bolas llevan el nombre pintado con ella
try {
  bombo = crearBombo($('bombo'), {
    quieto,
    nivel,
    alPulsar: (id) => sonar(sonidos.find((s) => s.id === id)),
    alApuntar(id, x, y) {
      $('etiqueta').classList.toggle('visible', Boolean(id))
      if (!id) return
      $('etiqueta').textContent = sonidos.find((s) => s.id === id)?.nombre ?? ''
      $('etiqueta').style.transform = `translate(${x}px, ${y}px) translate(-50%, -150%)`
    },
  })
} catch (error) {
  console.error('Sin WebGL no hay bombo, pero todo lo demás funciona.', error)
}
await cargar().catch(avisarLista)
addEventListener('focus', () => cargar().catch(avisarLista))
