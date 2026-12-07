'use client'

// ── CityDemandMap ───────────────────────────────────────────────────────────
// Mapa de barrios de CABA y partidos del conurbano cercano coloreados según
// cuántos clientes de la red concentran (o recurrentes, o cruzados, o los de un
// comercio). Opcional: focos en celdas de 500 m con al menos 5 clientes.
// Teselas de OpenFreeMap (las mismas que /app), sin clave.
// Solo recibe totales por zona: ninguna dirección ni coordenada de clientes.

import { useEffect, useRef, useState } from 'react'
import type { Map as MapLibreMap, GeoJSONSource, MapMouseEvent, ExpressionSpecification } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { CellRow, Zone } from '@/lib/city-map/core'

const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron'
const CENTER: [number, number] = [-58.45, -34.6]

/** Escala de color sobre el valor normalizado (0–1); zonas sin clientes, gris claro. */
const FILL_COLOR = ['case', ['get', 'hasValue'],
  ['interpolate', ['linear'], ['get', 'value'], 0, '#FFE8DF', 0.25, '#FFB59A', 0.6, '#F7663A', 1, '#C2360B'],
  '#F4F2EE'] as unknown as ExpressionSpecification

export interface ZoneValue {
  value: number | null
  label: string
}

interface Props {
  /** Valor por zona (id → valor). Las zonas sin dato quedan sin color. */
  values: Record<string, ZoneValue>
  /** Valor máximo de la escala. */
  max: number
  cells: CellRow[]
  showCells: boolean
  selectedZoneId: string | null
  onSelectZone: (zoneId: string | null) => void
}

type FC = GeoJSON.FeatureCollection<GeoJSON.Geometry, Record<string, unknown>>

function zonesToGeoJSON(zones: readonly Zone[], values: Record<string, ZoneValue>): FC {
  return {
    type: 'FeatureCollection',
    features: zones.map((z) => ({
      type: 'Feature',
      id: z.id,
      properties: {
        id: z.id,
        name: z.name,
        kind: z.kind,
        value: values[z.id]?.value ?? 0,
        hasValue: values[z.id]?.value != null && (values[z.id]?.value ?? 0) > 0,
        label: values[z.id]?.label ?? 'Sin clientes',
      },
      geometry: { type: 'MultiPolygon', coordinates: z.polygons },
    })),
  }
}

function cellsToGeoJSON(cells: CellRow[]): FC {
  return {
    type: 'FeatureCollection',
    features: cells.map((c) => ({
      type: 'Feature',
      properties: { customers: c.customers, recurring: c.recurring },
      geometry: { type: 'Point', coordinates: [c.center.lng, c.center.lat] },
    })),
  }
}

export default function CityDemandMap({ values, max, cells, showCells, selectedZoneId, onSelectZone }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const zonesRef = useRef<readonly Zone[] | null>(null)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [hover, setHover] = useState<{ name: string; label: string; x: number; y: number } | null>(null)
  const onSelectRef = useRef(onSelectZone)
  useEffect(() => { onSelectRef.current = onSelectZone }, [onSelectZone])

  // Montaje: mapa + límites (se cargan a pedido para no pesar en el resto del superadmin).
  useEffect(() => {
    let cancelled = false
    let map: MapLibreMap | null = null
    ;(async () => {
      try {
        const [lib, zonesModule] = await Promise.all([
          import('maplibre-gl'),
          import('@/lib/city-map/zones.json'),
        ])
        if (cancelled || !containerRef.current) return
        zonesRef.current = (zonesModule.default as unknown as { zones: Zone[] }).zones
        // El worker del mapa se sirve desde nuestro dominio (igual que components/city/CityMap).
        lib.setWorkerUrl(`/vendor/maplibre/${lib.getVersion()}/maplibre-gl-worker.mjs`)
        const m = new lib.Map({
          container: containerRef.current,
          style: STYLE_URL,
          center: CENTER,
          zoom: 10.4,
          attributionControl: { compact: true },
        })
        map = m
        m.addControl(new lib.NavigationControl({ showCompass: false }), 'top-right')
        mapRef.current = m
        m.on('load', () => {
          if (cancelled) return
          m.addSource('zones', { type: 'geojson', data: zonesToGeoJSON(zonesRef.current ?? [], {}), promoteId: 'id' })
          m.addSource('cells', { type: 'geojson', data: cellsToGeoJSON([]) })
          m.addLayer({
            id: 'zones-fill',
            type: 'fill',
            source: 'zones',
            paint: {
              'fill-color': FILL_COLOR,
              'fill-opacity': ['case', ['boolean', ['feature-state', 'selected'], false], 0.9, ['get', 'hasValue'], 0.72, 0.35],
            },
          })
          m.addLayer({
            id: 'zones-line',
            type: 'line',
            source: 'zones',
            paint: {
              'line-color': ['case', ['boolean', ['feature-state', 'selected'], false], '#2D2A4B', '#B9B2A8'],
              'line-width': ['case', ['boolean', ['feature-state', 'selected'], false], 2.5, 0.8],
            },
          })
          m.addLayer({
            id: 'cells',
            type: 'circle',
            source: 'cells',
            layout: { visibility: 'none' },
            paint: {
              'circle-color': '#2D2A4B',
              'circle-opacity': 0.55,
              'circle-stroke-color': '#FFFFFF',
              'circle-stroke-width': 1,
              'circle-radius': ['interpolate', ['linear'], ['get', 'customers'], 5, 5, 20, 10, 60, 18],
            },
          })
          m.on('mousemove', 'zones-fill', (e: MapMouseEvent & { features?: { properties: Record<string, unknown> }[] }) => {
            const f = e.features?.[0]
            if (!f) return
            m.getCanvas().style.cursor = 'pointer'
            setHover({ name: String(f.properties.name), label: String(f.properties.label), x: e.point.x, y: e.point.y })
          })
          m.on('mouseleave', 'zones-fill', () => {
            m.getCanvas().style.cursor = ''
            setHover(null)
          })
          m.on('click', 'zones-fill', (e: MapMouseEvent & { features?: { properties: Record<string, unknown> }[] }) => {
            const id = e.features?.[0]?.properties.id
            onSelectRef.current(typeof id === 'string' ? id : null)
          })
          setReady(true)
        })
        m.on('error', (e) => {
          // Una tesela que falla no rompe el mapa; sin WebGL no llega a `load`.
          const message = String(e?.error?.message ?? e?.error ?? '')
          if (!m.loaded() && message.includes('WebGL') && !cancelled) setFailed(true)
          console.warn('[city-map] mapa:', message)
        })
        // 07/12/2026: el contenedor puede nacer en 0 mientras carga el CSS (o
        // cambiar de tamaño con la grilla): el mapa se reacomoda solo.
        const container = containerRef.current
        if (typeof ResizeObserver !== 'undefined' && container) {
          const observer = new ResizeObserver(() => m.resize())
          observer.observe(container)
          m.once('remove', () => observer.disconnect())
        }
      } catch (err) {
        console.error('[city-map] no se pudo cargar el mapa:', err)
        if (!cancelled) setFailed(true)
      }
    })()
    return () => {
      cancelled = true
      map?.remove()
      mapRef.current = null
    }
  }, [])

  // Datos: valores por zona (la escala se normaliza a 0–1 para el color).
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || !zonesRef.current) return
    const normalized: Record<string, ZoneValue> = {}
    for (const [id, v] of Object.entries(values)) {
      normalized[id] = { label: v.label, value: v.value == null || max <= 0 ? null : v.value / max }
    }
    ;(map.getSource('zones') as GeoJSONSource).setData(zonesToGeoJSON(zonesRef.current, normalized))
  }, [ready, values, max])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    ;(map.getSource('cells') as GeoJSONSource).setData(cellsToGeoJSON(cells))
    map.setLayoutProperty('cells', 'visibility', showCells ? 'visible' : 'none')
  }, [ready, cells, showCells])

  // Zona elegida: resaltada y encuadrada.
  const prevSelected = useRef<string | null>(null)
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    if (prevSelected.current) map.setFeatureState({ source: 'zones', id: prevSelected.current }, { selected: false })
    prevSelected.current = selectedZoneId
    if (!selectedZoneId) return
    map.setFeatureState({ source: 'zones', id: selectedZoneId }, { selected: true })
    const zone = zonesRef.current?.find((z) => z.id === selectedZoneId)
    if (zone) map.fitBounds([[zone.bbox[0], zone.bbox[1]], [zone.bbox[2], zone.bbox[3]]], { padding: 60, maxZoom: 13.5, duration: 600 })
  }, [ready, selectedZoneId])

  return (
    <div className="relative h-[460px] w-full overflow-hidden rounded-2xl border border-border bg-muted/40">
      {/* 07/12/2026: posición en línea a propósito. En producción el CSS de
          MapLibre (.maplibregl-map { position: relative }) se carga después y
          le ganaba a `absolute inset-0`: el mapa quedaba con 0 de alto y la
          caja en blanco (mismo error que tuvo /app, ver components/city/city.css). */}
      <div ref={containerRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
      {failed && (
        <div className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">No se pudo cargar el mapa.</div>
      )}
      {hover && (
        <div
          className="pointer-events-none absolute z-10 rounded-lg border border-border bg-background/95 px-3 py-2 text-xs shadow-md"
          style={{ left: Math.min(hover.x + 12, 9999), top: hover.y + 12 }}
        >
          <div className="font-semibold text-foreground">{hover.name}</div>
          <div className="text-muted-foreground">{hover.label}</div>
        </div>
      )}
    </div>
  )
}
