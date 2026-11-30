import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import Order from '@/models/Order'
import WeeklyCommissionStatement from '@/models/WeeklyCommissionStatement'
import SystemAnnouncement from '@/models/SystemAnnouncement'
import { syncWeeklyStatements, loadTransferLock } from '@/lib/commission-weeks'
import { NextRequest, NextResponse } from 'next/server'

const CRON_SECRET = process.env.CRON_SECRET

/**
 * Cron de notificación semanal de comisiones.
 * Corre lunes y martes a las 09:00 UTC (06:00 ART).
 * - Lunes: se comienza a notificar la liquidación disponible y se recuerda que el martes es el día de pago (y que a las 00:00 se pausan transferencias si supera el límite).
 * - Martes (día de pago): se bloquea a las 00:00 si supera el umbral de $5.000 y se notifica que superó el límite. Se agradece el pago para avanzar.
 */
export async function GET(request: NextRequest) {
  try {
    const authHeader = request.headers.get('authorization')
    if (!CRON_SECRET || authHeader !== `Bearer ${CRON_SECRET}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    await connectDB()

    const now = new Date()

    // Calcular semana anterior (lunes a domingo)
    const dayOfWeek = now.getUTCDay() // 0=Sun, 1=Mon, 2=Tue
    const daysSinceMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1
    const thisMonday = new Date(Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - daysSinceMonday,
      0, 0, 0, 0
    ))
    const lastWeekStart = new Date(thisMonday.getTime() - 7 * 24 * 60 * 60 * 1000)
    const lastWeekEnd = new Date(thisMonday.getTime() - 1000)

    // Ejecutar lunes (1) y martes (2)
    if (dayOfWeek !== 1 && dayOfWeek !== 2) {
      return NextResponse.json({ success: true, skipped: true, reason: 'Not Monday or Tuesday', dayOfWeek })
    }

    const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0))

    const tenants = await Tenant.find({ isActive: true })
      .select('slug name timezone')
      .lean()

    let notified = 0
    let skipped = 0
    let failedClose = 0

    for (const tenant of tenants) {
      // Sincronizar statements para que el status y vencimiento estén actualizados
      try {
        await syncWeeklyStatements(tenant._id, { now, tz: (tenant as any).timezone || undefined })
      } catch (e) {
        console.error('[Cron:weekly-commission-notify] error syncWeeklyStatements tenant', tenant.slug, e)
      }

      // Buscar statement de la semana anterior
      const statement = await WeeklyCommissionStatement.findOne({
        tenantId: tenant._id,
        weekStart: lastWeekStart,
      }).lean()

      if (!statement) {
        // No hay statement: ¿hubo órdenes transfer la semana pasada?
        const transferOrders = await Order.countDocuments({
          tenantId: tenant._id,
          'payment.method': 'transfer',
          'payment.status': { $ne: 'cancelled' },
          'statusTimestamps.confirmedAt': { $gte: lastWeekStart, $lte: lastWeekEnd },
        })

        if (transferOrders > 0) {
          console.error(
            `[Cron:weekly-commission-notify] ALERTA: Tenant ${tenant.name} (${tenant._id}) ` +
            `tuvo ${transferOrders} órdenes transfer confirmadas la semana pasada ` +
            `(${lastWeekStart.toISOString()} — ${lastWeekEnd.toISOString()}), ` +
            `pero NO existe WeeklyCommissionStatement. El cierre del lunes falló.`
          )
          failedClose++
        }
        skipped++
        continue
      }

      // Si el statement ya está pagado, no notificar
      if (statement.status === 'pagado') {
        skipped++
        continue
      }

      // Calcular semanas anteriores pendientes
      const vencidos = await WeeklyCommissionStatement.aggregate([
        {
          $match: {
            tenantId: tenant._id,
            weekStart: { $lt: lastWeekStart },
            status: { $in: ['pendiente', 'vencido'] },
          },
        },
        {
          $group: {
            _id: null,
            countVencido: { $sum: 1 },
          },
        },
      ])

      const countVencido = vencidos[0]?.countVencido || 0
      const lockInfo = await loadTransferLock(tenant._id, (tenant as any).timezone || undefined)
      const isLocked = lockInfo.locked

      // Fechas para display
      const fmt = (d: Date) => `${d.getUTCDate()}/${d.getUTCMonth() + 1}/${d.getUTCFullYear()}`
      const semanaLabel = `${fmt(statement.weekStart)} — ${fmt(statement.weekEnd)}`

      const isTuesday = dayOfWeek === 2
      const title = isTuesday
        ? `Día de pago de comisiones — ${tenant.name}`
        : `Liquidación semanal disponible — ${tenant.name}`

      // Contenido adaptado: Lunes notifica disponibilidad y aviso de vencimiento martes 00:00; Martes notifica día de pago y bloqueo si superó límite
      let content = `<p>Hola <b>${tenant.name}</b>,</p>`

      if (isTuesday) {
        if (isLocked || statement.amount > 500_000 || countVencido > 0) {
          content += `<p style="color:#dc2626;">⚠ <b>Hoy martes es el día de pago.</b> Tus comisiones pendientes superaron el límite de $5.000, por lo que los pagos por transferencia se encuentran pausados hasta regularizar el saldo.</p>`
        } else {
          content += `<p><b>Hoy martes es el día de pago</b> de tu liquidación semanal de comisiones (${semanaLabel}).</p>`
        }
        content += `<p>Se agradece el pago para avanzar y continuar recibiendo pedidos por transferencia con total normalidad.</p>`
        content += `<p>Ingresá a tu panel para ver el monto exacto y pagar por Mercado Pago en un minuto. Apenas se acredita, las transferencias se habilitan solas.</p>`
        content += `<p><a href="/${tenant.slug}/admin/commissions" style="display:inline-block;margin-top:8px;padding:8px 16px;background:#6366f1;color:#fff;border-radius:8px;text-decoration:none;font-weight:700;font-size:13px;">Pagar comisiones</a></p>`
      } else {
        content += `<p>Tu cierre semanal de comisiones por transferencias (${semanaLabel}) ya está disponible.</p>`
        if (countVencido > 0) {
          content += `<p style="color:#dc2626;">⚠ Tenés <b>${countVencido} semana(s) anterior(es)</b> de comisiones sin pagar.</p>`
        }
        content += `<p><b>El día de pago es mañana martes.</b> Recordá que el mismo martes a las 00:00 se pausan los pagos por transferencia si el saldo supera los $5.000.</p>`
        content += `<p>Se agradece el pago para avanzar y continuar operando con normalidad.</p>`
        content += `<p>Ingresá a tu panel para ver el monto exacto y pagar por Mercado Pago en un minuto.</p>`
        content += `<p><a href="/${tenant.slug}/admin/commissions" style="display:inline-block;margin-top:8px;padding:8px 16px;background:#6366f1;color:#fff;border-radius:8px;text-decoration:none;font-weight:700;font-size:13px;">Ver mis comisiones</a></p>`
      }

      // Anti-duplicado del mismo día
      const existingAnnouncement = await SystemAnnouncement.findOne({
        title,
        status: 'published',
        publishedAt: { $gte: startOfToday },
        targetTenantIds: tenant._id,
      }).lean()

      if (existingAnnouncement) {
        skipped++
        continue
      }

      await SystemAnnouncement.create({
        title,
        content,
        type: 'alert',
        status: 'published',
        publishedAt: now,
        targetPlans: [],
        targetTenantIds: [tenant._id],
        readBy: [],
        acceptances: [],
        requiresConsent: false,
        expiresAt: new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000),
      })

      notified++
    }

    return NextResponse.json({
      success: true,
      timestamp: now.toISOString(),
      lastWeekStart: lastWeekStart.toISOString(),
      lastWeekEnd: lastWeekEnd.toISOString(),
      notified,
      skipped,
      failedClose,
      totalTenants: tenants.length,
    })
  } catch (error) {
    console.error('[Cron:weekly-commission-notify] Error:', error)
    return NextResponse.json(
      { error: 'Error ejecutando cron job', details: String(error) },
      { status: 500 }
    )
  }
}
  }
}
