import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import { notFound, redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { isBillingHoldActive } from '@/lib/billing/hold'

interface Props {
  children: React.ReactNode
  params: Promise<{ tenant: string }>
}

export default async function TenantLayout({ children, params }: Props) {
  const { tenant: tenantSlug } = await params

  await connectDB()

  const tenant = await Tenant.findOne({ slug: tenantSlug }).lean()
  if (!tenant) {
    notFound()
  }

  // Si el tenant está pausado, mostrar página especial
  if (tenant.status === 'paused') {
    redirect(`/${tenantSlug}/paused`)
  }

  // Si está eliminado, 404
  if (tenant.status === 'deleted') {
    notFound()
  }

  // Cobro automático, etapa 3: pausa por falta de pago. La tienda pública se
  // cierra con un mensaje neutro; el admin (entra a Facturación para pagar),
  // el seguimiento de pedidos ya hechos y los reportes de cierre siguen.
  // x-pathname lo pone el proxy desde la URL real: decide qué pantalla
  // mostrar, no permisos (la API de pedidos rechaza aparte).
  if (isBillingHoldActive(tenant as any)) {
    const path = (await headers()).get('x-pathname') ?? ''
    const rest = path.startsWith(`/${tenantSlug}`) ? path.slice(tenantSlug.length + 1) : path
    const allowed = ['/admin', '/tracking', '/order-success', '/order-pending', '/order-failure', '/rate', '/cierre', '/no-disponible', '/paused']
    if (!allowed.some((p) => rest === p || rest.startsWith(`${p}/`))) {
      redirect(`/${tenantSlug}/no-disponible`)
    }
  }

  return <>{children}</>
}