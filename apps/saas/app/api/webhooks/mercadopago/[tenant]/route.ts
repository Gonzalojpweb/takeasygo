import crypto from 'crypto'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/mongoose'
import Order from '@/models/Order'
import Reservation from '@/models/Reservation'
import Tenant from '@/models/Tenant'
import PaymentNotification from '@/models/PaymentNotification'
import ProcessedWebhookEvents from '@/models/ProcessedWebhookEvents'
import SecurityAlertThrottle from '@/models/SecurityAlertThrottle'
import { decrypt, safeDecrypt } from '@/lib/crypto'
import { escapeHtml } from '@/lib/email'
import { MercadoPagoConfig, Payment } from 'mercadopago'
import { NextRequest, NextResponse } from 'next/server'
import { injectOrderToPOS } from '@/lib/pos/inject-order'
import { addPointsFromOrder, processRewardDeduction, revertRewardRedemptions } from '@/lib/loyalty'
import { confirmOrderPayment } from '@/lib/sync-layer'
import { maybeNotifySyncLayerStatus } from '@/lib/order-side-effects'
import { sendReservationConfirmation } from '@/lib/reservationNotifications'
import PushSubscription from '@/models/PushSubscription'
import webpush from 'web-push'
import { sendAdminPushNotification } from '@/lib/push'
import { finalizeHiddenRewardClaims } from '@/lib/hidden-rewards'
import { findMpAccountById, getActiveMpAccount, resolveWebhookProcessAccount } from '@/lib/mercadopago'
import type { ResolvedMpAccount } from '@/lib/mercadopago'
import { isFlagEnabled, FLAGS } from '@/lib/feature-flags'
import { captureCheckoutCompletedFromOrder } from '@/lib/events-server'
import { getPlatformWebhookSecret } from '@/lib/mp-platform'
import { sanitizeMpPayment } from '@/lib/mp-payment-sanitize'

try {
  webpush.setVapidDetails(
    'mailto:clickandthink1@gmail.com',
    process.env.VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!
  )
} catch {
  // Sin VAPID en el ambiente: Next importa todas las rutas al build y
  // setVapidDetails revienta sin claves — no debe romper el build.
}

const WEBHOOK_TIMESTAMP_TOLERANCE_MS = 5 * 60 * 1000 // ±5 minutes

/**
 * Verifica la firma HMAC-SHA256 que MercadoPago envía en el header x-signature.
 */
function verifyMercadoPagoSignature(
  signatureHeader: string | null,
  requestId: string | null,
  dataId: string | number | null | undefined,
  secret: string
): { valid: boolean; ts?: string } {
  if (!signatureHeader || !requestId || dataId == null) return { valid: false }

  const parts: Record<string, string> = {}
  for (const part of signatureHeader.split(',')) {
    const [key, value] = part.split('=')
    if (key && value) parts[key.trim()] = value.trim()
  }

  const { ts, v1 } = parts
  if (!ts || !v1) return { valid: false }

  const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`
  const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex')

  try {
    const valid = crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(v1, 'hex'))
    return { valid, ts }
  } catch {
    return { valid: false }
  }
}

/**
 * Envía alerta when security events occur. Fire-and-forget.
 * Rate limit en DB (no in-memory: Vercel no comparte memoria entre instancias).
 * Máx 1 email por (tenant, tipo de alerta) cada 60 min.
 */
const ALERT_EMAIL = 'takeasygo.latam@gmail.com'
const ALERT_COOLDOWN_MS = 60 * 60 * 1000

async function sendSecurityAlert(tenantSlug: string, message: string, details: Record<string, any>) {
  try {
    console.warn(`[SECURITY ALERT][${tenantSlug}] ${message}`, details)

    // Rate limit en DB: atomic check-and-set
    const key = `${tenantSlug}:${message.slice(0, 60)}`
    const now = new Date()
    const throttled = await SecurityAlertThrottle.findOneAndUpdate(
      { key, lastSentAt: { $gt: new Date(now.getTime() - ALERT_COOLDOWN_MS) } },
      { $setOnInsert: { key, lastSentAt: now } },
      { upsert: false }
    ).lean()
    if (throttled) return // aún dentro del cooldown

    // Marcar como enviada (insert o update)
    await SecurityAlertThrottle.updateOne(
      { key },
      { $set: { lastSentAt: now }, $setOnInsert: { key } },
      { upsert: true }
    )

    const { sendEmail } = await import('@/lib/email')
    const detailsHtml = Object.entries(details)
      .map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#6b6460;font-size:13px;">${escapeHtml(k)}</td><td style="padding:4px 0;color:#0d0b0a;font-size:13px;font-family:monospace;">${escapeHtml(typeof v === 'object' ? JSON.stringify(v) : String(v))}</td></tr>`)
      .join('')

    try {
      await sendEmail(
        ALERT_EMAIL,
        `[Takeasygo][Seguridad] ${tenantSlug}: ${message}`,
        `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:32px;">
          <h2 style="color:#0d0b0a;font-size:18px;margin:0 0 4px;">Alerta de seguridad — Webhook MP</h2>
          <p style="color:#6b6460;font-size:14px;margin:0 0 16px;"><strong>Tenant:</strong> ${escapeHtml(tenantSlug)}</p>
          <p style="color:#0d0b0a;font-size:14px;margin:0 0 16px;">${escapeHtml(message)}</p>
          <table style="border-collapse:collapse;margin:0 0 16px;">${detailsHtml}</table>
          <p style="color:#b0aaa6;font-size:12px;margin:0;">Alerta automática. Máximo 1 email por tenant cada 60 minutos.</p>
        </div>`
      )
    } catch (emailErr) {
      // Si el email falla, liberar la marca para poder reintentar
      console.error(`[SECURITY ALERT] Email falló, liberando marca de rate limit:`, emailErr)
      await SecurityAlertThrottle.updateOne(
        { key },
        { $set: { lastSentAt: new Date(0) } }
      ).catch(() => {})
    }
  } catch {
    // never throw
  }
}

/**
 * Builds a deduplicated list of candidate accounts to try for signature verification.
 * Order: hintAccount first, then active, then remaining accounts from mpAccounts[].
 */
function buildCandidateAccounts(
  tenant: any,
  hintAccount: ResolvedMpAccount | null,
  activeAccount: ResolvedMpAccount | null
): ResolvedMpAccount[] {
  const candidates: ResolvedMpAccount[] = []
  const seenIds = new Set<string>()

  if (hintAccount) {
    candidates.push(hintAccount)
    seenIds.add(hintAccount.accountId)
  }

  if (activeAccount && !seenIds.has(activeAccount.accountId)) {
    candidates.push(activeAccount)
    seenIds.add(activeAccount.accountId)
  }

  for (const acc of tenant.mpAccounts ?? []) {
    const accId = acc._id?.toString() ?? ''
    if (!seenIds.has(accId)) {
      candidates.push({
        accountId: accId,
        accessToken: acc.accessToken,
        publicKey: acc.publicKey,
        webhookSecret: acc.webhookSecret,
        oauthAccessToken: acc.oauthAccessToken ?? null,
        oauthIsConnected: !!acc.oauthIsConnected,
        oauthExpiresAt: acc.oauthExpiresAt ?? null,
        commissionPercent: null,
        label: acc.label,
      })
      seenIds.add(accId)
    }
  }

  if (!seenIds.has('legacy')) {
    const legacy = getActiveMpAccount(tenant)
    if (legacy && legacy.accountId === 'legacy') {
      candidates.push(legacy)
    }
  }

  return candidates
}

/**
 * Lee el pago en MercadoPago con la primera cuenta que pueda verlo: token
 * manual y, si no, el del split. Devuelve también la cuenta que lo leyó.
 */
async function fetchPaymentFromAccounts(accounts: ResolvedMpAccount[], mpPaymentId: string) {
  for (const account of accounts) {
    const tokens = [account.accessToken, account.oauthAccessToken].filter((t): t is string => !!t)
    for (const enc of tokens) {
      try {
        const paymentClient = new Payment(new MercadoPagoConfig({ accessToken: decrypt(enc) }))
        const paymentData = await paymentClient.get({ id: mpPaymentId })
        if (paymentData?.id != null) return { paymentData, account }
      } catch {
        // este token no ve el pago (o no descifra): probar el siguiente
      }
    }
  }
  return null
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ tenant: string }> }
) {
  const { tenant: tenantSlug } = await params
  const traceId = `wh_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const clientIp = request.headers.get('x-forwarded-for') || 'unknown'

  try {
    await connectDB()

    // ── 0. Parse body first (needed for type check) ─────────────────────────
    const body = await request.json()

    // Solo nos interesan pagos por ahora
    if (body.type !== 'payment') {
      return NextResponse.json({ received: true })
    }

    const mpPaymentId = String(body.data?.id)

    // ── 1. Firma HMAC — primero, antes de tocar DB ─────────────────────────
    const tenant = await Tenant.findOne({ slug: tenantSlug }).lean() as any
    if (!tenant) {
      console.warn(`[Webhook MP][${traceId}] Tenant not found: ${tenantSlug}`)
      return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
    }

    const signatureHeader = request.headers.get('x-signature')
    const requestId = request.headers.get('x-request-id')

    // ── 1. Dedup por request-id — ANTES de HMAC (evita DoS) ─────────────────
    if (requestId) {
      const alreadyProcessed = await ProcessedWebhookEvents.findOne({ requestId })
      if (alreadyProcessed) {
        console.info(`[Webhook MP][${traceId}] Duplicate request-id, skip | tenant=${tenantSlug} | requestId=${requestId}`)
        return NextResponse.json({ received: true, note: 'Duplicate' })
      }
    }

    // ── 2. Resolve hint account from ?account= (may be absent — MP strips it) ─
    const urlAccount = request.nextUrl.searchParams.get('account')
    let hintAccount: ResolvedMpAccount | null = null
    if (urlAccount) {
      hintAccount = findMpAccountById(tenant, urlAccount)
      if (!hintAccount) {
        console.warn(`[Webhook MP][${traceId}] ?account=${urlAccount} not found in tenant.mpAccounts`)
      }
    }
    const activeAccount = getActiveMpAccount(tenant)

    // ── 3. Try-all-secrets: iterate every account's webhookSecret ─────────────
    //    Constant-time: try ALL candidates, don't early-return on first match.
    //    This eliminates dependency on ?account= being preserved by MP.
    const candidates = buildCandidateAccounts(tenant, hintAccount, activeAccount)
    if (candidates.length === 0) {
      return NextResponse.json({ error: 'Webhook no configurado' }, { status: 401 })
    }

    let sigValid = false
    let sigTs: string | undefined
    let accountForSecret: ResolvedMpAccount | null = null

    for (const candidate of candidates) {
      try {
        const secret = decrypt(candidate.webhookSecret)
        const result = verifyMercadoPagoSignature(signatureHeader, requestId, mpPaymentId, secret)
        // Always check — accumulate matches (constant-time: don't break on first)
        if (result.valid) {
          sigValid = true
          sigTs = result.ts
          accountForSecret = candidate
        }
      } catch {
        // Decryption failed for this candidate, try next
      }
    }

    // ── 3b. Firma de la app de TakeasyGO (07/12/2026) ─────────────────────
    //    Los cobros con split se crean con el token OAuth de la app de
    //    TakeasyGO, y MercadoPago firma esas notificaciones con el secreto de
    //    la APP (no con el del comercio). Antes se rechazaban todas. Con esta
    //    firma no sabemos la cuenta: se resuelve más abajo leyendo el pago con
    //    los tokens de las cuentas de ESTE comercio.
    let platformSigned = false
    if (!sigValid) {
      try {
        const platformSecret = await getPlatformWebhookSecret()
        const result = verifyMercadoPagoSignature(signatureHeader, requestId, mpPaymentId, platformSecret)
        if (result.valid) {
          sigValid = true
          sigTs = result.ts
          platformSigned = true
        }
      } catch {
        // sin secreto de plataforma configurado: se mantiene el rechazo
      }
    }

    if (!sigValid || (!accountForSecret && !platformSigned)) {
      console.warn(`[Webhook MP][${traceId}] Firma inválida en todas las cuentas | tenant=${tenantSlug} | mpId=${mpPaymentId} | ip=${clientIp} | candidates=${candidates.map(c => c.accountId).join(',')}`)
      sendSecurityAlert(tenantSlug, 'Firma webhook inválida (todas las cuentas)', {
        mpPaymentId, ip: clientIp, candidateIds: candidates.map(c => c.accountId), traceId,
      })
      return NextResponse.json({ error: 'Firma invalida' }, { status: 401 })
    }

    console.info(`[Webhook MP][${traceId}] Signature verified | tenant=${tenantSlug} | mpId=${mpPaymentId} | matchedAccount=${accountForSecret?.accountId ?? 'app-tgo'}`)

    // ── 2. Timestamp replay — ±5 min, antes de tocar DB ────────────────────
    if (sigTs) {
      const tsAge = Date.now() - Number(sigTs) * 1000
      if (Math.abs(tsAge) > WEBHOOK_TIMESTAMP_TOLERANCE_MS) {
        console.warn(`[Webhook MP][${traceId}] Timestamp fuera de ventana | tenant=${tenantSlug} | ts=${sigTs} | age=${tsAge}ms | ip=${clientIp}`)
        sendSecurityAlert(tenantSlug, 'Timestamp webhook fuera de ventana', {
          mpPaymentId, ts: sigTs, ageMs: tsAge, ip: clientIp, traceId,
        })
        return NextResponse.json({ error: 'Timestamp fuera de ventana' }, { status: 401 })
      }
    }

    // ── 3. Idempotencia por mpPaymentId (ya existente) ──────────────────────
    const existingNotification = await PaymentNotification.findOne({
      mpId: mpPaymentId,
      tenantId: tenant._id,
      processed: true
    })
    if (existingNotification) {
      return NextResponse.json({ received: true, note: 'Duplicate' })
    }

    // ── 5. Sanitizar mpPaymentId antes de SDK ───────────────────────────────
    if (!/^\d+$/.test(mpPaymentId)) {
      console.warn(`[Webhook MP][${traceId}] mpPaymentId inválido (no numérico) | tenant=${tenantSlug} | mpId=${mpPaymentId}`)
      return NextResponse.json({ error: 'ID de pago inválido' }, { status: 400 })
    }

    // ── 6. Obtener data de Mercado Pago ─────────────────────────────────────
    //    Firma de una cuenta: se lee con esa cuenta. Firma de la app TGO: se
    //    prueba con las cuentas de este comercio (pista, activa, resto) hasta
    //    que una lo encuentre. Un pago de otro comercio no se puede leer con
    //    estos tokens, así que no se puede colar.
    const fetched = await fetchPaymentFromAccounts(
      accountForSecret ? [accountForSecret] : candidates,
      mpPaymentId,
    )
    if (!fetched) {
      console.warn(`[Webhook MP][${traceId}] Ninguna cuenta del comercio pudo leer el pago | tenant=${tenantSlug} | mpId=${mpPaymentId}`)
      return NextResponse.json({ error: 'Pago no encontrado' }, { status: 500, headers: { 'Retry-After': '60' } })
    }
    const { paymentData } = fetched
    accountForSecret = fetched.account
    const externalRef = paymentData.external_reference || ''
    const safePayment = sanitizeMpPayment(paymentData)

    // ── 7. Registrar request-id para dedup futura ───────────────────────────
    if (requestId) {
      await ProcessedWebhookEvents.create({ requestId, createdAt: new Date() })
        .catch(err => console.warn(`[Webhook MP][${traceId}] Failed to save dedup record:`, err.message))
    }

    // ── 8. Resolver cuenta desde Order (fuente de verdad) ───────────────────
    let resolvedAccountId: string | null = null
    let orderIdForLog: string | null = null
    let orderLocationId: string | null = null
    if (!externalRef.startsWith('reserva_')) {
      const order = await Order.findOne({ orderNumber: externalRef, tenantId: tenant._id })
        .select('payment.mpAccountId orderNumber locationId')
        .lean()
      if (order) {
        resolvedAccountId = (order as any).payment?.mpAccountId ?? null
        orderIdForLog = order.orderNumber
        orderLocationId = order.locationId ? String(order.locationId) : null
      }
    }

    // ── 8b. Validación sede (flag mp.perLocation + mpMode perLocation) ─────
    //    Cuando el modo es perLocation, toda orden debe tener locationId.
    //    Sin sede no se puede determinar a qué cuenta MP corresponde.
    if (
      isFlagEnabled(tenant, FLAGS.MP_PER_LOCATION) &&
      tenant.mpMode === 'perLocation' &&
      !externalRef.startsWith('reserva_') &&
      orderIdForLog &&
      !orderLocationId
    ) {
      console.warn(`[Webhook MP][${traceId}] Orden sin locationId en modo perLocation | tenant=${tenantSlug} | order=${orderIdForLog}`)
      sendSecurityAlert(tenantSlug, 'Orden sin locationId en modo perLocation MP', {
        orderId: orderIdForLog, mpPaymentId, tenantSlug, traceId,
      })
      return NextResponse.json({ received: true, note: 'Order missing locationId — manual review needed' }, { status: 422 })
    }

    // ── 9. Cruzar ?account= con Order (hint vs reality) ─────────────────────
    if (resolvedAccountId && urlAccount && urlAccount !== resolvedAccountId) {
      console.warn(`[Webhook MP][${traceId}] ?account=${urlAccount} DIFIERE de Order.mpAccountId=${resolvedAccountId} | tenant=${tenantSlug} | order=${orderIdForLog}`)
      sendSecurityAlert(tenantSlug, '?account= difiere de Order.mpAccountId', {
        urlAccount, resolvedAccountId, orderId: orderIdForLog, mpPaymentId, ip: clientIp, traceId,
      })
    } else if (urlAccount && urlAccount === resolvedAccountId) {
      console.info(`[Webhook MP][${traceId}] ?account= coincide con Order | tenant=${tenantSlug} | order=${orderIdForLog}`)
    } else if (!urlAccount) {
      console.info(`[Webhook MP][${traceId}] Sin ?account= (legacy) | tenant=${tenantSlug} | order=${orderIdForLog}`)
    }

    // ── 10. Resolver cuenta final para procesar ─────────────────────────────
    //    Fuente de verdad = Order.payment.mpAccountId (ver lib/mercadopago.ts).
    //    NO se re-resuelve por el ?account= ni por el modo/config actual del
    //    tenant: un external_reference manipulado o un cambio de config no
    //    redirigen el pago a otra cuenta.
    const accountDecision = resolveWebhookProcessAccount({
      tenant,
      orderMpAccountId: resolvedAccountId,
      orderNumber: orderIdForLog,
      signatureMatchedAccount: accountForSecret,
      urlAccount,
    })

    if (accountDecision.status === 'orphan') {
      // Order.mpAccountId references deleted account — permanent config error
      // 200 + alert: retrying won't fix a deleted account
      console.warn(`[Webhook MP][${traceId}] Order.mpAccountId=${accountDecision.accountId} NO existe en tenant.mpAccounts | tenant=${tenantSlug} | order=${orderIdForLog}`)
      sendSecurityAlert(tenantSlug, 'Order.mpAccountId huérfano — revisión manual requerida', {
        resolvedAccountId: accountDecision.accountId, orderId: orderIdForLog, mpPaymentId, tenantSlug, traceId,
      })
      return NextResponse.json({ received: true, note: 'Account not found — manual review needed' })
    }

    const processAccount = accountDecision.account
    // processAccount is guaranteed non-null here: try-all-secrets already matched a signature

    console.info(`[Webhook MP][${traceId}] Processing | tenant=${tenantSlug} | mpId=${mpPaymentId} | order=${orderIdForLog} | accountId=${processAccount.accountId}`)

    // Aplicar defaults para tenants creados antes de pointsConfig
    if (!tenant.pointsConfig) {
      tenant.pointsConfig = {
        enabled: true,
        mode: 'fixed_per_currency',
        pointsPerCurrency: 0.1,
        pointsPercentage: 10,
        pointsPerOrder: 0,
        minOrderForPoints: 0,
        pointsRedemptionValue: 10,
        redemptionEnabled: true,
      }
    }

    // ── 11. Transacción ACID (fallback a writes individuales si standalone) ──
    let session: mongoose.ClientSession | null = null
    let useTransaction = true
    try {
      session = await mongoose.startSession()
    } catch {
      console.warn(`[Webhook MP][${traceId}] startSession() failed — standalone mode, no transactions | tenant=${tenantSlug}`)
      useTransaction = false
    }

    try {
      // Snapshot post-commit de checkout_completed: se toma dentro de txBody
      // (por si withTransaction reintenta, el último intento pisa el valor) y
      // se emite SOLO después de que la transacción confirme.
      let confirmedOrder: InstanceType<typeof Order> | null = null
      // previousStatus del snapshot: estado de la orden ANTES de la mutación
      // (gate becameCompleted — criterio único en lib/events-server.ts).
      let confirmedOrderPrevStatus: string | undefined = undefined

      const txBody = async () => {
        // A. Registrar la notificación
        const notification = await PaymentNotification.findOneAndUpdate(
          { mpId: mpPaymentId, tenantId: tenant._id },
          {
            topic: body.type,
            payload: safePayment,
            processed: false
          },
          { upsert: true, new: true, session }
        )

        // B. Lógica de Negocio: Actualizar Orden o Reserva
        if (externalRef.startsWith('reserva_')) {
          const reservaId = externalRef.replace('reserva_', '')
          const reservation = await Reservation.findOne({ _id: reservaId, tenantId: tenant._id }).session(session)

          if (reservation) {
            reservation.payment.mercadopagoId = mpPaymentId
            reservation.payment.status = paymentData.status as any

            // Misma race condition que las órdenes: si el webhook llega antes
            // de que preference guarde la cuenta, la persistimos ahora.
            if (!reservation.payment.mpAccountId && processAccount.accountId && processAccount.accountId !== 'legacy') {
              reservation.payment.mpAccountId = processAccount.accountId
            }

            if (paymentData.status === 'approved') {
              reservation.status = 'confirmed'
              reservation.payment.status = 'approved'
            } else if (['rejected', 'cancelled'].includes(paymentData.status!)) {
              reservation.payment.status = 'rejected'
            }

            await reservation.save({ session })
            notification.reservationId = reservation._id as any
          }
        } else {
          // Asumimos que es una Orden (external_reference = orderNumber)
          const order = await Order.findOne({ orderNumber: externalRef, tenantId: tenant._id }).session(session)

          if (order) {
            order.payment.status = paymentData.status as any
            order.payment.mercadopagoData = safePayment as any
            order.payment.mercadopagoId = mpPaymentId

            // ── Persist mpAccountId if Order doesn't have it yet (race condition fix) ──
            //    When create-preference saves mpAccountId AFTER preference.create(),
            //    the webhook can arrive before the save. Try-all-secrets already identified
            //    the correct account from the signature — persist it now.
            if (!order.payment.mpAccountId && processAccount.accountId && processAccount.accountId !== 'legacy') {
              order.payment.mpAccountId = processAccount.accountId
              console.info(`[Webhook MP][${traceId}] Persisted mpAccountId=${processAccount.accountId} to order ${order.orderNumber} (was null)`)
            }

            if (paymentData.status === 'approved') {
              // prev del ORDER status, capturado antes de mutar (criterio único)
              confirmedOrderPrevStatus = order.status
              if (order.status === 'awaiting_payment') {
                order.status = 'confirmed'
              }

              if (order.customer?.phoneHash) {
                if (order.rewardItems && order.rewardItems.length > 0) {
                  await processRewardDeduction(order, tenant, session ?? undefined)
                }
                await addPointsFromOrder(order, tenant, session ?? undefined)
              }

              // ── Inyección POS (fire-and-forget) ──────────────────────────
              if (tenant.posIntegration?.enabled) {
                setImmediate(() => {
                  injectOrderToPOS(order._id.toString(), tenant).catch(err =>
                    console.error('[POS inject] Error asíncrono:', err)
                  )
                })
              }

              // ── SyncLayer: confirmar orden + notificar venta ──────────
              setImmediate(() => {
                confirmOrderPayment(order, tenant).catch(err =>
                  console.error('[sync-layer] confirmOrderPayment error:', err)
                )
              })
            } else if (['rejected', 'cancelled'].includes(paymentData.status!)) {
              order.status = 'cancelled'
              await revertRewardRedemptions(order, tenant, session ?? undefined)
            }

            await order.save({ session })

            if (paymentData.status === 'approved' && order.status === 'confirmed') {
              confirmedOrder = order
            }

            // SyncLayer: si el pago se rechazó/canceló, el POS Online debe
            // soltar el pedido que estaba esperando confirmación (el confirm
            // aprobado ya lo hace vía confirmOrderPayment).
            if (['rejected', 'cancelled'].includes(paymentData.status!)) {
              setImmediate(() => maybeNotifySyncLayerStatus({ order, tenant }))
            }

            // Consumir hidden reward claims (idempotente)
            if (paymentData.status === 'approved' && order.status === 'confirmed') {
              finalizeHiddenRewardClaims(order._id, order.customer?.phoneHash).catch(() => {})
            }

            // ── Push notification al consumidor (fire-and-forget) ──────────
            if (paymentData.status === 'approved' && 'clientToken' in order && order.clientToken) {
              const clientToken = order.clientToken
              const orderNum = order.orderNumber
              const tSlug = tenant.slug
              setImmediate(async () => {
                try {
                  const sub = await PushSubscription.findOne({ clientToken }).lean() as any
                  if (sub) {
                    await webpush.sendNotification(
                      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
                      JSON.stringify({
                        title: `✅ Pedido confirmado #${orderNum}`,
                        body: 'Tocá para ver el seguimiento de tu pedido',
                        icon: '/tgoicon-192.png',
                        badge: '/tgoicon-192.png',
                        url: `/${tSlug}/tracking/${orderNum}`,
                      })
                    )
                  }
              } catch (err) {
                if ((err as any)?.statusCode === 410) {
                  await PushSubscription.deleteOne({ clientToken }).catch(() => {})
                }
                console.error('[webhook] Consumer push error:', (err as Error)?.message)
              }
            })
          }

          // ── Push notification a admins (fire-and-forget) ──────────
          if (paymentData.status === 'approved') {
            setImmediate(async () => {
              try {
                await sendAdminPushNotification(
                  tenant._id.toString(),
                  tenant.plan ?? 'trial',
                  tenant.name,
                  tenant.slug,
                  order.orderNumber,
                  order.payment.baseTotal ?? 0,
                  order.customer?.name ?? 'Cliente',
                  order.locationId?.toString()
                )
              } catch (err) {
                console.error('[webhook] Admin push error:', (err as Error)?.message)
              }
            })
          }

          notification.orderId = order._id as any
          }
        }

        // C. Marcar notificación como exitosa
        notification.processed = true
        notification.processedAt = new Date()
        await notification.save(useTransaction && session ? { session } : {})
      }

      if (useTransaction && session) {
        await session.withTransaction(txBody)
      } else {
        // Standalone mode: execute without transaction (best-effort)
        await txBody()
      }

      // checkout_completed recién confirmado → emitir post-commit
      // (gate becameCompleted + dedup atómico por orderId: reintentos no duplican)
      if (confirmedOrder) {
        captureCheckoutCompletedFromOrder(confirmedOrder, tenant._id, confirmedOrderPrevStatus).catch(err =>
          console.error(`[Webhook MP][${traceId}] checkout_completed event error:`, err)
        )
      }

      if (externalRef.startsWith('reserva_') && paymentData.status === 'approved') {
        const reservaId = externalRef.replace('reserva_', '')
        const reservation = await Reservation.findById(reservaId).lean()
        if (reservation && !reservation.notifications?.confirmationSent) {
          const loc = reservation.locationId ? await (await import('@/models/Location')).default.findById(reservation.locationId).lean() : null
          const locDoc = loc as {
            name?: string
            spaces?: Array<{ _id?: unknown; name: string }>
          } | null
          const spaceName = locDoc?.spaces?.find(
            s => String(s._id) === String(reservation.spaceId)
          )?.name
          sendReservationConfirmation(
            {
              reservationNumber: reservation.reservationNumber,
              name: safeDecrypt(reservation.name),
              phone: safeDecrypt(reservation.phone),
              email: reservation.email || undefined,
              clientToken: reservation.clientToken || undefined,
              date: reservation.date,
              time: reservation.time,
              partySize: reservation.partySize,
              notes: reservation.notes || '',
              status: 'confirmed',
              paymentAmountCents: reservation.payment?.amount || 0,
              spaceName,
            },
            { name: tenant.name, slug: tenant.slug },
            locDoc?.name || undefined,
            tenant._id.toString(),
            reservation.locationId?.toString()
          ).catch(e => console.error('[webhook] reservation confirmation error:', e))
          await Reservation.updateOne(
            { _id: reservaId },
            { $set: { 'notifications.confirmationSent': true } }
          )
        }
      }

      return NextResponse.json({ received: true })
    } catch (txError: any) {
      console.error(`[Webhook MP][${traceId}] Error en transacción tenant ${tenantSlug}, mpId ${mpPaymentId}:`, txError.message || txError)

      await PaymentNotification.updateOne(
        { mpId: mpPaymentId, tenantId: tenant._id },
        { error: txError.message || String(txError) }
      ).catch(() => {})

      return NextResponse.json(
        { error: 'Error interno en persistencia' },
        { status: 500, headers: { 'Retry-After': '10' } }
      )
    } finally {
      if (session) await session.endSession()
    }

  } catch (error: any) {
    console.error(`[Webhook MP][${traceId}] Error general tenant ${tenantSlug}:`, error.message || error)
    return NextResponse.json(
      { error: 'Error al procesar webhook' },
      { status: 500, headers: { 'Retry-After': '30' } }
    )
  }
}
