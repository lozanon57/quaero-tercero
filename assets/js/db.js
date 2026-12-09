/**
 * Capa de datos con dos adaptadores intercambiables.
 *
 *   supabaseAdapter — persistencia real, protegida por RLS.
 *   localAdapter    — localStorage, para probar la plataforma sin backend.
 *
 * Toda la aplicación habla con este módulo y con ninguno de los dos directamente.
 * Los objetos que salen de aquí son copias: nadie muta el estado guardado.
 */
import { SUPABASE_URL, SUPABASE_ANON_KEY, MODO_LOCAL, ADMINS } from './config.js'

// Distinta de la de 4.º (`quaero.v1`): las dos viven en lozanon57.github.io,
// comparten localStorage, y con la misma clave el progreso de una pisaría el de la otra.
const CLAVE = 'quaero3.v1'
const clon = (x) => JSON.parse(JSON.stringify(x))
const uuid = () =>
  crypto.randomUUID?.() ?? `id-${Date.now()}-${Math.random().toString(16).slice(2)}`

// ------------------------------------------------------------- local
function leerLocal() {
  let bruto = null
  try {
    bruto = localStorage.getItem(CLAVE)
  } catch {
    return vacio()
  }
  if (!bruto) return vacio()
  try {
    const guardado = JSON.parse(bruto)
    if (!guardado || typeof guardado !== 'object' || Array.isArray(guardado)) throw new Error('forma')
    // Mezclado con vacio(): un estado guardado antes de que existiera una tabla
    // no puede dejar sin definir esa tabla, ni una tabla estropeada (null, un
    // objeto) reventar el primer spread y dejar de guardar respuestas en silencio.
    const base = vacio()
    const estado = { ...base, ...guardado }
    for (const k of Object.keys(base)) if (Array.isArray(base[k]) && !Array.isArray(estado[k])) estado[k] = []
    return estado
  } catch {
    // Ilegible: se aparta una copia antes de que la siguiente escritura lo pise.
    try {
      if (!localStorage.getItem(`${CLAVE}.corrupto`)) localStorage.setItem(`${CLAVE}.corrupto`, bruto)
    } catch {
      /* sin espacio ni para la copia: no hay nada más que hacer */
    }
    return vacio()
  }
}
const vacio = () => ({
  perfil: null,
  consentimiento: null,
  sesiones: [],
  quizzes: [],
  intentos: [],
  erratas: [],
  cuestionarios: [],
  marcas: [],
  // Preguntas que el alumno se apunta para repasar. Distinta de `marcas`, que
  // es la revisión docente del banco: mezclarlas pisaría el dictamen del revisor.
  marcadas: [],
})

const MAX_SESIONES = 50

/** Guarda el estado. Si no cabe (memoria llena, navegación privada) avisa a la app. */
function escribirLocal(estado) {
  try {
    localStorage.setItem(CLAVE, JSON.stringify(estado))
    return true
  } catch (e) {
    dispatchEvent(new CustomEvent('quaero:sin-guardar', { detail: e.message }))
    return false
  }
}

/** Devuelve un estado nuevo con la fila añadida — nunca muta el anterior. */
function insertarLocal(tabla, fila) {
  const estado = leerLocal()
  const nueva = { id: uuid(), creado_en: new Date().toISOString(), ...fila }
  escribirLocal({ ...estado, [tabla]: [...estado[tabla], nueva] })
  return nueva
}

const localAdapter = {
  modo: 'local',

  async usuarioActual() {
    return leerLocal().perfil
  },

  async registrar({ email }) {
    if (!email?.includes('@')) throw new Error('Introduce un correo válido.')
    const estado = leerLocal()
    const perfil = {
      id: uuid(),
      email,
      seudonimo: `local-${Math.random().toString(16).slice(2, 11)}`,
      rol: ADMINS.includes(email.toLowerCase()) ? 'docente' : 'alumno',
      creado_en: new Date().toISOString(),
    }
    escribirLocal({ ...estado, perfil })
    return perfil
  },

  /**
   * Alumno sin cuenta, para la versión de examen. Cada dispositivo es un
   * alumno: el progreso vive en su navegador y nadie más lo ve. Si en este
   * navegador ya había un perfil —el de un revisor, con su correo— se respeta:
   * pisarlo borraría la revisión que lleve hecha.
   */
  async perfilLocal() {
    const estado = leerLocal()
    if (estado.perfil) return estado.perfil
    const perfil = {
      id: uuid(),
      email: null,
      seudonimo: `dispositivo-${Math.random().toString(16).slice(2, 11)}`,
      rol: 'alumno',
      creado_en: new Date().toISOString(),
    }
    escribirLocal({ ...estado, perfil })
    return perfil
  },

  async salir() {
    escribirLocal(vacio())
  },

  async consentimientoActual() {
    return leerLocal().consentimiento
  },

  async guardarConsentimiento(datos) {
    const estado = leerLocal()
    const c = { decision: 'si', ...datos, aceptado_en: new Date().toISOString(), revocado_en: null }
    escribirLocal({ ...estado, consentimiento: c })
    return c
  },

  async revocarConsentimiento() {
    const estado = leerLocal()
    escribirLocal({ ...estado, consentimiento: null, intentos: [], quizzes: [], cuestionarios: [] })
  },

  async crearSesion(userAgent) {
    // Una fila por carga de página: sin tope, crece sin servir para nada.
    const estado = leerLocal()
    const nueva = { id: uuid(), creado_en: new Date().toISOString(), inicio: new Date().toISOString(), ms_activos: 0, user_agent: userAgent }
    escribirLocal({ ...estado, sesiones: [...estado.sesiones.slice(-(MAX_SESIONES - 1)), nueva] })
    return nueva
  },

  async cerrarSesion(id, msActivos) {
    const estado = leerLocal()
    const sesiones = estado.sesiones.map((s) =>
      s.id === id ? { ...s, fin: new Date().toISOString(), ms_activos: msActivos } : s,
    )
    escribirLocal({ ...estado, sesiones })
  },

  async crearQuiz(q) {
    return insertarLocal('quizzes', { ...q, iniciado_en: new Date().toISOString() })
  },

  async cerrarQuiz(id, { puntuacion, puntuacion_max }) {
    const estado = leerLocal()
    const quizzes = estado.quizzes.map((q) =>
      q.id === id ? { ...q, finalizado_en: new Date().toISOString(), puntuacion, puntuacion_max } : q,
    )
    escribirLocal({ ...estado, quizzes })
  },

  async guardarIntento(intento) {
    return insertarLocal('intentos', intento)
  },

  async misIntentos() {
    return clon(leerLocal().intentos)
  },

  async misQuizzes() {
    return clon(leerLocal().quizzes)
  },

  /** Borra las respuestas del alumno: las de un tema o, sin tema, todas. */
  async borrarProgreso({ tema = null } = {}) {
    const e = leerLocal()
    escribirLocal(
      tema === null
        ? { ...e, intentos: [], quizzes: [], sesiones: [] }
        : { ...e, intentos: e.intentos.filter((i) => i.tema !== tema) },
    )
  },

  /** Marca o desmarca una pregunta para repasar. Devuelve si queda marcada. */
  async alternarMarcada(pregunta_id, tema) {
    const e = leerLocal()
    const ya = e.marcadas.some((m) => m.pregunta_id === pregunta_id)
    escribirLocal({
      ...e,
      marcadas: ya
        ? e.marcadas.filter((m) => m.pregunta_id !== pregunta_id)
        : [...e.marcadas, { pregunta_id, tema, creado_en: new Date().toISOString() }],
    })
    return !ya
  },

  async misMarcadas() {
    return clon(leerLocal().marcadas)
  },

  async misSesiones() {
    return clon(leerLocal().sesiones)
  },

  async reportarErrata(e) {
    return insertarLocal('erratas', { ...e, estado: 'abierta' })
  },

  // Una marca por pregunta y revisor: volver sobre una pregunta corrige el
  // dictamen anterior en lugar de acumular dos opiniones contradictorias.
  async guardarMarca(m) {
    const estado = leerLocal()
    const resto = estado.marcas.filter((x) => x.pregunta_id !== m.pregunta_id)
    const fila = { id: uuid(), creado_en: new Date().toISOString(), ...m }
    escribirLocal({ ...estado, marcas: [...resto, fila] })
    return fila
  },

  async misMarcas() {
    return clon(leerLocal().marcas)
  },

  async borrarMisMarcas() {
    const estado = leerLocal()
    escribirLocal({ ...estado, marcas: [] })
  },

  async guardarCuestionario(c) {
    const estado = leerLocal()
    const resto = estado.cuestionarios.filter((x) => x.tipo !== c.tipo)
    const fila = { id: uuid(), creado_en: new Date().toISOString(), ...c }
    escribirLocal({ ...estado, cuestionarios: [...resto, fila] })
    return fila
  },

  async misCuestionarios() {
    return clon(leerLocal().cuestionarios)
  },

  // El panel de administración en modo local solo puede enseñar este navegador.
  async panelAdmin() {
    const e = leerLocal()
    return { soloLocal: true, perfiles: e.perfil ? [e.perfil] : [], intentos: clon(e.intentos), erratas: clon(e.erratas) }
  },
}

// ---------------------------------------------------------- supabase
async function crearClienteSupabase() {
  const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2')
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
}

function supabaseAdapter(sb) {
  const uid = async () => (await sb.auth.getUser()).data.user?.id ?? null
  const lanzar = ({ data, error }) => {
    if (error) throw new Error(error.message)
    return data
  }

  return {
    modo: 'supabase',
    cliente: sb,

    async usuarioActual() {
      const id = await uid()
      if (!id) return null
      return lanzar(await sb.from('perfiles').select('*').eq('id', id).single())
    },

    async registrar({ email }) {
      // Enlace mágico: sin contraseñas que gestionar ni que perder.
      lanzar(await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.href } }))
      return { pendienteEmail: true }
    },

    async salir() {
      await sb.auth.signOut()
    },

    async consentimientoActual() {
      const id = await uid()
      const { data } = await sb
        .from('consentimientos').select('*').eq('perfil_id', id).is('revocado_en', null)
        .order('aceptado_en', { ascending: false }).limit(1)
      return data?.[0] ?? null
    },

    async guardarConsentimiento(datos) {
      const perfil_id = await uid()
      // upsert, no insert: la tabla tiene unique(perfil_id, version) y con un
      // insert quien revocaba y volvia a consentir chocaba con su propia fila,
      // se quedaba sin consentimiento vigente y sin poder crear otro — atrapado
      // fuera de la plataforma. Retirarse no puede costar el acceso.
      return lanzar(
        await sb
          .from('consentimientos')
          .upsert({ ...datos, perfil_id, revocado_en: null }, { onConflict: 'perfil_id,version' })
          .select()
          .single(),
      )
    },

    async revocarConsentimiento() {
      const perfil_id = await uid()
      lanzar(
        await sb
          .from('consentimientos')
          .update({ revocado_en: new Date().toISOString() })
          .eq('perfil_id', perfil_id)
          .is('revocado_en', null),
      )
    },

    async crearSesion(user_agent) {
      const perfil_id = await uid()
      return lanzar(await sb.from('sesiones').insert({ perfil_id, user_agent }).select().single())
    },

    async cerrarSesion(id, ms_activos) {
      await sb.from('sesiones').update({ fin: new Date().toISOString(), ms_activos }).eq('id', id)
    },

    async crearQuiz(q) {
      const perfil_id = await uid()
      return lanzar(await sb.from('quizzes').insert({ ...q, perfil_id }).select().single())
    },

    async cerrarQuiz(id, campos) {
      await sb.from('quizzes').update({ finalizado_en: new Date().toISOString(), ...campos }).eq('id', id)
    },

    async guardarIntento(intento) {
      const perfil_id = await uid()
      return lanzar(await sb.from('intentos').insert({ ...intento, perfil_id }).select().single())
    },

    async misIntentos() {
      const id = await uid()
      return lanzar(await sb.from('intentos').select('*').eq('perfil_id', id)) ?? []
    },

    async misQuizzes() {
      const id = await uid()
      return lanzar(await sb.from('quizzes').select('*').eq('perfil_id', id)) ?? []
    },

    // Requiere una política RLS de borrado sobre las filas propias.
    async borrarProgreso({ tema = null } = {}) {
      const id = await uid()
      let consulta = sb.from('intentos').delete().eq('perfil_id', id)
      if (tema !== null) consulta = consulta.eq('tema', tema)
      lanzar(await consulta)
    },

    // Las marcas de repaso son del dispositivo: no hay tabla en el servidor.
    async alternarMarcada(pregunta_id, tema) {
      return localAdapter.alternarMarcada(pregunta_id, tema)
    },

    async misMarcadas() {
      return localAdapter.misMarcadas()
    },

    async misSesiones() {
      const id = await uid()
      return lanzar(await sb.from('sesiones').select('*').eq('perfil_id', id)) ?? []
    },

    async reportarErrata(e) {
      const perfil_id = await uid()
      return lanzar(await sb.from('erratas').insert({ ...e, perfil_id }).select().single())
    },

    async guardarCuestionario(c) {
      const perfil_id = await uid()
      return lanzar(
        await sb.from('cuestionarios').upsert({ ...c, perfil_id }, { onConflict: 'perfil_id,tipo' }).select().single(),
      )
    },

    async misCuestionarios() {
      const id = await uid()
      return lanzar(await sb.from('cuestionarios').select('*').eq('perfil_id', id)) ?? []
    },

    async guardarMarca(m) {
      const perfil_id = await uid()
      return lanzar(
        await sb
          .from('marcas_revision')
          .upsert({ ...m, perfil_id }, { onConflict: 'perfil_id,pregunta_id' })
          .select()
          .single(),
      )
    },

    async misMarcas() {
      const id = await uid()
      return lanzar(await sb.from('marcas_revision').select('*').eq('perfil_id', id)) ?? []
    },

    async borrarMisMarcas() {
      const id = await uid()
      lanzar(await sb.from('marcas_revision').delete().eq('perfil_id', id))
    },

    /**
     * Mientras las actas siguen abiertas, RLS solo deja pasar la vista agregada.
     * No es una limitación de la interfaz: es la política del servidor, y es
     * deliberada — el profesor no puede ver quién usa la plataforma antes de
     * poner las notas.
     */
    async panelAdmin() {
      // Por funcion con comprobacion de rol en el servidor: las vistas ya no
      // estan concedidas a `authenticated` (un alumno podia leerlas).
      const [agregado, psicometria, erratas, perfiles] = await Promise.all([
        sb.rpc('uso_agregado_para_docencia'),
        sb.rpc('psicometria_para_docencia'),
        sb.from('erratas').select('*').order('creado_en', { ascending: false }),
        sb.from('perfiles').select('id,seudonimo,grupo,creado_en,ultimo_acceso'),
      ])
      return {
        soloLocal: false,
        agregado: agregado.data ?? [],
        psicometria: psicometria.data ?? [],
        erratas: erratas.data ?? [],
        perfiles: perfiles.data ?? [],
        actasCerradas: !perfiles.error && (perfiles.data?.length ?? 0) > 0,
      }
    },
  }
}

let instancia = null

/** Devuelve el adaptador activo. Se resuelve una sola vez por carga. */
export async function db() {
  if (instancia) return instancia
  if (MODO_LOCAL) {
    instancia = localAdapter
  } else {
    try {
      instancia = supabaseAdapter(await crearClienteSupabase())
    } catch (e) {
      console.error('Supabase no disponible, se usa modo local:', e.message)
      instancia = localAdapter
    }
  }
  return instancia
}
