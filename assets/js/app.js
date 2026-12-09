/**
 * Arranque y navegación.
 *
 * Enrutado por hash, sin dependencias: la aplicación tiene seis pantallas y no
 * necesita más. El estado vivo (quiz en curso) se guarda aquí y se pasa a las
 * vistas; las vistas no se hablan entre ellas.
 */
import { h, crudo, render, alPulsar, confirmar } from './ui.js'
import { CONFIG, MODO_LOCAL, FASE_CALIBRACION, DEMOSTRACION, REVISORES, BANCO_VALIDADO, SOLO_EXAMEN } from './config.js'
import { db } from './db.js'
import { telemetria } from './telemetria.js'
import { seleccionar, simulacroCompleto, regimenDificultad } from './banco.js'
import { crearQuiz } from './quiz.js'
import { vistaAcceso } from './vistas/acceso.js'
import { vistaConsentimiento } from './vistas/consentimiento.js'
import { vistaCuestionario } from './vistas/cuestionario.js'
import { vistaInicio } from './vistas/inicio.js'
import { vistaQuiz, vistaResultado } from './vistas/quiz-vista.js'
import { vistaAdmin } from './vistas/admin.js'
import { vistaPerfil } from './vistas/perfil.js'
import { vistaRevision } from './vistas/revision.js'
import { vistaTema } from './vistas/tema.js'

const app = document.querySelector('#app')
const nav = document.querySelector('#nav')

const estado = {
  perfil: null,
  consentimiento: null,
  reofrecerDecision: false,
  quiz: null,
  limpiarQuiz: null,
}

function pintarNav() {
  // Versión de examen: Inicio y, para quien revisa el banco, su revisión. Ni
  // «Mi participación» —no hay estudio— ni «Salir»: sin cuenta no hay sesión que
  // cerrar, y en local «Salir» borraba el progreso entero del alumno.
  if (SOLO_EXAMEN) {
    const revisa = REVISORES.includes((estado.perfil?.email ?? '').toLowerCase())
    render(
      nav,
      h`
      <button class="sutil pequeno" data-ruta="#/">Temario</button>
      ${crudo(revisa ? '<button class="sutil pequeno" data-ruta="#/revision">Revisar el banco</button>' : '')}`,
    )
    return
  }
  if (!estado.perfil || !estado.consentimiento || estado.reofrecerDecision) {
    nav.innerHTML = ''
    return
  }
  // El panel solo se enseña a docente y custodio. No es la seguridad — de eso
  // se encarga RLS en el servidor — pero enseñarle a un alumno una puerta que
  // no puede abrir solo genera preguntas.
  const esAdmin = ['docente', 'custodio'].includes(estado.perfil.rol)
  const esRevisor = REVISORES.includes((estado.perfil.email ?? '').toLowerCase())
  // Mientras la revision sigue abierta, al revisor no se le enseñan cinco
  // puertas: tiene una tarea y quinientas tres preguntas por delante. Todo lo
  // demas vuelve a aparecer en cuanto el banco queda validado.
  if (esRevisor && !BANCO_VALIDADO) {
    render(
      nav,
      h`
      <button class="sutil pequeno" data-ruta="#/revision">Revisar el banco</button>
      <button class="sutil pequeno" data-ruta="#/">Ver como alumno</button>
      ${crudo(esAdmin ? '<button class="sutil pequeno" data-ruta="#/panel">Panel</button>' : '')}
      <button class="sutil pequeno" id="salir">Salir</button>`,
    )
    return
  }
  render(
    nav,
    h`
    <button class="sutil pequeno" data-ruta="#/">Inicio</button>
    <button class="sutil pequeno" data-ruta="#/perfil">Mi participación</button>
    ${crudo(esAdmin ? '<button class="sutil pequeno" data-ruta="#/panel">Panel</button>' : '')}
    ${crudo(esRevisor ? '<button class="sutil pequeno" data-ruta="#/revision">Revisar el banco</button>' : '')}
    <button class="sutil pequeno" id="salir">Salir</button>`,
  )
}

alPulsar(nav, '[data-ruta]', (b) => {
  // A mitad de una tanda, salir pasa por «Dejarlo aquí», que guarda lo hecho:
  // cambiar el hash a secas tiraba las respuestas sin avisar.
  const abandonar = app.querySelector('#abandonar')
  if (abandonar) {
    abandonar.click()
    return
  }
  location.hash = b.dataset.ruta
})
alPulsar(nav, '#salir', async () => {
  await telemetria.terminar()
  await (await db()).salir()
  location.hash = '#/'
  location.reload()
})

/** Guarda un intento, si el alumno consintió la telemetría. */
const registrar = (intento) => telemetria.registrarIntento({ ...intento, quiz_id: estado.quiz?.id ?? null })

/** Mensaje de error en pantalla, con reintento. Sustituye a alert(), que algunos navegadores integrados suprimen. */
function pintarError(texto, reintentar = () => enrutar()) {
  render(
    app,
    h`<div class="tarjeta" role="alert"><h1>Algo no ha ido bien</h1>
       <p>${texto}</p>
       <div class="fila"><button class="primario" id="reintentar">Reintentar</button>
       <button class="sutil" id="al-inicio">Volver al temario</button></div></div>`,
  )
  alPulsar(app, '#reintentar', reintentar)
  alPulsar(app, '#al-inicio', () => {
    if (location.hash === '#/' || !location.hash) enrutar()
    else location.hash = '#/'
  })
}

const SIN_CONEXION = 'No se han podido cargar las preguntas. Comprueba la conexión y vuelve a intentarlo.'

/** Pinta «Preparando…» y ejecuta la carga; si falla, el error en pantalla. */
async function conCarga(texto, fn) {
  render(app, h`<div class="vacio" role="status">${texto}</div>`)
  try {
    await fn()
  } catch (e) {
    console.error(e)
    pintarError(SIN_CONEXION, () => conCarga(texto, fn))
  }
}

async function lanzarQuiz(preguntas, modo, temas, regimen = null, vistas = new Set()) {
  if (!preguntas.length) {
    pintarError('No hay preguntas disponibles con esos criterios. Prueba con otros temas o con otro formato.')
    return
  }
  let fila = null
  if (SOLO_EXAMEN || estado.consentimiento?.telemetria) {
    try {
      fila = await (await db()).crearQuiz({
        modo,
        formato: [...new Set(preguntas.map((p) => p.formato))].length > 1 ? 'mixto' : preguntas[0].formato,
        temas,
        n_preguntas: preguntas.length,
        sesion_id: telemetria.sesionId,
        // El regimen de dificultad varia entre alumnos: es una co-intervencion
        // y el protocolo exige saber cual recibio cada uno.
        modo_dificultad: regimen,
      })
    } catch (e) {
      console.warn('No se pudo abrir el quiz en la base de datos:', e.message)
    }
  }
  estado.quiz = fila
  estado.limpiarQuiz?.()
  estado.limpiarQuiz = vistaQuiz(app, crearQuiz({ preguntas, modo, temas, quizId: fila?.id ?? null, vistas }), {
    registrar,
    alTerminar: async (q, res) => {
      if (fila) {
        try {
          await (await db()).cerrarQuiz(fila.id, {
            puntuacion: res.marcador.total,
            puntuacion_max: res.marcador.maximo,
          })
        } catch { /* el resultado ya se le enseña igual */ }
      }
      vistaResultado(app, q, res, {
        // Una tanda lanzada desde un tema vuelve a ese tema; si el hash ya es
        // ese, se repinta a mano (cambiarlo y además enrutar pintaba dos veces).
        alVolver: () => {
          const destino = temas.length === 1 ? `#/tema/${temas[0]}` : '#/'
          if (location.hash === destino) enrutar()
          else location.hash = destino
        },
        // Al repasar, las falladas ya están vistas: no vuelven a contar como
        // primera exposición. El repaso es siempre en modo estudio, con la
        // explicación: repasar un simulacro no es hacer otro examen.
        alRepasar: (falladas) =>
          lanzarQuiz(falladas, 'estudio', temas, regimen, new Set([...vistas, ...falladas.map((p) => p.id)])),
      })
    },
  })
}

async function pantallaInicio() {
  await vistaInicio(app, {
    onEmpezar: ({ temas, formato, n, modo, adaptar }) => conCarga('Preparando las preguntas…', async () => {
      const intentos = await (await db()).misIntentos().catch(() => [])
      const vistas = new Set(intentos.filter((i) => !i.en_blanco).map((i) => i.pregunta_id))
      // En modo examen no se adapta (el examen real no adapta), y en fase de
      // calibración tampoco: adaptar sesgaría la dificultad que se quiere medir.
      const r = adaptar && modo !== 'examen' && !FASE_CALIBRACION ? regimenDificultad(intentos) : null
      const preguntas = await seleccionar({ temas, formato, n, vistas, regimen: r?.regimen ?? null })
      await lanzarQuiz(preguntas, modo, temas, r?.regimen ?? null, vistas)
    }),
    onSimulacro: async (temas) => {
      const empezar = await confirmar(
        'El simulacro son 90 preguntas en dos horas: 70 de test (−0,33 por fallo, máximo 14 en blanco), ' +
          '15 cortas y 5 largas. Se aprueba con 50 de 100. ¿Empezamos?',
        { si: 'Empezar el simulacro' },
      )
      if (!empezar) return
      await conCarga('Preparando el simulacro…', async () => {
        const previos = await (await db()).misIntentos().catch(() => [])
        await lanzarQuiz(
          await simulacroCompleto(temas),
          'examen',
          temas,
          null,
          new Set(previos.filter((i) => !i.en_blanco).map((i) => i.pregunta_id)),
        )
      })
    },
  })
}

async function enrutar() {
  const ruta = location.hash || '#/'

  if (!estado.perfil && !SOLO_EXAMEN) {
    vistaAcceso(app, async () => {
      await arrancar()
    })
    return
  }
  // Puerta única: pronunciarse. En la versión de examen no existe: no hay nada
  // sobre lo que pronunciarse. Se vuelve a preguntar una sola vez a quien lo
  // aplazó y ya han pasado siete dias; a la segunda, se respeta el silencio.
  if (!SOLO_EXAMEN && (!estado.consentimiento || estado.reofrecerDecision)) {
    await vistaConsentimiento(app, async () => {
      await arrancar()
    })
    return
  }

  // No hay segunda puerta. El componente A necesita respuestas a las preguntas,
  // no covariables del alumno: un cuestionario obligatorio antes de la primera
  // pregunta solo compraria deserción, y además diferencial — se caen antes los
  // que peor van, que son justo la cola que interesa observar.
  // Los cuestionarios se ofrecen desde «Mi participación», sin bloquear nada.

  // En la versión de examen no hay participación que gestionar ni panel que
  // mirar: quien llegue a esas rutas por un enlace viejo vuelve al temario.
  if (SOLO_EXAMEN && (ruta.startsWith('#/perfil') || ruta.startsWith('#/panel'))) {
    location.hash = '#/'
    return
  }

  if (ruta.startsWith('#/perfil')) {
    await vistaPerfil(app, {
      alCambiar: async (opciones) => {
        if (opciones?.abrirCuestionario) {
          vistaCuestionario(app, opciones.abrirCuestionario, {
            indice: 1,
            total: 1,
            alTerminar: async () => {
              location.hash = '#/perfil'
              await enrutar()
            },
          })
          return
        }
        await arrancar()
      },
    })
    return
  }

  // Con la revision abierta, el revisor entra directo a revisar: es lo unico
  // que tiene que hacer, y una pantalla intermedia solo estorba. Solo se
  // redirige la ruta por defecto: el panel y el perfil siguen alcanzables por
  // su direccion para quien los necesite.
  if (
    !location.hash &&
    !BANCO_VALIDADO &&
    REVISORES.includes((estado.perfil.email ?? '').toLowerCase())
  ) {
    await vistaRevision(app)
    return
  }

  // Puerta del banco. El alumno ya ha entrado y ya ha decidido sobre el
  // consentimiento —esas dos cosas no dependen de la revision—, pero no ve una
  // sola pregunta hasta que la revision docente esta cerrada.
  if (!BANCO_VALIDADO && !REVISORES.includes((estado.perfil.email ?? '').toLowerCase())) {
    render(
      app,
      h`<div class="tarjeta" style="max-width:38rem;margin:2rem auto">
        <h1>Todavía no</h1>
        <p>El banco está en revisión por el profesorado. Cada pregunta se está
        leyendo una por una antes de que la veas, y hasta que esa vuelta termine
        no se abre la práctica.</p>
        <p style="color:var(--tinta-suave)">Tu acceso ya está hecho y tu decisión
        sobre el estudio, guardada. No hay que volver a rellenar nada: cuando se
        abra, entras y empiezas.</p>
      </div>`,
    )
    return
  }

  if (ruta.startsWith('#/tema/')) {
    const n = Number.parseInt(ruta.slice('#/tema/'.length), 10)
    if (Number.isFinite(n)) {
      await vistaTema(app, n, {
        onVolver: () => {
          location.hash = '#/'
        },
        onPracticar: (opciones) => conCarga('Preparando las preguntas…', async () => {
          // Dos entradas: una lista de preguntas ya resuelta (repasar falladas
          // o marcadas) o los criterios para que las elija el banco.
          const previos = await (await db()).misIntentos().catch(() => [])
          const vistas = new Set(previos.filter((i) => !i.en_blanco).map((i) => i.pregunta_id))
          if (opciones.preguntas) {
            await lanzarQuiz(opciones.preguntas, opciones.modo, opciones.temas, null, vistas)
            return
          }
          const preguntas = await seleccionar({
            temas: opciones.temas,
            formato: opciones.formato,
            n: opciones.n,
            vistas,
            regimen: null,
          })
          await lanzarQuiz(preguntas, opciones.modo, opciones.temas, null, vistas)
        }),
      })
      return
    }
  }

  if (ruta.startsWith('#/revision')) {
    // La revision del banco es una lista nominal, no un rol: es quien ha
    // aceptado revisarlo, y hoy son dos personas.
    if (!REVISORES.includes((estado.perfil.email ?? '').toLowerCase())) {
      render(app, h`<div class="tarjeta"><h1>Sin acceso</h1>
        <p>La revisión del banco está abierta solo a quienes la han asumido.</p>
        <button class="primario" data-ruta="#/">Volver</button></div>`)
      alPulsar(app, '[data-ruta]', () => { location.hash = '#/' })
      return
    }
    await vistaRevision(app)
    return
  }

  if (ruta.startsWith('#/panel')) {
    if (!['docente', 'custodio'].includes(estado.perfil.rol)) {
      render(app, h`<div class="tarjeta"><h1>Sin acceso</h1>
        <p>El panel es del profesorado. Si crees que deberías tener acceso, avisa.</p>
        <button class="primario" data-ruta="#/">Volver</button></div>`)
      alPulsar(app, '[data-ruta]', () => { location.hash = '#/' })
      return
    }
    await vistaAdmin(app)
    return
  }
  await pantallaInicio()
}

async function arrancar() {
  try {
    const capa = await db()
    estado.perfil = SOLO_EXAMEN ? await capa.perfilLocal() : await capa.usuarioActual()
    estado.consentimiento = estado.perfil ? await capa.consentimientoActual() : null
    const c = estado.consentimiento
    const DIAS = 7 * 86400000
    estado.reofrecerDecision =
      !!c && c.decision === 'aplazada' && !c.reofrecida_en &&
      Date.now() - new Date(c.aceptado_en).getTime() > DIAS
  } catch (e) {
    console.error('Error al arrancar:', e)
    render(
      app,
      h`<div class="tarjeta"><h1>No se pudo cargar la plataforma</h1>
         <p>${e.message}</p>
         <p class="ayuda">Comprueba la conexión y recarga la página.</p></div>`,
    )
    return
  }

  pintarNav()
  pintarBandaDemo()
  // En la versión de examen las respuestas se guardan siempre, pero solo en el
  // dispositivo: son el progreso del alumno, no datos de un estudio.
  if (SOLO_EXAMEN || estado.consentimiento?.telemetria) await telemetria.iniciar(true)
  if (SOLO_EXAMEN) pedirAlmacenPersistente()
  try {
    await enrutar()
  } catch (e) {
    console.error(e)
    pintarError(SIN_CONEXION)
  }
}

/**
 * Pide al navegador que no borre el progreso por su cuenta. Sin esto, Safari y
 * Chrome pueden vaciar el almacenamiento de un sitio poco visitado cuando
 * necesitan espacio, y el alumno perdería lo hecho sin saber por qué. No todos
 * los navegadores lo conceden; si no, no pasa nada más.
 */
function pedirAlmacenPersistente() {
  try {
    navigator.storage?.persist?.().catch(() => {})
  } catch {
    /* navegador sin la API: se sigue igual */
  }
}

/** Cartel permanente mientras esto sea una prueba y no la plataforma real. */
function pintarBandaDemo() {
  if (!DEMOSTRACION || document.querySelector('#banda-demo')) return
  const banda = document.createElement('div')
  banda.id = 'banda-demo'
  banda.style.cssText =
    'background:var(--nota-fondo);border-bottom:1px solid var(--filete-fuerte);' +
    'padding:.5rem 1.5rem;font-size:.82rem;color:var(--tinta-media);text-align:center'
  banda.innerHTML =
    '<strong>Versión de prueba.</strong> Los datos se guardan solo en este navegador y ' +
    'no salen de él.'
  document.body.insertBefore(banda, document.body.firstChild)
}

// Al cambiar de pantalla, el foco y la lectura empiezan arriba (WCAG 2.4.3).
addEventListener('hashchange', async () => {
  try {
    await enrutar()
  } catch (e) {
    console.error(e)
    pintarError(SIN_CONEXION)
    return
  }
  scrollTo(0, 0)
  app.focus({ preventScroll: true })
})

// Si el navegador no deja guardar (memoria llena, navegación privada), el
// alumno tiene que saberlo antes de pasarse una tarde contestando.
addEventListener(
  'quaero:sin-guardar',
  () => {
    const cartel = document.createElement('div')
    cartel.className = 'aviso-fijo'
    cartel.setAttribute('role', 'alert')
    cartel.textContent =
      'No se ha podido guardar tu progreso en este dispositivo (memoria llena o navegación privada). ' +
      'Lo que respondas ahora no se conservará.'
    document.body.prepend(cartel)
  },
  { once: true },
)
arrancar()

if (MODO_LOCAL && !SOLO_EXAMEN) {
  console.info(
    `%cQUAERO 3.º en modo local%c\nLos datos se guardan solo en este navegador. ` +
      `Rellena SUPABASE_URL y SUPABASE_ANON_KEY en assets/js/config.js para persistir de verdad.\n` +
      `Examen: ${CONFIG.fechaExamen}`,
    'font-weight:bold',
    'font-weight:normal',
  )
}
