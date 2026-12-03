/**
 * Cron Job: cobro automático — ciclo del mes y aviso 24 h antes
 *
 * Rama automatico, 03/12/2026 (apps/saas/PLAN-COBRO-AUTOMATICO.md, etapa 1).
 * Para cada comercio con cobro automático encendido por el superadmin, asegura
 * el cobro del próximo vencimiento y, si faltan 24 h o menos, avisa una sola
 * vez a los admins (mail + anuncio en el panel). No cobra nada.
 *
 * URL: /api/cron/billing-reminders
 * Método: GET (header Authorization: Bearer CRON_SECRET)
 * Frecuencia: cada hora (vercel.json). El aviso sale en la primera corrida
 * dentro de las 24 h previas al vencimiento.
 */

import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/mongoose'
import { requireCronSecret } from '@/lib/apiAuth'
import { runBillingReminders } from '@/lib/billing/reminders'

export const maxDuration = 60

export async function GET(request: NextRequest) {
  const authError = await requireCronSecret(request)
  if (authError) return authError
  try {
    await connectDB()
    const result = await runBillingReminders(new Date())
    return NextResponse.json({ ok: true, ...result })
  } catch (error) {
    console.error('[cron/billing-reminders]', (error as Error)?.message)
    return NextResponse.json({ error: 'Error ejecutando el cron' }, { status: 500 })
  }
}
