import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/mongoose'
import { logAudit } from '@/lib/audit'
import { generateSettlements, previousWeek } from '@/lib/network/settlements'

const CRON_SECRET = process.env.CRON_SECRET

/**
 * Liquidación semanal de la red de beneficios (lunes 08:30 UTC = 05:30 ART).
 *
 * Emite la liquidación de la semana que cerró (lunes a domingo, hora
 * Argentina) para cada comercio receptor con canjes sin liquidar, y evalúa su
 * deuda (suspende o reactiva solo la recepción de la red). Es lo mismo que el
 * botón «Generar liquidación» del superadmin, que sigue disponible.
 * Idempotente: un canje entra en una sola liquidación.
 */
export async function GET(request: NextRequest) {
  if (!CRON_SECRET || request.headers.get('authorization') !== `Bearer ${CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    await connectDB()
    const periodStart = previousWeek().start
    const result = await generateSettlements({ periodStart, actorName: 'Cierre automático' })
    if (result.settlements > 0) {
      await logAudit({ tenantId: null, userName: 'Cierre automático', userRole: 'system', action: 'network.settlements_generated', entity: 'network', details: { periodStart: periodStart.toISOString(), ...result } })
    }
    return NextResponse.json({ success: true, periodStart: periodStart.toISOString(), ...result })
  } catch (error) {
    console.error('[Cron:network-settlements]', error)
    return NextResponse.json({ error: 'Error ejecutando la liquidación de la red' }, { status: 500 })
  }
}
