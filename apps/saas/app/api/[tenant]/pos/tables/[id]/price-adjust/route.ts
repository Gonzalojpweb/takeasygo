import { NextResponse } from 'next/server'
import { posRoute, readPosBody } from '@/lib/pos-online/route'
import { toPosOrder } from '@/lib/pos-online/orderMapper'
import { findPosTable, assertTablePosId } from '@/lib/pos-online/tableRepo'
import { parsePriceAdjustInput } from '@/lib/pos-online/priceAdjust'
import { adjustTablePrice, removeTablePriceAdjust } from '@/lib/pos-online/priceAdjustService'

// ============================================================================
// POST   /api/[tenant]/pos/tables/[id]/price-adjust — importe final MAYOR a la
//        carta para toda la cuenta de la mesa (29/11/2026, apps externas).
//        { mode: 'final', valueCents, reason, channel?, note? }
//        La diferencia se reparte entre las rondas sin cobrar por su importe y,
//        dentro de cada ronda, entre sus platos. Un solo PIN autoriza todo.
// DELETE /api/[tenant]/pos/tables/[id]/price-adjust — vuelve al precio de
//        carta en todas las rondas sin cobrar.
// ============================================================================

export const POST = posRoute('orders.pay', async (ctx, { id }) => {
  const tableId = assertTablePosId(id)
  await findPosTable(ctx, tableId)
  const input = parsePriceAdjustInput(await readPosBody(ctx.request))
  const { orders, addedCents } = await adjustTablePrice(ctx, tableId, input)
  return NextResponse.json({ orders: orders.map(toPosOrder), addedCents })
})

export const DELETE = posRoute('orders.pay', async (ctx, { id }) => {
  const tableId = assertTablePosId(id)
  await findPosTable(ctx, tableId)
  const orders = await removeTablePriceAdjust(ctx, tableId)
  return NextResponse.json({ orders: orders.map(toPosOrder) })
})
