import crypto from 'crypto'

/**
 * Firma HMAC-SHA256 de los webhooks de Mercado Pago (x-signature + x-request-id).
 * Mismo algoritmo que app/api/webhooks/mp-subscription.
 */
export function verifyMpSignature(
  signatureHeader: string | null,
  requestId: string | null,
  dataId: string | number | null | undefined,
  secret: string,
): boolean {
  if (!signatureHeader || !requestId || dataId == null || !secret) return false
  const parts: Record<string, string> = {}
  for (const part of signatureHeader.split(',')) {
    const [key, value] = part.split('=')
    if (key && value) parts[key.trim()] = value.trim()
  }
  const { ts, v1 } = parts
  if (!ts || !v1) return false
  const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`
  const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex')
  try {
    return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(v1, 'hex'))
  } catch {
    return false
  }
}
