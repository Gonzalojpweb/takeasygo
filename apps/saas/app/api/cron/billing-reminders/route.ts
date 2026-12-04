/**
 * Cron Job: cobro automático — ciclo del mes y aviso 24 h antes
 *
 * Rama automatico, 03/12/2026 (apps/saas/PLAN-COBRO-AUTOMATICO.md, etapa 1).
 * Para cada comercio con cobro automático encendido por el superadmin, asegura
 * el cobro del próximo vencimiento y, si faltan 24 h o menos, avisa una sola
 * vez a los admins (mail + anuncio en el panel). Etapa 3: además pausa los
 * comercios con el cobro impago pasadas las 48 h de gracia y bloquea el POS
 * cuando ya no quedan cajas ni mesas abiertas. Etapa 5: aplica (o revierte)
 * los descuentos de deudas hechos en ventas con Mercado Pago.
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
import { runBillingEnforcement } from '@/lib/billing/hold'
import { runCompensation } from '@/lib/billing/compensation'

export const maxDuration = 60

export async function GET(request: NextRequest) {
  const authError = await requireCronSecret(request)
  if (authError) return authError
  try {
    await connectDB()
    const now = new Date()
    const reminders = await runBillingReminders(now)
    // Etapa 5: aplicar descuentos de ventas pagadas ANTES de decidir pausas
    // (si un descuento saldó el plan, no se pausa).
    const compensation = await runCompensation(now)
    // Etapa 3: pausa por falta de pago (gracia de 48 h) y bloqueo del POS sin cajas ni mesas abiertas.
    const enforcement = await runBillingEnforcement(now)
    return NextResponse.json({ ok: true, reminders, compensation, enforcement })
  } catch (error) {
    console.error('[cron/billing-reminders]', (error as Error)?.message)
    return NextResponse.json({ error: 'Error ejecutando el cron' }, { status: 500 })
  }
}
