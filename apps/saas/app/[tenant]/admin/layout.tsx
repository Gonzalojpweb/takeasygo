import CommissionAlertCenter from '@/components/admin/commissions/CommissionAlertCenter'
import { loadCommissionWeeks, summarizeAlerts, type CommissionAlerts } from '@/lib/commission-weeks'
import { canPayCommissions, canViewCommissions } from '@/lib/commission-access'
import { Toaster } from '@/components/ui/sonner'
import PoweredByTakeasy from '@/components/PoweredByTakeasy'
import { getAdminSession } from '@/lib/tenant-access'
import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import AdminSidebar from '@/components/admin/AdminSidebar'
import { resolveModules } from '@/lib/verticals'
import NetworkMember from '@/models/NetworkMember'
import DesktopSidebar from '@/components/admin/DesktopSidebar'
import AdminTopBar from '@/components/admin/AdminTopBar'
import NotificationBell from '@/components/admin/NotificationBell'
import BrandSwitcher from '@/components/admin/BrandSwitcher'
import { getMyOrganizations, rememberLastBrand, switcherBrands, type SwitcherBrand } from '@/lib/organizations/me'
import { getOrgAccessMode } from '@/lib/org-access'
import { getAccessMode } from '@/lib/access-central'
import AdminPWAProvider from '@/components/admin/AdminPWAProvider'
import AdminPushBanner from '@/components/admin/AdminPushBanner'
import { SystemAnnouncementBanner } from '@/components/admin/SystemAnnouncementBanner'
import { ComplianceAlertBanner } from '@/components/admin/compliance/ComplianceAlertBanner'
import { ComplianceBlockModal } from '@/components/admin/compliance/ComplianceBlockModal'
import NudgeFeed from '@/components/admin/nudges/NudgeFeed'
import MobileNav from '@/components/MobileNav'
import PosReturnBarWrapper from '@/components/PosReturnBarWrapper'
import TeoAssistant from '@/components/admin/TeoAssistant'
import AdminLocationProviderWrapper from './AdminLocationProviderWrapper'
import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import Location from '@/models/Location'
import { canAccess, type Plan } from '@/lib/plans'
import { countPendingRedemptions } from '@/lib/store-redemptions'
import { isFlagEnabled, FLAGS } from '@/lib/feature-flags'
import { countUnseenReservations } from '@/lib/reservations/unseen'
import type { Metadata } from 'next'
import mongoose from 'mongoose'
import SystemAnnouncement from '@/models/SystemAnnouncement'

interface AdminLayoutProps {
  children: React.ReactNode
  params: Promise<{ tenant: string }>
}

export async function generateMetadata({ params }: AdminLayoutProps): Promise<Metadata> {
  const { tenant: tenantSlug } = await params
  await connectDB()

  const tenant = await Tenant.findOne({ slug: tenantSlug, isActive: true })
    .lean<{ name?: string; branding?: { primaryColor?: string } }>()
  if (!tenant) return {}

  const name: string = tenant.name || 'Admin'
  const branding = tenant.branding || {}
  const primaryColor = branding.primaryColor || '#f74211'

  return {
    title: name,
    manifest: `/${tenantSlug}/admin/manifest.json`,
    appleWebApp: {
      capable: true,
      title: name,
      statusBarStyle: 'black-translucent',
    },
    other: {
      'mobile-web-app-capable': 'yes',
      'msapplication-TileColor': primaryColor,
      'theme-color': primaryColor,
    },
  }
}

export default async function AdminLayout({
  children,
  params,
}: AdminLayoutProps) {
  const { tenant } = await params
  const session = await getAdminSession(tenant)

  if (!session?.user) {
    redirect(`/${tenant}/admin/login`)
  }

  // PR 3 multi-marca: getAdminSession ya verificó que pueda operar este comercio.
  const isSuperadmin = session.user.role === 'superadmin'

  await connectDB()
  const tenantDoc = await Tenant.findOne({ slug: tenant, isActive: true })
    .select('name plan business.enabled features.crm.enabled features.posEnabled features.posOnly branding.primaryColor branding.backgroundColor branding.textColor branding.logoUrl commissionBalance commissionThreshold flags vertical moduleOverrides billing.hold')
    .lean<{
      _id: mongoose.Types.ObjectId
      name?: string
      plan?: Plan
      business?: { enabled?: boolean }
      features?: { crm?: { enabled?: boolean }; posEnabled?: boolean; posOnly?: boolean }
      branding?: { primaryColor?: string; backgroundColor?: string; textColor?: string; logoUrl?: string }
      commissionBalance?: { transfer?: number }
      commissionThreshold?: number | null
      flags?: Record<string, boolean | string | number | null | undefined>
      vertical?: string
      moduleOverrides?: { enabled?: string[]; disabled?: string[] }
      billing?: { hold?: { active?: boolean } }
    }>()

  // Cobro automático, etapa 3: con la tienda pausada por falta de pago el
  // admin entra igual, pero solo a Facturación (para pagar y reactivarla).
  if (tenantDoc?.billing?.hold?.active && !isSuperadmin) {
    const path = (await headers()).get('x-pathname') ?? ''
    if (!path.startsWith(`/${tenant}/admin/billing`)) redirect(`/${tenant}/admin/billing`)
  }
  const plan: Plan = tenantDoc?.plan ?? 'try'
  const businessEnabled = tenantDoc?.business?.enabled ?? false
  const crmEnabled = tenantDoc?.features?.crm?.enabled ?? false
  const posEnabled = tenantDoc?.features?.posEnabled ?? false
  const posOnly = posEnabled && (tenantDoc?.features?.posOnly ?? false)

  const branding = tenantDoc?.branding || {}
  const primaryColor = branding.primaryColor || '#f74211'
  const bgColor = branding.backgroundColor || '#ffffff'
  const textColor = branding.textColor || '#1a1a1a'
  const tenantId = tenantDoc?._id?.toString()

  // Determine if tenant operates in dine-in only mode (no takeaway at any location)
  let dineInOnly = false
  let sidebarLocations: { _id: string; name: string; colorIndex: number }[] = []
  if (tenantDoc) {
    const [hasAny, hasTakeaway, locs] = await Promise.all([
      Location.exists({ tenantId: tenantDoc._id, isActive: true }),
      Location.exists({ tenantId: tenantDoc._id, isActive: true, 'settings.orderModes': 'takeaway' }),
      Location.find({ tenantId: tenantDoc._id, isActive: true })
        .select('name colorIndex')
        .lean<Array<{ _id: mongoose.Types.ObjectId; name: string; colorIndex?: number }>>(),
    ])
    dineInOnly = !!hasAny && !hasTakeaway
    sidebarLocations = locs.map((l, idx) => ({
      _id: l._id.toString(),
      name: l.name,
      colorIndex: l.colorIndex ?? idx % 8,
    }))
  }

  const rbacSedeScope = isFlagEnabled(tenantDoc, FLAGS.RBAC_SEDE_SCOPE)
  const canSeeCommissions = canViewCommissions(session.user.role, session.user.membershipRole)
  const isAdminOrManager = ['admin', 'manager'].includes(session.user.role ?? '')

  // 29/11/2026 (rendimiento): los badges y avisos del sidebar son consultas
  // INDEPENDIENTES; antes iban una detrás de otra (6 viajes a la base en fila)
  // en cada carga y en cada refresco automático del tablero de pedidos (cada
  // 30 s re-renderiza este layout). Ahora van en paralelo; cada una conserva
  // su propio manejo de errores (una que falla no tumba el panel).
  const [unreadAnnouncements, commissionAlerts, pendingRedemptions, newReservations, switcher, networkMember] = await Promise.all([
    // Avisos del sistema sin leer para este usuario.
    (async (): Promise<number> => {
      if (!session.user.id) return 0
      const userId = new mongoose.Types.ObjectId(session.user.id)
      const planFilter = { $or: [{ targetPlans: { $size: 0 } }, { targetPlans: plan }] }
      const tenantFilter = tenantDoc?._id
        ? { $or: [{ targetTenantIds: { $size: 0 } }, { targetTenantIds: tenantDoc._id }] }
        : null
      return SystemAnnouncement.countDocuments({
        status: 'published',
        $and: tenantFilter ? [planFilter, tenantFilter] : [planFilter],
        readBy: { $ne: userId },
      })
    })(),
    // Comisiones por transferencia (admin, manager, cajero y superadmin):
    // semanas cerradas sin pagar. Fuente única: lib/commission-weeks.
    (async (): Promise<CommissionAlerts | null> => {
      if (!canSeeCommissions || !tenantDoc) return null
      try {
        return summarizeAlerts(await loadCommissionWeeks(tenantDoc._id))
      } catch (err) {
        console.error('[admin/layout] comisiones', err)
        return null
      }
    })(),
    // Badge «Tienda»: canjes pendientes. Solo roles que ven el link.
    (async (): Promise<number> => {
      if (!tenantDoc || !isAdminOrManager) return 0
      try {
        return await countPendingRedemptions(tenantDoc._id)
      } catch {
        return 0
      }
    })(),
    // Badge «Reservaciones»: reservas nuevas sin ver (solo las sedes del usuario si tiene asignadas).
    (async (): Promise<number> => {
      if (!tenantDoc || !canAccess(plan, 'reservations') || !isAdminOrManager) return 0
      try {
        const assigned = (session.user.assignedLocations ?? []).filter((id) => mongoose.isValidObjectId(id))
        return await countUnseenReservations(
          tenantDoc._id,
          assigned.length ? { locationId: { $in: assigned.map((id) => new mongoose.Types.ObjectId(id)) } } : {}
        )
      } catch {
        return 0
      }
    })(),
    // Multi-marca: selector de marca y última marca usada, solo con el acceso
    // por organización activo (si no, las membresías no dan acceso a marcas).
    (async (): Promise<SwitcherBrand[] | null> => {
      if (isSuperadmin || !session.user.id) return null
      try {
        const [orgMode, accessMode] = await Promise.all([getOrgAccessMode(), getAccessMode()])
        if (orgMode !== 'enforce' || accessMode !== 'enforce') return null
        const brands = switcherBrands(await getMyOrganizations(session.user.id))
        if (session.user.membershipRole) await rememberLastBrand(session.user.id, tenant)
        return brands.some(b => b.slug !== tenant) ? brands : null
      } catch (err) {
        console.error('[admin/layout] selector de marca', err)
        return null
      }
    })(),
    // Red de beneficios: el comercio está activo en la red.
    (async (): Promise<boolean> => (tenantDoc?._id ? Boolean(await NetworkMember.exists({ tenantId: tenantDoc._id, status: 'active' })) : false))(),
  ])
  const commissionBadge = commissionAlerts ? commissionAlerts.overdue.weeks + commissionAlerts.pending.weeks : 0

  const sidebarProps = {
    tenantSlug: tenant,
    userRole: session.user.role ?? 'staff',
    userName: session.user.name ?? session.user.email ?? '',
    plan,
    dineInOnly,
    unreadAnnouncements,
    commissionBadge,
    canViewCommissions: canSeeCommissions,
    pendingRedemptions,
    newReservations,
    businessEnabled,
    crmEnabled,
    posEnabled,
    posOnly,
    assignedLocations: session.user.assignedLocations ?? [],
    locations: sidebarLocations,
    rbacSedeScope,
    // Multi-rubro: módulos del rubro (un restaurante sin rubro los tiene todos).
    modules: resolveModules(tenantDoc),
    // Red de beneficios: el comercio está activo en la red (canje de beneficios).
    networkMember,
  }

  return (
    <AdminLocationProviderWrapper
      locations={sidebarLocations}
      assignedLocations={(session.user.assignedLocations ?? []) as string[]}
      userRole={session.user.role ?? 'staff'}
    >
      <div className="flex h-screen bg-background overflow-hidden">
        <PosReturnBarWrapper />

        {/* Desktop Sidebar — Fixed overlay, does not push workspace */}
        <DesktopSidebar {...sidebarProps} />

        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden relative z-20">
          {/* Mobile Header */}
          <MobileNav leading={isAdminOrManager ? <NotificationBell tenantSlug={tenant} initialCount={unreadAnnouncements} variant="mobile" /> : undefined}>
            <AdminSidebar {...sidebarProps} isExpanded={true} />
          </MobileNav>

          {switcher && <BrandSwitcher current={tenant} currentName={tenantDoc?.name ?? tenant} brands={switcher} />}

          {/* Top Bar — sede selector + section title */}
          <AdminTopBar tenantSlug={tenant} showBell={isAdminOrManager} unreadCount={unreadAnnouncements} />

          {/* Main Content */}
          <main className="flex-1 min-h-0 overflow-hidden bg-background flex flex-col" data-lenis-prevent>
            {tenantId && canAccess(plan, 'adminPushNotifications') && <AdminPushBanner tenantId={tenantId} />}
            {commissionAlerts && (
              <CommissionAlertCenter
                tenantSlug={tenant}
                initial={commissionAlerts}
                canPay={canPayCommissions(session.user.role)}
                superadminView={isSuperadmin}
              />
            )}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 md:p-8 lg:p-10 flex flex-col">
              <div className="w-full flex-1 min-h-0 flex flex-col">
                <ComplianceAlertBanner tenantSlug={tenant} />
                <NudgeFeed tenantSlug={tenant} />
                {children}
              </div>
            </div>
            {/* Footer — stays at bottom, doesn't eat into board space */}
            <div className="shrink-0 py-3 border-t border-border/40 flex justify-center">
              <PoweredByTakeasy variant="light" label="network" />
            </div>
          </main>
        </div>
        {tenantDoc && (
          <AdminPWAProvider
            primaryColor={primaryColor}
            bgColor={bgColor}
            textColor={textColor}
            manifestUrl={`/${tenant}/admin/manifest.json`}
          />
        )}
        <Toaster />
        <SystemAnnouncementBanner tenantSlug={tenant} canAccept={isAdminOrManager} />
        <ComplianceBlockModal tenantSlug={tenant} />
        <TeoAssistant tenantSlug={tenant} />
      </div>
    </AdminLocationProviderWrapper>
  )
}
