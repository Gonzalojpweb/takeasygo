import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import mongoose from 'mongoose'
import Order from '@/models/Order'
import FiscalDocument from '@/models/FiscalDocument'
import FiscalControllerJob from '@/models/FiscalControllerJob'
import { logAudit } from '@/lib/audit'
import { posRoute, readPosBody } from '@/lib/pos-online/route'
import { PosError } from '@/lib/pos-online/errors'
import { toPosOrder, recomputeOrderTotals, type SaasOrderItemDraft } from '@/lib/pos-online/orderMapper'
import { findPosOrder, assertPosId, type PosOrderDoc } from '@/lib/pos-online/orderRepo'
import { requireManagerApproval } from '@/lib/pos-online/approval'
import { recordPartsInOpenRegister } from '@/lib/pos-online/cashRecorder'
import { findOpenRegister } from '@/lib/pos-online/cashRepo'
import { resolvePosRole } from '@/lib/pos-online/permissions'
import { allocateRefund, netPosPayments, parseRefundLines, planRefund } from '@/lib/pos-online/refunds'
import { syncOrderConsumptionSafe } from '@/lib/inventory/sales'
import { syncReferralsForOrder } from '@/lib/referrals'
import { runAfterResponse } from '@/lib/after-response'
import { isVoidReason, VOID_REASON_LABELS } from '@takeasygo/business'
import { documentSummary, issuePartialCreditNoteForOrder } from '@/lib/fiscal/issue'
import { enqueueFiscalTicket } from '@/lib/fiscal/ticket'
import { creditNoteForControllerRefund } from '@/lib/fiscal/controller'
import type { IOrderRefund } from '@/models/Order'
import type { PaymentMethod } from '@takeasygo/types'

// ============================================================================
// POST /api/[tenant]/pos/orders/[id]/refund — devolver PLATOS de una venta
// cobrada (29/11/2026). La anulación total sigue siendo /void.
// ============================================================================
// Body: { lines: [{ lineId, quantity }], reason, note?, method? }
//   · reason: los mismos motivos que la anulación (error de carga, el cliente
//     se fue, reclamo, otro). `method`: con qué medio se devuelve (si la venta
//     se cobró con uno solo, ese).
// Reglas (las mismas que /void):
//   · solo ventas cobradas en el POS y no anuladas; con la caja abierta.
//   · cajero ⇒ PIN de encargado; encargado o admin ⇒ aprobación implícita.
//   · si la venta tiene un comprobante EN CURSO (factura pendiente en ARCA o
//     en la impresora fiscal) no se devuelve: primero se resuelve, para que la
//     nota de crédito quede asociada a un comprobante emitido.
// Efectos: baja las líneas (total neto), registra la DEVOLUCIÓN en la caja
// (el efectivo baja el arqueo; el resto queda en el Z por medio), devuelve
// los insumos, recalcula referidos y emite la NOTA DE CRÉDITO PARCIAL si la
// venta estaba facturada (electrónica o impresora fiscal). Si ARCA no
// responde, la NC queda en reintento: la devolución no se frena.
// ============================================================================

const MAX_NOTE = 200

type RefundableOrder = PosOrderDoc & {
  _id: mongoose.Types.ObjectId
  status: string
  total: number
  updatedAt: Date
  posPayments?: { posId: string; method: string; amount: number }[] | null
  posRefunds?: IOrderRefund[] | null
  voided?: { at: Date } | null
}

const PENDING_CONTROLLER = ['pending', 'claimed', 'sending', 'unknown']

async function assertNoInvoiceInFlight(tenantId: string, orderId: mongoose.Types.ObjectId): Promise<void> {
  const tid = new mongoose.Types.ObjectId(tenantId)
  const invoice = await FiscalDocument.findOne({ tenantId: tid, idempotencyKey: `invoice:${String(orderId)}` }).select('status').lean<{ status: string }>()
  if (invoice && invoice.status !== 'authorized' && invoice.status !== 'rejected') {
    throw PosError.conflict('La factura de esta venta todavía no está autorizada por ARCA. Esperá a que se autorice (o resolvela en Facturación) y devolvé después.')
  }
  const job = await FiscalControllerJob.findOne({ tenantId: tid, idempotencyKey: `controller:invoice:${String(orderId)}` }).select('status').lean<{ status: string }>()
  if (job && PENDING_CONTROLLER.includes(job.status)) {
    throw PosError.conflict('El comprobante de esta venta está en curso en la impresora fiscal. Resolvelo en Facturación y devolvé después.')
  }
}

export const POST = posRoute<{ tenant: string; id: string }>('orders.pay', async (ctx, params) => {
  const posId = assertPosId(params.id)
  const body = await readPosBody<{ lines?: unknown; reason?: unknown; note?: unknown; method?: unknown }>(ctx.request)

  const request = parseRefundLines(body.lines)
  if (!isVoidReason(body.reason)) throw PosError.validation('Elegí el motivo de la devolución')
  const reason = body.reason
  const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, MAX_NOTE) : null
  if (reason === 'other' && !note) throw PosError.validation('Con motivo «Otro» contá qué pasó')
  const method = typeof body.method === 'string' && body.method ? body.method : null

  const order = (await findPosOrder(ctx, posId)) as unknown as RefundableOrder
  if (order.voided) throw PosError.conflict('La venta ya está anulada')
  const parts = order.posPayments ?? []
  if (parts.length === 0) throw PosError.conflict('La venta no está cobrada: quitá los platos desde el pedido')

  const register = await findOpenRegister(ctx)
  if (!register) throw PosError.conflict('Abrí la caja para registrar la devolución')

  await assertNoInvoiceInFlight(ctx.tenantId, order._id)

  const plan = planRefund(order.items as SaasOrderItemDraft[], request)
  if (plan.items.length === 0 || recomputeOrderTotals(plan.items).total <= 0) {
    throw PosError.validation('Para devolver todo usá «Anular y devolver»: anula la venta entera con su nota de crédito')
  }
  const net = netPosPayments(parts, order.posRefunds)
  const allocation = allocateRefund(net, method, plan.amount)

  const approval = await requireManagerApproval(
    ctx,
    'order.refund',
    `Devolver platos de una venta cobrada (${VOID_REASON_LABELS[reason]}) necesita la aprobación de un encargado`
  )

  const refundId = randomUUID()
  const now = new Date()
  const refund: IOrderRefund = {
    refundId,
    at: now,
    by: ctx.user.id,
    byRole: resolvePosRole(ctx.user.role) ?? 'unknown',
    approvedBy: approval.approvedBy,
    viaPin: approval.viaPin,
    reason,
    note,
    amount: plan.amount,
    lines: plan.lines,
    parts: allocation,
    registerPosId: String(register.posId),
    creditNote: null,
  }
  const { subtotal, total, baseTotal } = recomputeOrderTotals(plan.items)

  // Concurrencia optimista: dos devoluciones a la vez no pisan las líneas.
  const updated = await Order.findOneAndUpdate(
    { tenantId: ctx.tenantId, locationId: ctx.locationId, posId, updatedAt: order.updatedAt, voided: { $exists: false }, 'posPayments.0': { $exists: true } },
    { $set: { items: plan.items, subtotal, total, 'payment.baseTotal': baseTotal }, $push: { posRefunds: refund } },
    { new: true }
  )
    .lean()
    .exec()
  if (!updated) throw PosError.conflict('La venta cambió mientras se procesaba la devolución. Revisala y volvé a intentar.', `posId=${posId}`)

  // Devolución en la caja: una por parte del cobro, con clave determinística.
  await recordPartsInOpenRegister(ctx, {
    orderPosId: `${posId}~ref~${refundId.slice(0, 8)}`,
    parts: allocation.map((p) => ({ posId: p.partPosId, method: p.method as PaymentMethod, amount: p.amount })),
    type: 'refund',
    source: 'void',
    baseReason: `Devolución parcial — ${VOID_REASON_LABELS[reason]}`,
    approvedBy: approval.approvedBy,
    movementPosId: (part) => `refund:${refundId}:${part.posId}`,
  })

  // Inventario: los insumos de lo devuelto vuelven (sync compara la orden de hoy).
  await syncOrderConsumptionSafe(updated as never)
  runAfterResponse('referidos (devolución parcial POS)', () => syncReferralsForOrder(updated as never))

  // Nota de crédito parcial: impresora fiscal o factura electrónica (nunca las dos).
  let fiscalNotice: string | null = null
  let creditNote: ReturnType<typeof documentSummary> | null = null
  let creditRef: IOrderRefund['creditNote'] = null
  try {
    const out = await creditNoteForControllerRefund({
      tenantId: ctx.tenantId,
      orderId: String(order._id),
      refundId,
      lines: plan.lines,
      parts: allocation,
      userId: ctx.user.id,
    })
    if (out.kind === 'queued') {
      fiscalNotice = 'Nota de crédito enviada a la impresora fiscal.'
      creditRef = { kind: 'controller', id: String(out.job._id) }
    }
  } catch (err) {
    fiscalNotice = err instanceof Error ? err.message : 'Revisá el comprobante en Facturación.'
    console.error('[pos/refund] impresora fiscal:', err)
  }
  if (!creditRef) {
    try {
      const nc = await issuePartialCreditNoteForOrder({ tenantId: ctx.tenantId, orderId: order._id, refundId, lines: plan.lines, userId: ctx.user.id })
      if (nc) {
        creditNote = documentSummary(nc)
        creditRef = { kind: 'electronic', id: String(nc._id) }
        if (nc.status === 'authorized') await enqueueFiscalTicket(nc).catch(() => undefined)
        else fiscalNotice = 'La nota de crédito quedó pendiente de ARCA: se reintenta sola.'
      }
    } catch (err) {
      fiscalNotice = err instanceof Error ? err.message : 'La nota de crédito quedó pendiente: revisala en Facturación.'
      console.error('[pos/refund] nota de crédito parcial:', err)
    }
  }

  let saved = updated
  if (creditRef) {
    const withRef = await Order.findOneAndUpdate(
      { _id: order._id, 'posRefunds.refundId': refundId },
      { $set: { 'posRefunds.$.creditNote': creditRef } },
      { new: true }
    )
      .lean()
      .exec()
    if (withRef) saved = withRef
  }

  await logAudit({
    tenantId: ctx.tenantId,
    action: 'pos.order.refund',
    entity: 'Order',
    entityId: posId,
    details: {
      posId,
      refundId,
      amount: plan.amount,
      totalBefore: order.total,
      total,
      lines: plan.lines.map((l) => ({ lineId: l.lineId, name: l.name, quantity: l.quantity, amount: l.amount })),
      parts: allocation.map((p) => ({ method: p.method, amount: p.amount })),
      reason,
      note,
      approvedBy: approval.approvedBy,
      viaPin: approval.viaPin,
      registerPosId: String(register.posId),
      creditNote: creditRef,
    },
    request: ctx.request,
    userId: ctx.user.id,
    userRole: ctx.user.role,
  })

  return NextResponse.json({ order: toPosOrder(saved as never), refundId, amount: plan.amount, creditNote, fiscalNotice })
})
