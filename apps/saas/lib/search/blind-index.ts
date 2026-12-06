// ============================================================================
// Índice ciego para buscar clientes sin guardar datos en claro (06/12/2026)
// ============================================================================
// Nombre, teléfono y email de los clientes se guardan cifrados (AES-GCM), así
// que no se pueden buscar con una expresión. Este índice guarda, junto al
// cliente, HUELLAS irreversibles (HMAC-SHA256 con una clave derivada de
// ENCRYPTION_KEY) de:
//   · cada comienzo de cada palabra del nombre (2 a 10 letras, sin tildes):
//     «José Pérez» → huellas de «jo», «jos», «jose», «pe», «per», …
//   · el final del teléfono (últimos 4 a 10 dígitos, mismo criterio que
//     hashPhone: los últimos 10 dígitos, sin +54, 9 ni 0);
//   · el email completo y el comienzo de su parte local (3 a 10 letras).
// Para buscar se calcula la huella de lo escrito y se pide que el cliente
// tenga TODAS (una por palabra). Así se encuentra «jose», «pere», «1234» o
// el número entero, sin que la base tenga nombres ni teléfonos legibles.
//
// Límites (decisión de diseño): sin errores de tipeo y sin «contiene» en el
// medio de una palabra (solo comienzos). Quien tenga la base ve huellas, no
// datos; sin la clave no puede calcular ni comparar huellas nuevas.
//
// Solo servidor del SaaS (usa la clave). El Sync las pide por la API interna.
// ============================================================================

import crypto from 'crypto'
import { normalizeSearch, searchWords } from '@takeasygo/business'

const LABEL = 'tgo-customer-search-index-v1'
const NAME_MIN = 2
const NAME_MAX = 10
const PHONE_MIN = 4
const EMAIL_PREFIX_MIN = 3
/** Largo de cada huella (hex). 16 = 64 bits: sin choques prácticos por comercio. */
const TOKEN_HEX = 16

let cachedKey: Buffer | null = null
let cachedSecret: string | null = null

function indexKey(): Buffer {
  const secret = process.env.ENCRYPTION_KEY
  if (!secret) throw new Error('ENCRYPTION_KEY no está configurada')
  if (cachedKey && cachedSecret === secret) return cachedKey
  // Clave propia del índice (derivada): no se usa la de cifrado directamente.
  cachedKey = crypto.createHmac('sha256', Buffer.from(secret, 'base64')).update(LABEL).digest()
  cachedSecret = secret
  return cachedKey
}

function token(kind: 'n' | 'p' | 'e', value: string): string {
  return crypto.createHmac('sha256', indexKey()).update(`${kind}:${value}`).digest('hex').slice(0, TOKEN_HEX)
}

/** Últimos 10 dígitos (mismo criterio que hashPhone). */
export function phoneDigits(phone: unknown): string {
  const digits = String(phone ?? '').replace(/\D/g, '')
  return digits.length >= 10 ? digits.slice(-10) : digits
}

function emailNorm(email: unknown): string {
  return String(email ?? '').trim().toLowerCase()
}

/** Huellas para guardar junto al cliente (sin repetidos, ordenadas). */
export function customerSearchTokens(data: { name?: unknown; phone?: unknown; email?: unknown }): string[] {
  const out = new Set<string>()
  for (const w of searchWords(data.name)) {
    for (let len = NAME_MIN; len <= Math.min(NAME_MAX, w.length); len++) out.add(token('n', w.slice(0, len)))
  }
  const digits = phoneDigits(data.phone)
  if (digits.length >= PHONE_MIN) {
    for (let len = PHONE_MIN; len <= digits.length; len++) out.add(token('p', digits.slice(-len)))
  }
  const email = emailNorm(data.email)
  if (email.includes('@')) {
    out.add(token('e', email))
    const local = normalizeSearch(email.split('@')[0]).replace(/ /g, '')
    for (let len = EMAIL_PREFIX_MIN; len <= Math.min(NAME_MAX, local.length); len++) out.add(token('e', `${local.slice(0, len)}*`))
  }
  return [...out].sort()
}

/**
 * Huellas de lo que se escribió en el buscador. El cliente tiene que tener
 * TODAS ($all). Vacío = no hay nada buscable (menos de 2 letras o 4 dígitos).
 *   · un email → el email completo (o el comienzo de la parte local)
 *   · solo números/espacios/signos de teléfono → los últimos dígitos
 *   · palabras → el comienzo de cada una (hasta 10 letras)
 */
export function customerQueryTokens(query: string): string[] {
  const q = String(query ?? '').trim()
  if (!q) return []
  if (q.includes('@')) {
    const email = emailNorm(q)
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return [token('e', email)]
    const local = normalizeSearch(email.split('@')[0]).replace(/ /g, '')
    return local.length >= EMAIL_PREFIX_MIN ? [token('e', `${local.slice(0, NAME_MAX)}*`)] : []
  }
  if (/^[\d\s()+.-]+$/.test(q)) {
    const digits = phoneDigits(q)
    return digits.length >= PHONE_MIN ? [token('p', digits)] : []
  }
  // Palabras; un número de 4+ dígitos dentro de la búsqueda («jose 1234») es teléfono.
  const tokens = searchWords(q)
    .filter(w => w.length >= NAME_MIN)
    .map(w => (/^\d{4,}$/.test(w) ? token('p', phoneDigits(w)) : token('n', w.slice(0, NAME_MAX))))
  return [...new Set(tokens)]
}

/** Filtro de Mongo: el cliente tiene todas las huellas. null = no hay nada buscable. */
export function customerTokenFilter(query: string): { searchTokens: { $all: string[] } } | null {
  const tokens = customerQueryTokens(query)
  return tokens.length ? { searchTokens: { $all: tokens } } : null
}
