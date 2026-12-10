'use client'

import { useEffect, useState } from 'react'

export interface PublicStoreItem {
  _id: string
  name: string
  imageUrl: string
  pointsCost: number
  isFeatured: boolean
}

// Una sola carga por tenant aunque la pidan la Tarjeta del Club y la barra fija.
const cache = new Map<string, Promise<PublicStoreItem[]>>()

// 10/12/2026: con sede, el server deja solo los premios que se pueden
// entregar hoy en ella (producto de la carta disponible).
function loadItems(tenantSlug: string, locationId?: string | null): Promise<PublicStoreItem[]> {
  const key = `${tenantSlug}:${locationId ?? ''}`
  let p = cache.get(key)
  if (!p) {
    p = fetch(`/api/${tenantSlug}/store/items?isActive=true${locationId ? `&locationId=${encodeURIComponent(locationId)}` : ''}`)
      .then(r => (r.ok ? r.json() : { items: [] }))
      .then(d => (Array.isArray(d.items) ? d.items : []))
      .catch(() => {
        cache.delete(key) // reintenta en el próximo montaje
        return []
      })
    cache.set(key, p)
  }
  return p
}

/** Premios activos de la tienda del club (públicos). La tienda es opcional: si falla, lista vacía. */
export function useStoreItems(tenantSlug: string, locationId?: string | null) {
  // Guarda de qué tenant es la lista: si cambia el slug, vuelve a "cargando" sin setState en el efecto.
  const [loaded, setLoaded] = useState<{ slug: string; items: PublicStoreItem[] } | null>(null)

  useEffect(() => {
    let alive = true
    loadItems(tenantSlug, locationId).then(items => {
      if (alive) setLoaded({ slug: `${tenantSlug}:${locationId ?? ''}`, items })
    })
    return () => { alive = false }
  }, [tenantSlug, locationId])

  const ready = loaded?.slug === `${tenantSlug}:${locationId ?? ''}`
  return { items: ready ? loaded.items : [], loading: !ready }
}
