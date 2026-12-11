import { NextResponse } from 'next/server'
import { posRoute } from '@/lib/pos-online/route'
import { posRedemptionInbox } from '@/lib/club/redemption-flow'

// ============================================================================
// GET /api/[tenant]/pos/club/requests — bandeja «Canjes» del POS (10/12/2026)
// ============================================================================
// Canjes sin compra de la sede: «en el local» (el cliente avisó que llegó,
// ordenados por llegada), «preparando» (ya validados, venta a $0 abierta) y
// «guardados» (todavía no llegaron). Nombre y últimos 4 del celular para que
// la caja compare con la persona; nunca el código completo ni el celular.
// ============================================================================

export const GET = posRoute('orders.pay', async (ctx) => {
  return NextResponse.json(await posRedemptionInbox(ctx), { headers: { 'Cache-Control': 'no-store' } })
})
