import { NextResponse } from 'next/server'
import Influencer from '@/models/Influencer'
import { influencerRows, STATUS_LABEL } from '@/lib/influencers/service'
import { influencerErrorResponse, superadminActor } from '@/lib/influencers/http'

// GET — CSV con todos los comercios atribuidos (para conciliar pagos).
const cell = (v: unknown) => {
  const s = String(v ?? '')
  return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export async function GET() {
  const ctx = await superadminActor()
  if (!ctx.ok) return ctx.response
  try {
    const list = await Influencer.find({}).select('name code').lean<any[]>()
    const lines = [['Influencer', 'Código', 'Comercio', 'Slug', 'Plan', 'Origen', 'Registrado', 'Estado', 'Implementación', '% comisión', 'Comisión ($)', 'Dólar', 'Comisión (USD)', 'Pago', 'Pagado el', 'Medio', 'Referencia'].join(';')]
    for (const inf of list) {
      for (const r of await influencerRows(inf._id, { forSuperadmin: true }) as any[]) {
        lines.push([
          inf.name, inf.code, r.business, r.slug, r.plan, r.source === 'manual' ? 'Asignado por TakeasyGO' : r.source === 'lead' ? 'Formulario de precios' : 'Link',
          new Date(r.registeredAt).toISOString().slice(0, 10), STATUS_LABEL[r.status as keyof typeof STATUS_LABEL],
          r.implementation ? (r.implementation.amountCents / 100).toFixed(2) : '', r.commission?.percent ?? '',
          r.commission ? (r.commission.amountCents / 100).toFixed(2) : '', r.commission?.usdRate ?? '',
          r.commission ? (r.commission.usdCents / 100).toFixed(2) : '', r.payout?.status === 'paid' ? 'Pagado' : r.payout ? 'A pagar' : '',
          r.payout?.paidAt ? new Date(r.payout.paidAt).toISOString().slice(0, 10) : '', r.payout?.method ?? '', r.payout?.reference ?? '',
        ].map(cell).join(';'))
      }
    }
    return new NextResponse('﻿' + lines.join('\n'), {
      headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="influencers-${new Date().toISOString().slice(0, 10)}.csv"` },
    })
  } catch (err) {
    return influencerErrorResponse(err, 'export')
  }
}
