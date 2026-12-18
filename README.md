# rajoy

Silencio, silencio, silencio... y de repente sale una bola del bombo.

    npm start        # http://localhost:4321  (otro puerto: PORT=5000 npm start)

Pulsa **Empezar** y deja la pestaña abierta. Cada sonido llega tras una espera al azar entre el mínimo y el máximo
que elijas, en segundos, minutos u horas. La espera cuenta desde que acaba el anterior y la página no dice cuándo
toca. Funciona con la pestaña en segundo plano.

- **Sacar una bola ya:** no esperas.
- **Pulsar una bola o un nombre de la lista:** suena ese.
- **Escape:** calla lo que esté sonando.
- **Arrastrar el bombo:** lo haces girar.
- **Qué entra en el bombo:** enciende y apaga tipos. Los apagados no salen por sorpresa, pero puedes pulsarlos.

## Añadir sonidos

Con **Subir una carpeta**, o arrastrándola a la página. Cada carpeta es un tipo; si tiene subcarpetas, cada una es el
suyo. Se guardan en `sonidos/<tipo>/`, el nombre del fichero es el texto que se ve y nunca se pisa uno que ya exista: si se llama igual pero es otro, se guarda con un número detrás.
También puedes copiarlos ahí a mano: aparecen al volver a la pestaña. Para quitar uno, borra su fichero.

- Audio: `.mp3`, `.ogg`, `.opus`, `.wav`, `.m4a`, `.flac`, `.webm`, hasta 15 MB
- `.txt` (solo a mano): una frase que lee la voz en español del navegador. En Chrome es «Google español», que necesita
  Internet

El volumen se iguala al reproducir. Para recortar un trozo de un audio más largo (del segundo 12, 3 segundos):

    ffmpeg -ss 12 -t 3 -i original.mp3 "sonidos/Rajoy/viva el vino.mp3"

## Los sonidos no vienen en el repo

El bombo empieza vacío: `sonidos/` está en el `.gitignore` porque las grabaciones tienen sus propios derechos. Pon las
tuyas; en [myinstants.com](https://www.myinstants.com) hay de casi todo.

## Licencias de terceros

`public/vendor/three.js` es three.js 0.187 (MIT) empaquetado con esbuild. Las letras son Sansita Swashed y Asap (SIL
Open Font License). Los textos están en `licencias/`.

## Si deja de sonar

El ahorro de memoria de Chrome puede descargar una pestaña que lleva mucho rato en segundo plano. Añade
`localhost` a «Mantener siempre activos estos sitios» en `chrome://settings/performance`.
