'use client'

import { searchPredicate } from '@takeasygo/business/browser'
import { useState, useEffect } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Plus, Package, ToggleLeft, ToggleRight, Edit, Trash2, Image as ImageIcon, Search, ChevronDown, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { useAdminLocation } from '@/contexts/AdminLocationContext'
import { FieldHint } from '@/components/ui/inline-guide'
import { useNumberInputFocus } from '@/hooks/useNumberInputFocus'
import AdsMediaUpload from '@/components/media/AdsMediaUpload'

interface StoreItem {
  _id: string
  name: string
  description: string
  imageUrl: string
  pointsCost: number
  cashValue?: number
  isActive: boolean
  stock?: number | null
  maxPerMember?: number | null
  tierRequirement: string
  linkedMenuItemIds: string[]
  minItemPurchases: number
  /** Qué entrega el premio (10/12/2026). null = nada físico. */
  delivers?: { menuItemId: string | null; menuItemName: string | null; variantName: string | null; quantity: number } | null
  category: string
  tags: string[]
  sortOrder: number
  isFeatured: boolean
  totalRedemptions: number
  /** 'global' = ítem de la plataforma: visible para el negocio, de solo lectura. */
  scope?: 'tenant' | 'global'
}

interface Props {
  tenantSlug: string
}

const CATEGORIES = [
  { value: 'food', label: 'Comida', icon: '🍔' },
  { value: 'drink', label: 'Bebida', icon: '🥤' },
  { value: 'merch', label: 'Merch', icon: '👕' },
  { value: 'experience', label: 'Experiencia', icon: '🎟️' },
]

const TIER_LABELS: Record<string, string> = {
  none: 'Todos',
  bronze: 'Bronce',
  silver: 'Plata',
  gold: 'Oro',
}

export default function StoreManager({ tenantSlug }: Props) {
  const { activeLocationId: locationId, locations } = useAdminLocation()
  const [items, setItems] = useState<StoreItem[]>([])
  const [loading, setLoading] = useState(true)
  const [filterCategory, setFilterCategory] = useState<string>('all')
  const [showInactive, setShowInactive] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [editingItem, setEditingItem] = useState<StoreItem | null>(null)
  const [editingStockId, setEditingStockId] = useState<string | null>(null)
  const [editingStockValue, setEditingStockValue] = useState<string>('')

  const stockFocus = useNumberInputFocus()

  useEffect(() => {
    fetchItems()
  }, [filterCategory, showInactive, locationId])

  async function fetchItems() {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (filterCategory !== 'all') params.append('category', filterCategory)
      if (showInactive) params.append('isActive', 'false')
      else params.append('isActive', 'true')
      if (locationId) params.append('locationId', locationId)

      const res = await fetch(`/api/${tenantSlug}/store/items?${params}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Error al cargar items')
      setItems(data.items || [])
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setLoading(false)
    }
  }

  async function handleToggle(item: StoreItem) {
    try {
      const res = await fetch(`/api/${tenantSlug}/store/items/${item._id}/toggle`, {
        method: 'PATCH',
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Error al actualizar item')
      toast.success(item.isActive ? 'Item desactivado' : 'Item activado')
      fetchItems()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  async function handleDelete(item: StoreItem) {
    if (!confirm(`¿Eliminar "${item.name}"?`)) return
    try {
      const res = await fetch(`/api/${tenantSlug}/store/items/${item._id}`, {
        method: 'DELETE',
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Error al eliminar item')
      toast.success('Item eliminado')
      fetchItems()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  async function handleStockSave(item: StoreItem) {
    const newStock = editingStockValue === '' ? null : parseInt(editingStockValue)
    if (editingStockValue !== '' && (isNaN(newStock!) || newStock! < 0)) {
      toast.error('Stock debe ser un número positivo')
      return
    }
    try {
      const res = await fetch(`/api/${tenantSlug}/store/items/${item._id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stock: newStock }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Error al actualizar stock')
      toast.success('Stock actualizado')
      setEditingStockId(null)
      fetchItems()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  if (showForm) {
    return (
      <StoreItemForm
        tenantSlug={tenantSlug}
        item={editingItem}
        locationId={locationId}
        menuLocationId={locationId ?? locations[0]?._id ?? null}
        onCancel={() => {
          setShowForm(false)
          setEditingItem(null)
        }}
        onSave={() => {
          setShowForm(false)
          setEditingItem(null)
          fetchItems()
        }}
      />
    )
  }

  return (
    <Card className="border-2 border-border/60 rounded-2xl sm:rounded-[2.5rem] overflow-hidden">
      <CardHeader className="p-4 sm:p-8 border-b border-border/40 bg-muted/5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            <div className="w-12 h-12 shrink-0 rounded-2xl bg-purple-500/10 flex items-center justify-center text-purple-500">
              <Package size={24} strokeWidth={2.5} />
            </div>
            <div>
              <CardTitle className="text-xl font-bold tracking-tight">Tienda de Recompensas</CardTitle>
              <p className="text-xs text-muted-foreground font-medium mt-0.5">
                Gestiona los artículos canjeables por puntos
              </p>
            </div>
          </div>
          <Button
            onClick={() => {
              setEditingItem(null)
              setShowForm(true)
            }}
            className="w-full sm:w-auto bg-primary hover:bg-primary/90 text-white font-bold uppercase tracking-widest px-6 h-12 rounded-xl shadow-lg shadow-primary/20 transition-all active:scale-95"
          >
            <Plus size={16} className="mr-2" />
            Nuevo Item
          </Button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 mt-4 sm:mt-6">
          <div className="flex gap-2 overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0 pb-1 [scrollbar-width:none] [&>*]:shrink-0">
            <Button
              size="sm"
              variant={filterCategory === 'all' ? 'default' : 'outline'}
              onClick={() => setFilterCategory('all')}
            >
              Todos
            </Button>
            {CATEGORIES.map(cat => (
              <Button
                key={cat.value}
                size="sm"
                variant={filterCategory === cat.value ? 'default' : 'outline'}
                onClick={() => setFilterCategory(cat.value)}
              >
                {cat.icon} {cat.label}
              </Button>
            ))}
          </div>
          <div className="flex items-center justify-between sm:justify-start gap-2 sm:ml-auto min-h-[44px]">
            <span id="store-show-inactive" className="text-sm text-muted-foreground">Mostrar inactivos</span>
            <button
              type="button"
              role="switch"
              aria-checked={showInactive}
              aria-labelledby="store-show-inactive"
              onClick={() => setShowInactive(!showInactive)}
              className={`w-12 h-6 shrink-0 rounded-full transition-colors ${
                showInactive ? 'bg-primary' : 'bg-muted'
              }`}
            >
              <div
                className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                  showInactive ? 'translate-x-6' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-4 sm:p-8">
        {loading ? (
          <div className="text-center py-12 text-muted-foreground">Cargando...</div>
        ) : items.length === 0 ? (
          <div className="text-center py-12">
            <Package size={48} className="mx-auto text-muted-foreground/30 mb-4" />
            <p className="text-muted-foreground">No hay items en la tienda</p>
            <Button
              onClick={() => {
                setEditingItem(null)
                setShowForm(true)
              }}
              variant="outline"
              className="mt-4"
            >
              Agregar primer item
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
            {items.map(item => (
              <Card
                key={item._id}
                className={`overflow-hidden transition-all hover:shadow-lg ${
                  !item.isActive ? 'opacity-60' : ''
                }`}
              >
                <div className="relative h-40 sm:h-48 bg-muted">
                  {item.imageUrl ? (
                    <img
                      src={item.imageUrl}
                      alt={item.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <ImageIcon size={48} className="text-muted-foreground/30" />
                    </div>
                  )}
                  {item.isFeatured && (
                    <Badge className="absolute top-3 right-3 bg-amber-500">
                      Destacado
                    </Badge>
                  )}
                  <Badge
                    variant={item.isActive ? 'default' : 'secondary'}
                    className="absolute top-3 left-3"
                  >
                    {item.isActive ? 'Activo' : 'Inactivo'}
                  </Badge>
                </div>
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <h3 className="font-semibold text-base min-w-0 break-words">{item.name}</h3>
                    <Badge variant="outline" className="shrink-0 whitespace-nowrap">
                      {CATEGORIES.find(c => c.value === item.category)?.icon} {item.pointsCost} pts
                    </Badge>
                  </div>
                  <p className="text-sm text-muted-foreground line-clamp-2 mb-3">
                    {item.description}
                  </p>
                  {item.delivers?.menuItemId ? (
                    <p className="text-xs font-medium text-primary mb-3 break-words">
                      Entrega: {item.delivers.quantity > 1 ? `${item.delivers.quantity} × ` : ''}{item.delivers.menuItemName}{item.delivers.variantName ? ` (${item.delivers.variantName})` : ''}
                    </p>
                  ) : item.scope !== 'global' ? (
                    <p className="text-xs text-amber-600 mb-3">Sin producto vinculado: no descuenta inventario</p>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground mb-4">
                    {item.scope === 'global' ? (
                      <span>Stock: {item.stock ?? '∞'}</span>
                    ) : item.stock !== null ? (
                      editingStockId === item._id ? (
                        <div className="flex items-center gap-1">
                          <span>Stock:</span>
                          <input
                            type="number"
                            value={editingStockValue}
                            onChange={e => setEditingStockValue(e.target.value)}
                            className="w-16 px-2 py-1 rounded border border-border/60 bg-muted/40 text-xs"
                            min="0"
                            autoFocus
                            {...stockFocus}
                            onKeyDown={e => {
                              if (e.key === 'Enter') handleStockSave(item)
                              if (e.key === 'Escape') setEditingStockId(null)
                            }}
                          />
                          <button
                            onClick={() => handleStockSave(item)}
                            className="text-primary hover:text-primary/80 font-bold"
                          >
                            ✓
                          </button>
                          <button
                            onClick={() => setEditingStockId(null)}
                            className="text-muted-foreground hover:text-foreground"
                          >
                            ✕
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => {
                            setEditingStockId(item._id)
                            setEditingStockValue(item.stock?.toString() || '')
                          }}
                          className="hover:text-primary hover:underline cursor-pointer"
                          title="Click para editar stock"
                        >
                          Stock: {item.stock}
                        </button>
                      )
                    ) : (
                      <button
                        onClick={() => {
                          setEditingStockId(item._id)
                          setEditingStockValue('')
                        }}
                        className="hover:text-primary hover:underline cursor-pointer"
                        title="Click para agregar stock"
                      >
                        Stock: ∞
                      </button>
                    )}
                    {item.maxPerMember && (
                      <span>Max: {item.maxPerMember}/miembro</span>
                    )}
                    <span>Canjes: {item.totalRedemptions}</span>
                  </div>
                  {item.scope === 'global' ? (
                    <p className="text-xs font-semibold text-muted-foreground">
                      Ítem de la plataforma · solo lectura
                    </p>
                  ) : (
                  <div className="flex items-center gap-2 [&>button]:min-h-[40px]">
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1"
                      onClick={() => {
                        setEditingItem(item)
                        setShowForm(true)
                      }}
                    >
                      <Edit size={14} className="mr-1" />
                      Editar
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={item.isActive ? 'Desactivar' : 'Activar'}
                      onClick={() => handleToggle(item)}
                    >
                      {item.isActive ? (
                        <ToggleLeft size={18} />
                      ) : (
                        <ToggleRight size={18} />
                      )}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Eliminar"
                      onClick={() => handleDelete(item)}
                    >
                      <Trash2 size={18} className="text-red-500" />
                    </Button>
                  </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

interface MenuCategory {
  _id: string
  name: string
  items: { _id: string; name: string; variants: string[] }[]
}

function StoreItemForm({
  tenantSlug,
  item,
  locationId,
  menuLocationId,
  onCancel,
  onSave,
}: {
  tenantSlug: string
  item: StoreItem | null
  locationId?: string | null
  /** Sede cuya carta se usa para elegir productos (la activa o la primera). */
  menuLocationId?: string | null
  onCancel: () => void
  onSave: () => void
}) {
  const [loading, setLoading] = useState(false)
  const [categories, setCategories] = useState<MenuCategory[]>([])
  const [menuLoading, setMenuLoading] = useState(false)
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set())
  const [categorySearch, setCategorySearch] = useState('')

  // Focus managers de los inputs numéricos del form (seleccionan el contenido al primer foco)
  const pointsCostFocus = useNumberInputFocus()
  const cashValueFocus = useNumberInputFocus()
  const stockFormFocus = useNumberInputFocus()
  const maxPerMemberFocus = useNumberInputFocus()
  const sortOrderFocus = useNumberInputFocus()
  const minPurchasesFocus = useNumberInputFocus()
  const [formData, setFormData] = useState({
    name: item?.name || '',
    description: item?.description || '',
    imageUrl: item?.imageUrl || '',
    pointsCost: item?.pointsCost || 100,
    cashValue: item?.cashValue || '',
    isActive: item?.isActive !== undefined ? item.isActive : true,
    stock: item?.stock !== undefined ? item.stock : '',
    maxPerMember: item?.maxPerMember || '',
    tierRequirement: item?.tierRequirement || 'none',
    linkedMenuItemIds: item?.linkedMenuItemIds || [],
    minItemPurchases: item?.minItemPurchases || 0,
    category: item?.category || 'food',
    tags: item?.tags?.join(', ') || '',
    sortOrder: item?.sortOrder || 0,
    isFeatured: item?.isFeatured || false,
  })
  // Qué entrega el premio (10/12/2026): producto de la carta o nada físico.
  const [delivers, setDelivers] = useState<{ menuItemId: string; menuItemName: string; variantName: string; quantity: number }>({
    menuItemId: item?.delivers?.menuItemId ?? '',
    menuItemName: item?.delivers?.menuItemName ?? '',
    variantName: item?.delivers?.variantName ?? '',
    quantity: item?.delivers?.quantity ?? 1,
  })
  const [deliversSearch, setDeliversSearch] = useState('')

  // Fetch menu categories for the item selector
  useEffect(() => {
    // La API de la carta exige la sede (sin ella respondía 400 y el selector
    // quedaba vacío). Se incluyen los productos de las subcategorías.
    if (!menuLocationId) return
    setMenuLoading(true)
    fetch(`/api/${tenantSlug}/menu?locationId=${encodeURIComponent(menuLocationId)}`)
      .then(r => r.ok ? r.json() : { menu: { categories: [] } })
      .then(data => {
        const mapItem = (item: any) => ({
          _id: String(item._id),
          name: item.name,
          variants: (item.variants ?? []).map((v: any) => String(v.name)).filter(Boolean),
        })
        const cats = (data.menu?.categories ?? []).map((cat: any) => ({
          _id: cat._id,
          name: cat.name,
          items: [
            ...(cat.items ?? []).map(mapItem),
            ...(cat.subcategories ?? []).flatMap((sub: any) => (sub.items ?? []).map(mapItem)),
          ],
        }))
        setCategories(cats)
      })
      .catch(() => {})
      .finally(() => setMenuLoading(false))
  }, [tenantSlug, menuLocationId])

  function toggleCategory(catId: string) {
    setExpandedCategories(prev => {
      const next = new Set(prev)
      if (next.has(catId)) next.delete(catId)
      else next.add(catId)
      return next
    })
  }

  function toggleItemSelection(itemId: string) {
    setFormData(prev => {
      const ids = prev.linkedMenuItemIds.includes(itemId)
        ? prev.linkedMenuItemIds.filter(id => id !== itemId)
        : [...prev.linkedMenuItemIds, itemId]
      return { ...prev, linkedMenuItemIds: ids }
    })
  }

  // 06/12/2026: búsqueda compartida (sin tildes, por palabras; errores de tipeo si nada coincide).
  const storeFields = (cat: (typeof categories)[number]) => [cat.name, ...cat.items.map(item => ({ text: item.name, weight: 0.8 }))]
  const storeMatch = searchPredicate(categorySearch, categories.map(storeFields))
  const filteredCategories = categories.filter(cat => storeMatch(storeFields(cat)))

  const deliversOptions = categories.flatMap(c => c.items.map(i => ({ ...i, categoryName: c.name })))
  const deliversMatch = searchPredicate(deliversSearch, deliversOptions.map(i => [i.name]))

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    try {
      const url = item
        ? `/api/${tenantSlug}/store/items/${item._id}`
        : `/api/${tenantSlug}/store/items`
      
      const body = {
        ...formData,
        pointsCost: parseInt(formData.pointsCost.toString()),
        cashValue: formData.cashValue ? parseInt(formData.cashValue.toString()) : null,
        stock: formData.stock !== '' && formData.stock !== null ? parseInt(formData.stock.toString()) : null,
        maxPerMember: formData.maxPerMember ? parseInt(formData.maxPerMember.toString()) : null,
        minItemPurchases: parseInt(formData.minItemPurchases.toString()),
        sortOrder: parseInt(formData.sortOrder.toString()),
        tags: formData.tags.split(',').map(t => t.trim()).filter(Boolean),
        delivers: delivers.menuItemId
          ? { menuItemId: delivers.menuItemId, menuItemName: delivers.menuItemName, variantName: delivers.variantName || null, quantity: delivers.quantity }
          : null,
        ...(locationId ? { locationId } : {}),
      }

      const res = await fetch(url, {
        method: item ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Error al guardar')
      toast.success(item ? 'Item actualizado' : 'Item creado')
      onSave()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <Card className="border-2 border-border/60 rounded-2xl sm:rounded-[2.5rem] overflow-clip">
      <CardHeader className="p-4 sm:p-8 border-b border-border/40 bg-muted/5">
        <CardTitle className="text-xl font-bold tracking-tight">
          {item ? 'Editar Item' : 'Nuevo Item'}
        </CardTitle>
      </CardHeader>
      <CardContent className="p-4 sm:p-8">
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label className="text-sm font-medium">Nombre *</label>
              <input
                type="text"
                value={formData.name}
                onChange={e => setFormData({ ...formData, name: e.target.value })}
                className="w-full px-4 py-3 rounded-xl border-2 border-border/60 bg-muted/40 focus:border-primary/40 outline-none transition-all"
                required
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Categoría *</label>
              <select
                value={formData.category}
                onChange={e => setFormData({ ...formData, category: e.target.value })}
                className="w-full px-4 py-3 rounded-xl border-2 border-border/60 bg-muted/40 focus:border-primary/40 outline-none transition-all"
                required
              >
                {CATEGORIES.map(cat => (
                  <option key={cat.value} value={cat.value}>
                    {cat.icon} {cat.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium">Descripción *</label>
            <textarea
              value={formData.description}
              onChange={e => setFormData({ ...formData, description: e.target.value })}
              rows={3}
              className="w-full px-4 py-3 rounded-xl border-2 border-border/60 bg-muted/40 focus:border-primary/40 outline-none transition-all resize-none"
              required
            />
          </div>

          {/* CP3: imagen de la tarjeta del club, subida a la cuenta ads (sin recorte). */}
          <AdsMediaUpload
            endpointBase={`/api/${tenantSlug}/media`}
            surface="club_card"
            value={formData.imageUrl ? { kind: 'image', url: formData.imageUrl } : null}
            onChange={(m) => setFormData({ ...formData, imageUrl: m?.url ?? '' })}
            label="Imagen de la tarjeta"
          />

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <label className="text-sm font-medium">Puntos Requeridos *</label>
                <FieldHint description="Cuántos puntos necesita el cliente para canjear este producto. Regla: ≈ ticket promedio × visitas necesarias × 5.75%." />
              </div>
              <input
                type="number"
                value={formData.pointsCost}
                onChange={e => setFormData({ ...formData, pointsCost: parseInt(e.target.value) || 0 })}
                min="1"
                className="w-full px-4 py-3 rounded-xl border-2 border-border/60 bg-muted/40 focus:border-primary/40 outline-none transition-all"
                required
                {...pointsCostFocus}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Valor en Cash (opcional)</label>
              <input
                type="number"
                value={formData.cashValue ?? ''}
                onChange={e => setFormData({ ...formData, cashValue: e.target.value })}
                min="0"
                className="w-full px-4 py-3 rounded-xl border-2 border-border/60 bg-muted/40 focus:border-primary/40 outline-none transition-all"
                {...cashValueFocus}
              />
            </div>
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <label className="text-sm font-medium">Stock (vacío = ilimitado)</label>
                <FieldHint description="Cantidad disponible. Si se acaba, el producto se oculta automáticamente. Si es digital o ilimitado, dejalo vacío." />
              </div>
              <input
                type="number"
                value={formData.stock ?? ''}
                onChange={e => setFormData({ ...formData, stock: e.target.value })}
                min="0"
                className="w-full px-4 py-3 rounded-xl border-2 border-border/60 bg-muted/40 focus:border-primary/40 outline-none transition-all"
                {...stockFormFocus}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="space-y-2">
              <label className="text-sm font-medium">Max por Miembro (opcional)</label>
              <input
                type="number"
                value={formData.maxPerMember ?? ''}
                onChange={e => setFormData({ ...formData, maxPerMember: e.target.value })}
                min="1"
                className="w-full px-4 py-3 rounded-xl border-2 border-border/60 bg-muted/40 focus:border-primary/40 outline-none transition-all"
                {...maxPerMemberFocus}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Nivel Mínimo</label>
              <select
                value={formData.tierRequirement}
                onChange={e => setFormData({ ...formData, tierRequirement: e.target.value })}
                className="w-full px-4 py-3 rounded-xl border-2 border-border/60 bg-muted/40 focus:border-primary/40 outline-none transition-all"
              >
                {Object.entries(TIER_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Orden</label>
              <input
                type="number"
                value={formData.sortOrder}
                onChange={e => setFormData({ ...formData, sortOrder: parseInt(e.target.value) || 0 })}
                className="w-full px-4 py-3 rounded-xl border-2 border-border/60 bg-muted/40 focus:border-primary/40 outline-none transition-all"
                {...sortOrderFocus}
              />
            </div>
          </div>

          {/* ── Qué se entrega (10/12/2026) ── */}
          <div className="bg-primary/5 p-4 sm:p-5 rounded-2xl border border-primary/20 space-y-4">
            <div className="flex items-center gap-2">
              <Package size={16} className="text-primary" />
              <label className="text-sm font-bold uppercase tracking-wider text-muted-foreground">
                Qué se entrega
              </label>
            </div>
            <p className="text-xs text-muted-foreground">
              Elegí el producto de tu carta que recibe el cliente. Así, al canjearlo, la cocina recibe la comanda
              «CANJE», el inventario lo descuenta y, si ese producto está pausado o agotado, el premio deja de
              ofrecerse. Si el premio no es un producto (una experiencia, un descuento), dejalo en «Nada de la carta».
            </p>

            {delivers.menuItemId ? (
              <div className="flex flex-wrap items-center gap-3 px-3 py-3 rounded-xl bg-background border border-border/60">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold break-words">{delivers.menuItemName || 'Producto de la carta'}</p>
                  <p className="text-xs text-muted-foreground">Se entrega al canjear</p>
                </div>
                {(() => {
                  const variants = categories.flatMap(c => c.items).find(i => i._id === delivers.menuItemId)?.variants ?? []
                  return variants.length > 0 ? (
                    <select
                      value={delivers.variantName}
                      onChange={e => setDelivers({ ...delivers, variantName: e.target.value })}
                      className="px-3 py-2 rounded-lg border-2 border-border/60 bg-muted/40 text-sm outline-none"
                      aria-label="Variante"
                    >
                      <option value="">Sin variante</option>
                      {variants.map(v => <option key={v} value={v}>{v}</option>)}
                    </select>
                  ) : null
                })()}
                <label className="flex items-center gap-2 text-sm">
                  Cantidad
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={delivers.quantity}
                    onChange={e => setDelivers({ ...delivers, quantity: Math.min(20, Math.max(1, parseInt(e.target.value) || 1)) })}
                    className="w-16 px-2 py-2 rounded-lg border-2 border-border/60 bg-muted/40 text-sm outline-none"
                  />
                </label>
                <Button type="button" variant="outline" size="sm" onClick={() => setDelivers({ menuItemId: '', menuItemName: '', variantName: '', quantity: 1 })}>
                  Quitar
                </Button>
              </div>
            ) : (
              <p className="text-sm font-medium px-3 py-2 rounded-xl bg-muted/40 border border-border/40">Nada de la carta (no descuenta inventario)</p>
            )}

            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                value={deliversSearch}
                onChange={e => setDeliversSearch(e.target.value)}
                placeholder={menuLoading ? 'Cargando la carta…' : 'Buscar el producto que se entrega…'}
                className="w-full pl-9 pr-4 py-2.5 rounded-xl border-2 border-border/60 bg-muted/40 focus:border-primary/40 outline-none transition-all text-sm"
              />
            </div>
            {deliversSearch.trim().length >= 2 && (
              <div className="max-h-56 overflow-y-auto rounded-xl border border-border/60 divide-y divide-border/40">
                {deliversOptions
                  .filter(i => deliversMatch([i.name]))
                  .slice(0, 30)
                  .map(i => (
                    <button
                      key={i._id}
                      type="button"
                      onClick={() => {
                        setDelivers({ menuItemId: i._id, menuItemName: i.name, variantName: '', quantity: 1 })
                        setDeliversSearch('')
                      }}
                      className="w-full text-left px-3 py-2.5 hover:bg-muted/50 transition-colors"
                    >
                      <span className="text-sm font-medium">{i.name}</span>
                      <span className="block text-xs text-muted-foreground">{i.categoryName}</span>
                    </button>
                  ))}
              </div>
            )}
          </div>

          {/* ── Configuración de recurrencia (opcional) ── */}
          <div className="bg-muted/20 p-4 sm:p-5 rounded-2xl border border-border/40 space-y-4">
            <div className="flex items-center gap-2">
              <Package size={16} className="text-primary" />
              <label className="text-sm font-bold uppercase tracking-wider text-muted-foreground">
                Recurrencia (opcional)
              </label>
            </div>
            <p className="text-xs text-muted-foreground">
              Si configurás esta sección, el miembro deberá haber comprado los productos seleccionados al menos N veces
              antes de poder canjear. Dejá los valores por defecto para que el canje solo requiera puntos.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-sm font-medium">Compras mínimas requeridas</label>
                <input
                  type="number"
                  value={formData.minItemPurchases}
                  onChange={e => setFormData({ ...formData, minItemPurchases: parseInt(e.target.value) || 0 })}
                  min="0"
                  className="w-full px-4 py-3 rounded-xl border-2 border-border/60 bg-muted/40 focus:border-primary/40 outline-none transition-all"
                  {...minPurchasesFocus}
                />
                <p className="text-xs text-muted-foreground">0 = sin requisito de recurrencia</p>
              </div>
            </div>

            {/* Menu item selector */}
            <div>
              <label className="text-sm font-medium mb-2 block">Productos del menú vinculados</label>
              <p className="text-xs text-muted-foreground mb-3">
                Seleccioná los items del menú que contarán para las compras mínimas. Si no seleccionás ninguno, no
                se aplicará validación de recurrencia.
              </p>

              <div className="relative mb-3">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={categorySearch}
                  onChange={e => setCategorySearch(e.target.value)}
                  placeholder="Buscar producto..."
                  className="w-full pl-9 pr-4 py-2.5 rounded-xl border-2 border-border/60 bg-muted/40 focus:border-primary/40 outline-none transition-all text-sm"
                />
              </div>

              {formData.linkedMenuItemIds.length > 0 && (
                <div className="flex items-center gap-2 mb-3 px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
                  <span className="text-sm font-bold text-emerald-600">
                    {formData.linkedMenuItemIds.length} producto{formData.linkedMenuItemIds.length !== 1 ? 's' : ''} seleccionado{formData.linkedMenuItemIds.length !== 1 ? 's' : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => setFormData(prev => ({ ...prev, linkedMenuItemIds: [] }))}
                    className="text-xs text-emerald-600 underline ml-auto"
                  >
                    Limpiar
                  </button>
                </div>
              )}

              {menuLoading ? (
                <div className="text-center py-8 text-sm text-muted-foreground">Cargando menú...</div>
              ) : filteredCategories.length === 0 ? (
                <div className="text-center py-8 text-sm text-muted-foreground">
                  {categorySearch ? 'Sin resultados' : 'No hay categorías disponibles'}
                </div>
              ) : (
                <div className="max-h-64 overflow-y-auto rounded-xl border-2 border-border/60 divide-y divide-border/40">
                  {filteredCategories.map(cat => (
                    <div key={cat._id}>
                      <div className="flex items-center gap-2 px-3 py-3 min-h-[44px] hover:bg-muted/30 transition-colors">
                        <button
                          type="button"
                          onClick={() => toggleCategory(cat._id)}
                          className="flex items-center gap-1 flex-1 text-left"
                        >
                          {expandedCategories.has(cat._id) ? (
                            <ChevronDown size={14} className="text-muted-foreground flex-shrink-0" />
                          ) : (
                            <ChevronRight size={14} className="text-muted-foreground flex-shrink-0" />
                          )}
                          <span className="text-sm font-medium">{cat.name}</span>
                          <span className="text-xs text-muted-foreground ml-1">({cat.items.length})</span>
                        </button>
                      </div>

                      {expandedCategories.has(cat._id) && (
                        <div className="ml-4 sm:ml-8 border-l border-border/40 pl-2 pb-1">
                          {cat.items.length === 0 ? (
                            <p className="px-3 py-2 text-xs text-muted-foreground">Sin productos</p>
                          ) : (
                            cat.items.map(menuItem => (
                              <div
                                key={menuItem._id}
                                className="flex items-center gap-2 px-3 py-2.5 min-h-[40px] hover:bg-muted/30 transition-colors rounded-lg cursor-pointer"
                                onClick={() => toggleItemSelection(menuItem._id)}
                              >
                                <div className={`
                                  w-4 h-4 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors
                                  ${formData.linkedMenuItemIds.includes(menuItem._id)
                                    ? 'bg-primary border-primary text-white'
                                    : 'border-muted-foreground/30'}
                                `}>
                                  {formData.linkedMenuItemIds.includes(menuItem._id) && <span className="text-[8px]">✓</span>}
                                </div>
                                <span className="text-xs">{menuItem.name}</span>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium">Tags (separados por coma)</label>
            <input
              type="text"
              value={formData.tags}
              onChange={e => setFormData({ ...formData, tags: e.target.value })}
              className="w-full px-4 py-3 rounded-xl border-2 border-border/60 bg-muted/40 focus:border-primary/40 outline-none transition-all"
              placeholder="ej: popular, nuevo, verano"
            />
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <label className="flex items-center gap-2 cursor-pointer min-h-[44px]">
              <input
                type="checkbox"
                checked={formData.isActive}
                onChange={e => setFormData({ ...formData, isActive: e.target.checked })}
                className="w-5 h-5 rounded"
              />
              <span className="text-sm font-medium">Activo</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer min-h-[44px]">
              <input
                type="checkbox"
                checked={formData.isFeatured}
                onChange={e => setFormData({ ...formData, isFeatured: e.target.checked })}
                className="w-5 h-5 rounded"
              />
              <span className="text-sm font-medium">Destacado</span>
            </label>
          </div>

          {/* Botonera: fija abajo en mobile para no tener que bajar hasta el final. */}
          <div className="sticky bottom-0 z-10 -mx-4 sm:mx-0 px-4 sm:px-0 py-3 sm:py-0 sm:pt-4 bg-card border-t sm:border-t-0 border-border/40 flex gap-3" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
            <Button
              type="button"
              variant="outline"
              onClick={onCancel}
              className="flex-1 min-h-[44px]"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={loading}
              className="flex-1 min-h-[44px] bg-primary hover:bg-primary/90 text-white font-bold uppercase tracking-widest"
            >
              {loading ? 'Guardando...' : 'Guardar'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}
