import { createServer } from 'node:http'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { extname, join, relative, sep } from 'node:path'

const PUBLICO = join(import.meta.dirname, 'public')
const SONIDOS = join(import.meta.dirname, 'sonidos')
const PUERTO = Number(process.env.PORT ?? 4321)
const MAX_SUBIDA = 50 * 1024 * 1024

const TIPOS_AUDIO = {
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.webm': 'audio/webm',
}
const TIPOS_WEB = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
}

class ErrorHttp extends Error {
  constructor(estado, mensaje) {
    super(mensaje)
    this.estado = estado
  }
}

// Cada subcarpeta de sonidos/ es un tipo. Un .txt es una frase que lee la voz del navegador.
async function listarSonidos() {
  const entradas = await readdir(SONIDOS, { recursive: true, withFileTypes: true })
  const sonidos = []
  for (const entrada of entradas) {
    const ext = extname(entrada.name).toLowerCase()
    if (!entrada.isFile() || !(ext in TIPOS_AUDIO || ext === '.txt')) continue
    const ruta = join(entrada.parentPath, entrada.name)
    const id = relative(SONIDOS, ruta).split(sep).join('/')
    sonidos.push({
      id,
      nombre: entrada.name.slice(0, -ext.length),
      tipo: id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : 'varios',
      ...(ext === '.txt' && { texto: (await readFile(ruta, 'utf8')).trim() }),
    })
  }
  return sonidos.sort((a, b) => a.id.localeCompare(b.id, 'es'))
}

function decodificar(texto) {
  try {
    return decodeURIComponent(texto)
  } catch {
    throw new ErrorHttp(400, 'Dirección mal escrita')
  }
}

function limpiarNombre(nombre) {
  const limpio = nombre.normalize('NFC').replace(/[\x00-\x1f\x7f/\\:*?"<>|]/g, ' ').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 100)
  if (!limpio) throw new ErrorHttp(400, 'Nombre no válido')
  return limpio
}

async function guardarSonido(req, ruta) {
  const partes = ruta.split('/').map(decodificar)
  if (partes.length !== 2) throw new ErrorHttp(400, 'Falta el tipo o el nombre')
  const ext = extname(partes[1]).toLowerCase()
  if (!(ext in TIPOS_AUDIO)) throw new ErrorHttp(415, 'No es un formato de audio admitido')
  const carpeta = join(SONIDOS, limpiarNombre(partes[0]))
  const fichero = limpiarNombre(partes[1].slice(0, -ext.length)) + ext

  const trozos = []
  let total = 0
  for await (const trozo of req) {
    total += trozo.length
    if (total > MAX_SUBIDA) throw new ErrorHttp(413, 'El fichero pasa de 50 MB')
    trozos.push(trozo)
  }
  await mkdir(carpeta, { recursive: true })
  try {
    await writeFile(join(carpeta, fichero), Buffer.concat(trozos), { flag: 'wx' }) // nunca pisa uno que ya exista
  } catch (error) {
    throw error.code === 'EEXIST' ? new ErrorHttp(409, 'Ya existe') : error
  }
}

function responder(res, estado, tipo, cuerpo) {
  res.writeHead(estado, { 'Content-Type': tipo, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' })
  res.end(cuerpo)
}

async function atender(req, res) {
  // Solo se atiende a la propia página. Otra web abierta en el navegador no puede mandar ficheros aquí:
  // un PUT de otro origen exige un permiso CORS que no se da, y el Host frena el DNS rebinding.
  if (![`localhost:${PUERTO}`, `127.0.0.1:${PUERTO}`].includes(req.headers.host)) throw new ErrorHttp(403, 'Host no permitido')

  const { pathname } = new URL(req.url, 'http://localhost')

  if (req.method === 'PUT' && pathname.startsWith('/api/sonidos/')) {
    await guardarSonido(req, pathname.slice('/api/sonidos/'.length))
    return responder(res, 201, 'text/plain; charset=utf-8', 'Guardado')
  }
  if (req.method !== 'GET') throw new ErrorHttp(405, 'Método no admitido')

  if (pathname === '/api/sonidos') return responder(res, 200, 'application/json', JSON.stringify(await listarSonidos()))

  if (pathname.startsWith('/sonidos/')) {
    // Solo se sirve lo que aparece en la lista, así una ruta con ../ no puede salir de la carpeta.
    const id = decodificar(pathname.slice('/sonidos/'.length))
    const tipo = TIPOS_AUDIO[extname(id).toLowerCase()]
    if (!tipo || !(await listarSonidos()).some((s) => s.id === id)) throw new ErrorHttp(404, 'No existe')
    return responder(res, 200, tipo, await readFile(join(SONIDOS, id)))
  }

  const ruta = join(PUBLICO, pathname === '/' ? 'index.html' : decodificar(pathname))
  const tipo = TIPOS_WEB[extname(ruta)]
  if (!tipo || !ruta.startsWith(PUBLICO + sep)) throw new ErrorHttp(404, 'No existe')
  const contenido = await readFile(ruta).catch(() => { throw new ErrorHttp(404, 'No existe') })
  responder(res, 200, tipo, contenido)
}

const servidor = createServer((req, res) => {
  atender(req, res).catch((error) => {
    if (!error.estado) console.error(error)
    if (error.estado === 413) res.setHeader('Connection', 'close')
    responder(res, error.estado ?? 500, 'text/plain; charset=utf-8', error.estado ? error.message : 'Error del servidor')
  })
})

servidor.listen(PUERTO, '127.0.0.1', () => console.log(`Escuchando en http://localhost:${PUERTO}`))
