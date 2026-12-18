// El bombo: una esfera de alambre dorado llena de bolas de madera, una por sonido.
// La física vive en las coordenadas del bombo, que gira sobre su eje X.
import {
  ACESFilmicToneMapping, BackSide, CanvasTexture, Color, CylinderGeometry, DirectionalLight, DoubleSide,
  DynamicDrawUsage, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PCFShadowMap,
  PerspectiveCamera, PlaneGeometry, PMREMGenerator, Quaternion, Scene, ShadowMaterial, SphereGeometry,
  SRGBColorSpace, TorusGeometry, Vector3, WebGLRenderer,
} from './vendor/three.js'

const R = 1.3              // radio del bombo
const GRAVEDAD = 7
const PASO = 1 / 120       // paso fijo de la física
const MAX_BOLAS = 160      // con más sonidos, el bombo enseña una muestra
const MAX_POR_TIPO = 400
const PAPELILLOS = 170
const EN_ESCENA = 0.6      // tamaño de la bola cuando sale

const azar = (a, b) => a + Math.random() * (b - a)

export function crearBombo(lienzo, { alPulsar, alApuntar, nivel, quieto }) {
  const pintor = new WebGLRenderer({ canvas: lienzo, antialias: true, alpha: true })
  pintor.outputColorSpace = SRGBColorSpace
  pintor.toneMapping = ACESFilmicToneMapping
  pintor.toneMappingExposure = 1.12
  pintor.shadowMap.enabled = true
  pintor.shadowMap.type = PCFShadowMap

  const escena = new Scene()
  const camara = new PerspectiveCamera(30, 1, 0.1, 60)
  escena.environment = crearReflejos(pintor)
  // Al dormir el portátil o reiniciarse la GPU se pierde el contexto, y con él los reflejos del oro.
  lienzo.addEventListener('webglcontextrestored', () => {
    escena.environment = crearReflejos(pintor)
    despertar(1)
  })

  const foco = new DirectionalLight(0xfff1d0, 2.6)
  foco.position.set(-2.6, 5, 4.2)
  foco.castShadow = true
  foco.shadow.mapSize.set(1024, 1024)
  Object.assign(foco.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 1, far: 14 })
  foco.shadow.bias = -0.0015
  foco.shadow.radius = 4
  escena.add(foco)

  const conjunto = new Group()   // soporte y bombo
  const jaula = new Group()      // lo que gira
  conjunto.rotation.y = -0.42
  conjunto.add(jaula, crearSoporte())
  llenarJaula(jaula)
  escena.add(conjunto)

  const suelo = new Mesh(new PlaneGeometry(30, 30), new ShadowMaterial({ opacity: 0.26 }))
  suelo.rotation.x = -Math.PI / 2
  suelo.position.y = -1.86
  suelo.receiveShadow = true
  escena.add(suelo)

  // ---------- bolas ----------
  const geometriaBola = new SphereGeometry(1, 28, 18)
  const tipos = new Map()        // tipo -> { malla, material }
  let bolas = []                 // { id, tipo, p, v, q, giro, estado }
  let radio = 0.15
  let resaltada = null

  function mallaDe(tipo, color) {
    if (!tipos.has(tipo)) {
      const material = new MeshStandardMaterial({ map: texturaBola(tipo, color, pintor), roughness: 0.36, envMapIntensity: 0.75 })
      const malla = new InstancedMesh(geometriaBola, material, MAX_POR_TIPO)
      malla.instanceMatrix.setUsage(DynamicDrawUsage)
      malla.frustumCulled = false
      malla.castShadow = malla.receiveShadow = true
      malla.count = 0
      conjunto.add(malla)
      tipos.set(tipo, { malla, material })
    }
    return tipos.get(tipo)
  }

  // Deja en el bombo justo estas bolas: las que faltan llueven y las que sobran se caen.
  function sincronizar(lista) {
    const deseadas = new Map(muestra(lista).map((b) => [b.id, b]))
    for (const bola of bolas) {
      if (deseadas.has(bola.id) && bola.estado !== 'saliendo') deseadas.delete(bola.id)
      else if (bola.estado === 'fuera') bola.suelta = true // la que está sonando no vuelve a un bombo que ya no la quiere
      else if (bola.estado !== 'saliendo') {
        bola.estado = 'saliendo'
        bola.v.set(azar(-0.6, 0.6), azar(0, 1), azar(0.2, 1.2))
      }
    }
    bolas = bolas.filter((b) => !b.suelta)
    let turno = 0
    for (const { id, tipo, color } of deseadas.values()) {
      mallaDe(tipo, color)
      bolas = bolas.filter((b) => b.id !== id)
      bolas.push({
        id, tipo, estado: 'entrando',
        p: new Vector3(azar(-0.3, 0.3), 2.6 + turno * 0.11, azar(-0.3, 0.3)),
        v: new Vector3(0, -1.5, 0),
        q: new Quaternion().random(),
        giro: new Vector3(),
      })
      turno++
    }
    const dentro = bolas.filter((b) => b.estado !== 'saliendo').length
    radio = Math.min(0.17, Math.cbrt(0.2 / Math.max(dentro, 1)) * R)
    if (quieto) asentarDeGolpe()
    despertar(8)
  }

  function asentarDeGolpe() {
    bolas = bolas.filter((b) => b.estado !== 'saliendo')
    for (const b of bolas) if (b.estado === 'entrando') {
      b.p.set(azar(-0.5, 0.5), azar(-0.6, 0.4), azar(-0.5, 0.5))
      b.estado = 'dentro'
    }
    for (let i = 0; i < 400; i++) simular(PASO)
  }

  // ---------- giro ----------
  let omega = 0
  let crucero = 0                // velocidad a la que tiende el bombo cuando nadie lo toca
  let agarrado = false

  const contacto = new Vector3()
  const pared = new Vector3()
  const relativa = new Vector3()
  const separacion = new Vector3()

  function simular(dt) {
    if (!agarrado) omega += (crucero - omega) * (1 - Math.exp(-dt * 0.9))
    jaula.rotation.x += omega * dt

    const limite = R - 0.03 - radio
    for (const b of bolas) {
      if (b.estado === 'fuera') continue
      b.v.y -= GRAVEDAD * dt
      b.p.addScaledVector(b.v, dt)
      if (b.estado === 'entrando' && b.p.length() < limite) b.estado = 'dentro'
    }

    const minima = radio * 2
    for (let i = 0; i < bolas.length; i++) {
      const a = bolas[i]
      if (a.estado !== 'dentro' && a.estado !== 'entrando') continue
      for (let j = i + 1; j < bolas.length; j++) {
        const b = bolas[j]
        if (b.estado !== 'dentro' && b.estado !== 'entrando') continue
        separacion.subVectors(b.p, a.p)
        const d2 = separacion.lengthSq()
        if (d2 >= minima * minima || d2 === 0) continue
        const d = Math.sqrt(d2)
        separacion.divideScalar(d)
        const hueco = (minima - d) / 2
        a.p.addScaledVector(separacion, -hueco)
        b.p.addScaledVector(separacion, hueco)
        const choque = b.v.dot(separacion) - a.v.dot(separacion)
        if (choque < 0) {
          const impulso = choque * 0.62
          a.v.addScaledVector(separacion, impulso)
          b.v.addScaledVector(separacion, -impulso)
        }
      }
    }

    for (const b of bolas) {
      if (b.estado === 'dentro') {
        const distancia = b.p.length()
        if (distancia > limite) {
          contacto.copy(b.p).divideScalar(distancia)
          b.p.copy(contacto).multiplyScalar(limite)
          const haciaFuera = b.v.dot(contacto)
          if (haciaFuera > 0) b.v.addScaledVector(contacto, -1.35 * haciaFuera)
          // La pared arrastra la bola: por eso suben por un lado y caen por el centro.
          pared.set(0, -omega * b.p.z, omega * b.p.y)
          relativa.subVectors(pared, b.v)
          relativa.addScaledVector(contacto, -relativa.dot(contacto))
          b.v.addScaledVector(relativa, Math.min(1, dt * 5))
          b.giro.crossVectors(contacto, relativa).divideScalar(radio)
        }
        b.v.multiplyScalar(1 - dt * 0.12)
      }
      const rapidez = b.giro.length()
      if (rapidez > 0.01) {
        giroPaso.setFromAxisAngle(contacto.copy(b.giro).divideScalar(rapidez), Math.min(rapidez, 14) * dt)
        b.q.premultiply(giroPaso)
        b.giro.multiplyScalar(1 - dt * 1.5)
      }
    }
    bolas = bolas.filter((b) => b.estado !== 'saliendo' || b.p.y > -7)
  }
  const giroPaso = new Quaternion()

  // ---------- la bola que sale ----------
  const protagonista = new Mesh(new SphereGeometry(1, 64, 40))
  protagonista.visible = false
  escena.add(protagonista)
  const DE_FRENTE = new Vector3()
  const vel = new Vector3()
  const destino = new Vector3()
  const haciaCamara = new Quaternion()
  let sacada = null              // { bola, escala, velEscala, fase: 'sale' | 'vuelve' }
  let protagonismo = 0           // 0 el bombo manda, 1 manda la bola

  function sacar({ id, tipo, color }, alAzar) {
    if (sacada) soltar()
    let bola = bolas.find((b) => b.id === id && b.estado !== 'saliendo')
    const { material } = mallaDe(tipo, color)
    if (bola) bola.estado = 'fuera'
    else bola = { id, tipo, suelta: true, p: new Vector3(0, 0.4, 0), v: new Vector3(), q: new Quaternion(), giro: new Vector3() }
    protagonista.material = material
    conjunto.localToWorld(protagonista.position.copy(bola.p))
    protagonista.quaternion.copy(conjunto.quaternion).multiply(bola.q)
    protagonista.visible = true
    vel.set(azar(-1, 1), 5, 3)
    sacada = { bola, escala: quieto ? EN_ESCENA : radio, velEscala: 0, fase: 'sale' }
    if (quieto) {
      protagonista.position.copy(DE_FRENTE)
      protagonista.quaternion.identity()
      vel.set(0, 0, 0)
    }
    if (!quieto) {
      omega += alAzar ? 9 : 4
      if (alAzar) lanzarPapelillos()
    }
    despertar(6)
  }

  function devolver() {
    if (!sacada) return
    if (quieto) soltar()
    else sacada.fase = 'vuelve'
    despertar(6)
  }

  function soltar() {
    const { bola } = sacada
    protagonista.visible = false
    sacada = null
    if (bola.suelta) return
    bola.p.set(azar(-0.2, 0.2), quieto ? 0.5 : 2, azar(-0.2, 0.2))
    bola.v.set(0, -2, 0)
    bola.estado = 'entrando'
  }

  function moverProtagonista(dt, volumen) {
    if (!sacada) return
    const sale = sacada.fase === 'sale'
    if (sale) destino.copy(DE_FRENTE)
    else conjunto.localToWorld(destino.set(0, R + 0.75, 0))
    // Muelle: conserva la velocidad si se interrumpe a medias. Vuelve más deprisa de lo que sale.
    const [k, c] = sale ? [70, 11.5] : [150, 22]
    vel.addScaledVector(relativa.subVectors(destino, protagonista.position), k * dt).multiplyScalar(Math.exp(-c * dt))
    protagonista.position.addScaledVector(vel, dt)
    sacada.velEscala += ((sale ? EN_ESCENA : radio) - sacada.escala) * k * dt
    sacada.velEscala *= Math.exp(-c * dt)
    sacada.escala += sacada.velEscala * dt
    protagonista.scale.setScalar(sacada.escala * (1 + (quieto ? 0 : volumen * 0.2)))
    haciaCamara.setFromAxisAngle(contacto.set(0, 1, 0), quieto ? 0 : Math.sin(reloj * 2.1) * 0.14)
    protagonista.quaternion.slerp(haciaCamara, 1 - Math.exp(-dt * 7))
    if (!sale && protagonista.position.distanceTo(destino) < 0.15) soltar()
  }

  // ---------- papelillos, solo cuando la bola sale por sorpresa ----------
  const papeles = new InstancedMesh(
    new PlaneGeometry(0.075, 0.11),
    new MeshStandardMaterial({ side: DoubleSide, metalness: 0.15, roughness: 0.4 }),
    PAPELILLOS,
  )
  papeles.frustumCulled = false
  papeles.visible = false
  const tonos = [0xffc933, 0xfff1cf, 0xf4a51c, 0xffe08a].map((c) => new Color(c))
  const papelillos = Array.from({ length: PAPELILLOS }, (_, i) => {
    papeles.setColorAt(i, tonos[i % tonos.length])
    return { p: new Vector3(), v: new Vector3(), q: new Quaternion(), eje: new Vector3(), ritmo: 0 }
  })
  escena.add(papeles)
  let vidaPapeles = 0

  function lanzarPapelillos() {
    vidaPapeles = 5
    papeles.visible = true
    for (const t of papelillos) {
      t.p.set(azar(-0.4, 0.4), azar(0.2, 0.9), azar(0.2, 0.8))
      t.v.set(azar(-3.6, 3.6), azar(2.5, 8), azar(-1.5, 3.2))
      t.eje.randomDirection()
      t.ritmo = azar(4, 13)
      t.q.random()
    }
  }

  function moverPapelillos(dt) {
    if (vidaPapeles <= 0) return
    vidaPapeles -= dt
    papeles.visible = vidaPapeles > 0
    papelillos.forEach((t, i) => {
      t.v.y -= 4.4 * dt
      t.v.multiplyScalar(Math.exp(-dt * 1.5))
      t.p.addScaledVector(t.v, dt)
      t.p.x += Math.sin(reloj * t.ritmo * 0.6 + i) * dt * 0.35
      t.q.multiply(giroPaso.setFromAxisAngle(t.eje, t.ritmo * dt))
      papeles.setMatrixAt(i, matriz.compose(t.p, t.q, UNO))
    })
    papeles.instanceMatrix.needsUpdate = true
  }

  // ---------- pintar ----------
  const matriz = new Matrix4()
  const escalaBola = new Vector3()
  const UNO = new Vector3(1, 1, 1)
  let reloj = 0

  function colocarBolas() {
    for (const { malla } of tipos.values()) malla.count = 0
    for (const b of bolas) {
      if (b.estado === 'fuera') continue
      const { malla } = tipos.get(b.tipo)
      escalaBola.setScalar(radio * (b.id === resaltada ? 1.35 : 1))
      malla.setMatrixAt(malla.count++, matriz.compose(b.p, b.q, escalaBola))
    }
    for (const { malla } of tipos.values()) malla.instanceMatrix.needsUpdate = true
  }

  let pendiente = 0
  let anterior = 0
  let peticion = 0
  let vivoHasta = 0

  // Parado y asentado no gasta nada: el bucle se detiene hasta que algo lo despierte.
  function despertar(segundos) {
    vivoHasta = Math.max(vivoHasta, performance.now() + segundos * 1000)
    if (!peticion) {
      anterior = performance.now()
      peticion = requestAnimationFrame(cuadro)
    }
  }

  function cuadro(ahora) {
    const activo = sacada || vidaPapeles > 0 || agarrado || ahora < vivoHasta
    peticion = activo || crucero !== 0 ? requestAnimationFrame(cuadro) : 0
    const transcurrido = ahora - anterior
    if (!activo && transcurrido < 30) return   // en la espera larga bastan unos 30 cuadros por segundo
    anterior = ahora
    const dt = Math.min(transcurrido / 1000, 0.05)
    if (dt <= 0) return
    reloj += dt

    pendiente += dt
    while (pendiente >= PASO) {
      simular(PASO)
      pendiente -= PASO
    }
    const volumen = sacada ? nivel() : 0
    for (let queda = dt; queda > 0; queda -= 1 / 60) moverProtagonista(Math.min(queda, 1 / 60), volumen)
    moverPapelillos(dt)

    protagonismo += ((sacada?.fase === 'sale' ? 1 : 0) - protagonismo) * (quieto ? 1 : 1 - Math.exp(-dt * 5))
    const temblor = quieto ? 0 : volumen * 0.035
    conjunto.position.set(azar(-temblor, temblor), protagonismo * 0.5 + azar(-temblor, temblor), -protagonismo * 2.2)
    foco.intensity = 2.6 + volumen * 2.4

    colocarBolas()
    pintor.render(escena, camara)
  }

  function medir() {
    const { clientWidth: ancho, clientHeight: alto } = lienzo
    if (!ancho || !alto) return
    pintor.setPixelRatio(Math.min(devicePixelRatio, 2))
    pintor.setSize(ancho, alto, false)
    camara.aspect = ancho / alto
    // Se aleja lo justo para que quepa el bombo con su soporte, a lo alto o a lo ancho.
    const tan = Math.tan((camara.fov * Math.PI) / 360)
    const distancia = Math.max(2.24 / tan, 2.2 / (tan * camara.aspect))
    camara.position.set(0, 0.55, distancia)
    camara.lookAt(0, -0.12, 0)
    camara.updateProjectionMatrix()
    camara.updateMatrixWorld()
    DE_FRENTE.set(0, camara.aspect < 1.15 ? 0.2 : 0.35, distancia * 0.3)
    despertar(1)
  }
  new ResizeObserver(medir).observe(lienzo)
  medir()

  // ---------- puntero: pulsar una bola la hace sonar, arrastrar hace girar el bombo ----------
  const origen = new Vector3()
  const rayo = new Vector3()
  function bolaEn(evento) {
    const caja = lienzo.getBoundingClientRect()
    rayo.set(((evento.clientX - caja.left) / caja.width) * 2 - 1, 1 - ((evento.clientY - caja.top) / caja.height) * 2, 0.5).unproject(camara)
    conjunto.worldToLocal(rayo)
    conjunto.worldToLocal(origen.copy(camara.position))
    rayo.sub(origen).normalize()
    let mejor = null
    let cerca = Infinity
    for (const b of bolas) {
      if (b.estado !== 'dentro') continue
      separacion.subVectors(b.p, origen)
      const avance = separacion.dot(rayo)
      if (avance < cerca && separacion.lengthSq() - avance * avance < radio * radio) {
        mejor = b.id
        cerca = avance
      }
    }
    return mejor
  }

  let gesto = null
  lienzo.addEventListener('pointerdown', (e) => {
    if (gesto || e.button !== 0) return
    lienzo.setPointerCapture(e.pointerId)
    gesto = { puntero: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, recorrido: 0 }
  })
  lienzo.addEventListener('pointermove', (e) => {
    if (!gesto) {
      const id = bolaEn(e)
      lienzo.style.cursor = id ? 'pointer' : 'grab'
      alApuntar(id, e.clientX, e.clientY)
      resaltar(id)
      return
    }
    if (gesto.puntero !== e.pointerId) return
    const avance = e.clientY - gesto.y + (e.clientX - gesto.x)
    gesto.recorrido += Math.abs(avance)
    if (gesto.recorrido > 6) {
      agarrado = true
      lienzo.style.cursor = 'grabbing'
      alApuntar(null)
      const tiempo = Math.max((e.timeStamp - gesto.t) / 1000, 0.008)
      const medida = (avance / (lienzo.clientHeight * 0.3)) / tiempo
      omega += (Math.max(-16, Math.min(16, medida)) - omega) * 0.35
      despertar(6)
    }
    Object.assign(gesto, { x: e.clientX, y: e.clientY, t: e.timeStamp })
  })
  const terminarGesto = (e) => {
    if (gesto?.puntero !== e.pointerId) return
    const pulsacion = e.type === 'pointerup' && gesto.recorrido <= 6
    gesto = null
    agarrado = false
    lienzo.style.cursor = 'grab'
    if (pulsacion) {
      const id = bolaEn(e)
      if (id) alPulsar(id)
    }
    despertar(6)
  }
  lienzo.addEventListener('pointerup', terminarGesto)
  lienzo.addEventListener('pointercancel', terminarGesto)
  lienzo.addEventListener('pointerleave', () => { alApuntar(null); resaltar(null) })

  function resaltar(id) {
    if (resaltada === id) return
    resaltada = id
    despertar(0.3)
  }

  return {
    sincronizar,
    sacar,
    devolver,
    resaltar,
    girar(si) {
      crucero = si && !quieto ? 0.75 : 0
      despertar(6)
    },
  }
}

function muestra(lista) {
  if (lista.length <= MAX_BOLAS) return lista
  const salto = lista.length / MAX_BOLAS
  return Array.from({ length: MAX_BOLAS }, (_, i) => lista[Math.floor(i * salto)])
}

const oro = new MeshStandardMaterial({ color: 0xffbf3f, metalness: 1, roughness: 0.2 })
const oroMate = new MeshStandardMaterial({ color: 0xf0a92c, metalness: 1, roughness: 0.38 })

function pieza(geometria, material, x = 0, y = 0, z = 0) {
  const malla = new Mesh(geometria, material)
  malla.position.set(x, y, z)
  malla.castShadow = true
  return malla
}

function llenarJaula(jaula) {
  const MERIDIANOS = 22
  const meridianos = new InstancedMesh(new TorusGeometry(R, 0.011, 8, 64, Math.PI), oro, MERIDIANOS)
  const matriz = new Matrix4()
  for (let i = 0; i < MERIDIANOS; i++) meridianos.setMatrixAt(i, matriz.makeRotationX((i / MERIDIANOS) * Math.PI * 2))
  meridianos.castShadow = true
  jaula.add(meridianos)

  for (const grados of [-64, -44, -22, 0, 22, 44, 64]) {
    const angulo = (grados * Math.PI) / 180
    const aro = pieza(new TorusGeometry(R * Math.cos(angulo), grados === 0 ? 0.028 : 0.012, 10, 96), oro, R * Math.sin(angulo))
    aro.rotation.y = Math.PI / 2
    jaula.add(aro)
  }
  for (const lado of [-1, 1]) {
    const tapa = pieza(new CylinderGeometry(0.2, 0.24, 0.07, 40), oroMate, lado * R)
    tapa.rotation.z = (-lado * Math.PI) / 2
    const eje = pieza(new CylinderGeometry(0.045, 0.045, 0.46, 20), oro, lado * (R + 0.2))
    eje.rotation.z = Math.PI / 2
    jaula.add(tapa, eje)
  }
  // Manivela
  const brazo = pieza(new CylinderGeometry(0.032, 0.032, 0.46, 16), oro, R + 0.42, 0.21)
  const pomo = pieza(new CylinderGeometry(0.062, 0.05, 0.24, 24), new MeshStandardMaterial({ color: 0xe9c48a, roughness: 0.45 }), R + 0.54, 0.43)
  pomo.rotation.z = Math.PI / 2
  jaula.add(brazo, pomo)
}

function crearSoporte() {
  const soporte = new Group()
  const ALTO = 1.8
  for (const lado of [-1, 1]) {
    const x = lado * (R + 0.26)
    for (const fondo of [-1, 1]) {
      const pata = pieza(new CylinderGeometry(0.04, 0.055, Math.hypot(ALTO, 0.62), 18), oroMate, x, -ALTO / 2, fondo * 0.31)
      pata.rotation.x = -fondo * Math.atan2(0.62, ALTO)
      soporte.add(pata)
    }
    const cojinete = pieza(new CylinderGeometry(0.105, 0.105, 0.13, 32), oro, x)
    cojinete.rotation.z = Math.PI / 2
    const pie = pieza(new CylinderGeometry(0.05, 0.05, 1.5, 18), oroMate, x, -ALTO)
    pie.rotation.x = Math.PI / 2
    soporte.add(cojinete, pie)
  }
  const travesano = pieza(new CylinderGeometry(0.04, 0.04, 2 * (R + 0.26), 18), oroMate, 0, -ALTO)
  travesano.rotation.z = Math.PI / 2
  soporte.add(travesano)
  return soporte
}

// El oro solo parece oro si tiene algo que reflejar: una sala azul con ventanales cálidos.
function crearReflejos(pintor) {
  const sala = new Scene()
  sala.add(new Mesh(new SphereGeometry(12, 24, 16), new MeshBasicMaterial({ color: 0x2c3f9c, side: BackSide })))
  const panel = (color, fuerza, ancho, alto, x, y, z) => {
    const luz = new Mesh(new PlaneGeometry(ancho, alto), new MeshBasicMaterial({ color: new Color(color).multiplyScalar(fuerza), side: DoubleSide }))
    luz.position.set(x, y, z)
    luz.lookAt(0, 0, 0)
    sala.add(luz)
  }
  panel(0xfff0cc, 9, 7, 2.4, 0, 8, 2)
  panel(0xffd58a, 6, 2, 8, -8, 1, 3)
  panel(0xffe9c4, 5, 1.4, 7, 8, 2, 1)
  panel(0xffffff, 4, 6, 1, 2, 1, 9)
  panel(0x7a2a12, 1.5, 12, 6, 0, -7, 0)
  const generador = new PMREMGenerator(pintor)
  const { texture } = generador.fromScene(sala, 0.03)
  generador.dispose()
  return texture
}

// Parte un nombre largo por el espacio que deja las dos líneas más parejas.
function enDosLineas(texto) {
  if (texto.length < 10 || !texto.includes(' ')) return [texto]
  const cortes = [...texto.matchAll(/ /g)].map((m) => m.index)
  const corte = cortes.reduce((a, b) => (Math.abs(b - texto.length / 2) < Math.abs(a - texto.length / 2) ? b : a))
  return [texto.slice(0, corte), texto.slice(corte + 1)]
}

// Madera de boj con una franja lacada del color del tipo y su nombre, repetido por delante y por detrás.
function texturaBola(tipo, color, pintor) {
  const ANCHO = 1024
  const ALTO = 512
  const lienzo = Object.assign(document.createElement('canvas'), { width: ANCHO, height: ALTO })
  const c = lienzo.getContext('2d')
  c.fillStyle = '#dfa85a'
  c.fillRect(0, 0, ANCHO, ALTO)
  for (let i = 0; i < 70; i++) {
    c.strokeStyle = `rgb(150 92 34 / ${azar(0.05, 0.2)})`
    c.lineWidth = azar(1, 4)
    const y = azar(0, ALTO)
    c.beginPath()
    c.moveTo(0, y)
    c.bezierCurveTo(ANCHO / 3, y + azar(-16, 16), (2 * ANCHO) / 3, y + azar(-16, 16), ANCHO, y)
    c.stroke()
  }
  c.fillStyle = color
  c.fillRect(0, ALTO * 0.31, ANCHO, ALTO * 0.38)
  c.fillStyle = '#fff4dc'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  const lineas = enDosLineas(tipo.split('/').at(-1))
  let cuerpo = lineas.length > 1 ? 92 : 150
  const fuente = () => { c.font = `800 ${cuerpo}px "Sansita Swashed", sans-serif` }
  const ancho = () => Math.max(...lineas.map((l) => c.measureText(l).width))
  for (fuente(); ancho() > 300 && cuerpo > 30; fuente()) cuerpo -= 4
  for (const u of [0.25, 0.75]) {
    lineas.forEach((l, i) => c.fillText(l, ANCHO * u, ALTO * 0.505 + (i - (lineas.length - 1) / 2) * cuerpo * 0.92))
  }
  const textura = new CanvasTexture(lienzo)
  textura.colorSpace = SRGBColorSpace
  textura.anisotropy = pintor.capabilities.getMaxAnisotropy()
  return textura
}
