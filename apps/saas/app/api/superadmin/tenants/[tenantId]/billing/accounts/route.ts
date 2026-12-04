import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import { requireSuperAdmin } from '@/lib/apiAuth'
import { getIdentitySession } from '@/lib/tenant-access'
import { logAudit } from '@/lib/audit'
import { runAccountsCheck, validateMpAccounts } from '@/lib/billing/accounts'

// ============================================================================
// /api/superadmin/tenants/[tenantId]/billing/accounts — cuentas de Mercado Pago
// ============================================================================
// Cobro automático, etapa 4. Semáforo de TODAS las cuentas del comercio.
//   GET  → validación con lo guardado + última validación hecha.
//   POST → «Validar ahora»: prueba cada permiso contra Mercado Pago (marca y
//          avisa si alguno fue quitado) y guarda el resultado.
// Sin secretos en la respuesta.
// ============================================================================

type Params = { params: Promise<{ tenantId: string }> }
const FIELDS = '_id slug name mercadopago.isConfigured mpOAuth mpAccounts mpSplitGuard billing.accountsCheck'

async function lastCheck(tenantId: string) {
  const t = await Tenant.findById(tenantId).select('billing.accountsCheck').lean<{ billing?: { accountsCheck?: { checkedAt?: Date | null; live?: boolean; status?: string | null } } }>()
  const c = t?.billing?.accountsCheck
  return c?.checkedAt ? { checkedAt: new Date(c.checkedAt).toISOString(), live: c.live === true, status: c.status ?? null } : null
}

export async function GET(_request: NextRequest, { params }: Params) {
  const authError = await requireSuperAdmin()
  if (authError) return authError
  const { tenantId } = await params
  if (!mongoose.isValidObjectId(tenantId)) return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
  await connectDB()
  const tenant = await Tenant.findById(tenantId).select(FIELDS).lean<any>()
  if (!tenant) return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
  return NextResponse.json({ ...validateMpAccounts(tenant), lastCheck: await lastCheck(tenantId) }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: NextRequest, { params }: Params) {
  const authError = await requireSuperAdmin()
  if (authError) return authError
  const { tenantId } = await params
  if (!mongoose.isValidObjectId(tenantId)) return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
  await connectDB()
  const v = await runAccountsCheck(tenantId, { live: true })
  if (!v) return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 })
  const session = await getIdentitySession()
  await logAudit({
    tenantId,
    action: 'superadmin.billing.accounts.validate',
    entity: 'Tenant',
    entityId: tenantId,
    details: { status: v.status, usableCount: v.usableCount, total: v.total },
    request,
    userId: session?.user?.id ?? null,
    userName: session?.user?.name ?? 'Superadmin',
    userRole: 'superadmin',
  })
  return NextResponse.json({ ...v, lastCheck: await lastCheck(tenantId) })
}
