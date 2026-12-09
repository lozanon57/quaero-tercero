/**
 * Vista del quiz. Renderiza el estado que le da quiz.js y le devuelve acciones;
 * no guarda estado propio salvo el nodo y el cronómetro.
 */
import { h, crudo, render, alPulsar, esc, reloj, pct, nuevaVista, confirmar, explicacionHTML, anunciar } from '../ui.js'
import { CONFIG, CLASES_PUBLICADAS, SOLO_EXAMEN, CORREO_ERRATAS } from '../config.js'
import * as Q from '../quiz.js'
import { db } from '../db.js'
import { contarPalabras } from '../correccion.js'
import { filaHecha } from './tema.js'

/** Enlace al material del profesor. En PDF se salta a la página exacta. */
function enlaceClase(fuente) {
  if (!fuente?.archivo) return ''
  // Sin el material publicado no se enseña nada: un nombre de fichero y un
  // número de diapositiva que el alumno no puede abrir no es una fuente, es
  // ruido. La procedencia sigue en el banco para el blueprint del examen.
  if (!CLASES_PUBLICADAS) return ''
  const archivo = encodeURIComponent(fuente.archivo)
  // Number(): la pagina va dentro del href, y un valor no numerico lo rompe.
  const pagina = Number.parseInt(fuente.pagina, 10)
  const ancla = /\.pdf$/i.test(fuente.archivo) && Number.isFinite(pagina) ? `#page=${pagina}` : ''
  const etiqueta = fuente.pagina ? `Ver en la clase · p. ${fuente.pagina}` : 'Ver en la clase'
  return `<a class="pildora acento" href="clases/${archivo}${ancla}" target="_blank" rel="noopener">${esc(etiqueta)}</a>`
}

function bloqueExplicacion(p) {
  const partes = [`<h3>Explicación</h3>${explicacionHTML(p)}`]

  const fuentes = []
  const clase = p.fuente_clase?.archivo ? enlaceClase(p.fuente_clase) : ''
  if (clase) fuentes.push(clase)
  else if (CLASES_PUBLICADAS && p.fuente_clase?.nota)
    fuentes.push(`<span class="pildora aviso">${esc(p.fuente_clase.nota)}</span>`)
  if (p.guideline_ref) fuentes.push(`<span class="pildora">${esc(p.guideline_ref)}</span>`)
  if (p.trial_ref) fuentes.push(`<span class="pildora">${esc(p.trial_ref)}</span>`)
  // Sin servidor, el aviso solo puede salir por correo; y si no hay correo
  // configurado no se ofrece, porque guardarlo en el móvil del alumno no se lo
  // haría llegar a nadie.
  if (!SOLO_EXAMEN) {
    fuentes.push(`<button class="sutil pequeno" data-errata="${esc(p.id)}">Avisar de un error</button>`)
  } else if (CORREO_ERRATAS) {
    const asunto = encodeURIComponent(`Error en la pregunta ${p.id}`)
    const cuerpo = encodeURIComponent(`Pregunta ${p.id}.\n\nQué falla:\n`)
    fuentes.push(
      `<a class="sutil pequeno boton" href="mailto:${esc(CORREO_ERRATAS)}?subject=${asunto}&body=${cuerpo}">Avisar de un error</a>`,
    )
  }
  partes.push(`<div class="fuentes">${fuentes.join('')}</div>`)

  return `<div class="explicacion">${partes.join('')}</div>`
}

function pintarTest(p, q) {
  const elegida = q.respuestas[p.id]?.valor
  const revelada = q.revelada || q.terminado
  const opciones = p.options
    .map((o) => {
      const clases = ['opcion']
      let sr = ''
      if (revelada && o.id === p.correct_answer) {
        clases.push('correcta')
        sr = ' (respuesta correcta)'
      } else if (revelada && o.id === elegida) {
        clases.push('incorrecta')
        sr = ' (tu respuesta, incorrecta)'
      } else if (o.id === elegida) {
        clases.push('elegida')
        sr = ' (elegida)'
      }
      return `<button type="button" class="${clases.join(' ')}" data-opcion="${esc(o.id)}" ${revelada ? 'disabled' : ''}
        aria-pressed="${o.id === elegida}">
        <span class="letra">${o.id}</span><span>${esc(o.text)}</span>${sr ? `<span class="sr">${sr}</span>` : ''}</button>`
    })
    .join('')
  return `<div class="opciones" role="group" aria-label="Opciones">${opciones}</div>`
}

function retroCorta(p, c, limite) {
  const estado = c.enBlanco
    ? '<span class="pildora">Sin responder</span>'
    : c.correcto
      ? '<span class="pildora bien">Correcta</span>'
      : c.parcial
        ? '<span class="pildora aviso">Incompleta: 0 puntos, en el examen cuenta como no acertada</span>'
        : '<span class="pildora mal">Incorrecta</span>'
  const faltan = !c.enBlanco && c.faltan?.length
    ? `<p class="ayuda">Faltaba mencionar: <strong>${c.faltan.map(esc).join(', ')}</strong></p>`
    : ''
  const contradice = c.contradice
    ? '<p class="ayuda">Tu respuesta dice lo contrario que la clase en algún punto (aumenta/disminuye, mayor/menor…).</p>'
    : ''
  return `<div style="margin-top:.8rem">${estado}
    <p style="margin-top:.6rem"><strong>Respuesta:</strong> ${esc(p.respuesta_canonica ?? '')}</p>
    ${faltan}${contradice}
    ${c.excedeLimite ? `<p class="ayuda" style="color:var(--aviso)">Te has pasado de ${limite} palabras: solo se han corregido las ${limite} primeras.</p>` : ''}
  </div>`
}

function pintarCorta(p, q) {
  const valor = q.respuestas[p.id]?.valor ?? ''
  const revelada = q.revelada || q.terminado
  const c = q.correcciones[p.id]
  const limite = p.max_palabras ?? CONFIG.examen.corta.maxPalabras
  return `<div class="campo">
    <label for="resp-corta">Tu respuesta <span style="font-weight:400;color:var(--tinta-suave)">(máximo ${limite} palabras)</span></label>
    <input type="text" id="resp-corta" value="${esc(valor)}" ${revelada ? 'disabled' : ''}
           autocomplete="off" placeholder="Responde en pocas palabras" aria-describedby="cuenta-palabras">
    <div class="ayuda" id="cuenta-palabras" aria-live="polite">0 / ${limite} palabras</div>
  </div>${revelada && c ? retroCorta(p, c, limite) : ''}`
}

/** Rúbrica, modelo y casilla de autoevaluación de una larga. */
function rubricaLarga(p, c, idCampo) {
  const filas = (c.elementos ?? [])
    .map(
      (e) =>
        `<tr><td>${e.cubierto ? '<span class="pildora bien">sí</span>' : e.parcial ? '<span class="pildora aviso">a medias</span>' : '<span class="pildora mal">no</span>'}</td>
         <td>${esc(e.elemento)}</td><td class="num">${dec(e.puntos, 2)}</td></tr>`,
    )
    .join('')
  const max = CONFIG.examen.larga.porPregunta
  return `
    <div class="aviso-caja">
      <strong>Esto no es una nota.</strong> La corrección automática de respuestas largas no es
      fiable: aquí solo se señala qué elementos de la rúbrica ha detectado el sistema (un elemento
      sale «a medias» si falta alguno de sus términos clave). Compara con la respuesta modelo y ponte
      tú la puntuación.
    </div>
    <div class="tabla-scroll"><table>
      <thead><tr><th>Detectado</th><th>Elemento de la rúbrica</th><th class="num">Puntos</th></tr></thead>
      <tbody>${filas}</tbody></table></div>
    <details style="margin-top:1rem"><summary style="cursor:pointer;font-weight:600">Ver la respuesta modelo</summary>
      <p style="margin-top:.7rem;white-space:pre-wrap">${esc(p.respuesta_modelo ?? '')}</p></details>
    <div class="campo" style="margin-top:1rem">
      <label for="${idCampo}">Tu puntuación (0 a ${max})</label>
      <input type="number" id="${idCampo}" data-larga="${esc(p.id)}" min="0" max="${max}" step="0.5"
             value="${c.autoevaluada ? c.puntuacion : ''}" style="max-width:8rem">
    </div>`
}

function pintarLarga(p, q) {
  const valor = q.respuestas[p.id]?.valor ?? ''
  const revelada = q.revelada || q.terminado
  const c = q.correcciones[p.id]
  const limite = p.max_palabras ?? CONFIG.examen.larga.maxPalabras
  return `<div class="campo">
    <label for="resp-larga">Tu respuesta <span style="font-weight:400;color:var(--tinta-suave)">(máximo ${limite} palabras)</span></label>
    <textarea id="resp-larga" rows="10" ${revelada ? 'disabled' : ''} aria-describedby="cuenta-palabras"
              placeholder="Desarrolla la respuesta">${esc(valor)}</textarea>
    <div class="ayuda" id="cuenta-palabras" aria-live="polite">0 / ${limite} palabras</div>
  </div>${revelada && c ? rubricaLarga(p, c, 'autoeval') : ''}`
}

/**
 * Minutos de una tanda en modo examen, a escala del examen real: 0,75 por test,
 * 1,5 por corta y 9 por larga, que en el simulacro (70/15/5) suman los 120.
 * Una tanda de 10 test ya no tiene dos horas.
 */
const PESO_MIN = Object.freeze({ test: 0.75, corta: 1.5, larga: 9 })
const minutosExamen = (preguntas) =>
  Math.max(5, Math.round(preguntas.reduce((a, p) => a + (PESO_MIN[p.formato] ?? 1), 0)))

/** Blancos de test admitidos en esta tanda, a escala de los 14 de 70 del examen. */
function maxBlancosDe(q) {
  const nTest = q.preguntas.filter((x) => x.formato === 'test').length
  return Math.round((CONFIG.examen.test.maxBlanco * nTest) / CONFIG.examen.test.n)
}
const blancosTest = (q) =>
  q.preguntas.filter((x) => x.formato === 'test' && q.respuestas[x.id]?.enBlanco).length

export function vistaQuiz(destino, quizInicial, { alTerminar, registrar }) {
  nuevaVista(destino)
  let q = quizInicial
  let inicioExplicacion = null
  let ultimoIndice = -1
  const esExamen = q.modo === Q.MODOS.EXAMEN
  const finExamen = esExamen ? Date.now() + minutosExamen(q.preguntas) * 60000 : null
  const maxBlancos = maxBlancosDe(q)
  let marcadas = new Set()
  db()
    .then((c) => c.misMarcadas?.())
    .then((m) => {
      marcadas = new Set((m ?? []).map((x) => x.pregunta_id))
      pintar()
    })
    .catch(() => {})

  // Salir de la página con respuestas sin guardar pide confirmación.
  const avisarSalida = (e) => {
    if (!entregado && Q.respondidas(q) > registradas.size) {
      e.preventDefault()
      e.returnValue = ''
    }
  }
  addEventListener('beforeunload', avisarSalida)

  const nodo = render(destino, '<div></div>')
  let cronometro = null

  function pintar() {
    const p = Q.preguntaActual(q)
    if (!p || entregado) return
    const revelada = q.revelada || q.terminado
    const n = Q.total(q)
    const tieneRespuesta = String(q.respuestas[p.id]?.valor ?? '').trim() !== ''
    const blancos = blancosTest(q)

    const navegador = esExamen
      ? `<nav class="navegador" aria-label="Ir a una pregunta">${Q.mapaProgreso(q)
          .map(
            (m) =>
              `<button type="button" data-ir="${m.i}" class="${m.respondida ? (m.enBlanco ? 'en-blanco' : 'respondida') : ''}${m.actual ? ' actual' : ''}"
                aria-label="Pregunta ${m.i + 1}${m.enBlanco ? ', en blanco' : m.respondida ? ', respondida' : ''}${marcadas.has(m.id) ? ', marcada' : ''}"
                ${m.actual ? 'aria-current="step"' : ''}>${m.i + 1}${marcadas.has(m.id) ? '<span aria-hidden="true">☆</span>' : ''}</button>`,
          )
          .join('')}</nav>`
      : ''

    const textoComprobar = p.formato === 'larga' ? 'Comprobar con la rúbrica' : 'Comprobar'
    const acciones = revelada
      ? `<button class="primario" id="siguiente">${Q.haySiguiente(q) ? 'Siguiente' : 'Ver resultado'}</button>`
      : esExamen
        ? `<button id="atras" ${q.indice === 0 ? 'disabled' : ''}>Anterior</button>
           <button id="blanco">Dejar en blanco</button>
           <button class="primario" id="siguiente">${Q.haySiguiente(q) ? 'Siguiente' : 'Terminar'}</button>`
        : `<button class="primario" id="comprobar" ${tieneRespuesta ? '' : 'disabled'}>${textoComprobar}</button>
           <button class="sutil" id="no-lo-se">No lo sé, ver la respuesta</button>`

    const nivel = { basica: 'básica', intermedia: 'intermedia', extrema: 'extrema' }[p.difficulty] ?? ''
    const formato = p.formato === 'test' ? 'Elección múltiple' : p.formato === 'corta' ? 'Respuesta corta' : 'Desarrollo'
    const marcada = marcadas.has(p.id)
    const pildoraBlancos =
      esExamen && maxBlancos > 0
        ? `<span class="pildora ${blancos > maxBlancos ? 'aviso' : ''}" title="El examen admite ${CONFIG.examen.test.maxBlanco} en blanco de ${CONFIG.examen.test.n}">En blanco ${blancos}/${maxBlancos}</span>`
        : ''

    render(
      nodo,
      h`<section class="tarjeta ${ultimoIndice === -1 ? '' : 'quieta'}">
        <h1 class="sr">Pregunta ${q.indice + 1} de ${n}</h1>
        <div class="quiz-cabecera">
          <span class="pildora">Pregunta ${q.indice + 1} de ${n}</span>
          ${crudo(pildoraBlancos)}
          ${crudo(
            // El cronómetro solo en modo examen. En estudio se sigue midiendo,
            // pero no se enseña: un reloj que se enrojece mientras el alumno
            // piensa, en el modo donde el tiempo no puntúa, solo mete prisa.
            esExamen
              ? `<span class="cronometro empuja" id="cronometro">${reloj(finExamen - Date.now())}</span>`
              : '<span class="empuja"></span>',
          )}
          <button class="sutil pequeno" id="marcar" aria-pressed="${marcada}"
            title="Apuntarla para repasar desde la ficha del tema">${marcada ? '★ Marcada' : '☆ Marcar'}</button>
          <button class="sutil pequeno" id="abandonar">Dejarlo aquí</button>
        </div>

        <div class="barra"><span style="width:${((q.indice + 1) / n) * 100}%"></span></div>

        <div class="lamina" style="margin-top:1.6rem">
          <div class="margen">
            <span class="numero">${q.indice + 1}</span>
            Tema ${p.tema}<br>${formato}${crudo(nivel ? `<br>${esc(nivel)}` : '')}
          </div>
          <div class="cuerpo">
        <p class="enunciado" tabindex="-1">${p.stem}</p>

        ${crudo(
          p.formato === 'test' ? pintarTest(p, q) : p.formato === 'corta' ? pintarCorta(p, q) : pintarLarga(p, q),
        )}

        ${crudo(revelada && q.modo === Q.MODOS.ESTUDIO ? bloqueExplicacion(p) : '')}

        <div class="fila" style="margin-top:1.5rem">${crudo(acciones)}</div>
        ${crudo(navegador)}
          </div>
        </div>
      </section>`,
    )

    if (revelada && q.modo === Q.MODOS.ESTUDIO) inicioExplicacion = Date.now()
    conectar()
    actualizarCuentaPalabras()
    enfocar(p, revelada)
  }

  /** Pregunta nueva: arriba y foco en el enunciado. Misma pregunta: foco donde estaba la acción. */
  function enfocar(p, revelada) {
    if (q.indice !== ultimoIndice) {
      ultimoIndice = q.indice
      const tarjeta = nodo.querySelector('.tarjeta')
      if (tarjeta && tarjeta.getBoundingClientRect().top < 0) tarjeta.scrollIntoView({ block: 'start' })
      nodo.querySelector('.enunciado')?.focus({ preventScroll: true })
      return
    }
    if (revelada) {
      nodo.querySelector('#siguiente')?.focus({ preventScroll: true })
      if (p.formato === 'test' && q.modo === Q.MODOS.ESTUDIO) {
        const elegida = q.respuestas[p.id]?.valor
        anunciar(
          elegida === p.correct_answer
            ? 'Correcto.'
            : elegida
              ? `Incorrecto. La respuesta correcta es la ${p.correct_answer}.`
              : `Sin responder. La respuesta correcta es la ${p.correct_answer}.`,
        )
      }
      return
    }
    const elegida = q.respuestas[p.id]?.valor
    if (elegida && p.formato === 'test') nodo.querySelector(`[data-opcion="${elegida}"]`)?.focus({ preventScroll: true })
  }

  function limiteDe(p) {
    return p.max_palabras ?? (p.formato === 'corta' ? CONFIG.examen.corta.maxPalabras : CONFIG.examen.larga.maxPalabras)
  }

  function actualizarCuentaPalabras() {
    const campo = nodo.querySelector('#resp-corta, #resp-larga')
    const cuenta = nodo.querySelector('#cuenta-palabras')
    if (!campo || !cuenta) return
    // El mismo contador que el corrector: la pantalla y la nota no pueden discrepar.
    const n = contarPalabras(campo.value)
    const limite = limiteDe(Q.preguntaActual(q))
    cuenta.textContent = `${n} / ${limite} palabras${n > limite ? ` · te pasas en ${n - limite}` : ''}`
    cuenta.style.color = n > limite ? 'var(--aviso)' : ''
    const comprobar = nodo.querySelector('#comprobar')
    if (comprobar) comprobar.disabled = !campo.value.trim()
  }

  /** Guarda el texto escrito. Vacío es un blanco, no una respuesta. */
  function guardarTexto() {
    const campo = nodo.querySelector('#resp-corta, #resp-larga')
    if (!campo || campo.disabled) return
    const p = Q.preguntaActual(q)
    if (!campo.value.trim()) {
      if (p.id in q.respuestas) q = Q.dejarEnBlanco(q)
      return
    }
    q = Q.responder(q, campo.value)
  }

  function anotarLectura() {
    if (inicioExplicacion) {
      const p = Q.preguntaActual(q)
      if (p) q = Q.anotarLecturaExplicacion(q, p.id, Date.now() - inicioExplicacion)
      inicioExplicacion = null
    }
  }

  function conectar() {
    const campo = nodo.querySelector('#resp-corta, #resp-larga')
    campo?.addEventListener('input', actualizarCuentaPalabras)
    // Enter en una corta: comprobar (estudio) o pasar a la siguiente (examen).
    nodo.querySelector('#resp-corta')?.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return
      e.preventDefault()
      nodo.querySelector(esExamen ? '#siguiente' : '#comprobar:not(:disabled)')?.click()
    })
    nodo.querySelector('#autoeval')?.addEventListener('change', (e) => {
      const p = Q.preguntaActual(q)
      q = Q.autoevaluarLarga(q, p.id, e.target.value)
    })
  }

  // En modo estudio cada pregunta se guarda al dejarla atrás: si el móvil
  // mata la pestaña a la novena, las ocho anteriores no se pierden.
  const registradas = new Set()
  async function registrarPendientes(soloId = null) {
    const filas = Q.intentosDe(q).filter(
      (i) => !registradas.has(i.pregunta_id) && (!soloId || i.pregunta_id === soloId),
    )
    for (const i of filas) {
      registradas.add(i.pregunta_id)
      await registrar(i)
    }
  }

  async function avanzar() {
    anotarLectura()
    guardarTexto()
    if (!esExamen && q.revelada) await registrarPendientes(Q.preguntaActual(q).id)
    if (Q.haySiguiente(q)) {
      q = Q.siguiente(q)
      pintar()
      return
    }
    if (esExamen) {
      const sinResponder = Q.total(q) - Q.respondidas(q)
      if (sinResponder > 0) {
        const ok = await confirmar(
          `Te ${sinResponder === 1 ? 'queda 1 pregunta' : `quedan ${sinResponder} preguntas`} sin responder, que contarán en blanco. ¿Entregar el examen?`,
          { si: 'Entregar', no: 'Revisar' },
        )
        if (!ok) return
      }
    }
    await finalizar({ entrega: esExamen })
  }

  // Se puede llegar dos veces: la cuenta atrás vence con la confirmación de
  // «Dejarlo aquí» abierta y luego el alumno pulsa «Salir». Una sola entrega.
  let entregado = false
  async function finalizar({ porTiempo = false, entrega = false } = {}) {
    if (entregado) return
    entregado = true
    clearInterval(cronometro)
    removeEventListener('beforeunload', avisarSalida)
    document.querySelector('.velo')?.remove()
    anotarLectura()
    guardarTexto()
    q = Q.terminar(q, { entregaCompleta: entrega || porTiempo })
    const res = Q.resultado(q)
    await registrarPendientes()
    if (porTiempo) anunciar('Se acabó el tiempo. El examen se ha entregado.')
    alTerminar(q, { ...res, porTiempo })
  }

  alPulsar(nodo, '[data-opcion]', (b) => {
    // Elegir solo marca la opción; «Comprobar» corrige. Un toque equivocado en
    // el móvil ya no queda como fallo de primer intento.
    q = Q.responder(q, b.dataset.opcion)
    pintar()
  })
  alPulsar(nodo, '#comprobar', () => {
    guardarTexto()
    q = Q.comprobar(q)
    pintar()
  })
  alPulsar(nodo, '#no-lo-se', () => {
    // Se corrige como blanco: enseña la respuesta sin contar como fallo.
    const campo = nodo.querySelector('#resp-corta, #resp-larga')
    if (campo) campo.value = ''
    q = Q.comprobar(Q.dejarEnBlanco(q))
    pintar()
  })
  alPulsar(nodo, '#siguiente', avanzar)
  alPulsar(nodo, '#atras', () => {
    guardarTexto()
    q = Q.anterior(q)
    pintar()
  })
  alPulsar(nodo, '#blanco', async () => {
    const p = Q.preguntaActual(q)
    const yaEnBlanco = q.respuestas[p.id]?.enBlanco
    if (p.formato === 'test' && !yaEnBlanco && maxBlancos > 0 && blancosTest(q) >= maxBlancos) {
      const ok = await confirmar(
        `Ya llevas ${blancosTest(q)} en blanco. El examen admite como máximo ${CONFIG.examen.test.maxBlanco} de ${CONFIG.examen.test.n}` +
          (maxBlancos !== CONFIG.examen.test.maxBlanco ? ` (en esta tanda, ${maxBlancos})` : '') +
          '. ¿Dejar esta también en blanco?',
        { si: 'Dejarla en blanco', no: 'Responderla' },
      )
      if (!ok) return
    }
    const campo = nodo.querySelector('#resp-corta, #resp-larga')
    if (campo) campo.value = ''
    q = Q.dejarEnBlanco(q)
    avanzar()
  })
  alPulsar(nodo, '[data-ir]', (b) => {
    guardarTexto()
    q = Q.irA(q, Number(b.dataset.ir))
    pintar()
  })
  alPulsar(nodo, '#marcar', async () => {
    const p = Q.preguntaActual(q)
    guardarTexto()
    try {
      const queda = await (await db()).alternarMarcada(p.id, p.tema)
      marcadas = new Set(marcadas)
      queda ? marcadas.add(p.id) : marcadas.delete(p.id)
      anunciar(queda ? 'Pregunta marcada para repasar.' : 'Marca quitada.')
    } catch {
      anunciar('No se ha podido guardar la marca.')
    }
    pintar()
  })
  alPulsar(nodo, '#abandonar', async () => {
    const salir = await confirmar('¿Salir de la tanda? Se guardará lo que llevas respondido.', { si: 'Salir', no: 'Seguir' })
    if (salir) await finalizar()
  })
  alPulsar(nodo, '[data-errata]', async (b) => {
    const motivo = prompt(
      'Cuéntanos qué falla en esta pregunta (error clínico, ambigüedad, fuente incorrecta, errata…):',
    )
    if (!motivo?.trim()) return
    try {
      await (await db()).reportarErrata({ pregunta_id: b.dataset.errata, motivo: 'otro', texto: motivo.trim() })
      b.textContent = 'Aviso enviado, gracias'
      b.disabled = true
    } catch (e) {
      b.textContent = 'No se pudo enviar el aviso'
    }
  })

  // Cuenta atrás del modo examen. Nunca corta al alumno a mitad de pregunta
  // salvo cuando se acaba el tiempo, y entonces lo dice.
  cronometro = setInterval(() => {
    const c = nodo.querySelector('#cronometro')
    if (!c) return
    if (esExamen) {
      const resta = finExamen - Date.now()
      c.textContent = reloj(resta)
      c.classList.toggle('pasado', resta < 10 * 60000)
      if (resta <= 0) finalizar({ porTiempo: true })
    }
  }, 500)

  pintar()
  return () => {
    clearInterval(cronometro)
    removeEventListener('beforeunload', avisarSalida)
  }
}

/** Pantalla de resultado, con el marcador en la escala del examen real. */
/** Decimales con coma: es una nota en español, y «0.35» se lee como un error. */
const dec = (x, d) => Number(x).toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d })
const conSigno = (x, d) => (x > 0 ? '+' : x < 0 ? '−' : '') + dec(Math.abs(x), d)
const unoVarios = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`

export function vistaResultado(destino, qInicial, resInicial, { alVolver, alRepasar }) {
  nuevaVista(destino)
  let q = qInicial
  let res = resInicial
  const pintarResultado = () => {
    const m = res.marcador
    const aprueba = m.sobre100 !== null && m.sobre100 >= CONFIG.examen.aprobado
    const vistas = q.preguntas.filter((p) => p.id in q.correcciones)
    const largasExamen = q.modo === Q.MODOS.EXAMEN ? vistas.filter((p) => p.formato === 'larga') : []
    const falladas = vistas.filter((p) => q.correcciones[p.id]?.correcto === false)
    const porIntento = new Map(res.intentos.map((i) => [i.pregunta_id, i]))

    const nodo = render(
      destino,
      h`
      <section class="tarjeta">
        <h1>Resultado</h1>
        ${crudo(res.porTiempo ? '<p class="aviso-caja atencion"><strong>Se acabó el tiempo.</strong> El examen se entregó con lo que llevabas.</p>' : '')}
        <div class="rejilla tres" style="margin:1.2rem 0">
          <div class="metrica"><div class="valor">${dec(m.total, 2)}</div><div class="etiqueta">puntos de ${dec(m.maximo, 0)}</div></div>
          <div class="metrica"><div class="valor">${m.sobre100 === null ? '—' : dec(m.sobre100, 1)}</div><div class="etiqueta">sobre 100 (aprobado: ${CONFIG.examen.aprobado})</div></div>
          <div class="metrica"><div class="valor">${res.minutos}</div><div class="etiqueta">${res.minutos === 1 ? 'minuto' : 'minutos'}</div></div>
        </div>

        ${crudo(
          m.sobre100 !== null
            ? `<p>${aprueba ? 'Con esta nota <strong>aprobarías</strong>' : 'Con esta nota <strong>no llegarías al aprobado</strong>'}
               (${dec(m.sobre100, 1)} sobre 100; se aprueba con ${CONFIG.examen.aprobado}).${
                 m.larga.sinPuntuar
                   ? largasExamen.length
                     ? ' Las largas sin puntuar cuentan 0: puntúalas abajo comparando con la respuesta modelo.'
                     : ' Las largas que no te puntuaste cuentan 0.'
                   : ''
               }</p>`
            : '',
        )}

        ${crudo(
          m.test.n
            ? `<div class="aviso-caja ${m.test.fallos > m.test.enBlanco * 3 ? 'atencion' : ''}">
                <strong>Test, con las reglas del examen:</strong> ${unoVarios(m.test.aciertos, 'acierto', 'aciertos')}
                (${conSigno(m.test.aciertos, 0)}), ${unoVarios(m.test.fallos, 'fallo', 'fallos')}
                (${conSigno(m.test.fallos * CONFIG.examen.test.fallo, 2)}) y ${m.test.enBlanco} en blanco (0)
                &rarr; <strong>${conSigno(m.test.brutoTest, 2)} puntos</strong>${
                  m.test.brutoTest < 0 ? ', que en la nota cuenta como 0' : ''
                }.
                ${m.test.blancosExceso ? ` <strong>Has dejado ${m.test.enBlanco} en blanco y el examen admite ${m.test.maxBlanco === CONFIG.examen.test.maxBlanco ? CONFIG.examen.test.maxBlanco : `${CONFIG.examen.test.maxBlanco} de ${CONFIG.examen.test.n} (${m.test.maxBlanco} en esta tanda)`}.</strong>` : ''}
                ${
                  m.test.fallos >= 3
                    ? ' Con cuatro opciones y −0,33, contestar completamente al azar sale a cero de media; en cuanto puedas descartar una opción, arriesgar ya compensa.'
                    : ''
                }
               </div>`
            : '',
        )}
        ${crudo(
          m.corta.n
            ? `<p class="ayuda">Cortas: ${m.corta.aciertos} de ${m.corta.n} (${dec(m.corta.puntos, 0)} ${m.corta.puntos === 1 ? 'punto' : 'puntos'}).${
                m.larga.n ? ` Largas: ${dec(m.larga.puntos, 1)} de ${dec(m.larga.n * CONFIG.examen.larga.porPregunta, 0)} puntos.` : ''
              }</p>`
            : '',
        )}
        ${crudo(
          res.proporcionEn45s !== null && m.test.n - m.test.enBlanco > 0
            ? `<p style="color:var(--tinta-suave)">Resolviste el <strong>${pct(res.proporcionEn45s)}</strong>
               de las preguntas de test por debajo de los 45 segundos que dura una pregunta en el examen.</p>`
            : '',
        )}

        <div class="fila" style="margin-top:1.2rem">
          <button class="primario" id="volver">Volver</button>
          ${crudo(
            falladas.length
              ? `<button id="repasar">Repasar ${falladas.length === 1 ? 'la fallada o en blanco' : `las ${falladas.length} falladas o en blanco`} (con explicación)</button>`
              : '',
          )}
        </div>
      </section>

      ${crudo(
        largasExamen.length
          ? `<section class="tarjeta" id="largas-resultado">
               <h2>Puntúa tus largas</h2>
               <p class="ayuda">En el examen las corrige un profesor. Aquí compara tu respuesta con la rúbrica y la respuesta modelo y ponte la nota.</p>
               ${largasExamen
                 .map(
                   (p, k) => `<div class="larga-resultado" style="margin-top:1.4rem">
                     <p class="enunciado">${esc(p.stem)}</p>
                     <p class="ayuda"><strong>Tu respuesta:</strong></p>
                     <p style="white-space:pre-wrap">${esc(q.respuestas[p.id]?.valor || '(en blanco)')}</p>
                     ${rubricaLarga(p, q.correcciones[p.id], `autoeval-${k}`)}
                   </div>`,
                 )
                 .join('')}
             </section>`
          : '',
      )}

      <section class="tarjeta">
        <div class="titular">
          <h2>Revisa cada pregunta</h2>
          <span class="ayuda">Pulsa una para ver tu respuesta, la correcta y la explicación</span>
        </div>
        <div class="preguntas">${crudo(
          // Solo las que llegaste a ver: dejar un simulacro en la pregunta 3 no
          // convierte las 87 restantes en fallos.
          vistas.map((p) => filaHecha(p, porIntento.get(p.id) ?? { correcto: null })).join(''),
        )}</div>
      </section>`,
    )

    alPulsar(nodo, '#volver', alVolver)
    alPulsar(nodo, '#repasar', () => alRepasar(falladas))
    for (const campo of nodo.querySelectorAll('[data-larga]')) {
      campo.addEventListener('change', (e) => {
        q = Q.autoevaluarLarga(q, e.target.dataset.larga, e.target.value)
        res = { ...Q.resultado(q), minutos: res.minutos, porTiempo: res.porTiempo }
        const y = scrollY
        pintarResultado()
        scrollTo(0, y)
      })
    }
  }
  pintarResultado()
  scrollTo(0, 0)
  destino.focus?.({ preventScroll: true })
}
