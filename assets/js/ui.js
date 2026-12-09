/** Ayudantes de render. Sin framework: la aplicación es pequeña y no lo necesita. */

/** Escapa texto para interpolarlo en HTML. Todo lo que venga del banco o del
 *  alumno pasa por aquí — una comilla en el enunciado no puede romper la página. */
export function esc(t) {
  return String(t ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** Plantilla etiquetada que escapa las interpolaciones por defecto.
 *  Para insertar HTML ya construido, envuélvelo en crudo(). */
export function h(cadenas, ...valores) {
  return cadenas.reduce((acc, s, i) => {
    if (i === 0) return s
    const v = valores[i - 1]
    const texto = v?.__crudo ? v.html : Array.isArray(v) ? v.map((x) => (x?.__crudo ? x.html : esc(x))).join('') : esc(v)
    return acc + texto + s
  }, '')
}

export const crudo = (html) => ({ __crudo: true, html })

export function render(destino, html) {
  const nodo = typeof destino === 'string' ? document.querySelector(destino) : destino
  nodo.innerHTML = html
  return nodo
}

/**
 * Abre una vista sobre `raiz` y cancela los oyentes de la vista anterior.
 *
 * Los oyentes viven en el contenedor, no en los botones, así que sobreviven a
 * `render()`: al volver a Inicio quedaba vivo el oyente de la visita previa con
 * su copia antigua de los filtros, y «Empezar» arrancaba dos tandas a la vez —
 * una con lo que acababas de elegir y otra con lo de la visita anterior.
 *
 * La cancelación es por vista y no por `render()` a propósito: el quiz repinta
 * su nodo en cada pregunta, y la barra de navegación se repinta al cambiar de
 * ruta, pero ninguno de los dos quiere perder sus oyentes al hacerlo.
 */
const vistaAbierta = new WeakMap()

export function nuevaVista(raiz) {
  const nodo = typeof raiz === 'string' ? document.querySelector(raiz) : raiz
  vistaAbierta.get(nodo)?.abort()
  vistaAbierta.set(nodo, new AbortController())
  return nodo
}

/** Delegación de eventos: un único listener por vista, no uno por botón. */
export function alPulsar(raiz, selector, fn) {
  const senal = vistaAbierta.get(raiz)?.signal
  raiz.addEventListener(
    'click',
    (e) => {
      const objetivo = e.target.closest(selector)
      if (objetivo && raiz.contains(objetivo)) fn(objetivo, e)
    },
    senal ? { signal: senal } : undefined,
  )
}

/**
 * Confirmación dentro de la página, en lugar de `confirm()`.
 *
 * El diálogo nativo no es fiable donde más se va a usar la aplicación: los
 * navegadores integrados (el que abre la cámara al leer el QR, WhatsApp,
 * Instagram) lo suprimen y devuelven `false` sin mostrar nada, así que el botón
 * parecía muerto. Devuelve una promesa que se resuelve en true o false.
 */
export function confirmar(texto, { si = 'Sí', no = 'Cancelar' } = {}) {
  return new Promise((resolver) => {
    const velo = document.createElement('div')
    velo.className = 'velo'
    velo.innerHTML = h`
      <div class="confirmacion" role="alertdialog" aria-modal="true" aria-labelledby="confirmacion-texto">
        <p id="confirmacion-texto">${texto}</p>
        <div class="fila">
          <button class="primario" data-respuesta="si">${si}</button>
          <button class="sutil" data-respuesta="no">${no}</button>
        </div>
      </div>`
    const cerrar = (valor) => {
      document.removeEventListener('keydown', alTeclear)
      velo.remove()
      resolver(valor)
    }
    const alTeclear = (e) => {
      if (e.key === 'Escape') cerrar(false)
    }
    velo.addEventListener('click', (e) => {
      const boton = e.target.closest('[data-respuesta]')
      if (boton) cerrar(boton.dataset.respuesta === 'si')
      else if (e.target === velo) cerrar(false)
    })
    document.addEventListener('keydown', alTeclear)
    document.body.append(velo)
    velo.querySelector('[data-respuesta="si"]').focus()
  })
}

export const minutos = (ms) => Math.round(ms / 60000)

export function reloj(ms) {
  const s = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(s / 60)
  return `${m}:${String(s % 60).padStart(2, '0')}`
}

export function fecha(iso) {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' })
}

export const pct = (x) => (x === null || x === undefined || Number.isNaN(x) ? '—' : `${Math.round(x * 100)} %`)

/** Días naturales que faltan para una fecha ISO. */
export function diasHasta(iso) {
  const hoy = new Date()
  hoy.setHours(0, 0, 0, 0)
  return Math.ceil((new Date(iso) - hoy) / 86400000)
}

export function metrica(valor, etiqueta) {
  return h`<div class="metrica"><div class="valor">${valor}</div><div class="etiqueta">${etiqueta}</div></div>`
}

export function aviso(texto, tipo = 'info') {
  return h`<div class="aviso-caja ${tipo}">${crudo(texto)}</div>`
}

/** Descarga un texto construido en memoria, sin pasar por el servidor. */
export function descargarTexto(nombre, texto, tipo = 'text/markdown;charset=utf-8') {
  const url = URL.createObjectURL(new Blob(['\ufeff' + texto], { type: tipo }))
  const a = Object.assign(document.createElement('a'), { href: url, download: nombre })
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

/** Descarga un CSV construido en memoria. */
export function descargarCSV(nombre, filas) {
  if (!filas.length) return
  const cols = [...new Set(filas.flatMap((f) => Object.keys(f)))]
  const celda = (v) => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[",\n;]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
  }
  const csv = [cols.join(';'), ...filas.map((f) => cols.map((c) => celda(f[c])).join(';'))].join('\n')
  const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: nombre })
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

/**
 * La explicación de una pregunta, en párrafos: introducción, una por opción en
 * orden A-D y el punto de enseñanza en su caja. Antes era un bloque de 150
 * palabras con el punto de enseñanza repetido debajo.
 */
export function explicacionHTML(p) {
  const tp = String(p.teaching_point ?? '').trim()
  let texto = String(p.explanation ?? '')
  const punto = texto.match(/\s*Punto de enseñanza:\s*([\s\S]*)$/)
  texto = texto.replace(/\s*Punto de enseñanza:[\s\S]*$/, '')
  const perla = tp || punto?.[1]?.trim() || ''
  const orden = (t) => {
    const m = t.match(/^Opci[oó]n ([A-E]):/)
    return m ? m.index + m[1].charCodeAt(0) : 0
  }
  const parrafos = texto
    .split(/\s(?=Opci[oó]n [A-E]:)/)
    .map((t) => t.trim())
    .filter(Boolean)
    .sort((a, b) => orden(a) - orden(b))
    .map((t) => {
      const m = t.match(/^(Opci[oó]n [A-E]:)([\s\S]*)$/)
      return m ? `<p><strong>${esc(m[1])}</strong>${esc(m[2])}</p>` : `<p>${esc(t)}</p>`
    })
    .join('')
  return parrafos + (perla ? `<div class="perla"><strong>Punto de enseñanza.</strong> ${esc(perla)}</div>` : '')
}

/** Lee un mensaje al lector de pantalla por la región viva de index.html. */
export function anunciar(texto) {
  const r = document.querySelector('#anuncio')
  if (!r) return
  r.textContent = ''
  setTimeout(() => { r.textContent = texto }, 30)
}
