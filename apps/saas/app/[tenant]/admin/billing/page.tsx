import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { getAdminSession } from '@/lib/tenant-access'
import BillingPanel from '@/components/admin/BillingPanel'
import AutoBillingCard from '@/components/admin/AutoBillingCard'
import { PLAN_LABELS } from '@/lib/plans'
import { CreditCard } from 'lucide-react'
import type { Plan } from '@/lib/plans'

export default async function BillingPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await getAdminSession()
  const role = session?.user?.role
  if (role !== 'admin' && role !== 'superadmin') redirect('/')

  const headersList = await headers()
  const tenantSlug = headersList.get('x-tenant-slug')!

  await connectDB()

  const tenant = await Tenant.findOne({ slug: tenantSlug, isActive: true }).lean() as any
  if (!tenant) notFound()

  const sub = tenant.subscription ?? {}
  const supportWhatsapp = (process.env.ASSISTANT_SUPPORT_WHATSAPP ?? '').replace(/\D/g, '') || null
  // Cobro automático (rama automatico): el plan lo gestiona TakeasyGO; el
  // comercio solo autoriza el cobro. No se muestra el flujo viejo de suscripción.
  const autoCharge = tenant.billing?.autoCharge === true || tenant.billing?.hold?.active === true
  const sp = (await searchParams) ?? {}
  const justAuthorized = sp.autorizacion === 'ok'
  const justPaid = sp.pago === 'ok'

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500 pb-10">
      <div className="flex items-center gap-3">
        <div className="p-2.5 rounded-xl bg-primary/10">
          <CreditCard size={22} className="text-primary" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-foreground">Facturación</h1>
          <p className="text-xs text-muted-foreground font-medium">Gestioná tu plan y suscripción</p>
        </div>
      </div>

      {autoCharge ? (
        <AutoBillingCard
          tenantSlug={tenantSlug}
          planLabel={PLAN_LABELS[(tenant.plan ?? 'trial') as Plan] ?? String(tenant.plan)}
          defaultEmail={session?.user?.email ?? null}
          justAuthorized={justAuthorized}
          justPaid={justPaid}
          supportWhatsapp={supportWhatsapp}
        />
      ) : (
      <BillingPanel
        currentPlan={(tenant.plan ?? 'trial') as Plan}
        tenantSlug={tenantSlug}
        supportWhatsapp={supportWhatsapp}
        subscription={{
          status: sub.status ?? null,
          plan: sub.plan ?? null,
          nextBillingDate: sub.nextBillingDate ? new Date(sub.nextBillingDate).toISOString() : null,
        }}
      />
      )}
    </div>
  )
}
