import https from 'node:https'
import type { FetchLike } from './wsfe'

// ============================================================================
// HTTP hacia ARCA con TLS compatible (11/12/2026)
// ============================================================================
// El WSFEv1 de producción (servicios1.afip.gov.ar) negocia TLS con una clave
// Diffie-Hellman chica. El OpenSSL 3 de Linux (Vercel) la rechaza con el nivel
// de seguridad por defecto: `ERR_SSL_DH_KEY_TOO_SMALL`, y la prueba de
// conexión quedaba en «No se pudo conectar con ARCA». Homologación no tiene
// ese problema, por eso todo andaba en pruebas.
//
// Se baja el nivel de seguridad SOLO en estas llamadas (DEFAULT@SECLEVEL=1).
// El certificado del servidor se sigue verificando (rejectUnauthorized por
// defecto). El resto de la app usa el fetch normal.
// ============================================================================

const ARCA_TLS_CIPHERS = 'DEFAULT@SECLEVEL=1'

function headersToRecord(headers: RequestInit['headers']): Record<string, string> {
  const out: Record<string, string> = {}
  new Headers(headers ?? {}).forEach((value, key) => {
    out[key] = value
  })
  return out
}

export const arcaFetch: FetchLike = (url, init) => {
  // En los tests (Vitest) se usa el fetch global, que ellos reemplazan por un
  // mock: sin esto la suite fiscal saldría a la red real de ARCA.
  if (process.env.VITEST) return globalThis.fetch(url, init)
  return arcaHttpsFetch(url, init)
}

const arcaHttpsFetch: FetchLike = (url, init) =>
  new Promise<Response>((resolve, reject) => {
    const signal = init.signal ?? null
    const abortError = () => Object.assign(new Error('La llamada a ARCA se canceló'), { name: 'AbortError' })
    if (signal?.aborted) {
      reject(abortError())
      return
    }
    const body = typeof init.body === 'string' ? init.body : init.body == null ? undefined : String(init.body)
    const headers = headersToRecord(init.headers)
    if (body !== undefined) headers['content-length'] = String(Buffer.byteLength(body))

    const req = https.request(url, { method: init.method ?? 'GET', headers, ciphers: ARCA_TLS_CIPHERS }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('error', reject)
      res.on('end', () => {
        signal?.removeEventListener('abort', onAbort)
        resolve(new Response(Buffer.concat(chunks), { status: res.statusCode || 502 }))
      })
    })
    const onAbort = () => req.destroy(abortError())
    signal?.addEventListener('abort', onAbort, { once: true })
    req.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort)
      reject(err)
    })
    req.end(body)
  })
