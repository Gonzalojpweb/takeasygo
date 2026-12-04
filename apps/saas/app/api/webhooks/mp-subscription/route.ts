import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import { getPlatformMPClient, getPlatformWebhookSecret, type BillablePlan } from '@/lib/mp-platform'
import { notifyPlanChange } from '@/lib/notify-plan-change'
import { applyBillingAuthorizedPayment, applyBillingPreapproval, BILLING_EXTERNAL_PREFIX } from '@/lib/billing/subscription'
import { mpBillingFetch, type MpAuthorizedPayment, type MpPreapproval } from '@/lib/billing/mp-api'

/**
 * Verifica la firma HMAC-SHA256 del webhook de MercadoPago.
 * Mismo algoritmo que el webhook de pagos por orden.
 */
function verifySignature(
  signatureHeader: string | null,
  requestId: string | null,
  dataId: string | number | null | undefined,
  secret: string
): boolean {
  if (!signatureHeader || !requestId || dataId == null) return false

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

export async function POST(request: NextRequest) {
  try {
    // Leer webhook secret desde DB
    let webhookSecret: string
    try {
      webhookSecret = await getPlatformWebhookSecret()
    } catch {
      return NextResponse.json({ error: 'Webhook no configurado' }, { status: 500 })
    }

    const body = await request.json()

    // Eventos de suscripción: cambios de estado (preapproval) y, desde el
    // cobro automático (rama automatico), cada cobro mensual (authorized_payment).
    if (body.type !== 'subscription_preapproval' && body.type !== 'subscription_authorized_payment') {
      return NextResponse.json({ received: true })
    }

    const signatureHeader = request.headers.get('x-signature')
    const requestId = request.headers.get('x-request-id')
    const dataId = body.data?.id

    const isValid = verifySignature(signatureHeader, requestId, dataId, webhookSecret!)
    if (!isValid) {
      return NextResponse.json({ error: 'Firma invalida' }, { status: 401 })
    }

    await connectDB()

    // Cobro automático: cada cobro mensual de la suscripción.
    if (body.type === 'subscription_authorized_payment') {
      const ap = await mpBillingFetch<MpAuthorizedPayment>('GET', `/authorized_payments/${encodeURIComponent(String(dataId))}`)
      await applyBillingAuthorizedPayment(ap)
      return NextResponse.json({ received: true })
    }

    // Obtener el preapproval de MP
    const { preApproval } = await getPlatformMPClient()
    const sub = await preApproval.get({ id: dataId })

    const externalRef = (sub as any).external_reference ?? ''
    // Cobro automático («billing:<tenantId>»): se resuelve acá y NO toca el
    // plan. Va antes del flujo viejo, que espera «<tenantId>:<plan>».
    if (typeof externalRef === 'string' && externalRef.startsWith(BILLING_EXTERNAL_PREFIX)) {
      await applyBillingPreapproval({ ...(sub as any), id: String((sub as any).id ?? dataId) } as MpPreapproval)
      return NextResponse.json({ received: true })
    }
    // formato: "{tenantId}:{plan}"
    const [tenantId, planKey] = externalRef.split(':')
    if (!tenantId || !planKey) {
      return NextResponse.json({ received: true })
    }

    const tenant = await Tenant.findById(tenantId)
    if (!tenant) return NextResponse.json({ received: true })

    const subStatus = (sub as any).status as string
    const oldPlan = (tenant as any).plan as string

    // Calcular próxima fecha de facturación
    const nextBilling = (sub as any).next_payment_date
      ? new Date((sub as any).next_payment_date)
      : null

    if (subStatus === 'authorized') {
      tenant.plan = planKey as BillablePlan
      tenant.subscription = {
        preapprovalId: dataId,
        status: 'authorized',
        plan: planKey as BillablePlan,
        nextBillingDate: nextBilling,
        lastUpdated: new Date(),
      }
    } else if (subStatus === 'paused') {
      tenant.subscription.status = 'paused'
      tenant.subscription.lastUpdated = new Date()
    } else if (subStatus === 'cancelled') {
      tenant.subscription.status = 'cancelled'
      tenant.subscription.lastUpdated = new Date()
      tenant.plan = 'try'
    }

    await tenant.save()

    // Notificar a los admins del tenant si el plan cambió
    if (oldPlan !== (tenant as any).plan) {
      notifyPlanChange(
        tenantId,
        (tenant as any).name || 'Tu restaurante',
        (tenant as any).slug || '',
        oldPlan as any,
        (tenant as any).plan as any,
      ).catch(e => console.error('[webhook/mp-subscription] notifyPlanChange error:', e))
    }

    return NextResponse.json({ received: true })
  } catch (error) {
    console.error('[webhook/mp-subscription]', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
