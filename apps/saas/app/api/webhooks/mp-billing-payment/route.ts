/**
 * Webhook: «Pagar ahora» del plan mensual (cobro automático, etapa 3).
 *
 * Mercado Pago avisa un pago único hecho con la cuenta de TakeasyGO cuyo
 * external_reference es «billing-charge:<chargeId>». Si está aprobado, el
 * cobro queda pagado y se levanta la pausa por falta de pago.
 * Firma: la misma de los webhooks de plataforma (x-signature). Sin firma
 * válida → 401 y no se consulta a Mercado Pago.
 */

import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/mongoose'
import { getPlatformWebhookSecret } from '@/lib/mp-platform'
import { verifyMpSignature } from '@/lib/billing/mp-signature'
import { mpBillingFetch } from '@/lib/billing/mp-api'
import { applyManualBillingPayment, type MpPaymentLite } from '@/lib/billing/manual-payment'

export async function POST(request: NextRequest) {
  try {
    let secret: string
    try {
      secret = await getPlatformWebhookSecret()
    } catch {
      return NextResponse.json({ error: 'Webhook no configurado' }, { status: 500 })
    }
    const body = await request.json().catch(() => ({}))
    const type = body?.type ?? body?.topic
    if (type !== 'payment') return NextResponse.json({ received: true })

    const dataId = body?.data?.id
    if (!verifyMpSignature(request.headers.get('x-signature'), request.headers.get('x-request-id'), dataId, secret)) {
      return NextResponse.json({ error: 'Firma invalida' }, { status: 401 })
    }

    await connectDB()
    const payment = await mpBillingFetch<MpPaymentLite>('GET', `/v1/payments/${encodeURIComponent(String(dataId))}`)
    await applyManualBillingPayment(payment)
    return NextResponse.json({ received: true })
  } catch (error) {
    console.error('[webhook/mp-billing-payment]', (error as Error)?.message)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
