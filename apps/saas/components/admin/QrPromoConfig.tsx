'use client'

import { useState, useEffect } from 'react'
import { Save, Percent, ToggleLeft, ToggleRight, Info, QrCode, Gift, AlertCircle, ArrowRight, ImageIcon, MessageSquare, Tag, Loader, ShoppingCart, AlertTriangle, Plus, Trash2, Copy, Edit3, X, MapPin, Star, Globe, Calendar } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface QrPromoConfigProps {
  tenantSlug: string
  /** Tienda (05/12/2026): QR a /tienda en los comercios con tienda. */
  storeBase?: 'menu' | 'tienda'
}

interface QrPromoItem {
  _id: string
  scope?: 'tenant' | 'global'
  slug: string
  isEnabled: boolean
  scheduledStart?: string | null
  scheduledEnd?: string | null
  activeDays?: number[]
  type: 'discount' | 'info' | 'loyalty'
  discountPercentage: number
  frequency: 'once' | 'every_visit' | 'daily'
  title: string
  subtitle: string
  buttonText: string
  termsText: string
  imageUrl?: string
  badgeLabel: string
  offLabel: string
  takeawayWarningTitle: string
  takeawayWarningText: string
  loadingText: string
  checkoutDiscountLabel: string
  sourceTriggers: string[]
  /** Sede a la que está acotada la promo. null = todas las sedes (explícito) */
  locationId?: string | null
  // Club Discount fields
  memberOnly?: boolean
  cooldownHours?: number
  clubScope?: 'all' | 'category' | 'item'
  clubScopeCategoryIds?: string[]
  clubScopeItemIds?: string[]
  maxRedemptions?: number
}

import { menuHref, locationPathSegment } from '@/lib/menu/location-ref'
import AdsMediaUpload from '@/components/media/AdsMediaUpload'

interface LocationOption {
  _id: string
  slug?: string
  name: string
  address?: string
}

const DEFAULT_PROMO: Omit<QrPromoItem, '_id'> = {
  slug: '',
  isEnabled: false,
  type: 'discount',
  discountPercentage: 15,
  frequency: 'once',
  title: '¡Primera vez por QR!',
  subtitle: 'Obtené {discount}% OFF en tu primer pedido takeaway',
  buttonText: 'Ver menú',
  termsText: 'Válido solo para pedidos takeaway. No acumulable con otras promociones.',
  imageUrl: '',
  badgeLabel: 'SOLO POR HOY',
  offLabel: 'OFF',
  takeawayWarningTitle: 'DESCUENTO EXCLUSIVO PARA TAKEAWAY',
  takeawayWarningText: 'No aplicable para consumir en el local',
  loadingText: 'Procesando...',
  checkoutDiscountLabel: 'Descuento QR',
  sourceTriggers: ['qr'],
  activeDays: [0, 1, 2, 3, 4, 5, 6],
}

function isPromoActive(promo: QrPromoItem): boolean {
  if (!promo.isEnabled) return false
  const now = new Date()
  if (promo.scheduledStart && new Date(promo.scheduledStart) > now) return false
  if (promo.scheduledEnd && new Date(promo.scheduledEnd) < now) return false
  return true
}

function getPromoStatus(promo: QrPromoItem): { label: string; color: string } {
  if (!promo.isEnabled) return { label: 'Desactivada', color: 'text-gray-400' }
  const now = new Date()
  if (promo.scheduledStart && new Date(promo.scheduledStart) > now) return { label: 'Programada', color: 'text-blue-500' }
  if (promo.scheduledEnd && new Date(promo.scheduledEnd) < now) return { label: 'Expirada', color: 'text-red-400' }
  return { label: 'Activa', color: 'text-green-600' }
}

export default function QrPromoConfig({ tenantSlug, storeBase = 'menu' }: QrPromoConfigProps) {
  const [promos, setPromos] = useState<QrPromoItem[]>([])
  const [globalPromos, setGlobalPromos] = useState<QrPromoItem[]>([])
  const [locations, setLocations] = useState<LocationOption[]>([])
  const [selectedLoc, setSelectedLoc] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [newSlug, setNewSlug] = useState('')
  const [editing, setEditing] = useState<QrPromoItem | null>(null)

  useEffect(() => {
    Promise.all([fetchPromos(), fetchLocations()])
  }, [tenantSlug])

  const fetchLocations = async () => {
    try {
      const res = await fetch(`/api/${tenantSlug}/locations?limit=100`)
      const data = await res.json()
      if (data.locations) setLocations(data.locations)
    } catch (e) {
      console.error('Error fetching locations:', e)
    }
  }

  const fetchPromos = async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/${tenantSlug}/admin/qr-promos`)
      const data = await res.json()
      if (data.promos) setPromos(data.promos)
      if (data.globalPromos) setGlobalPromos(data.globalPromos)
    } catch (e) {
      console.error('Error fetching promos:', e)
    } finally {
      setLoading(false)
    }
  }

  const baseUrl = typeof window !== 'undefined' ? `${window.location.protocol}//${window.location.host}` : ''

  const getPromoUrl = (promo: QrPromoItem) => {
    // QR nuevos con el nombre de la sede (los viejos con el código siguen andando).
    const loc = locations.find((l) => l._id === promo.locationId)
    const id = loc ? locationPathSegment(loc) : promo.locationId || '{locationId}'
    return `${baseUrl}/${tenantSlug}/${storeBase}/${id}?source=qr&promo=${promo.slug}`
  }

  const handleCreate = async () => {
    const slug = newSlug.toLowerCase().trim()
    if (!slug) return
    setSaving(true)
    setError('')
    try {
      const res = await fetch(`/api/${tenantSlug}/admin/qr-promos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...DEFAULT_PROMO, slug }),
      })
      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Error al crear')
      }
      const data = await res.json()
      setPromos(prev => [data.promo, ...prev])
      setCreating(false)
      setNewSlug('')
      setEditingId(data.promo._id)
      setEditing(data.promo)
    } catch (e: any) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  const handleUpdate = async (id: string, data: Partial<QrPromoItem>) => {
    setSaving(true)
    setError('')
    try {
      const res = await fetch(`/api/${tenantSlug}/admin/qr-promos/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!res.ok) {
        const d = await res.json()
        throw new Error(d.error || 'Error al guardar')
      }
      const result = await res.json()
      setPromos(prev => prev.map(p => p._id === id ? result.promo : p))
      setEditing(result.promo)
      setSaved(true)
      setTimeout(() => setSaved(false), 3000)
    } catch (e: any) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id: string) => {
    if (!confirm('¿Eliminar esta promo QR definitivamente?')) return
    setSaving(true)
    setError('')
    try {
      const res = await fetch(`/api/${tenantSlug}/admin/qr-promos/${id}`, {
        method: 'DELETE',
      })
      if (!res.ok) {
        const d = await res.json()
        throw new Error(d.error || 'Error al eliminar')
      }
      setPromos(prev => prev.filter(p => p._id !== id))
      if (editingId === id) {
        setEditingId(null)
        setEditing(null)
      }
    } catch (e: any) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text)
  }

  const formatDate = (d: string | null | undefined) => {
    if (!d) return ''
    return new Date(d).toISOString().slice(0, 16)
  }

  if (loading) {
    return (
      <div className="bg-card border-2 border-border/60 rounded-2xl p-8">
        <div className="text-center text-muted-foreground">Cargando configuraciones...</div>
      </div>
    )
  }

  function renderPromoCard(promo: QrPromoItem, isGlobal?: boolean) {
    const status = getPromoStatus(promo)
    return (
      <div key={promo._id} className="bg-white rounded-xl border border-[#F74211]/10 overflow-hidden">
        {/* Header de la promo */}
        <div className="flex items-center justify-between px-4 py-3 bg-gray-50 border-b border-gray-100">
          <div className="flex items-center gap-3">
            {isGlobal && (
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 flex items-center gap-1 uppercase tracking-wider">
                <Globe size={10} /> Global
              </span>
            )}
            <button
              onClick={() => {
                if (!isGlobal) {
                  if (editingId === promo._id) {
                    setEditingId(null)
                    setEditing(null)
                  } else {
                    setEditingId(promo._id)
                    setEditing(promo)
                  }
                }
              }}
              className={cn(
                'flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition-all',
                isGlobal ? 'text-gray-400 cursor-default' :
                editingId === promo._id
                  ? 'bg-[#F74211]/10 text-[#F74211]'
                  : 'text-gray-600 hover:bg-gray-100'
              )}
            >
              {!isGlobal && <Edit3 size={14} />}
              {promo.slug}
            </button>
            <span className={cn(
              'text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider',
              promo.type === 'discount' ? 'bg-green-100 text-green-700' :
              promo.type === 'loyalty' ? 'bg-purple-100 text-purple-700' :
              'bg-blue-100 text-blue-700'
            )}>
              {promo.type === 'discount' ? `${promo.discountPercentage}%` : promo.type}
            </span>
            <span className={cn('text-[10px] font-medium', status.color)}>
              {status.label}
            </span>
            {!isGlobal && (
              <button
                onClick={() => {
                  const enabled = !promo.isEnabled
                  handleUpdate(promo._id, { isEnabled: enabled })
                }}
                className={promo.isEnabled ? 'text-green-500' : 'text-gray-300'}
              >
                {promo.isEnabled ? <ToggleRight size={20} /> : <ToggleLeft size={20} />}
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {!isGlobal && (
              <>
                <button
                  onClick={() => copyToClipboard(getPromoUrl(promo))}
                  className="text-gray-400 hover:text-gray-600 p-1"
                  title="Copiar URL del QR"
                >
                  <Copy size={14} />
                </button>
                <button
                  onClick={() => handleDelete(promo._id)}
                  className="text-red-300 hover:text-red-500 p-1"
                  title="Eliminar promo"
                >
                  <Trash2 size={14} />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Scheduling info */}
        {(promo.scheduledStart || promo.scheduledEnd) && (
          <div className="px-4 py-2 bg-blue-50/50 border-b border-gray-100 flex items-center gap-3 text-xs text-blue-700">
            <Calendar size={12} />
            {promo.scheduledStart && <span>Desde: {new Date(promo.scheduledStart).toLocaleDateString('es-AR')} {new Date(promo.scheduledStart).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}</span>}
            {promo.scheduledEnd && <span>Hasta: {new Date(promo.scheduledEnd).toLocaleDateString('es-AR')} {new Date(promo.scheduledEnd).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}</span>}
          </div>
        )}

        {/* URL del QR */}
        {!isGlobal && (
          <div className="px-4 py-2 bg-gray-50/50 border-b border-gray-100 space-y-1.5">
            <div className="flex items-center gap-2 text-xs text-gray-500">
              <MapPin size={12} />
              <span className="font-medium">¿En qué sede se habilita esta promo?</span>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={promo.locationId || ''}
                onChange={(e) => handleUpdate(promo._id, { locationId: e.target.value || null })}
                disabled={saving}
                className="text-xs font-mono px-2 py-1 rounded border border-gray-200 bg-white focus:outline-none focus:ring-1 focus:ring-[#F74211]/30 max-w-[220px]"
              >
                <option value="">Todas las sedes</option>
                {locations.map(loc => (
                  <option key={loc._id} value={loc._id}>{loc.name}{loc.address ? ` — ${loc.address}` : ''}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-gray-400 font-semibold uppercase tracking-wider w-16 shrink-0">QR:</span>
                <span className="text-xs text-gray-400 font-mono truncate flex-1" title={getPromoUrl(promo)}>
                  {getPromoUrl(promo)}
                </span>
                <button onClick={() => {
                  if (!promo.locationId) return
                  copyToClipboard(getPromoUrl(promo))
                }} className="text-[#F74211] hover:text-[#F74211]/70 font-medium text-[10px] whitespace-nowrap disabled:opacity-40"
                  disabled={!promo.locationId}
                >
                  Copiar
                </button>
              </div>
              {!promo.locationId && (
                <p className="text-[10px] text-amber-600">
                  Esta promo aplica en todas las sedes. Asigná una sede para copiar la URL del QR.
                </p>
              )}
              {promo.sourceTriggers && promo.sourceTriggers.length > 0 && (
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-gray-400 font-semibold uppercase tracking-wider w-16 shrink-0">Source:</span>
                  <div className="flex flex-wrap gap-1">
                    {promo.sourceTriggers.map(st => (
                      <span key={st} className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-50 text-blue-600 border border-blue-100">
                        {st}
                      </span>
                    ))}
                  </div>
                  <span className="text-[10px] text-gray-400">coinciden con <code className="bg-gray-100 px-1 rounded">?source=...</code></span>
                </div>
              )}
            </div>
            {locations.length === 0 && (
              <p className="text-[10px] text-amber-600">Creá al menos una sucursal primero para generar la URL del QR.</p>
            )}
          </div>
        )}

        {/* Editor expandido (solo para promos del tenant) */}
        {!isGlobal && editingId === promo._id && editing && (
          <div className="p-4 space-y-4 border-t border-gray-100">
            <PromoEditor
              data={editing}
              tenantSlug={tenantSlug}
              onChange={(updates) => setEditing(prev => prev ? { ...prev, ...updates } : prev)}
              onSave={() => {
                if (editing) handleUpdate(editing._id, editing)
              }}
              saving={saving}
            />
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="bg-gradient-to-br from-[#FFF5F0] to-white border-2 border-[#F74211]/20 rounded-2xl p-6 space-y-6">
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-xl font-bold text-foreground flex items-center gap-2">
            <Gift size={24} className="text-[#F74211]" />
            Marketing QR — Promociones
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            Creá múltiples promociones QR. Cada QR físico apunta a una URL distinta con su slug.
          </p>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-600">
          {error}
        </div>
      )}

      {/* Promos globales (read-only) */}
      {globalPromos.length > 0 && (
        <div>
          <h3 className="text-sm font-bold text-indigo-600 flex items-center gap-2 mb-3">
            <Globe size={16} />
            Promociones Globales (desde Super Admin)
          </h3>
          <div className="space-y-3">
            {globalPromos.map(promo => renderPromoCard(promo, true))}
          </div>
        </div>
      )}

      {/* Lista de promos del tenant */}
      <div className="space-y-4">
        {promos.map(promo => renderPromoCard(promo))}

        {promos.length === 0 && !creating && (
          <div className="text-center py-12 bg-white rounded-xl border border-dashed border-gray-200">
            <Gift size={40} className="mx-auto text-gray-300 mb-3" />
            <p className="text-gray-500 font-medium">No hay promociones QR todavía</p>
            <p className="text-gray-400 text-sm mt-1">Creá la primera para empezar</p>
          </div>
        )}
      </div>

      {/* Crear nueva promo */}
      {creating ? (
        <div className="bg-white rounded-xl p-4 border border-[#F74211]/10 space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-sm font-medium text-foreground flex items-center gap-2">
              <QrCode size={16} className="text-[#F74211]" />
              Nueva Promo QR
            </label>
            <button onClick={() => { setCreating(false); setNewSlug(''); setError('') }} className="text-gray-400 hover:text-gray-600">
              <X size={18} />
            </button>
          </div>
          <p className="text-xs text-gray-500">
            Elegí un identificador único para esta promo. El slug identifica la promo; los sources definen qué <code className="bg-gray-100 px-1 rounded">?source=...</code> la activan.
          </p>
          <div className="flex items-center gap-2">
            {locations.length > 0 ? (
              <span className="text-sm text-gray-400 font-mono truncate">
                {baseUrl}/{tenantSlug}/menu/
                <select
                  value={selectedLoc['__new'] || ''}
                  onChange={(e) => setSelectedLoc(prev => ({ ...prev, __new: e.target.value }))}
                  className="text-xs font-mono px-1 py-0.5 rounded border border-gray-200 bg-white focus:outline-none focus:ring-1 focus:ring-[#F74211]/30"
                >
                  {locations.map(loc => (
                    <option key={loc._id} value={loc._id}>{loc.name}</option>
                  ))}
                </select>
                ?source=qr&amp;promo=
              </span>
            ) : (
              <span className="text-sm text-gray-400 font-mono">Creá una sucursal primero</span>
            )}
            <input
              type="text"
              value={newSlug}
              onChange={e => setNewSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
              placeholder="ej: takeaway, mesa, puerta"
              className="flex-1 px-3 py-2 rounded-lg border border-gray-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#F74211]/30"
              onKeyDown={e => e.key === 'Enter' && handleCreate()}
            />
          </div>
          {newSlug && (
            <p className="text-xs text-gray-400">
              También podés usar solo <code className="bg-gray-100 px-1 rounded">?source=instagram</code> y configurar <strong>"instagram"</strong> en los Sources de esta promo.
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => { setCreating(false); setNewSlug(''); setError('') }}>
              Cancelar
            </Button>
            <Button size="sm" onClick={handleCreate} disabled={!newSlug.trim() || saving}
              style={{ backgroundColor: '#F74211', color: 'white' }}>
              {saving ? 'Creando...' : 'Crear promo'}
            </Button>
          </div>
        </div>
      ) : (
        <button
          onClick={() => setCreating(true)}
          className="w-full py-3 rounded-xl border-2 border-dashed border-gray-200 text-gray-400 hover:border-[#F74211] hover:text-[#F74211] font-medium text-sm transition-all flex items-center justify-center gap-2"
        >
          <Plus size={16} />
          Nueva promo QR
        </button>
      )}

      <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
        <div className="flex items-start gap-2">
          <AlertCircle size={18} className="text-blue-500 mt-0.5" />
          <div className="text-sm text-blue-800 space-y-1">
            <p className="font-medium">¿Cómo funciona?</p>
            <ul className="list-disc list-inside space-y-1 text-blue-700">
              <li>Cada promo tiene <strong>Sources que la disparan</strong>. Cuando un cliente llega con <code className="bg-blue-100 px-1 rounded">?source=...</code> coincidente, se activa esa promo.</li>
              <li><strong>QR físico:</strong> Apuntá el QR a <code className="bg-blue-100 px-1 rounded">?source=qr&amp;promo=slug</code> — siempre muestra la promo de ese slug. También podés usar <code className="bg-blue-100 px-1 rounded">?source=qr-calle</code> y configurar ese source en la promo deseada.</li>
              <li><strong>Instagram / redes:</strong> Usá <code className="bg-blue-100 px-1 rounded">?source=instagram</code> en el link de tu bio. Configurá el source "instagram" en la promo que quieras mostrar.</li>
              <li><strong>Múltiples promos activas:</strong> Cada QR puede tener su propio contenido (descuento, info, registro al club). Se editan desde este panel sin cambiar la URL ni reimprimir el QR.</li>
              <li><strong>Programación:</strong> Podés configurar fecha de inicio y fin para que las promos se activen/desactiven automáticamente.</li>
              <li><strong>Sin source específico:</strong> Se muestra la última promo habilitada como predeterminada.</li>
            </ul>
          </div>
        </div>
      </div>

      {saved && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-700 text-center">
          ✓ Cambios guardados correctamente
        </div>
      )}
    </div>
  )
}

/* ─── Editor de una promo individual ─── */
interface PromoEditorProps {
  data: QrPromoItem
  tenantSlug: string
  onChange: (updates: Partial<QrPromoItem>) => void
  onSave: () => void
  saving: boolean
}

function PromoEditor({ data, tenantSlug, onChange, onSave, saving }: PromoEditorProps) {
  return (
    <div className="space-y-4">
      {/* Tipo de campaña */}
      <div>
        <label className="flex items-center gap-2 text-sm font-medium text-foreground mb-2">
          <QrCode size={16} className="text-[#F74211]" />
          Tipo de Campaña
        </label>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          {[
            { value: 'discount' as const, label: 'Promocional', desc: 'Ofrece un % de descuento' },
            { value: 'info' as const, label: 'Informativo', desc: 'Solo mensaje (sin descuento)' },
            { value: 'loyalty' as const, label: 'Captación Club', desc: 'Registro Nombre + Teléfono' },
          ].map((option) => (
            <button
              key={option.value}
              onClick={() => onChange({ type: option.value })}
              className={cn(
                'p-3 rounded-lg border-2 text-left transition-all',
                data.type === option.value
                  ? 'border-[#F74211] bg-[#F74211]/5'
                  : 'border-gray-200 hover:border-gray-300'
              )}
            >
              <p className="font-bold text-sm">{option.label}</p>
              <p className="text-[10px] text-muted-foreground leading-tight">{option.desc}</p>
            </button>
          ))}
        </div>
      </div>

      {data.type === 'discount' && (
        <div>
          <label className="flex items-center gap-2 text-sm font-medium text-foreground mb-1">
            <Percent size={16} className="text-[#F74211]" />
            Beneficio del escaneo
          </label>
          <div className="flex items-center gap-4">
            <input
              type="range"
              min="5"
              max="50"
              step="5"
              value={data.discountPercentage}
              onChange={(e) => onChange({ discountPercentage: parseInt(e.target.value) })}
              className="flex-1 h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-[#F74211]"
            />
            <div className="w-20 h-12 flex items-center justify-center rounded-xl font-bold text-lg bg-[#F74211] text-white">
              {data.discountPercentage}%
            </div>
          </div>
        </div>
      )}

      {/* Imagen */}
      <div>
        <label className="flex items-center gap-2 text-sm font-medium text-foreground mb-2">
          <ImageIcon size={16} className="text-[#F74211]" />
          Imagen del Banner
        </label>
        <div className="max-w-xs">
          {/* CP3: ícono de la QrPromo, subido a la cuenta ads (sin recorte). */}
          <AdsMediaUpload
            endpointBase={`/api/${tenantSlug}/media`}
            surface="qr_promo"
            value={data.imageUrl ? { kind: 'image', url: data.imageUrl } : null}
            onChange={(m) => onChange({ imageUrl: m?.url ?? '' })}
          />
        </div>
      </div>

      {/* Frecuencia */}
      <div>
        <label className="flex items-center gap-2 text-sm font-medium text-foreground mb-2">
          <QrCode size={16} className="text-[#F74211]" />
          ¿Con qué frecuencia se muestra?
        </label>
        <div className="grid grid-cols-3 gap-2">
          {[
            { value: 'once' as const, label: 'Una vez', desc: 'Por dispositivo' },
            { value: 'daily' as const, label: 'Diario', desc: 'Una vez por día' },
            { value: 'every_visit' as const, label: 'Siempre', desc: 'Cada visita' },
          ].map((option) => (
            <button
              key={option.value}
              onClick={() => onChange({ frequency: option.value })}
              className={cn(
                'p-3 rounded-lg border-2 text-left transition-all',
                data.frequency === option.value
                  ? 'border-[#F74211] bg-[#F74211]/5'
                  : 'border-gray-200 hover:border-gray-300'
              )}
            >
              <p className="font-medium text-sm">{option.label}</p>
              <p className="text-xs text-muted-foreground">{option.desc}</p>
            </button>
          ))}
        </div>
      </div>

      {/* Fuentes que disparan esta promo */}
      <div>
        <label className="flex items-center gap-2 text-sm font-medium text-foreground mb-2">
          <QrCode size={16} className="text-[#F74211]" />
          Sources que disparan esta promo
        </label>
        <input
          type="text"
          value={data.sourceTriggers?.join(', ') || 'qr'}
          onChange={(e) => {
            const raw = e.target.value
            const triggers = raw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
            onChange({ sourceTriggers: triggers })
          }}
          placeholder="qr, instagram, facebook, qr-calle, qr-caja"
          className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F74211]/30"
        />
        <p className="text-xs text-gray-400 mt-1 leading-relaxed">
          Cuando un cliente llegue con <code className="bg-gray-100 px-1 rounded">?source=...</code> coincidente, se activará esta promo.
          Si ningún source coincide, se mostrará la última promo habilitada como predeterminada.
        </p>
        <div className="flex flex-wrap gap-2 mt-2">
          {['qr', 'instagram', 'facebook', 'whatsapp', 'google', 'qr-calle', 'qr-mesa', 'qr-caja'].map(sug => {
            const active = data.sourceTriggers?.includes(sug)
            return (
              <button
                key={sug}
                type="button"
                onClick={() => {
                  const current = data.sourceTriggers || []
                  const next = active ? current.filter(s => s !== sug) : [...current, sug]
                  onChange({ sourceTriggers: next })
                }}
                className={`text-[10px] font-mono px-2 py-1 rounded-full border transition-all ${
                  active
                    ? 'bg-[#F74211]/10 border-[#F74211]/30 text-[#F74211] font-bold'
                    : 'bg-gray-50 border-gray-200 text-gray-400 hover:border-gray-300'
                }`}
              >
                {active ? '✓ ' : ''}{sug}
              </button>
            )
          })}
        </div>
      </div>

      {/* Programación (scheduling) */}
      <div>
        <label className="flex items-center gap-2 text-sm font-medium text-foreground mb-2">
          <Calendar size={16} className="text-[#F74211]" />
          Programación (opcional)
        </label>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium text-gray-500 mb-1 block">Inicio programado</label>
            <input
              type="datetime-local"
              value={data.scheduledStart ? new Date(data.scheduledStart).toISOString().slice(0, 16) : ''}
              onChange={(e) => onChange({ scheduledStart: e.target.value ? new Date(e.target.value).toISOString() : null })}
              className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F74211]/30"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-gray-500 mb-1 block">Fin programado</label>
            <input
              type="datetime-local"
              value={data.scheduledEnd ? new Date(data.scheduledEnd).toISOString().slice(0, 16) : ''}
              onChange={(e) => onChange({ scheduledEnd: e.target.value ? new Date(e.target.value).toISOString() : null })}
              className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F74211]/30"
            />
          </div>
        </div>
        <p className="text-xs text-gray-400 mt-1">
          Si no se configura fecha, la promo estará activa mientras esté habilitada.
        </p>
      </div>

      {/* ── Días de la semana ─────────────────────────────────────────────── */}
      <div className="border-t border-gray-100 pt-4">
        <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2 block">
          Días de la semana
        </label>
        <div className="flex gap-1">
          {['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'].map((day, i) => (
            <button
              key={i}
              type="button"
              onClick={() => {
                const current = data.activeDays ?? [0, 1, 2, 3, 4, 5, 6]
                const days = current.includes(i)
                  ? current.filter(d => d !== i)
                  : [...current, i]
                onChange({ activeDays: days })
              }}
              className={`w-9 h-7 rounded text-xs font-medium transition-colors ${
                (data.activeDays ?? [0, 1, 2, 3, 4, 5, 6]).includes(i)
                  ? 'bg-[#F74211] text-white'
                  : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
              }`}
            >
              {day}
            </button>
          ))}
        </div>
        <p className="text-xs text-gray-400 mt-1">
          Si no seleccionás ningún día, la promo aplica todos los días.
        </p>
      </div>

      {/* ── Club Discount ───────────────────────────────────────────────── */}
      <div className="border-t border-gray-100 pt-4">
        <label className="flex items-center gap-2 text-sm font-medium text-foreground mb-3">
          <Star size={16} className="text-[#F74211]" />
          Club — Descuento exclusivo para miembros
        </label>
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium">Solo miembros del club</p>
              <p className="text-xs text-gray-400">Solo los miembros activos del club pueden usar esta promo</p>
            </div>
            <button
              type="button"
              onClick={() => onChange({ memberOnly: !data.memberOnly })}
              className={cn(
                'relative inline-flex h-6 w-11 items-center rounded-full transition-colors',
                data.memberOnly ? 'bg-[#F74211]' : 'bg-gray-200'
              )}
            >
              <span className={cn(
                'inline-block h-4 w-4 transform rounded-full bg-white transition-transform',
                data.memberOnly ? 'translate-x-6' : 'translate-x-1'
              )} />
            </button>
          </div>

          {data.memberOnly && (
            <>
              <div>
                <label className="text-xs font-medium text-gray-500 mb-1 block">Porcentaje de descuento</label>
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min="5"
                    max="50"
                    step="5"
                    value={data.discountPercentage || 20}
                    onChange={(e) => onChange({ discountPercentage: parseInt(e.target.value) })}
                    className="flex-1 h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer accent-[#F74211]"
                  />
                  <div className="w-16 h-10 flex items-center justify-center rounded-lg font-bold text-sm bg-[#F74211] text-white">
                    {data.discountPercentage || 20}%
                  </div>
                </div>
                <p className="text-[10px] text-gray-400 mt-1">Descuento que aplicará a los miembros elegibles</p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-gray-500 mb-1 block">Cooldown (horas desde registro)</label>
                  <input
                    type="number"
                    min={0}
                    value={data.cooldownHours ?? 24}
                    onChange={(e) => onChange({ cooldownHours: parseInt(e.target.value) || 0 })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F74211]/30"
                  />
                  <p className="text-[10px] text-gray-400 mt-1">El miembro debe esperar estas horas después de afiliarse</p>
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-500 mb-1 block">Tope total de canjes</label>
                  <input
                    type="number"
                    min={0}
                    value={data.maxRedemptions ?? 0}
                    onChange={(e) => onChange({ maxRedemptions: parseInt(e.target.value) || 0 })}
                    className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F74211]/30"
                  />
                  <p className="text-[10px] text-gray-400 mt-1">0 = sin límite</p>
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-gray-500 mb-2 block">Alcance del descuento</label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { value: 'all' as const, label: 'Toda la carta' },
                    { value: 'category' as const, label: 'Categoría' },
                    { value: 'item' as const, label: 'Producto' },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onChange({ clubScope: opt.value })}
                      className={cn(
                        'p-2 rounded-lg border-2 text-xs font-medium text-left transition-all',
                        data.clubScope === opt.value
                          ? 'border-[#F74211] bg-[#F74211]/5'
                          : 'border-gray-200 hover:border-gray-300'
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {data.clubScope === 'category' && (
                <div>
                  <label className="text-xs font-medium text-gray-500 mb-1 block">Categorías elegibles (IDs separados por coma)</label>
                  <input
                    type="text"
                    value={data.clubScopeCategoryIds?.join(', ') || ''}
                    onChange={(e) => onChange({ clubScopeCategoryIds: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })}
                    placeholder="id1, id2, id3"
                    className="w-full px-3 py-2 rounded-lg border border-gray-200 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#F74211]/30"
                  />
                </div>
              )}

              {data.clubScope === 'item' && (
                <div>
                  <label className="text-xs font-medium text-gray-500 mb-1 block">Productos elegibles (IDs separados por coma)</label>
                  <input
                    type="text"
                    value={data.clubScopeItemIds?.join(', ') || ''}
                    onChange={(e) => onChange({ clubScopeItemIds: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })}
                    placeholder="id1, id2, id3"
                    className="w-full px-3 py-2 rounded-lg border border-gray-200 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#F74211]/30"
                  />
                </div>
              )}

              {/* Audit button */}
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => {
                    const slug = data.slug
                    if (!slug) return
                    window.open(`/api/${tenantSlug}/admin/club-audit?promoSlug=${slug}`, '_blank')
                  }}
                  className="text-xs text-blue-600 hover:text-blue-800 font-medium flex items-center gap-1"
                >
                  📊 Ver auditoría de abuso (primeras 48h)
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Textos del Banner */}
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-sm font-medium text-foreground">
          <MessageSquare size={16} className="text-[#F74211]" />
          Textos del Banner
        </div>

        <div className="space-y-3">
          <div>
            <label className="text-xs font-medium text-gray-500 mb-1 block">Título</label>
            <input type="text" value={data.title} onChange={(e) => onChange({ title: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F74211]/30" />
          </div>
          <div>
            <label className="text-xs font-medium text-gray-500 mb-1 block">Subtítulo <span className="text-gray-400">(usá {'{discount}'} para insertar el %)</span></label>
            <input type="text" value={data.subtitle} onChange={(e) => onChange({ subtitle: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F74211]/30" />
          </div>
          <div>
            <label className="text-xs font-medium text-gray-500 mb-1 block">Texto del botón</label>
            <input type="text" value={data.buttonText} onChange={(e) => onChange({ buttonText: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F74211]/30" />
          </div>
          <div>
            <label className="text-xs font-medium text-gray-500 mb-1 block">Términos y condiciones</label>
            <textarea value={data.termsText} onChange={(e) => onChange({ termsText: e.target.value })} rows={2}
              className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F74211]/30 resize-none" />
          </div>
        </div>
      </div>

      {/* Etiquetas y mensajes */}
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-sm font-medium text-foreground">
          <Tag size={16} className="text-[#F74211]" />
          Etiquetas y Mensajes
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="flex items-center gap-1 text-xs font-medium text-gray-500 mb-1">
              <Tag size={12} /> Badge promo
            </label>
            <input type="text" value={data.badgeLabel} onChange={(e) => onChange({ badgeLabel: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F74211]/30" />
          </div>
          <div>
            <label className="flex items-center gap-1 text-xs font-medium text-gray-500 mb-1">
              <Percent size={12} /> Label OFF
            </label>
            <input type="text" value={data.offLabel} onChange={(e) => onChange({ offLabel: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F74211]/30" />
          </div>
          <div>
            <label className="flex items-center gap-1 text-xs font-medium text-gray-500 mb-1">
              <AlertTriangle size={12} /> Título advertencia takeaway
            </label>
            <input type="text" value={data.takeawayWarningTitle} onChange={(e) => onChange({ takeawayWarningTitle: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F74211]/30" />
          </div>
          <div>
            <label className="flex items-center gap-1 text-xs font-medium text-gray-500 mb-1">
              <AlertTriangle size={12} /> Texto advertencia takeaway
            </label>
            <input type="text" value={data.takeawayWarningText} onChange={(e) => onChange({ takeawayWarningText: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F74211]/30" />
          </div>
          <div>
            <label className="flex items-center gap-1 text-xs font-medium text-gray-500 mb-1">
              <Loader size={12} /> Texto de carga
            </label>
            <input type="text" value={data.loadingText} onChange={(e) => onChange({ loadingText: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F74211]/30" />
          </div>
          <div>
            <label className="flex items-center gap-1 text-xs font-medium text-gray-500 mb-1">
              <ShoppingCart size={12} /> Label descuento en checkout
            </label>
            <input type="text" value={data.checkoutDiscountLabel} onChange={(e) => onChange({ checkoutDiscountLabel: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F74211]/30" />
          </div>
        </div>
      </div>

      {/* Vista previa */}
      <div>
        <label className="flex items-center gap-2 text-sm font-medium text-foreground mb-3">
          <Info size={16} className="text-[#F74211]" />
          Vista previa
        </label>
        <div className="rounded-[32px] overflow-hidden shadow-2xl border border-neutral-200/50 flex flex-col bg-white mx-auto max-w-sm">
          {/* Header oscuro */}
          <div className="bg-[#121212] px-5 pt-5 pb-5 relative flex flex-col min-h-[150px]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-lg bg-[#F74211] flex items-center justify-center flex-shrink-0">
                  <span className="w-3 h-3 rounded-full bg-white flex items-center justify-center relative">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#F74211]" />
                  </span>
                </div>
                <span className="text-[9px] font-extrabold tracking-[0.12em] text-white uppercase">TakeAsyGo</span>
              </div>
              <div className="w-6 h-6 rounded-full bg-neutral-900 flex items-center justify-center border border-neutral-800">
                <X size={11} className="text-neutral-400" />
              </div>
            </div>
            <p className="text-[8px] font-bold uppercase tracking-[0.14em] text-[#F74211] mt-4 mb-1.5">
              {data.badgeLabel || 'Pedí desde la app'}
            </p>
            <h3 className="text-lg font-black text-white leading-tight tracking-tight max-w-[65%]">
              {data.title || 'Título de la promo'}
            </h3>
            <div className="absolute bottom-5 right-5 z-10">
              <div className="w-12 h-12 rounded-[14px] bg-neutral-900 border-2 border-white flex items-center justify-center shadow-md">
                {data.imageUrl ? (
                  <img src={data.imageUrl} className="w-full h-full object-cover rounded-[14px]" alt="" />
                ) : data.type === 'discount' ? (
                  <Gift size={18} className="text-[#F74211]" />
                ) : data.type === 'loyalty' ? (
                  <Star size={18} className="text-[#F74211] fill-[#F74211]" />
                ) : (
                  <Info size={18} className="text-[#F74211]" />
                )}
              </div>
            </div>
          </div>
          {/* Body */}
          <div className="px-5 py-5 bg-white flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[8px] font-extrabold uppercase tracking-[0.08em] text-[#F74211] bg-[#F74211]/10 px-2 py-0.5 rounded-full">
                Oferta especial
              </span>
              {data.type === 'discount' && (
                <span className="text-[8px] font-extrabold text-white bg-emerald-500 px-2 py-0.5 rounded-full">
                  {data.discountPercentage}% OFF
                </span>
              )}
            </div>
            <p className="text-[11px] text-neutral-600 leading-relaxed font-medium line-clamp-2">
              {data.type === 'discount'
                ? data.subtitle.replace('{discount}', `${data.discountPercentage}%`)
                : data.subtitle}
            </p>
            <div className="w-full h-10 bg-[#F74211] text-white rounded-2xl text-[11px] font-bold flex items-center justify-center gap-2 shadow-lg shadow-[#F74211]/25">
              {data.buttonText || 'Ver menú'}
              <ArrowRight size={13} />
            </div>
            {data.termsText && (
              <p className="text-[8px] text-neutral-400 text-center leading-relaxed line-clamp-1">
                {data.termsText}
              </p>
            )}
          </div>
        </div>
        <p className="text-[10px] text-muted-foreground mt-2 text-center">
          Vista previa del banner que verá el cliente al escanear el QR
        </p>
      </div>

      {/* Botón guardar */}
      <div className="flex justify-end pt-2">
        <Button onClick={onSave} disabled={saving} className="gap-2"
          style={{ backgroundColor: '#F74211', color: 'white' }}>
          {saving ? <span className="animate-spin">⏳</span> : <><Save size={16} /> Guardar cambios</>}
        </Button>
      </div>
    </div>
  )
}
