'use client'

import { useState, useEffect, useRef } from 'react'
import 'leaflet/dist/leaflet.css'
import {
  Clock, MapPin, Phone, Mail, Printer, MessageCircle,
  CreditCard, Wallet, BadgePercent, Gift, Star, ChevronDown,
  Truck, UtensilsCrossed, Building2, ShoppingBag, History, FileText,
  Navigation2, User,
} from 'lucide-react'
import OrderStatusButton from '../OrderStatusButton'
import { cn } from '@/lib/utils'
import { toPesos } from '@takeasygo/business/browser'
import { toast } from 'sonner'
import { haversineDistance } from '@/lib/geo'
import type { BoardContextPanelRenderProps } from '@/components/shared/operations-board'

interface OrderItem {
  _id: string
  status: string
  createdAt: string
  orderNumber: string
  orderMode?: string
  customer: { name: string; phone?: string; email?: string; phoneHash?: string; pickupLocation?: { lat: number; lng: number } }
  total: number
  subtotal?: number
  discountAmount?: number
  deliveryAddress?: { street: string; number: string; apt?: string; city?: string; coordinates?: { lat: number; lng: number } }
  deliveryCost?: number
  deliveryDistance?: number
  deliveryConfirmation?: { status?: string; deliveryPersonName?: string; customerCode?: { code?: string | null } | string | null }
  deliveryProvider?: { type?: string; rapiboy?: RapiboyPanelData | null }
  items?: any[]
  notes?: string
  statusTimestamps?: Record<string, string>
  payment?: { method?: string; status?: string; surchargeAmount?: number; surchargePercent?: number; baseTotal?: number; platformFeeAmount?: number; transferConfirmed?: boolean }
  posSync?: { status?: string }
  orderTiming?: string
  scheduledPickupAt?: string
  qrPromoApplied?: boolean
  promoCode?: string
  loyaltyPointsUsed?: number
  loyaltyDiscountAmount?: number
  rewardItems?: any[]
  printLog?: any[]
  kitchenPrintDeferred?: boolean
  locationName?: string
  locationLat?: number | null
  locationLng?: number | null
  source?: string
}

type Tab = 'detalles' | 'timeline' | 'historial'

const STATUS_LABELS: Record<string, string> = {
  pending: 'Pendiente', confirmed: 'Confirmado', preparing: 'Preparando',
  ready: 'Listo', en_ruta: 'En ruta', arrived: 'Llegó', delivered: 'Entregado', cancelled: 'Cancelado',
  awaiting_payment: 'Esperando pago', awaiting_confirmation: 'Confirmando transferencia',
}

const STATUS_DOT: Record<string, string> = {
  pending: 'bg-amber-400', confirmed: 'bg-blue-500', preparing: 'bg-orange-400',
  ready: 'bg-emerald-500', en_ruta: 'bg-sky-500', arrived: 'bg-amber-500',
  delivered: 'bg-zinc-400', cancelled: 'bg-red-400',
  awaiting_payment: 'bg-yellow-300', awaiting_confirmation: 'bg-blue-300',
}

const MODE_CONFIG: Record<string, { label: string; icon: React.ElementType; color: string }> = {
  takeaway: { label: 'TAKE AWAY', icon: ShoppingBag, color: 'bg-amber-100 text-amber-700 border-amber-200' },
  delivery: { label: 'DELIVERY', icon: Truck, color: 'bg-emerald-100 text-emerald-700 border-emerald-200' },
  'dine-in': { label: 'EN EL LOCAL', icon: UtensilsCrossed, color: 'bg-sky-100 text-sky-700 border-sky-200' },
  business: { label: 'CORPORATIVO', icon: Building2, color: 'bg-purple-100 text-purple-700 border-purple-200' },
}

const SOURCE_LABELS: Record<string, string> = {
  'tgo-explore': 'App TGO',
  // Links de Founder Links y el botón «Compartir» de la portada de la sede.
  'tgo-customer': 'Founder Link',
  'tgo-app': 'App TGO',
}

const PAYMENT_LABELS: Record<string, string> = {
  mercadopago: 'Mercado Pago', cash: 'Efectivo', transfer: 'Transferencia', kripton: 'Kripton',
}

const PAYMENT_STATUS_COLORS: Record<string, string> = {
  approved: 'bg-emerald-100 text-emerald-700 border-emerald-200',
  pending: 'bg-amber-100 text-amber-700 border-amber-200',
  rejected: 'bg-red-100 text-red-700 border-red-200',
  cancelled: 'bg-zinc-100 text-zinc-600 border-zinc-200',
}

const TIMELINE_STEPS = [
  { key: 'confirmedAt', label: 'Confirmado', dot: 'bg-blue-500' },
  { key: 'preparingAt', label: 'Preparando', dot: 'bg-orange-400' },
  { key: 'readyAt', label: 'Listo', dot: 'bg-emerald-500' },
  { key: 'enRutaAt', label: 'En ruta', dot: 'bg-sky-500' },
  { key: 'arrivedAt', label: 'Llegó', dot: 'bg-amber-500' },
  { key: 'deliveredAt', label: 'Entregado', dot: 'bg-zinc-400' },
  { key: 'cancelledAt', label: 'Cancelado', dot: 'bg-red-400' },
]

function fmtMoney(amount: number | undefined | null): string {
  if (amount == null) return '0'
  const pesos = toPesos(amount)
  return pesos.toLocaleString('es-AR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })
}

function fmtTime(ts: string | undefined): string {
  if (!ts) return ''
  return new Date(ts).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })
}

function fmtDate(ts: string | undefined): string {
  if (!ts) return ''
  return new Date(ts).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' })
}

function fmtDateTime(ts: string | undefined): string {
  if (!ts) return ''
  return `${fmtDate(ts)} ${fmtTime(ts)}`
}

function buildAdminWhatsAppLink(phone: string | undefined, order: OrderItem): string | null {
  if (!phone) return null
  const clean = phone.replace(/[^\d]/g, '')
  if (!clean) return null
  const modeLabel = order.orderMode === 'delivery' ? 'DELIVERY' : order.orderMode === 'takeaway' ? 'TAKE AWAY' : order.orderMode === 'dine-in' ? 'EN EL LOCAL' : 'CORPORATIVO'
  const msg = `Hola ${order.customer.name}, tu pedido #${order.orderNumber} (${modeLabel}) está ${STATUS_LABELS[order.status]?.toLowerCase() || order.status}.`
  return `https://api.whatsapp.com/send?phone=${clean}&text=${encodeURIComponent(msg)}`
}

export default function OrderContextPanel({ item, tenantSlug, onClose, onRefresh }: BoardContextPanelRenderProps<OrderItem>) {
  const [activeTab, setActiveTab] = useState<Tab>('detalles')
  const status = STATUS_LABELS[item.status] || item.status
  const statusDot = STATUS_DOT[item.status] || 'bg-zinc-400'
  const timestamps = item.statusTimestamps || {}
  const mode = MODE_CONFIG[item.orderMode || 'takeaway']
  const ModeIcon = mode?.icon || ShoppingBag
  const waLink = buildAdminWhatsAppLink(item.customer.phone, item)

  const tabs: { key: Tab; label: string }[] = [
    { key: 'detalles', label: 'Detalles' },
    { key: 'timeline', label: 'Timeline' },
    { key: 'historial', label: 'Historial' },
  ]

  return (
    <div className="w-full h-full bg-card flex flex-col shrink-0 overflow-hidden">
      {/* Header — centered title */}
      <div className="flex items-center justify-between px-4 pt-3 pb-2">
        <div className="w-7" />
        <h3 className="text-sm font-bold text-foreground">
          Pedido #{item.orderNumber}
        </h3>
        <button
          onClick={onClose}
          className="h-7 w-7 rounded-lg hover:bg-muted/80 flex items-center justify-center text-muted-foreground/50 hover:text-foreground transition-all shrink-0"
        >
          ×
        </button>
      </div>

      {/* Mode + Status badges — centered & responsive wrap */}
      <div className="flex flex-wrap items-center justify-center gap-1.5 px-4 pb-3">
        {mode && (
          <span className={cn('inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase border shrink-0', mode.color)}>
            <ModeIcon size={10} />
            {mode.label}
          </span>
        )}
        {item.source?.startsWith('tgo-') && (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase border bg-[#f74211]/10 text-[#f74211] border-[#f74211]/30 shrink-0">
            {SOURCE_LABELS[item.source] || 'TGO'}
          </span>
        )}
        <span className={cn('inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase border shrink-0',
          item.status === 'preparing' ? 'bg-orange-100 text-orange-700 border-orange-200' :
          item.status === 'ready' ? 'bg-emerald-100 text-emerald-700 border-emerald-200' :
          item.status === 'confirmed' ? 'bg-blue-100 text-blue-700 border-blue-200' :
          item.status === 'pending' ? 'bg-amber-100 text-amber-700 border-amber-200' :
          item.status === 'en_ruta' ? 'bg-sky-100 text-sky-700 border-sky-200' :
          'bg-zinc-100 text-zinc-600 border-zinc-200'
        )}>
          <span className={cn('w-1.5 h-1.5 rounded-full', statusDot)} />
          {status}
        </span>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-border/50 shrink-0">
        {tabs.map(tab => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={cn(
              'flex-1 flex items-center justify-center gap-1.5 py-2.5 text-[11px] font-bold transition-all border-b-2',
              activeTab === tab.key
                ? 'text-orange-600 border-orange-500 bg-orange-50/20'
                : 'text-muted-foreground/60 border-transparent hover:text-foreground hover:bg-muted/40'
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Scrollable content */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
        {activeTab === 'detalles' && <DetallesTab tenantSlug={tenantSlug} item={item} waLink={waLink} />}
        {activeTab === 'timeline' && <TimelineTab timestamps={timestamps} />}
        {activeTab === 'historial' && <HistorialTab item={item} tenantSlug={tenantSlug} />}
      </div>

      {/* Footer — Actions */}
      <div className="px-4 py-3 border-t border-border/50 space-y-2">
        {/* Secondary actions row */}
        <div className="flex items-center gap-2">
          {waLink && (
            <a
              href={waLink}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 flex items-center justify-center gap-1.5 h-9 rounded-xl border border-border/60 text-xs font-semibold text-foreground hover:bg-muted/50 transition-all"
            >
              <MessageCircle size={13} className="text-emerald-500" />
              Enviar mensaje
            </a>
          )}
          {item.customer.phone && (
            <a
              href={`tel:${item.customer.phone}`}
              className="flex-1 flex items-center justify-center gap-1.5 h-9 rounded-xl border border-border/60 text-xs font-semibold text-foreground hover:bg-muted/50 transition-all"
            >
              <Phone size={13} className="text-muted-foreground" />
              Llamar
            </a>
          )}
          {['awaiting_confirmation', 'confirmed', 'preparing'].includes(item.status) && (
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await fetch(`/api/${tenantSlug}/orders/${item._id}/reprint`, { method: 'POST' })
                  if (!res.ok) throw new Error()
                  toast.success('Reimprimiendo...')
                } catch { toast.error('Error al reimprimir') }
              }}
              className="h-9 w-9 rounded-xl border border-border/60 text-muted-foreground hover:text-foreground hover:bg-muted transition-all flex items-center justify-center shrink-0"
              title="Reimprimir pedido"
            >
              <Printer size={13} />
            </button>
          )}
        </div>
        {/* Primary CTA */}
        <OrderStatusButton
          orderId={item._id}
          currentStatus={item.status}
          tenantSlug={tenantSlug}
          orderMode={item.orderMode}
          paymentMethod={item.payment?.method}
          posSyncStatus={item.posSync?.status}
          kitchenPrintDeferred={item.kitchenPrintDeferred}
        />
      </div>
    </div>
  )
}

/* ═══════════════════════════════════════════════════════════
   MAPA DE UBICACIÓN PICKUP (TAKEAWAY)
   ═══════════════════════════════════════════════════════════ */

function PickupLocationMap({
  customerLat,
  customerLng,
  restaurantLat,
  restaurantLng,
}: {
  customerLat: number
  customerLng: number
  restaurantLat?: number | null
  restaurantLng?: number | null
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<any>(null)
  const hasRestaurant = typeof restaurantLat === 'number' && typeof restaurantLng === 'number'

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return

    const initMap = async () => {
      const L = await import('leaflet')

      const map = L.map(containerRef.current!, {
        zoomControl: false,
        attributionControl: false,
        dragging: true,
        scrollWheelZoom: false,
        doubleClickZoom: true,
        touchZoom: true,
      })

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
      }).addTo(map)

      if (hasRestaurant) {
        // Pin del restaurante (naranja)
        const restaurantIcon = L.divIcon({
          className: '',
          html: `<div style="width:14px;height:14px;border-radius:50%;background:var(--tgo-brand,#F74211);border:3px solid white;box-shadow:0 2px 6px rgba(0,0,0,0.3)"></div>`,
          iconSize: [14, 14],
          iconAnchor: [7, 7],
        })
        L.marker([restaurantLat!, restaurantLng!], { icon: restaurantIcon }).addTo(map)
      }

      // Pin del cliente (azul)
      const customerIcon = L.divIcon({
        className: '',
        html: `<div style="width:14px;height:14px;border-radius:50%;background:#3B82F6;border:3px solid white;box-shadow:0 2px 6px rgba(0,0,0,0.3)"></div>`,
        iconSize: [14, 14],
        iconAnchor: [7, 7],
      })
      L.marker([customerLat, customerLng], { icon: customerIcon }).addTo(map)

      // Ajustar vista
      if (hasRestaurant) {
        const bounds = L.latLngBounds(
          [restaurantLat!, restaurantLng!],
          [customerLat, customerLng]
        )
        map.fitBounds(bounds, { padding: [30, 30] })
      } else {
        map.setView([customerLat, customerLng], 15)
      }

      mapRef.current = map
    }

    initMap()

    return () => {
      if (mapRef.current) {
        mapRef.current.remove()
        mapRef.current = null
      }
    }
  }, [customerLat, customerLng, restaurantLat, restaurantLng, hasRestaurant])

  const distanceM = hasRestaurant
    ? haversineDistance(
        { lat: restaurantLat!, lng: restaurantLng! },
        { lat: customerLat, lng: customerLng }
      )
    : null
  const distanceLabel = distanceM != null
    ? distanceM < 1000
      ? `${Math.round(distanceM)} m`
      : `${(distanceM / 1000).toFixed(1)} km`
    : null

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <Navigation2 size={10} className="text-muted-foreground/60" />
        <p className="text-[11px] text-muted-foreground/70">
          Ubicación aproximada del cliente al confirmar el pedido
        </p>
      </div>
      {distanceLabel && (
        <p className="text-[11px] text-muted-foreground/70">
          ~{distanceLabel} del local
        </p>
      )}
      <div
        ref={containerRef}
        style={{
          width: '100%',
          height: 140,
          borderRadius: 8,
          border: '1px solid var(--border, #e5e7eb)',
        }}
      />
      <div className="flex items-center gap-3 text-[10px] text-muted-foreground/50">
        {hasRestaurant && (
          <span className="flex items-center gap-1">
            <span className="inline-block w-2 h-2 rounded-full bg-[var(--tgo-brand,#F74211)]" />
            Local
          </span>
        )}
        <span className="flex items-center gap-1">
          <span className="inline-block w-2 h-2 rounded-full bg-blue-500" />
          Cliente
        </span>
      </div>
    </div>
  )
}

/* ═══════════════════════════════════════════════════════════
   TAB: DETALLES
   ═══════════════════════════════════════════════════════════ */

function DetallesTab({ item, waLink, tenantSlug }: { item: OrderItem; waLink: string | null; tenantSlug: string }) {
  const hasDiscount = (item.discountAmount ?? 0) > 0 || item.qrPromoApplied
  const hasLoyalty = (item.loyaltyPointsUsed ?? 0) > 0

  return (
    <>
      {/* ── Cliente ─────────────────────────────────────── */}
      <Section title="Cliente">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-full bg-rose-100 flex items-center justify-center shrink-0">
            <span className="text-xs font-black text-rose-600">
              {item.customer.name?.slice(0, 2).toUpperCase() || '??'}
            </span>
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-foreground truncate">{item.customer.name}</p>
            {item.customer.phone && (
              <a
                href={waLink || '#'}
                target={waLink ? '_blank' : undefined}
                rel={waLink ? 'noopener noreferrer' : undefined}
                className="flex items-center gap-1.5 text-[11px] text-muted-foreground/70 hover:text-emerald-600 transition-colors"
              >
                <MessageCircle size={10} className="text-emerald-500" />
                {item.customer.phone}
              </a>
            )}
            {item.customer.email && (
              <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground/70 truncate mt-0.5">
                <Mail size={10} />
                {item.customer.email}
              </p>
            )}
          </div>
        </div>
      </Section>

      {/* ── Ubicación pickup (takeaway) ────────────────── */}
      {item.orderMode === 'takeaway' && typeof item.customer?.pickupLocation?.lat === 'number' && typeof item.customer?.pickupLocation?.lng === 'number' && (
        <Section title="Ubicación pickup">
          <PickupLocationMap
            customerLat={item.customer.pickupLocation.lat}
            customerLng={item.customer.pickupLocation.lng}
            restaurantLat={item.locationLat}
            restaurantLng={item.locationLng}
          />
        </Section>
      )}

      {/* ── Entrega ─────────────────────────────────────── */}
      {item.orderMode === 'delivery' && item.deliveryAddress && (
        <Section title="Entrega">
          <div className="space-y-1.5">
            <div className="flex items-start gap-2">
              <MapPin size={12} className="text-muted-foreground mt-0.5 shrink-0" />
              <p className="text-xs font-medium text-foreground leading-relaxed">
                {item.deliveryAddress.street} {item.deliveryAddress.number}
                {item.deliveryAddress.apt ? `, ${item.deliveryAddress.apt}` : ''}
              </p>
            </div>
            {item.deliveryAddress.city && (
              <p className="text-[11px] text-muted-foreground/70 pl-5">{item.deliveryAddress.city}</p>
            )}
            <div className="flex items-center gap-3 pl-5">
              {item.deliveryDistance ? (
                <span className="text-[11px] text-muted-foreground/70">{item.deliveryDistance.toFixed(1)} km</span>
              ) : null}
              <span className="flex items-center gap-1 text-[11px] text-muted-foreground/70">
                <Clock size={10} /> 20-30 min
              </span>
            </div>
            {item.deliveryConfirmation?.deliveryPersonName && (
              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground/70 pl-5">
                <Truck size={10} />
                <span>Repartidor: <strong>{item.deliveryConfirmation.deliveryPersonName}</strong></span>
              </div>
            )}
            {item.deliveryConfirmation?.customerCode && typeof item.deliveryConfirmation.customerCode === 'object' && (item.deliveryConfirmation.customerCode as any).code && (
              <div className="text-[11px] text-muted-foreground/70 pl-5">
                Código de entrega: <strong className="font-mono">{(item.deliveryConfirmation.customerCode as any).code}</strong>
              </div>
            )}
          </div>
        </Section>
      )}

      {/* ── Rapiboy: cotización pendiente o paso a reparto propio (26/11/2026) ── */}
      {item.orderMode === 'delivery' && <RapiboyQuoteNotice rapiboy={item.deliveryProvider?.rapiboy ?? null} type={item.deliveryProvider?.type} />}

      {/* ── Rapiboy Tracking ──────────────────────────────── */}
      {item.orderMode === 'delivery' && item.deliveryProvider?.type === 'rapiboy' && (
        <Section title="Envío Rapiboy">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs">
              <Truck size={12} className="text-emerald-500" />
              <span className="font-medium">Trip ID:</span>
              <span className="font-mono text-muted-foreground flex-1 truncate">
                {item.deliveryProvider.rapiboy?.tripId || '—'}
              </span>
            </div>
            {item.deliveryProvider.rapiboy?.driverName && (
              <div className="flex items-center gap-2 text-xs">
                <User size={12} className="text-muted-foreground" />
                <span className="font-medium">Chofer:</span>
                <span className="font-medium">{item.deliveryProvider.rapiboy.driverName}</span>
              </div>
            )}
            {item.deliveryProvider.rapiboy?.trackingUrl && (
              <a
                href={item.deliveryProvider.rapiboy.trackingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 text-xs text-emerald-600 hover:underline"
              >
                <Navigation2 size={12} />
                Ver tracking en Rapiboy
              </a>
            )}
            {item.deliveryProvider.rapiboy?.trackingId && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="font-medium">Tracking ID:</span>
                <span className="font-mono truncate flex-1">
                  {item.deliveryProvider.rapiboy.trackingId}
                </span>
              </div>
            )}
            {item.deliveryProvider.rapiboy?.tripId && (
              <RapiboyTripDetail tenantSlug={tenantSlug} orderId={item._id} />
            )}
          </div>
        </Section>
      )}

      {/* ── Programado ──────────────────────────────────── */}
      {item.orderTiming === 'scheduled' && item.scheduledPickupAt && (
        <Section title="Programado para">
          <div className="flex items-center gap-2">
            <Clock size={12} className="text-amber-500" />
            <span className="text-xs font-medium text-foreground">{fmtDateTime(item.scheduledPickupAt)}</span>
          </div>
        </Section>
      )}

      {/* ── Productos ───────────────────────────────────── */}
      {item.items && item.items.length > 0 && (
        <Section title={`Productos (${item.items.length})`}>
          <div className="space-y-3">
            {item.items.map((orderItem: any, i: number) => (
              <div key={i}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-foreground">
                      {orderItem.quantity}x {orderItem.name}
                    </p>
                    {orderItem.description && (
                      <p className="text-[10px] text-muted-foreground/60 mt-0.5 line-clamp-2">{orderItem.description}</p>
                    )}
                    {orderItem.selectedVariant && (
                      <p className="text-[10px] text-muted-foreground/60 mt-0.5">
                        Variante: {orderItem.selectedVariant.name}
                      </p>
                    )}
                    {orderItem.customizations && orderItem.customizations.length > 0 && (
                      <div className="mt-0.5 space-y-0.5">
                        {orderItem.customizations.map((cg: any, ci: number) => (
                          <p key={ci} className="text-[10px] text-muted-foreground/60">
                            <span className="font-medium">{cg.groupName}:</span>{' '}
                            {cg.selectedOptions?.map((o: any) => o.name).join(', ')}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                  <span className="text-xs font-bold text-foreground tabular-nums shrink-0 text-right">
                    ${fmtMoney(orderItem.subtotal)}
                  </span>
                </div>
                {i < (item.items?.length ?? 0) - 1 && <div className="h-px bg-border/30 mt-3" />}
              </div>
            ))}
          </div>
        </Section>
      )}

      {/* ── Notas ───────────────────────────────────────── */}
      {item.notes && (
        <Section title="Notas">
          <div className="px-3 py-2.5 rounded-xl bg-amber-50/80 border border-amber-200/60">
            <p className="text-xs text-amber-900 leading-relaxed">{item.notes}</p>
          </div>
        </Section>
      )}

      {/* ── Pago ────────────────────────────────────────── */}
      <Section title="Pago">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            {item.payment?.method === 'cash' ? <Wallet size={14} className="text-muted-foreground shrink-0" /> : <CreditCard size={14} className="text-muted-foreground shrink-0" />}
            <span className="text-xs font-semibold text-foreground truncate">
              {PAYMENT_LABELS[item.payment?.method || ''] || item.payment?.method || '—'}
            </span>
            {item.payment?.status && (
              <span className={cn(
                'text-[9px] font-bold uppercase px-2 py-0.5 rounded-full shrink-0',
                PAYMENT_STATUS_COLORS[item.payment.status] || 'bg-zinc-100 text-zinc-600'
              )}>
                {item.payment.status === 'approved' ? 'Pagado' : item.payment.status === 'pending' ? 'Pendiente' : item.payment.status}
              </span>
            )}
          </div>
          <span className="text-sm font-black text-foreground tabular-nums shrink-0">
            ${fmtMoney(item.total)}
          </span>
        </div>

        {/* Pricing breakdown — only if surcharge exists */}
        {item.payment?.baseTotal != null && item.payment.baseTotal > 0 && item.payment.surchargeAmount ? (
          <div className="mt-2 space-y-1 pl-5 text-[10px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground/70 truncate">Cobrado (sin recargo)</span>
              <span className="text-muted-foreground/80 tabular-nums shrink-0">${fmtMoney(item.payment.baseTotal)}</span>
            </div>
            {item.orderMode === 'delivery' && (item.deliveryCost ?? 0) > 0 && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground/70 truncate">🚚 Envío</span>
                <span className="text-muted-foreground/80 tabular-nums shrink-0">${fmtMoney(item.deliveryCost!)}</span>
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground/70 truncate">
                Costos operativos y/o comerciales{item.payment.surchargePercent ? ` (${item.payment.surchargePercent.toFixed(1)}%)` : ''}
              </span>
              <span className="text-amber-600 font-semibold tabular-nums shrink-0">+${fmtMoney(item.payment.surchargeAmount)}</span>
            </div>
          </div>
        ) : null}
      </Section>

      {/* ── Beneficios ──────────────────────────────────── */}
      {(hasDiscount || hasLoyalty || (item.rewardItems?.length ?? 0) > 0) && (
        <Section title="Beneficios">
          <div className="space-y-1.5">
            {hasDiscount && (
              <div className="flex items-center gap-2 text-xs text-emerald-700">
                <BadgePercent size={12} className="shrink-0" />
                <span>Descuento: -${fmtMoney(item.discountAmount ?? 0)}</span>
                {item.promoCode && <span className="text-[10px] text-muted-foreground">({item.promoCode})</span>}
              </div>
            )}
            {hasLoyalty && (
              <div className="flex items-center gap-2 text-xs text-amber-700">
                <Star size={12} className="shrink-0" />
                <span>{item.loyaltyPointsUsed} puntos usados{item.loyaltyDiscountAmount ? ` (-$${fmtMoney(item.loyaltyDiscountAmount)})` : ''}</span>
              </div>
            )}
            {item.rewardItems && item.rewardItems.length > 0 && (
              <div className="space-y-1">
                {item.rewardItems.map((r: any, i: number) => (
                  <div key={i} className="flex items-center gap-2 text-xs text-purple-700">
                    <Gift size={12} className="shrink-0" />
                    <span>{r.storeItemName} ({r.pointsCost} pts)</span>
                    {r.redemptionStatus && (
                      <span
                        className={cn(
                          'px-1.5 py-0.5 rounded text-[9px] font-bold uppercase',
                          r.redemptionStatus === 'claimed' ? 'bg-emerald-100 text-emerald-700' :
                          r.redemptionStatus === 'pending' ? 'bg-amber-100 text-amber-700' :
                          'bg-zinc-100 text-zinc-500'
                        )}
                      >
                        {r.redemptionStatus === 'claimed' ? 'Entregado' :
                         r.redemptionStatus === 'pending' ? 'Pendiente' :
                         r.redemptionStatus === 'expired' ? 'Vencido' : 'Cancelado'}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </Section>
      )}

      {/* ── POS ─────────────────────────────────────────── */}
      {item.posSync?.status && item.posSync.status !== 'not_applicable' && (
        <Section title="POS">
          <span className={cn(
            'inline-flex px-1.5 py-0.5 rounded text-[9px] font-bold uppercase',
            item.posSync.status === 'synced' ? 'bg-emerald-100 text-emerald-700' :
            item.posSync.status === 'failed' ? 'bg-red-100 text-red-700' :
            'bg-amber-100 text-amber-700'
          )}>
            {item.posSync.status}
          </span>
        </Section>
      )}
    </>
  )
}

/* ═══════════════════════════════════════════════════════════
   TAB: TIMELINE
   ═══════════════════════════════════════════════════════════ */

function TimelineTab({ timestamps }: { timestamps: Record<string, string> }) {
  const active = TIMELINE_STEPS.filter(s => timestamps[s.key])

  if (active.length === 0) {
    return <p className="text-xs text-muted-foreground text-center py-8">Sin eventos registrados</p>
  }

  return (
    <div className="relative pl-1 py-1">
      {active.map((step, i) => (
        <div key={step.key} className="flex items-start gap-3 relative pb-4 last:pb-0">
          {i < active.length - 1 && (
            <div className="absolute left-[5px] top-3.5 bottom-0 w-0.5 bg-border/60" />
          )}
          <div className="relative z-10 pt-1">
            <span className={cn('block w-3 h-3 rounded-full ring-2 ring-background', step.dot)} />
          </div>
          <div className="flex-1 min-w-0 flex items-center justify-between gap-2 pt-0.5">
            <span className="text-xs font-semibold text-foreground truncate">{step.label}</span>
            <span className="text-[11px] font-medium text-muted-foreground/80 tabular-nums shrink-0">
              {fmtTime(timestamps[step.key])}
            </span>
          </div>
        </div>
      ))}
    </div>
  )
}

/* ═══════════════════════════════════════════════════════════
   TAB: HISTORIAL
   ═══════════════════════════════════════════════════════════ */

interface CustomerHistoryOrder {
  _id: string
  orderNumber: string
  status: string
  total: number
  orderMode?: string
  createdAt: string
  items: { name: string; quantity: number; subtotal: number }[]
  customerName: string
}

interface CustomerHistoryData {
  orders: CustomerHistoryOrder[]
  totalOrders: number
  totalSpent: number
  avgTicket: number
  tenantName: string
}

const ORDER_MODE_BADGE: Record<string, string> = {
  takeaway: 'bg-amber-100 text-amber-700',
  delivery: 'bg-sky-100 text-sky-700',
  'dine-in': 'bg-emerald-100 text-emerald-700',
  business: 'bg-purple-100 text-purple-700',
}

function HistorialTab({ item, tenantSlug }: { item: OrderItem; tenantSlug: string }) {
  const [history, setHistory] = useState<CustomerHistoryData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [promoText, setPromoText] = useState('')
  const [expandedOrder, setExpandedOrder] = useState<string | null>(null)

  useEffect(() => {
    if (!item.customer?.phoneHash) {
      setLoading(false)
      setError(true)
      return
    }
    setLoading(true)
    setError(false)
    fetch(`/api/${tenantSlug}/orders/customer-history?phoneHash=${item.customer.phoneHash}`)
      .then(res => {
        if (!res.ok) throw new Error()
        return res.json()
      })
      .then((data: CustomerHistoryData) => {
        setHistory(data)
        setPromoText(`una promoción especial por tus ${data.totalOrders} pedidos`)
        setLoading(false)
      })
      .catch(() => {
        setError(true)
        setLoading(false)
      })
  }, [item.customer?.phoneHash, tenantSlug])

  const customerPhone = item.customer.phone?.replace(/[^\d]/g, '')
  const customerName = item.customer.name || 'Cliente'
  const promoMessage = `Hola ${customerName}, gracias por tus ${history?.totalOrders || 0} pedidos en ${history?.tenantName || 'nuestro local'}. Te ofrecemos ${promoText}. ¡Te esperamos!`
  const promoLink = customerPhone
    ? `https://api.whatsapp.com/send?phone=${customerPhone}&text=${encodeURIComponent(promoMessage)}`
    : null

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-12 gap-3">
        <div className="w-5 h-5 border-2 border-primary/30 border-t-primary rounded-full animate-spin" />
        <p className="text-xs text-muted-foreground">Cargando historial del cliente...</p>
      </div>
    )
  }

  if (error || !history) {
    return (
      <div className="flex flex-col items-center justify-center py-12 gap-3 text-center">
        <div className="w-10 h-10 rounded-xl bg-muted flex items-center justify-center">
          <History size={18} className="text-muted-foreground" />
        </div>
        <div>
          <p className="text-xs font-bold text-foreground">Historial no disponible</p>
          <p className="text-[10px] text-muted-foreground mt-1">Requiere plan Crecimiento o Premium</p>
        </div>
      </div>
    )
  }

  if (history.orders.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-12 gap-3 text-center">
        <div className="w-10 h-10 rounded-xl bg-muted flex items-center justify-center">
          <ShoppingBag size={18} className="text-muted-foreground" />
        </div>
        <div>
          <p className="text-xs font-bold text-foreground">Sin pedidos recientes</p>
          <p className="text-[10px] text-muted-foreground mt-1">Este cliente no tiene pedidos en los últimos 3 meses</p>
        </div>
      </div>
    )
  }

  return (
    <>
      {/* Customer Stats */}
      <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
        <div className="text-center p-2 rounded-xl bg-primary/5 border border-primary/10 min-w-0 overflow-hidden">
          <p className="font-black text-sm sm:text-base text-primary tabular-nums tracking-tight truncate" title={String(history.totalOrders)}>
            {history.totalOrders}
          </p>
          <p className="text-[9px] font-bold text-muted-foreground uppercase truncate">Pedidos</p>
        </div>
        <div className="text-center p-2 rounded-xl bg-emerald-50 border border-emerald-200 min-w-0 overflow-hidden">
          <p className="font-black text-xs sm:text-sm text-emerald-700 tabular-nums tracking-tight truncate" title={`$${fmtMoney(history.totalSpent)}`}>
            ${fmtMoney(history.totalSpent)}
          </p>
          <p className="text-[9px] font-bold text-muted-foreground uppercase truncate">Total</p>
        </div>
        <div className="text-center p-2 rounded-xl bg-amber-50 border border-amber-200 min-w-0 overflow-hidden">
          <p className="font-black text-xs sm:text-sm text-amber-700 tabular-nums tracking-tight truncate" title={`$${fmtMoney(history.avgTicket)}`}>
            ${fmtMoney(history.avgTicket)}
          </p>
          <p className="text-[9px] font-bold text-muted-foreground uppercase truncate">Ticket avg</p>
        </div>
      </div>

      {/* Order List */}
      <div className="space-y-1.5">
        {history.orders.map(order => {
          const isExpanded = expandedOrder === order._id
          const itemsPreview = order.items.slice(0, 2).map(i => `${i.quantity}x ${i.name}`).join(', ')
          const hasMore = order.items.length > 2
          return (
            <div key={order._id} className="rounded-xl border border-border/50 overflow-hidden bg-card transition-colors">
              <button
                onClick={() => setExpandedOrder(isExpanded ? null : order._id)}
                className="w-full flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-muted/50 transition-colors text-left"
              >
                <div className="flex-1 min-w-0 pr-1">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span className="text-xs font-black text-foreground truncate max-w-[120px]" title={`#${order.orderNumber}`}>
                      #{order.orderNumber}
                    </span>
                    <span className={cn(
                      'text-[8px] font-black uppercase px-1.5 py-0.5 rounded shrink-0',
                      ORDER_MODE_BADGE[order.orderMode || 'takeaway'] || 'bg-zinc-100 text-zinc-600'
                    )}>
                      {order.orderMode === 'dine-in' ? 'LOCAL' : order.orderMode === 'delivery' ? 'DEL' : order.orderMode === 'business' ? 'CORP' : 'TA'}
                    </span>
                    <span className={cn(
                      'text-[8px] font-bold uppercase px-1.5 py-0.5 rounded shrink-0',
                      order.status === 'delivered' ? 'bg-zinc-100 text-zinc-600' :
                      order.status === 'cancelled' ? 'bg-red-100 text-red-600' :
                      'bg-emerald-100 text-emerald-700'
                    )}>
                      {STATUS_LABELS[order.status] || order.status}
                    </span>
                  </div>
                  <p className="text-[10px] text-muted-foreground truncate mt-1">
                    {itemsPreview}{hasMore ? ` +${order.items.length - 2} más` : ''}
                  </p>
                </div>
                <div className="text-right shrink-0 flex items-center gap-1.5">
                  <div>
                    <p className="text-xs font-black text-foreground tabular-nums">${fmtMoney(order.total)}</p>
                    <p className="text-[9px] text-muted-foreground/80">{fmtDate(order.createdAt)}</p>
                  </div>
                  <ChevronDown size={12} className={cn(
                    'text-muted-foreground/60 shrink-0 transition-transform ml-0.5',
                    isExpanded && 'rotate-180'
                  )} />
                </div>
              </button>
              {isExpanded && (
                <div className="px-3 pb-2.5 pt-1 border-t border-border/30 space-y-1 bg-muted/20">
                  {order.items.map((oi, i) => (
                    <div key={i} className="flex items-center justify-between text-[10px]">
                      <span className="text-muted-foreground truncate pr-2">{oi.quantity}x {oi.name}</span>
                      <span className="font-bold text-foreground/70 tabular-nums shrink-0">${fmtMoney(oi.subtotal)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* WhatsApp Promo */}
      <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
        <div className="flex items-center gap-2">
          <MessageCircle size={12} className="text-emerald-600 shrink-0" />
          <span className="text-[10px] font-black uppercase text-emerald-700 tracking-wide">Enviar promoción por WhatsApp</span>
        </div>
        <div className="text-[10px] text-emerald-800 bg-white rounded-lg p-2.5 border border-emerald-200 leading-relaxed">
          <span>Hola <strong>{customerName}</strong>, gracias por tus <strong>{history.totalOrders} pedidos</strong> en <strong>{history.tenantName}</strong>. Te ofrecemos </span>
          <input
            type="text"
            value={promoText}
            onChange={e => setPromoText(e.target.value)}
            className="inline-flex my-0.5 px-2 py-0.5 rounded border border-emerald-300 bg-emerald-50/80 text-emerald-900 text-[10px] font-bold focus:outline-none focus:ring-1 focus:ring-emerald-500 max-w-full"
            placeholder="una promoción"
          />
          <span>. ¡Te esperamos!</span>
        </div>
        {promoLink ? (
          <a
            href={promoLink}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full h-8 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors shadow-sm"
          >
            <MessageCircle size={12} />
            Abrir WhatsApp
          </a>
        ) : (
          <p className="text-[10px] text-muted-foreground text-center">Sin número de teléfono registrado</p>
        )}
      </div>
    </>
  )
}

/* ═══════════════════════════════════════════════════════════
   SHARED: Section wrapper
   ═══════════════════════════════════════════════════════════ */

const RAPIBOY_PHASE_LABEL: Record<string, string> = {
  searching: 'Buscando repartidor',
  to_pickup: 'Repartidor yendo al local',
  at_store: 'Repartidor en el local',
  picked_up: 'Retirado, en camino al cliente',
  at_customer: 'En el domicilio del cliente',
  delivered: 'Entregado',
  failed: 'No se pudo entregar',
  cancelled: 'Viaje cancelado',
}

type RapiboyDetail = {
  estadoNombre: string
  phase: string | null
  driverName: string
  evidencias: Array<{ titulo: string; texto: string; archivo: string | null }>
}

/** Estado del viaje consultado en vivo a Rapiboy + evidencias de entrega (admin/encargado). */
function RapiboyTripDetail({ tenantSlug, orderId }: { tenantSlug: string; orderId: string }) {
  const [data, setData] = useState<RapiboyDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/${tenantSlug}/orders/${orderId}/rapiboy-evidence`)
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'No se pudo consultar Rapiboy')
      setData(json)
    } catch (e: any) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="pt-1 space-y-2">
      <button
        type="button"
        onClick={load}
        disabled={loading}
        className="text-xs font-semibold text-emerald-700 hover:underline disabled:opacity-50"
      >
        {loading ? 'Consultando…' : data ? 'Actualizar estado y evidencias' : 'Ver estado y evidencias de entrega'}
      </button>
      {error && <p className="text-xs text-red-600">{error}</p>}
      {data && (
        <div className="space-y-1.5 text-xs">
          <p>
            <span className="font-medium">Estado:</span>{' '}
            {(data.phase && RAPIBOY_PHASE_LABEL[data.phase]) || data.estadoNombre || '—'}
          </p>
          {data.evidencias.length === 0 ? (
            <p className="text-muted-foreground">Sin evidencias todavía.</p>
          ) : (
            <ul className="space-y-1.5">
              {data.evidencias.map((e, i) => (
                <li key={i}>
                  <span className="font-medium">{e.titulo}</span> {e.texto}
                  {e.archivo && (
                    <a href={e.archivo} target="_blank" rel="noopener noreferrer" className="ml-1 text-emerald-600 hover:underline">
                      Ver archivo
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <h4 className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/50">{title}</h4>
      {children}
    </div>
  )
}

interface RapiboyPanelData {
  tripId?: string
  trackingId?: string
  trackingUrl?: string
  driverName?: string
  quoteStatus?: string
  /** Envío nuevo propuesto al cliente (con todo incluido). */
  pendingQuoteCustomerCost?: number
  pendingQuoteTimestamp?: string | null
  chargedToCustomer?: number
  fallbackAt?: string | null
  fallbackReason?: string
}

/**
 * Aviso de Rapiboy en el panel del pedido (26/11/2026): el cliente tiene que
 * aceptar un precio nuevo (con el tiempo que le queda), lo rechazó o lo dejó
 * vencer, o Rapiboy no tomó el envío y el pedido pasó a reparto propio.
 * Antes nada de esto se veía en el panel.
 */
function RapiboyQuoteNotice({ rapiboy, type }: { rapiboy: RapiboyPanelData | null; type?: string }) {
  if (!rapiboy) return null
  const pesos = (c?: number) => `$${((c ?? 0) / 100).toLocaleString('es-AR', { maximumFractionDigits: 0 })}`
  if (type !== 'rapiboy' && rapiboy.fallbackAt) {
    return (
      <div className="mx-4 my-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
        <p className="font-bold">Rapiboy no tomó este envío</p>
        <p className="mt-0.5">{rapiboy.fallbackReason ? `Motivo: ${rapiboy.fallbackReason}.` : ''} El pedido quedó para reparto propio: asignalo a un repartidor de tu flota.</p>
      </div>
    )
  }
  if (type !== 'rapiboy') return null
  const status = rapiboy.quoteStatus
  if (status === 'pending_customer_accept') {
    const startedAt = rapiboy.pendingQuoteTimestamp ? new Date(rapiboy.pendingQuoteTimestamp).getTime() : 0
    const minutesLeft = startedAt ? Math.max(0, 15 - Math.floor((Date.now() - startedAt) / 60_000)) : null
    const expired = minutesLeft === 0
    return (
      <div className={`mx-4 my-2 rounded-xl border p-3 text-xs ${expired ? 'border-red-300 bg-red-50 text-red-900' : 'border-sky-300 bg-sky-50 text-sky-900'}`}>
        <p className="font-bold">{expired ? 'El cliente no respondió el nuevo costo de envío' : 'Esperando que el cliente acepte el nuevo costo de envío'}</p>
        <p className="mt-0.5">
          Envío nuevo: {pesos(rapiboy.pendingQuoteCustomerCost)} (el cliente pagó {pesos(rapiboy.chargedToCustomer)}).
          {expired ? ' Repartilo con tu flota o comunicate con el cliente.' : minutesLeft !== null ? ` Le quedan ${minutesLeft} min para responder.` : ''}
        </p>
      </div>
    )
  }
  if (status === 'rejected' || status === 'expired') {
    return (
      <div className="mx-4 my-2 rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-900">
        <p className="font-bold">{status === 'rejected' ? 'El cliente rechazó el nuevo costo de envío' : 'El cliente no respondió el nuevo costo de envío'}</p>
        <p className="mt-0.5">No se pidió el viaje a Rapiboy. Repartilo con tu flota o comunicate con el cliente.</p>
      </div>
    )
  }
  return null
}
