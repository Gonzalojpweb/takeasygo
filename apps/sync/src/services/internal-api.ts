// ─────────────────────────────────────────────────────────────────────────────
// internal-api.ts — Helper para llamar endpoints internos del SaaS
// ─────────────────────────────────────────────────────────────────────────────
// Solo accesible desde red interna. Nunca expone la ENCRYPTION_KEY.

import { config } from "../config"

interface DecryptField {
  field: string
  encryptedValue: string
}

/**
 * Descifra un batch de campos encriptados vía /internal/decrypt del SaaS.
 * La ENCRYPTION_KEY nunca sale del proceso del SaaS.
 */
export async function decryptFields(
  fields: DecryptField[]
): Promise<{ decrypted: string[]; errors?: string[] }> {
  if (!config.internalApiSecret) {
    throw new Error("INTERNAL_API_SECRET not configured")
  }

  const response = await fetch(`${config.saasBaseUrl}/api/internal/decrypt`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.internalApiSecret}`,
      "X-Caller-Id": "sync-layer",
    },
    body: JSON.stringify({ fields }),
  })

  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Internal decrypt failed (${response.status}): ${text}`)
  }

  return response.json()
}

/**
 * Descifra un solo campo encriptado.
 */
export async function decryptField(
  field: string,
  encryptedValue: string
): Promise<string> {
  const { decrypted } = await decryptFields([{ field, encryptedValue }])
  return decrypted[0] ?? ""
}

/**
 * Descifra un batch de nombres para mostrar en resultados de búsqueda.
 */
export async function decryptNames(
  encryptedNames: string[]
): Promise<string[]> {
  if (encryptedNames.length === 0) return []

  const fields = encryptedNames.map((name) => ({
    field: "name",
    encryptedValue: name,
  }))

  const { decrypted } = await decryptFields(fields)
  return decrypted
}

interface EncryptField {
  field: string
  value: string
}

/**
 * Encripta un batch de campos vía /internal/encrypt del SaaS.
 * La ENCRYPTION_KEY nunca sale del proceso del SaaS.
 */
export async function encryptFields(
  fields: EncryptField[]
): Promise<{ encrypted: string[]; errors?: string[] }> {
  if (!config.internalApiSecret) {
    throw new Error("INTERNAL_API_SECRET not configured")
  }

  const response = await fetch(`${config.saasBaseUrl}/api/internal/encrypt`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.internalApiSecret}`,
      "X-Caller-Id": "sync-layer",
    },
    body: JSON.stringify({ fields }),
  })

  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Internal encrypt failed (${response.status}): ${text}`)
  }

  return response.json()
}

/**
 * Encripta un solo valor.
 */
export async function encryptField(
  field: string,
  value: string
): Promise<string> {
  const { encrypted } = await encryptFields([{ field, value }])
  return encrypted[0] ?? ""
}

// ── Índice ciego de clientes (06/12/2026) ─────────────────────────────────────
// Huellas HMAC para buscar clientes con nombre/teléfono/email cifrados, sin
// datos en claro. Las calcula el SaaS (única que tiene la clave), igual que
// encrypt/decrypt. Ver apps/saas/lib/search/blind-index.ts.

async function postSearchTokens<T>(body: unknown): Promise<T> {
  if (!config.internalApiSecret) {
    throw new Error("INTERNAL_API_SECRET not configured")
  }
  const response = await fetch(`${config.saasBaseUrl}/api/internal/search-tokens`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.internalApiSecret}`,
      "X-Caller-Id": "sync-layer",
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Internal search-tokens failed (${response.status}): ${text}`)
  }
  return response.json() as Promise<T>
}

/** Huellas para guardar junto a un cliente. */
export async function customerSearchTokens(data: { name?: string; phone?: string; email?: string }): Promise<string[]> {
  const { tokens } = await postSearchTokens<{ tokens: string[][] }>({ customers: [data] })
  return tokens[0] ?? []
}

/** Huellas de lo escrito en el buscador (el cliente tiene que tenerlas todas). */
export async function customerQueryTokens(query: string): Promise<string[]> {
  const { tokens } = await postSearchTokens<{ tokens: string[] }>({ query })
  return tokens
}
