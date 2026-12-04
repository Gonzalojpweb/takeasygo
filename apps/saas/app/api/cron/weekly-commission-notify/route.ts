import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import Order from '@/models/Order'
import WeeklyCommissionStatement from '@/models/WeeklyCommissionStatement'
import SystemAnnouncement from '@/models/SystemAnnouncement'
import { commissionableFilter, loadTransferLock, syncWeeklyStatements, TRANSFER_LOCK_THRESHOLD_CENTS, weekBounds, weekKeyOf } from '@/lib/commission-weeks'
import { addDaysToDateStr, DEFAULT_TIMEZONE, getDayAndMidnightInTimezone, getLocalDayAndMinutes, getTodayStrInTimezone } from '@/lib/restaurant-time'
import { NextRequest, NextResponse } from 'next/server'

const CRON_SECRET = process.env.CRON_SECRET

/**
 * Cron de notificación semanal de comisiones.
 * Corre lunes y martes a las 09:00 UTC (06:00 ART).
 * - Lunes: comienza a notificar la liquidación disponible y recuerda que el martes
 *   es el día de pago (a las 00:00 se pausan transferencias si supera $15.000).
 * - Martes (día de pago): sincroniza estados (vencida desde martes 00:00 local)
 *   y notifica que es el día de pago o que ya superó el límite y están pausadas.
 */
export async function GET(request: NextRequest) {
  try {
    const authHeader = request.headers.get('authorization')
    if (!CRON_SECRET || authHeader !== `Bearer ${CRON_SECRET}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    await connectDB()

    const now = new Date()
    const defaultDayOfWeek = getLocalDayAndMinutes(now, DEFAULT_TIMEZONE).day // 0=Sun, 1=Mon, 2=Tue

    // Ejecutar lunes (1) y martes (2)
    if (defaultDayOfWeek !== 1 && defaultDayOfWeek !== 2) {
      return NextResponse.json({ success: true, skipped: true, reason: 'Not Monday or Tuesday', dayOfWeek: defaultDayOfWeek })
    }

    const tenants = await Tenant.find({ isActive: true })
      .select('slug name timezone')
      .lean<Array<{ _id: import('mongoose').Types.ObjectId; slug: string; name: string; timezone?: string | null }>>()

    let notified = 0
    let skipped = 0
    let failedClose = 0
    let lastWeekStartIso: string | null = null
    let lastWeekEndIso: string | null = null

    for (const tenant of tenants) {
      const tz = tenant.timezone || DEFAULT_TIMEZONE
      const dayOfWeek = getLocalDayAndMinutes(now, tz).day
      if (dayOfWeek !== 1 && dayOfWeek !== 2) {
        skipped++
        continue
      }

      const previousKey = addDaysToDateStr(weekKeyOf(now, tz), -7)
      const { weekStart, weekEnd } = weekBounds(previousKey, tz)
      lastWeekStartIso ??= weekStart.toISOString()
      lastWeekEndIso ??= new Date(weekEnd.getTime() - 1000).toISOString()

      const startOfToday = getDayAndMidnightInTimezone(getTodayStrInTimezone(tz, now), tz).date

      // Sincronizar statements para que el status y vencimiento (martes 00:00 local) estén actualizados
      try {
        await syncWeeklyStatements(tenant._id, { now, tz })
      } catch (e) {
        console.error('[Cron:weekly-commission-notify] error syncWeeklyStatements tenant', tenant.slug, e)
      }

      // Buscar statement de la semana anterior (en timezone del comercio, igual que syncWeeklyStatements)
      const statement = await WeeklyCommissionStatement.findOne({
        tenantId: tenant._id,
        weekStart,
      }).lean()

      if (!statement) {
        // No hay statement: ¿hubo órdenes con comisión manual la semana pasada?
        const manualOrders = await Order.countDocuments(
          commissionableFilter(tenant._id, { createdAt: { $gte: weekStart, $lt: weekEnd } }),
        )

        if (manualOrders > 0) {
          console.error(
            `[Cron:weekly-commission-notify] ALERTA: Tenant ${tenant.name} (${tenant._id}) ` +
            `tuvo ${manualOrders} órdenes con comisión la semana pasada ` +
            `(${weekStart.toISOString()} — ${weekEnd.toISOString()}), ` +
            `pero NO existe WeeklyCommissionStatement. El cierre falló.`
          )
          failedClose++
        }
      }

      const lockInfo = await loadTransferLock(tenant._id, tz)
      const isLocked = lockInfo.locked
      const hasUnpaidLastWeek = !!statement && statement.status !== 'pagado'

      // Calcular semanas anteriores pendientes (distintas a la de la semana pasada)
      const vencidos = await WeeklyCommissionStatement.aggregate([
        {
          $match: {
            tenantId: tenant._id,
            weekStart: { $lt: weekStart },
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

      // Si no hay saldo sin pagar de la semana pasada, ni semanas anteriores pendientes, ni bloqueo activo: skip
      if (!hasUnpaidLastWeek && countVencido === 0 && !isLocked) {
        skipped++
        continue
      }

      // Fechas para display en hora local de Argentina/comercio
      const fmt = (d: Date) =>
        d.toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: tz })
      const semanaLabel = statement
        ? `${fmt(statement.weekStart)} — ${fmt(statement.weekEnd)}`
        : `${fmt(weekStart)} — ${fmt(new Date(weekEnd.getTime() - 1000))}`

      const isTuesday = dayOfWeek === 2
      const title = isTuesday
        ? `Día de pago de comisiones — ${tenant.name}`
        : `Liquidación semanal disponible — ${tenant.name}`

      const thresholdPesos = `$${(TRANSFER_LOCK_THRESHOLD_CENTS / 100).toLocaleString('es-AR')}`

      let content = `<p>Hola <b>${tenant.name}</b>,</p>`

      if (isTuesday) {
        if (isLocked) {
          content += `<p style="color:#dc2626;">⚠ <b>Hoy martes es el día de pago.</b> Tus comisiones vencidas superaron el límite de ${thresholdPesos}, por lo que los pagos por transferencia se encuentran pausados hasta regularizar el saldo.</p>`
        } else {
          content += `<p><b>Hoy martes es el día de pago</b> de tu liquidación semanal de comisiones (${semanaLabel}).</p>`
          if (countVencido > 0) {
            content += `<p style="color:#dc2626;">⚠ Tenés <b>${countVencido} semana(s) anterior(es)</b> de comisiones sin pagar.</p>`
          }
        }
        content += `<p>Se agradece el pago para avanzar y continuar recibiendo pedidos por transferencia con total normalidad.</p>`
        content += `<p>Ingresá a tu panel para ver el monto exacto y pagar por Mercado Pago en un minuto. Apenas se acredita, las transferencias se habilitan solas.</p>`
        content += `<p><a href="/${tenant.slug}/admin/commissions" style="display:inline-block;margin-top:8px;padding:8px 16px;background:#6366f1;color:#fff;border-radius:8px;text-decoration:none;font-weight:700;font-size:13px;">Pagar comisiones</a></p>`
      } else {
        if (hasUnpaidLastWeek) {
          content += `<p>Tu cierre semanal de comisiones (${semanaLabel}) ya está disponible.</p>`
        }
        if (countVencido > 0) {
          content += `<p style="color:#dc2626;">⚠ Tenés <b>${countVencido} semana(s) anterior(es)</b> de comisiones sin pagar.</p>`
        }
        if (isLocked) {
          content += `<p style="color:#dc2626;">⚠ Tus comisiones vencidas superan el límite de ${thresholdPesos}, por lo que los pagos por transferencia se encuentran pausados hasta regularizar el saldo.</p>`
        } else {
          content += `<p><b>El día de pago es mañana martes.</b> Recordá que el mismo martes a las 00:00 se pausan los pagos por transferencia si el saldo vencido supera los ${thresholdPesos}.</p>`
        }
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
      lastWeekStart: lastWeekStartIso,
      lastWeekEnd: lastWeekEndIso,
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
