import { connectDB } from '@/lib/mongoose'
import Tenant from '@/models/Tenant'
import { notFound } from 'next/navigation'
import { STORE_UNAVAILABLE_MESSAGE } from '@/lib/billing/hold'

// ============================================================================
// /[tenant]/no-disponible — tienda pausada por falta de pago (vista del cliente)
// ============================================================================
// Cobro automático, etapa 3. Mensaje neutro: al cliente final no se le cuenta
// el motivo. Los pedidos ya hechos se siguen viendo en /tracking.
// ============================================================================

export const dynamic = 'force-dynamic'

export default async function StoreUnavailablePage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant: slug } = await params
  await connectDB()
  const tenant = await Tenant.findOne({ slug, status: { $ne: 'deleted' } })
    .select('name branding.logoUrl branding.primaryColor')
    .lean<{ name?: string; branding?: { logoUrl?: string; primaryColor?: string } }>()
  if (!tenant) notFound()
  const color = tenant.branding?.primaryColor || '#0d0b0a'

  return (
    <main className="flex min-h-screen items-center justify-center bg-zinc-50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-8 text-center shadow-xl">
        {tenant.branding?.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={tenant.branding.logoUrl} alt={tenant.name ?? ''} className="mx-auto mb-5 h-16 w-16 rounded-2xl object-cover" />
        ) : null}
        <h1 className="mb-3 text-2xl font-black text-zinc-900">{tenant.name}</h1>
        <p className="mb-6 leading-relaxed text-zinc-600">{STORE_UNAVAILABLE_MESSAGE} Volvé a intentar más tarde.</p>
        <p className="text-sm text-zinc-500">
          Si ya hiciste un pedido, lo podés seguir desde el link que te llegó.
        </p>
        <div className="mx-auto mt-6 h-1 w-16 rounded-full" style={{ backgroundColor: color }} />
      </div>
    </main>
  )
}
