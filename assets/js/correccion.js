/**
 * Corrección automática y puntuación con las reglas del examen real.
 *
 * Alcance deliberado: la corrección automática se usa SOLO como retroalimentación
 * dentro de la plataforma. La evidencia disponible (Grévisse 2024; Quah 2024)
 * muestra concordancia moderada con el corrector humano y sesgo hacia la
 * severidad, así que aquí no se califica nada oficial. Las preguntas largas no
 * se puntúan solas: se detectan los elementos de la rúbrica y decide el alumno.
 */
import { CONFIG } from './config.js'

/**
 * Números escritos con letra -> dígito.
 *
 * Sin esto, la clave «12 ganglios» no casa con «doce ganglios», y el alumno que
 * escribe la cifra en letra recibe un «no lo has mencionado» que es falso. En
 * texto médico la mitad de los autores escribe una forma y la mitad la otra.
 */
const NUMEROS = Object.freeze({
  cero: '0', uno: '1', una: '1', un: '1', dos: '2', tres: '3', cuatro: '4', cinco: '5',
  seis: '6', siete: '7', ocho: '8', nueve: '9', diez: '10', once: '11', doce: '12',
  trece: '13', catorce: '14', quince: '15', dieciseis: '16', diecisiete: '17',
  dieciocho: '18', diecinueve: '19', veinte: '20', veintiuno: '21', veintidos: '22',
  veintitres: '23', veinticuatro: '24', veinticinco: '25', veintiseis: '26',
  veintisiete: '27', veintiocho: '28', veintinueve: '29', treinta: '30',
  cuarenta: '40', cincuenta: '50', sesenta: '60', setenta: '70', ochenta: '80',
  noventa: '90', cien: '100', ciento: '100', mil: '1000',
})

/**
 * Siglas que el alumno escribe en 20 palabras y que la clave pone desarrolladas.
 * Solo siglas inequívocas en el temario; ampliar con las que salgan en revisión.
 */
const ABREVIATURAS = Object.freeze({
  fc: 'frecuencia cardiaca', fr: 'frecuencia respiratoria', pa: 'presion arterial', ta: 'tension arterial',
  gc: 'gasto cardiaco', hta: 'hipertension arterial', iot: 'intubacion orotraqueal', iam: 'infarto agudo de miocardio',
  tc: 'tomografia computarizada', tac: 'tomografia computarizada', rm: 'resonancia magnetica',
  pvc: 'presion venosa central', ira: 'insuficiencia renal aguda', fra: 'fracaso renal agudo',
  tep: 'tromboembolismo pulmonar', tvp: 'trombosis venosa profunda', cid: 'coagulacion intravascular diseminada',
})

/** Letras griegas como se escriben a mano: «TGF-β» y «TGF beta» son lo mismo. */
const GRIEGAS = Object.freeze({ α: 'alfa', β: 'beta', γ: 'gamma', δ: 'delta', κ: 'kappa', μ: 'mu' })

/** Quita tildes, signos y mayúsculas para poder comparar respuestas escritas. */
export function normalizar(t) {
  return String(t ?? '')
    .toLowerCase()
    .replace(/[αβγδκμ]/g, (g) => ` ${GRIEGAS[g]} `)
    .normalize('NFKD')                // NFKD además pasa «CO₂», «m²» a «CO2», «m2»
    .replace(/[\u0300-\u036f]/g, '')  // marcas diacriticas
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((p) => NUMEROS[p] ?? ABREVIATURAS[p] ?? p)
    .join(' ')
    // Compuestos: «setenta y cinco» pasa palabra a palabra a «70 y 5», que no
    // casa con «75». Se recomponen las decenas con unidad.
    .replace(/\b([2-9])0 y ([1-9])\b/g, '$1$2')
}

/**
 * Distancia de edición con transposición (OSA): «antaomía» por «anatomía» es
 * UNA errata de tecleo, no dos. Con Levenshtein puro casi ninguna transposición
 * entraba en la tolerancia de 1.
 */
function distancia(a, b) {
  if (a === b) return 0
  if (!a.length || !b.length) return Math.max(a.length, b.length)
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const coste = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + coste)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
      }
    }
  }
  return d[a.length][b.length]
}

const PREFIJOS_OPUESTOS = [
  ['hipo', 'hiper'], ['hipo', 'super'], ['micro', 'macro'], ['mini', 'maxi'],
  ['bradi', 'taqui'], ['pre', 'post'], ['intra', 'extra'], ['sub', 'supra'],
  ['endo', 'exo'], ['mono', 'poli'], ['uni', 'multi'], ['ante', 'retro'],
]
const PRIVATIVOS = ['ir', 'in', 'im', 'a', 'des', 'anti', 'no', 'neo']

function invierteSignificado(a, b) {
  for (const [x, y] of PREFIJOS_OPUESTOS) {
    if ((a.startsWith(x) && b.startsWith(y)) || (a.startsWith(y) && b.startsWith(x))) return true
  }
  for (const p of PRIVATIVOS) {
    if (a === p + b || b === p + a) return true
  }
  return false
}

const NEGACIONES = new Set(['no', 'ni', 'sin', 'nunca', 'jamas', 'descarta', 'descartar',
  'descartada', 'descartado', 'contraindicado', 'contraindicada', 'evitar', 'excluye', 'salvo'])
const VENTANA_NEGACION = 4

function estaNegado(palabras, posicion) {
  for (let i = Math.max(0, posicion - VENTANA_NEGACION); i < posicion; i++) {
    if (NEGACIONES.has(palabras[i])) return true
  }
  return false
}

/** Singular aproximado: «infecciones»→«infeccion», «ganglios»→«ganglio». */
const raiz = (p) => (p.length > 4 && p.endsWith('es') ? p.slice(0, -2) : p.length > 3 && p.endsWith('s') ? p.slice(0, -1) : p)

/** ¿La palabra del alumno equivale a la de la clave? Número exacto; palabra con plural y una errata. */
function casaPalabra(p, k, ultima) {
  if (p === k) return true
  // La última palabra de la clave puede ser prefijo, como antes: «3 h» casa con «3 horas».
  if (ultima && p.startsWith(k) && !/\d/.test(k)) return true
  if (/\d/.test(k) || /\d/.test(p)) return false
  if (invierteSignificado(p, k)) return false
  const rp = raiz(p), rk = raiz(k)
  if (rp === rk) return true
  return k.length >= 6 && distancia(rp, rk) <= 1
}

/**
 * ¿Aparece el concepto en la respuesta? Palabra a palabra y contiguo, tolerando
 * plural y una errata en cada palabra de 6+ letras, nunca en cifras ni cruzando
 * prefijos opuestos. Basta UNA aparición no negada.
 */
function contieneConcepto(respuesta, concepto) {
  const c = normalizar(concepto)
  if (!c) return false
  const palabras = respuesta.split(' ')
  const tokens = c.split(' ')
  const claveNegada = NEGACIONES.has(tokens[0])
  for (let i = 0; i + tokens.length <= palabras.length; i++) {
    if (tokens.every((t, k) => casaPalabra(palabras[i + k], t, k === tokens.length - 1))) {
      if (claveNegada || !estaNegado(palabras, i)) return true
    }
  }
  return false
}

/**
 * Pares de sentido opuesto. Si la canónica dice «aumenta» y el alumno escribe
 * «disminuye» (y no «aumenta»), la respuesta dice lo contrario aunque traiga
 * todas las claves: «gradiente muy bajo indica mala perfusión» no puede salir
 * como correcta.
 */
const SENTIDOS = [
  [['aumenta', 'aumentan', 'aumento', 'sube', 'suben', 'incrementa', 'incremento', 'elevacion'],
   ['disminuye', 'disminuyen', 'disminucion', 'descenso', 'desciende', 'bajan', 'cae', 'caida', 'reduce', 'reduccion']],
  [['mayor'], ['menor']], [['superior'], ['inferior']], [['mas'], ['menos']],
  [['alto', 'alta', 'elevado', 'elevada'], ['bajo', 'baja']], [['maximo', 'maxima'], ['minimo', 'minima']],
  [['positivo', 'positiva'], ['negativo', 'negativa']],
  [['precoz', 'temprano', 'temprana'], ['tardio', 'tardia']],
  [['agudo', 'aguda'], ['cronico', 'cronica']],
  [['benigno', 'benigna'], ['maligno', 'maligna']],
  [['izquierdo', 'izquierda'], ['derecho', 'derecha']],
  [['proximal'], ['distal']],
]
function contradiceSentido(referencia, dada) {
  const ref = new Set(referencia.split(' ')), res = new Set(dada.split(' '))
  const hay = (conj, grupo) => grupo.some((p) => conj.has(p))
  return SENTIDOS.some(([a, b]) =>
    (hay(ref, a) && !hay(ref, b) && hay(res, b) && !hay(res, a)) ||
    (hay(ref, b) && !hay(ref, a) && hay(res, a) && !hay(res, b)))
}

/** Lo que sobra al quitar la variante: si niega o enmarca, no vale como coincidencia. */
const MARCOS_FALSO = new Set([...NEGACIONES, 'falso', 'falsa', 'incorrecto', 'incorrecta', 'error', 'mentira'])
const MAX_PALABRAS_ALREDEDOR = 4
function contieneVariante(dada, v) {
  if (dada === v) return true
  if (v.length <= 12) return false
  const i = (' ' + dada + ' ').indexOf(' ' + v + ' ')
  if (i < 0) return false
  const resto = (dada.slice(0, i) + ' ' + dada.slice(i + v.length)).split(' ').filter(Boolean)
  return resto.length <= MAX_PALABRAS_ALREDEDOR && !resto.some((p) => MARCOS_FALSO.has(p))
}

/** Palabras como las cuenta el alumno en la pantalla: separadas por espacios. */
export const contarPalabras = (t) => String(t ?? '').trim().split(/\s+/).filter(Boolean).length

/**
 * Corrige una pregunta de respuesta corta.
 * Solo se leen las primeras `limite` palabras: lo que pasa del límite no suma.
 */
export function corregirCorta(pregunta, respuesta) {
  const palabras = contarPalabras(respuesta)
  const limite = pregunta.max_palabras ?? CONFIG.examen.corta.maxPalabras
  const leida = String(respuesta ?? '').trim().split(/\s+/).slice(0, limite).join(' ')
  const dada = normalizar(leida)

  if (!dada) {
    return { correcto: false, enBlanco: true, palabras: 0, faltan: pregunta.conceptos_clave ?? [], excedeLimite: false }
  }

  const variantes = [pregunta.respuesta_canonica, ...(pregunta.aceptadas ?? [])].filter(Boolean).map(normalizar)
  const coincideVariante = variantes.some((v) => contieneVariante(dada, v))

  const claves = pregunta.conceptos_clave ?? []
  const presentes = claves.filter((c) => contieneConcepto(dada, c))
  const faltan = claves.filter((c) => !presentes.includes(c))
  const contradice = contradiceSentido(normalizar(pregunta.respuesta_canonica), dada)
  const todasLasClaves = claves.length > 0 && faltan.length === 0 && !contradice

  return {
    correcto: coincideVariante || todasLasClaves,
    parcial: !coincideVariante && !todasLasClaves && presentes.length > 0,
    contradice: !coincideVariante && contradice,
    enBlanco: false,
    palabras,
    excedeLimite: palabras > limite,
    presentes,
    faltan,
  }
}

/**
 * "Corrige" una pregunta larga: localiza qué elementos de la rúbrica aparecen y
 * devuelve el desglose. No emite nota: la puntuación final la pone el alumno
 * comparando con la respuesta modelo, que es lo honesto con la evidencia.
 */
export function analizarLarga(pregunta, respuesta) {
  const dada = normalizar(respuesta)
  const palabras = contarPalabras(respuesta)
  const limite = pregunta.max_palabras ?? CONFIG.examen.larga.maxPalabras

  const elementos = (pregunta.rubrica ?? []).map((r) => {
    const claves = r.claves ?? []
    const encontradas = claves.filter((c) => contieneConcepto(dada, c))
    return {
      elemento: r.elemento,
      puntos: r.puntos ?? 0,
      claves,
      encontradas,
      cubierto: claves.length > 0 && encontradas.length === claves.length,
      parcial: encontradas.length > 0 && encontradas.length < claves.length,
    }
  })

  const cubiertos = elementos.filter((e) => e.cubierto).length
  return {
    palabras,
    excedeLimite: palabras > limite,
    elementos,
    cubiertos,
    totalElementos: elementos.length,
    orientativo: elementos.length ? cubiertos / elementos.length : 0,
  }
}

/** Puntúa un test con las reglas del examen: +1 / −0,33 / 0. */
export function puntuarTest({ correcto, enBlanco }) {
  const { acierto, fallo, blanco } = CONFIG.examen.test
  if (enBlanco) return blanco
  return correcto ? acierto : fallo
}

/**
 * Marcador de un quiz en la escala del examen real, para que el número que ve
 * el alumno signifique lo mismo que el del examen real.
 */
export function marcador(intentos) {
  const de = (f) => intentos.filter((i) => i.formato === f)
  const test = de('test')
  const cortas = de('corta')
  const largas = de('larga')

  const brutoTest = test.reduce((a, i) => a + (i.puntuacion ?? 0), 0)
  const puntosCortas = cortas.filter((i) => i.correcto).length * CONFIG.examen.corta.porPregunta
  const puntosLargas = largas.reduce((a, i) => a + (i.puntuacion ?? 0), 0)

  const enBlanco = test.filter((i) => i.en_blanco).length
  const aciertos = test.filter((i) => i.correcto).length
  const fallos = test.length - aciertos - enBlanco

  // Redondeo a céntimas: 0,33 × n arrastra decimales (34,720000000003).
  const r2 = (x) => Math.round(x * 100) / 100
  const total = r2(Math.max(0, brutoTest) + puntosCortas + puntosLargas)
  const maximo = test.length * CONFIG.examen.test.acierto + cortas.length * CONFIG.examen.corta.porPregunta +
    largas.length * CONFIG.examen.larga.porPregunta
  // Límite de blancos del examen, a escala de la tanda (14 de 70 → 2 de 10).
  const maxBlanco = Math.round((CONFIG.examen.test.maxBlanco * test.length) / CONFIG.examen.test.n)

  return {
    test: {
      n: test.length, aciertos, fallos, enBlanco, puntos: r2(Math.max(0, brutoTest)), brutoTest: r2(brutoTest),
      maxBlanco, blancosExceso: Math.max(0, enBlanco - maxBlanco),
    },
    corta: { n: cortas.length, aciertos: cortas.filter((i) => i.correcto).length, puntos: puntosCortas },
    larga: {
      n: largas.length, puntos: r2(puntosLargas),
      sinPuntuar: largas.filter((i) => i.puntuacion === null || i.puntuacion === undefined).length,
    },
    total,
    maximo,
    // La nota llevada a la escala del examen (aprobado en CONFIG.examen.aprobado sobre 100).
    sobre100: maximo ? r2((total / maximo) * 100) : null,
  }
}
