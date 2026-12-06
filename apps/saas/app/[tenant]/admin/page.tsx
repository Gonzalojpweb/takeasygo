import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import { headers, cookies } from 'next/headers'
import { notFound } from 'next/navigation'
import { Sparkles, ChevronRight, UtensilsCrossed, Tag, CreditCard } from 'lucide-react'
import type { Types } from 'mongoose'
import { cn } from '@/lib/utils'
import type { Plan } from '@/lib/plans'
import { PLAN_LABELS, PLAN_COLORS } from '@/lib/plans'
import OnboardingChecklist from '@/components/admin/OnboardingChecklist'
import { storefrontBaseFor } from '@/lib/storefront/templates'
import { getVertical } from '@/lib/verticals'
import Link from 'next/link'

// Widgets del dashboard: reciben el /summary prefetcheado y siguen al selector de sede
import DashboardWidgets from '@/components/admin/dashboard/DashboardWidgets'
import TodayByChannel from '@/components/admin/dashboard/TodayByChannel'
import { isPremiumPlan } from '@/lib/plans'

function PlanBanner({ plan, trialOrderCount, tenantSlug }: { plan: Plan; trialOrderCount?: number; tenantSlug: string }) {
  if (isPremiumPlan(plan) || plan === 'anfitrion') return null

  if (plan === 'trial') {
    const count = trialOrderCount ?? 0
    const isReady = count >= 30
    return (
      <div className={cn(
        'flex items-center gap-3 px-5 py-3 rounded-2xl border text-sm font-medium',
        PLAN_COLORS.trial
      )}>
        <Sparkles size={16} className="shrink-0" />
        {isReady ? (
          <>
            <span className="flex-1">Procesaste 30 pedidos. Tu Informe ICO de Contexto está listo.</span>
            <a href={`/${tenantSlug}/admin/ico`} className="flex items-center gap-1 text-xs font-bold shrink-0 opacity-80 hover:opacity-100">
              Ver Informe <ChevronRight size={12} />
            </a>
          </>
        ) : (
          <>
            <span className="flex-1">Trial activo — {count} de 30 pedidos para tu Informe ICO.</span>
            <span className="flex items-center gap-1 text-xs font-bold shrink-0 opacity-60">
              {30 - count} restantes
            </span>
          </>
        )}
      </div>
    )
  }

  const messages: Record<'try' | 'buy', { text: string; cta: string }> = {
    try: {
      text: `Estás en el plan ${PLAN_LABELS.try}. Accedé a reportes, múltiples sedes y más.`,
      cta: 'Ver planes',
    },
    buy: {
      text: `Estás en el plan ${PLAN_LABELS.buy}. Desbloqueá analytics avanzados e ICO completo con Premium.`,
      cta: 'Saber más',
    },
  }

  const msg = messages[plan as 'try' | 'buy']

  return (
    <div className={cn(
      'flex items-center gap-3 px-5 py-3 rounded-2xl border text-sm font-medium',
      PLAN_COLORS[plan]
    )}>
      <Sparkles size={16} className="shrink-0" />
      <span className="flex-1">{msg.text}</span>
      <span className="flex items-center gap-1 text-xs font-bold shrink-0 opacity-80 hover:opacity-100 cursor-pointer">
        {msg.cta} <ChevronRight size={12} />
      </span>
    </div>
  )
}

export default async function AdminDashboard() {
  const headersList = await headers()
  const tenantSlug = headersList.get('x-tenant-slug')

  // Minimal query: only plan, logo, and userName needed for layout
  await connectDB()
  const tenant = await Tenant.findOne({ slug: tenantSlug, isActive: true })
    .select('plan branding.logoUrl onboarding features.posEnabled vertical storefrontTemplate flags')
    .lean<{
      _id: Types.ObjectId
      plan: Plan
      branding: { logoUrl: string }
      features?: { posEnabled?: boolean }
      onboarding?: { status?: 'none' | 'draft' | 'pending_review' | 'approved' | 'rejected' } | null
    }>()
  if (!tenant) notFound()

  if (tenant.onboarding && tenant.onboarding.status !== 'none' && tenant.onboarding.status !== 'approved') {
    const { redirect } = await import('next/navigation')
    redirect(`/${tenantSlug}/admin/onboarding/estado`)
  }

  const plan: Plan = tenant.plan ?? 'try'

  // Get userName from auth session for ICOWidget personalization
  let userName = ''
  let role: string | undefined
  let noAccess = false
  try {
    const { getAdminSession } = await import('@/lib/tenant-access')
    const session = await getAdminSession()
    userName = session?.user?.name ?? session?.user?.email ?? ''
    role = session?.user?.role
    noAccess = !session
  } catch {
    // auth may fail in some contexts, fallback to empty
  }
  // PR 3 multi-marca (S4): sin acceso a este comercio no se muestra el tablero
  // (antes dependía solo del layout).
  if (noAccess) {
    const { redirect } = await import('next/navigation')
    redirect(`/${tenantSlug}/admin/login`)
  }

  // El jefe de cocina no opera ventas: su inicio es Inventario.
  if (role === 'kitchen_lead') {
    const { redirect } = await import('next/navigation')
    redirect(`/${tenantSlug}/admin/inventario`)
  }

  // Fetch consolidated dashboard data (single request replaces 9 individual fetches)
  let summary: any = null
  try {
    const cookieStore = await cookies()
    const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000'
    const res = await fetch(`${baseUrl}/api/${tenantSlug}/admin/dashboard/summary`, {
      headers: { cookie: cookieStore.toString() },
      next: { revalidate: 30 },
    })
    if (res.ok) summary = await res.json()
  } catch {
    // Summary fetch failed — components will fall back to individual fetches
  }

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 pb-10">
      <PlanBanner plan={plan} tenantSlug={tenantSlug!} />

      <OnboardingChecklist
        tenantId={tenant._id}
        tenantSlug={tenantSlug!}
        logoUrl={tenant.branding?.logoUrl ?? ''}
        storeBase={storefrontBaseFor(tenant as never)}
        gastronomic={getVertical((tenant as { vertical?: string | null }).vertical).gastronomic}
      />

      {/* Welcome Banner */}
      <div className="relative overflow-hidden rounded-2xl bg-slate-900 text-white p-6">
        <div className="relative z-10 max-w-xl">
          <h2 className="text-xl font-semibold tracking-tight">Panel de control</h2>
          <p className="text-slate-400 text-sm mt-1" suppressHydrationWarning>
            Resumen operativo · {new Date().toLocaleDateString('es-AR')}
          </p>
        </div>
        <div className="absolute right-0 top-0 h-full w-1/2 bg-gradient-to-l from-primary/10 to-transparent pointer-events-none" />
      </div>

      {/* Hoy por canal: App (SaaS) separada de Salón y Mostrador (POS). */}
      <TodayByChannel
        tenantId={String(tenant._id)}
        posEnabled={Boolean(tenant.features?.posEnabled)}
        showRevenue={role === 'admin' || role === 'manager' || role === 'superadmin'}
      />

      <DashboardWidgets tenantSlug={tenantSlug!} userName={userName} initialSummary={summary}>
        {/* Quick Actions */}
        <div className="rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 p-5 text-white">
          <p className="text-sm font-medium text-white/80 mb-3">Acciones de Gestión</p>
          <div className="flex flex-wrap gap-3">
            <Link href={`/${tenantSlug}/admin/menu`} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 transition-colors text-sm font-medium backdrop-blur-sm">
              <UtensilsCrossed size={16} />
              Gestionar Menú
            </Link>
            <Link href={`/${tenantSlug}/admin/promotions`} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 transition-colors text-sm font-medium backdrop-blur-sm">
              <Tag size={16} />
              Promociones
            </Link>
            <Link href={`/${tenantSlug}/admin/billing`} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 transition-colors text-sm font-medium backdrop-blur-sm">
              <CreditCard size={16} />
              Control de Caja
            </Link>
            <Link href={`/${tenantSlug}/admin/reports`} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 transition-colors text-sm font-medium backdrop-blur-sm">
              <CreditCard size={16} />
              Ver Reportes
            </Link>
          </div>
        </div>
      </DashboardWidgets>
    </div>
  )
}
