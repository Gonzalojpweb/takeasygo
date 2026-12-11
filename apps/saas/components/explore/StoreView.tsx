'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Package, Filter, Star, ArrowLeft, Gift, MapPin, Store, Clock } from 'lucide-react'
import { toast } from 'sonner'
import { EmptyState } from '@/components/tgo'
import StoreItemCard from './StoreItemCard'
import RedemptionSuccess from './RedemptionSuccess'
import MyRedemptions from './MyRedemptions'
import { memberHeaders } from './RedemptionTicket'
import { useHaptic } from '@/components/tgo/useHaptic'
import { trackRewardViewed, trackRewardInteraction } from '@/lib/track'

interface StoreItem {
  _id: string
  name: string
  description: string
  imageUrl: string
  pointsCost: number
  cashValue?: number
  stock?: number | null
  tierRequirement: string
  linkedMenuItemIds: string[]
  minItemPurchases: number
  category: string
  isFeatured: boolean
}

interface StoreConfig {
  enabled: boolean
  title: string
  description: string
  heroImageUrl: string
}

interface Props {
  tenantSlug: string
  memberId: string
  memberPoints: number
  memberTier: string
  tenantBranding?: {
    primaryColor: string
    secondaryColor: string
    logoUrl: string
  }
  clubName?: string
  onBack?: () => void
  menuUrl?: string
  isAuthenticated?: boolean // Indica si el usuario está autenticado vía NextAuth
}

const CATEGORIES = [
  { value: 'all', label: 'Todos', icon: '🏠' },
  { value: 'food', label: 'Comida', icon: '🍔' },
  { value: 'drink', label: 'Bebida', icon: '🥤' },
  { value: 'merch', label: 'Merch', icon: '👕' },
  { value: 'experience', label: 'Experiencia', icon: '🎟️' },
]

export default function StoreView({ tenantSlug, memberId, memberPoints, memberTier, tenantBranding, clubName, onBack, menuUrl, isAuthenticated = false }: Props) {
  const haptic = useHaptic()
  const router = useRouter()
  const [items, setItems] = useState<StoreItem[]>([])
  const [config, setConfig] = useState<StoreConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [filterCategory, setFilterCategory] = useState<string>('all')
  const [redeemedItem, setRedeemedItem] = useState<{ item: StoreItem; redemptionId: string; redemptionCode: string; expiresAt: string; arrived: boolean; locationName: string | null } | null>(null)
  // Canje sin compra (10/12/2026): sede donde se retira y «¿ya estás en el local?».
  const [locations, setLocations] = useState<{ _id: string; name: string }[]>([])
  const [locationId, setLocationId] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<StoreItem | null>(null)
  const [redeeming, setRedeeming] = useState(false)
  const [points, setPoints] = useState(memberPoints)
  const [showMyRedemptions, setShowMyRedemptions] = useState(false)

  useEffect(() => {
    fetch(`/api/${tenantSlug}/locations`)
      .then((r) => (r.ok ? r.json() : { locations: [] }))
      .then((d) => {
        const list = (d.locations ?? []).map((l: { _id: string; name: string }) => ({ _id: String(l._id), name: l.name }))
        setLocations(list)
        const saved = typeof window !== 'undefined' ? localStorage.getItem(`club_loc_${tenantSlug}`) : null
        setLocationId(list.find((l: { _id: string }) => l._id === saved)?._id ?? (list.length === 1 ? list[0]._id : null))
      })
      .catch(() => setLocations([]))
  }, [tenantSlug])

  useEffect(() => {
    fetchData()
  }, [locationId]) // eslint-disable-line react-hooks/exhaustive-deps

  function chooseLocation(id: string) {
    setLocationId(id)
    if (typeof window !== 'undefined') localStorage.setItem(`club_loc_${tenantSlug}`, id)
  }

  // Viste la vitrina de recompensas (1 por carga de listado)
  useEffect(() => {
    if (!loading && items.length > 0) {
      trackRewardViewed({ type: 'store_item', pointsRequired: items[0]?.pointsCost, tenantSlug })
    }
  }, [loading]) // eslint-disable-line react-hooks/exhaustive-deps

  async function fetchData() {
    setLoading(true)
    try {
      const [itemsRes, configRes] = await Promise.all([
        // Con sede: solo los premios cuyo producto está disponible hoy ahí.
        fetch(`/api/${tenantSlug}/store/items?isActive=true${locationId ? `&locationId=${locationId}` : ''}`),
        fetch(`/api/${tenantSlug}/store/config`),
      ])

      const itemsData = await itemsRes.json()
      const configData = await configRes.json()

      if (itemsRes.ok) setItems(itemsData.items || [])
      if (configRes.ok) setConfig(configData.config)
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setLoading(false)
    }
  }

  const filteredItems = items.filter(item =>
    filterCategory === 'all' || item.category === filterCategory
  )

  const featuredItems = filteredItems.filter(item => item.isFeatured)
  const regularItems = filteredItems.filter(item => !item.isFeatured)

  // Tocar «Canjear» abre la confirmación: sede + «¿ya estás en el local?».
  const handleRedeem = async (itemId: string) => {
    const clicked = items.find(i => i._id === itemId)
    trackRewardInteraction({ rewardId: itemId, type: 'store_item', value: clicked?.pointsCost, action: 'tap', tenantSlug })
    if (locations.length > 1 && !locationId) {
      toast.error('Elegí primero en qué sede vas a retirar el premio')
      return
    }
    if (clicked) setConfirming(clicked)
  }

  const doRedeem = async (itemId: string, arrived: boolean) => {
    setRedeeming(true)
    try {
      const res = await fetch(`/api/${tenantSlug}/store/redemptions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...memberHeaders(tenantSlug, isAuthenticated),
        },
        body: JSON.stringify({ storeItemId: itemId, locationId, arrived }),
      })
      const data = await res.json()
      if (!res.ok) {
        if (data.currentPurchases !== undefined && data.requiredPurchases !== undefined) {
          toast.error(`Necesitás ${data.requiredPurchases} compras para canjear. Llevás ${data.currentPurchases}.`)
          return
        }
        throw new Error(data.error || 'Error al canjear')
      }

      const redemption = data.redemption || data

      setConfirming(null)
      setRedeemedItem({
        item: items.find(i => i._id === itemId)!,
        redemptionId: String(redemption._id),
        redemptionCode: redemption.redemptionCode,
        expiresAt: redemption.expiresAt,
        arrived,
        locationName: locations.find((l) => l._id === String(redemption.locationId ?? locationId))?.name ?? null,
      })

      setPoints(data.member?.points ?? points - items.find(i => i._id === itemId)!.pointsCost)

      if (data.microSosApplied && data.pendingAdvance > 0) {
        toast.success(`Canje exitoso. Tenés ${data.pendingAdvance} puntos pendientes para consolidar en tu próxima compra.`, { duration: 6000 })
      }
    } catch (err: any) {
      toast.error(err.message || 'Error al canjear')
    } finally {
      setRedeeming(false)
    }
  }

  if (showMyRedemptions) {
    return (
      <MyRedemptions
        tenantSlug={tenantSlug}
        clubName={clubName}
        onBack={() => setShowMyRedemptions(false)}
        menuUrl={menuUrl}
      />
    )
  }

  if (redeemedItem) {
    return (
      <RedemptionSuccess
        tenantSlug={tenantSlug}
        redemption={{
          ...redeemedItem,
          pointsUsed: redeemedItem.item.pointsCost,
        }}
        item={redeemedItem.item}
        member={{
          id: memberId,
          loyalty: { points, tier: memberTier },
        }}
        isAuthenticated={isAuthenticated}
        onBack={() => {
          setRedeemedItem(null)
          fetchData()
        }}
        menuUrl={menuUrl}
      />
    )
  }

  if (loading) {
    return (
      <div
        className="min-h-screen flex items-center justify-center"
        style={{ backgroundColor: 'var(--tgo-surface-0)' }}
      >
        <div style={{ color: 'var(--tgo-text-muted)' }}>Cargando...</div>
      </div>
    )
  }

  if (!config?.enabled) {
    return (
      <div
        className="min-h-screen flex items-center justify-center p-4"
        style={{ backgroundColor: 'var(--tgo-surface-0)' }}
      >
        <div className="max-w-md w-full" style={{ borderRadius: 'var(--tgo-radius-xl)', backgroundColor: 'var(--tgo-card)', border: '1px solid var(--tgo-border)' }}>
          <EmptyState
            icon={<Gift size={48} />}
            title="Tienda no disponible"
            subtitle="La tienda de recompensas no está habilitada en este momento."
            secondaryAction={onBack ? { label: "Volver", onClick: onBack } : undefined}
          />
        </div>
      </div>
    )
  }

  const brandColor = tenantBranding?.primaryColor || 'var(--tgo-brand-primary)'

  return (
    <div
      className="min-h-screen"
      style={{ background: `linear-gradient(180deg, var(--tgo-surface-0), var(--tgo-surface-1) 50%)` }}
    >
      {/* Header */}
      <div className="relative pt-12 pb-8 px-4" style={{ backgroundColor: brandColor }}>
        <div className="max-w-4xl mx-auto">
          <div className="flex items-center gap-4 mb-6">
            {onBack && (
              <button
                onClick={() => { haptic.impact('light'); onBack() }}
                aria-label="Volver al club"
                className="flex items-center gap-2 px-4 py-2 text-sm font-bold transition-all border-2"
                style={{
                  color: 'white',
                  backgroundColor: 'rgba(255,255,255,0.15)',
                  borderColor: 'rgba(255,255,255,0.3)',
                  borderRadius: 'var(--tgo-radius-md)',
                }}
              >
                <ArrowLeft size={18} />
                VOLVER AL MENU DE {clubName?.toUpperCase() || 'CLUB'}
              </button>
            )}
            <h1 className="text-3xl font-black text-white tracking-tight">
              {config.title}
            </h1>
          </div>

          {menuUrl && (
            <button
              onClick={() => { haptic.impact('light'); router.push(menuUrl) }}
              aria-label="Volver al menú"
              className="w-fit mb-4 flex items-center gap-2 px-4 py-2 text-sm font-bold transition-all border-2"
              style={{
                color: 'white',
                backgroundColor: 'rgba(255,255,255,0.15)',
                borderColor: 'rgba(255,255,255,0.3)',
                borderRadius: 'var(--tgo-radius-md)',
              }}
            >
              <ArrowLeft size={18} />
              Volver al Menú
            </button>
          )}

          {/* Points Balance */}
          <div
            className="p-4 mb-6"
            style={{
              borderRadius: 'var(--tgo-radius-xl)',
              backgroundColor: 'rgba(255,255,255,0.1)',
              border: '1px solid rgba(255,255,255,0.2)',
            }}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div
                  className="w-12 h-12 rounded-full flex items-center justify-center"
                  style={{ backgroundColor: 'rgba(255,255,255,0.2)' }}
                >
                  <Star size={24} className="text-yellow-300 fill-yellow-300" />
                </div>
                <div className="text-right">
                  <p className="text-3xl font-black text-white">{points}</p>
                  <p className="text-xs text-white font-medium">Puntos disponibles</p>
                </div>
              </div>
              <div
                className="px-3 py-1 text-black font-bold text-sm"
                style={{ borderRadius: 'var(--tgo-radius-md)', backgroundColor: 'white' }}
              >
                {memberTier === 'none' ? 'Sin nivel' : memberTier}
              </div>
            </div>
          </div>

          {config.heroImageUrl && (
            <img
              src={config.heroImageUrl}
              alt="Hero"
              className="w-full h-48 object-cover mb-4"
              style={{ borderRadius: 'var(--tgo-radius-xl)' }}
            />
          )}

          <p className="text-white text-sm">{config.description}</p>
        </div>
      </div>

      {/* Content */}
      <div className="max-w-4xl mx-auto px-4 py-8">
        {locations.length > 1 && (
          <div className="mb-5">
            <p className="mb-2 flex items-center gap-1.5 text-sm font-bold" style={{ color: 'var(--tgo-text-primary)' }}>
              <MapPin size={16} /> ¿En qué sede retirás?
            </p>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {locations.map((l) => (
                <button
                  key={l._id}
                  type="button"
                  onClick={() => { haptic.selection(); chooseLocation(l._id) }}
                  aria-pressed={locationId === l._id}
                  className="shrink-0 px-4 py-2 text-sm font-bold"
                  style={{
                    borderRadius: 'var(--tgo-radius-md)',
                    backgroundColor: locationId === l._id ? 'var(--tgo-state-trust)' : 'var(--tgo-card)',
                    color: locationId === l._id ? 'white' : 'var(--tgo-text-primary)',
                    border: `1px solid ${locationId === l._id ? 'var(--tgo-state-trust)' : 'var(--tgo-border)'}`,
                  }}
                >
                  {l.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {confirming && (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label="Confirmar canje">
            <div className="w-full max-w-md p-5" style={{ borderRadius: 'var(--tgo-radius-xl)', backgroundColor: 'var(--tgo-card)' }}>
              <h2 className="text-lg font-black" style={{ color: 'var(--tgo-text-primary)' }}>Canjear «{confirming.name}»</h2>
              <p className="mb-1 text-sm" style={{ color: 'var(--tgo-text-muted)' }}>
                Se descuentan {confirming.pointsCost} puntos.
                {locations.find((l) => l._id === locationId) ? <> Retirás en <b>{locations.find((l) => l._id === locationId)!.name}</b>.</> : null}
              </p>
              <p className="mb-4 text-sm font-bold" style={{ color: 'var(--tgo-text-primary)' }}>¿Ya estás en el local?</p>
              <button
                type="button"
                disabled={redeeming}
                onClick={() => { haptic.success(); void doRedeem(confirming._id, true) }}
                className="mb-2 flex w-full items-center justify-center gap-2 py-3.5 text-base font-black text-white disabled:opacity-60"
                style={{ borderRadius: 'var(--tgo-radius-md)', backgroundColor: 'var(--tgo-state-success)' }}
              >
                <Store size={18} /> Sí, estoy en el local
              </button>
              <button
                type="button"
                disabled={redeeming}
                onClick={() => { haptic.impact('light'); void doRedeem(confirming._id, false) }}
                className="mb-2 flex w-full items-center justify-center gap-2 py-3 text-sm font-bold disabled:opacity-60"
                style={{ borderRadius: 'var(--tgo-radius-md)', border: '1px solid var(--tgo-border)', color: 'var(--tgo-text-primary)' }}
              >
                <Clock size={16} /> Lo retiro después (aviso cuando llegue)
              </button>
              <button type="button" disabled={redeeming} onClick={() => setConfirming(null)} className="w-full py-2 text-sm" style={{ color: 'var(--tgo-text-muted)' }}>
                Cancelar
              </button>
            </div>
          </div>
        )}

        {/* Category Filters */}
        <div
          className="flex items-center gap-2 mb-6 overflow-x-auto pb-2"
          role="tablist"
          aria-label="Filtrar por categoría"
        >
          <Filter size={18} className="shrink-0" style={{ color: 'var(--tgo-text-muted)' }} />
          {CATEGORIES.map(cat => (
            <button
              key={cat.value}
              role="tab"
              aria-selected={filterCategory === cat.value}
              onClick={() => { haptic.selection(); setFilterCategory(cat.value) }}
              className="shrink-0 px-4 py-2 text-sm font-bold transition-all"
              style={{
                borderRadius: 'var(--tgo-radius-md)',
                backgroundColor: filterCategory === cat.value ? 'var(--tgo-state-trust)' : 'var(--tgo-card)',
                color: filterCategory === cat.value ? 'white' : 'var(--tgo-text-primary)',
                border: `1px solid ${filterCategory === cat.value ? 'var(--tgo-state-trust)' : 'var(--tgo-border)'}`,
              }}
            >
              {cat.icon} {cat.label}
            </button>
          ))}
          <button
            onClick={() => { haptic.impact('light'); setShowMyRedemptions(true) }}
            aria-label="Ver mis canjes"
            className="shrink-0 ml-auto px-4 py-2 text-sm font-bold transition-all"
            style={{
              borderRadius: 'var(--tgo-radius-md)',
              border: '1px solid var(--tgo-border)',
              backgroundColor: 'var(--tgo-card)',
              color: 'var(--tgo-text-primary)',
            }}
          >
            Mis Canjes
          </button>
        </div>

        {/* Featured Items */}
        {featuredItems.length > 0 && (
          <div className="mb-8">
            <h2
              className="text-lg font-bold mb-4 flex items-center gap-2"
              style={{ color: 'var(--tgo-text-primary)' }}
            >
              <Star size={18} className="text-amber-500 fill-amber-500" />
              Destacados
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {featuredItems.map(item => (
                <StoreItemCard
                  key={item._id}
                  item={item}
                  memberPoints={points}
                  memberTier={memberTier}
                  onRedeem={handleRedeem}
                />
              ))}
            </div>
          </div>
        )}

        {/* Regular Items */}
        {regularItems.length > 0 && (
          <div>
            <h2
              className="text-lg font-bold mb-4 flex items-center gap-2"
              style={{ color: 'var(--tgo-text-primary)' }}
            >
              <Package size={18} />
              Todos los artículos
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {regularItems.map(item => (
                <StoreItemCard
                  key={item._id}
                  item={item}
                  memberPoints={points}
                  memberTier={memberTier}
                  onRedeem={handleRedeem}
                />
              ))}
            </div>
          </div>
        )}

        {filteredItems.length === 0 && (
          <EmptyState
            icon={<Package size={48} />}
            title="No hay artículos disponibles"
            subtitle="Probá con otra categoría o volvé más tarde."
          />
        )}
      </div>
    </div>
  )
}
