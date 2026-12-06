// ============================================================================
// POST /api/internal/search-tokens — huellas del índice ciego de clientes
// ============================================================================
// Para el Sync Layer (POS), que no tiene la clave de cifrado: igual que
// /internal/encrypt y /internal/decrypt, la clave nunca sale del SaaS.
//   { customers: [{ name, phone, email }] } → { tokens: string[][] }   (al guardar)
//   { query: "jose 1234" }                  → { tokens: string[] }     (al buscar)
// Las huellas son irreversibles (HMAC): no permiten recuperar los datos.
// Acceso: secreto interno compartido (Bearer) + límite de pedidos.
// ============================================================================

import { NextRequest, NextResponse } from 'next/server'
import { rateLimit } from '@/lib/rateLimit'
import { logAudit } from '@/lib/audit'
import { hasInternalSecretConfigured, matchesInternalBearer } from '@/lib/internal-secret'
import { customerQueryTokens, customerSearchTokens } from '@/lib/search/blind-index'

const MAX_CUSTOMERS = 50
const MAX_LEN = 200

const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, MAX_LEN) : '')

export async function POST(request: NextRequest) {
  if (!hasInternalSecretConfigured()) {
    console.error('[internal/search-tokens] INTERNAL_API_SECRET not configured')
    return NextResponse.json({ error: 'Service unavailable' }, { status: 503 })
  }
  if (!matchesInternalBearer(request.headers.get('authorization'))) {
    await logAudit({
      tenantId: null,
      action: 'internal_search_tokens_unauthorized',
      entity: 'internal',
      details: { reason: 'Invalid or missing internal secret' },
      request,
    })
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const ip = request.headers.get('x-forwarded-for') ?? request.headers.get('x-real-ip') ?? 'unknown'
  const callerId = request.headers.get('x-caller-id') || ip
  const rl = await rateLimit(`internal-search-tokens:${callerId}`, 300, 60_000)
  if (!rl.success) return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 })

  let body: { customers?: unknown; query?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  if (typeof body.query === 'string') {
    return NextResponse.json({ tokens: customerQueryTokens(body.query.slice(0, MAX_LEN)) })
  }
  if (Array.isArray(body.customers)) {
    if (body.customers.length === 0 || body.customers.length > MAX_CUSTOMERS) {
      return NextResponse.json({ error: `customers: entre 1 y ${MAX_CUSTOMERS}` }, { status: 400 })
    }
    const tokens = body.customers.map((c) => {
      const o = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>
      return customerSearchTokens({ name: str(o.name), phone: str(o.phone), email: str(o.email) })
    })
    return NextResponse.json({ tokens })
  }
  return NextResponse.json({ error: 'query o customers es obligatorio' }, { status: 400 })
}
