import { NextResponse } from 'next/server'
import { posRoute, readPosBody } from '@/lib/pos-online/route'
import { PosError } from '@/lib/pos-online/errors'
import { toPosOrder } from '@/lib/pos-online/orderMapper'
import { findPosOrder } from '@/lib/pos-online/orderRepo'
import { assertDiscountable } from '@/lib/pos-online/discountService'
import { parsePriceAdjustInput } from '@/lib/pos-online/priceAdjust'
import { adjustOrderLines, adjustOrderPrice, removeOrderPriceAdjust } from '@/lib/pos-online/priceAdjustService'

// ============================================================================
// POST   /api/[tenant]/pos/orders/[id]/price-adjust — cobrar MÁS que la carta
//        (29/11/2026: pedidos de apps externas con otro precio).
//        { mode: 'unit', lineId, valueCents, reason, channel?, note? }
//            ⇒ precio nuevo por unidad de ese plato.
//        { mode: 'final', valueCents, reason, channel?, note? }
//            ⇒ importe final de toda la orden (la diferencia se reparte).
//        { lines: [{ lineId, valueCents, reason, channel?, note? }] }
//            ⇒ varios platos de una vez con un solo PIN (Mostrador al cobrar).
// DELETE /api/[tenant]/pos/orders/[id]/price-adjust?lineId= — vuelve al
//        precio de carta (ese plato, o toda la orden sin lineId).
// Cajero ⇒ PIN de encargado (lib/pos-online/priceAdjustService).
// ============================================================================

function optionalLineId(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || !/^[a-f0-9]{24}$/i.test(value)) throw PosError.validation('lineId inválido')
  return value
}

export const POST = posRoute('orders.pay', async (ctx, { id }) => {
  const order = await findPosOrder(ctx, id)
  assertDiscountable(order)
  const body = await readPosBody(ctx.request)
  if (Array.isArray(body.lines)) {
    if (body.lines.length === 0 || body.lines.length > 50) throw PosError.validation('Entre 1 y 50 platos por operación')
    const entries = (body.lines as unknown[]).map((raw) => {
      if (!raw || typeof raw !== 'object') throw PosError.validation('Precio por plato inválido')
      const line = raw as Record<string, unknown>
      const lineId = optionalLineId(line.lineId)
      if (!lineId) throw PosError.validation('Cada precio por plato necesita su lineId')
      return { lineId, input: parsePriceAdjustInput({ ...line, mode: 'unit' }) }
    })
    const { order: saved, addedCents } = await adjustOrderLines(ctx, order, entries)
    return NextResponse.json({ order: toPosOrder(saved), addedCents })
  }
  const input = parsePriceAdjustInput(body)
  const lineId = optionalLineId(body.lineId)
  if (input.mode === 'unit' && !lineId) throw PosError.validation('Falta el plato (lineId) para el precio por unidad')
  const { order: saved, addedCents } = await adjustOrderPrice(ctx, order, input, input.mode === 'unit' ? lineId : null)
  return NextResponse.json({ order: toPosOrder(saved), addedCents })
})

export const DELETE = posRoute('orders.pay', async (ctx, { id }) => {
  const order = await findPosOrder(ctx, id)
  const lineId = optionalLineId(new URL(ctx.request.url).searchParams.get('lineId'))
  const saved = await removeOrderPriceAdjust(ctx, order, lineId)
  return NextResponse.json({ order: toPosOrder(saved) })
})
