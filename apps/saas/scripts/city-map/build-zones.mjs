// ============================================================================
// build-zones.mjs — arma lib/city-map/zones.json (barrios de CABA + partidos
// del conurbano cercano) a partir de los datos abiertos oficiales.
// ============================================================================
// Fuentes (licencias abiertas, con atribución):
//   · Barrios de CABA — GCBA, Buenos Aires Data (CC BY 2.5 AR):
//     https://cdn.buenosaires.gob.ar/datosabiertos/datasets/ministerio-de-educacion/barrios/barrios.geojson
//   · Partidos de la Provincia de Buenos Aires — IGN (CC BY 4.0), WFS ign:departamento
//     filtrado por in1 LIKE '06%'.
//
// Uso (una vez, o cuando cambien los límites):
//   node scripts/city-map/build-zones.mjs <barrios.geojson> <partidos.json>
//
// Conurbano cercano = partidos con su centro a menos de RADIUS_KM del Obelisco.
// Las coordenadas se redondean a 5 decimales (~1 m) y se simplifican
// (Douglas-Peucker, ~15 m) para que el archivo pese poco: alcanza de sobra
// para ubicar una dirección en su barrio.
// ============================================================================
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const [barriosPath, partidosPath] = process.argv.slice(2)
if (!barriosPath || !partidosPath) {
  console.error('Uso: node scripts/city-map/build-zones.mjs <barrios.geojson> <partidos.json>')
  process.exit(1)
}

const OBELISCO = { lat: -34.6037, lng: -58.3816 }
const RADIUS_KM = 70
const TOLERANCE = 0.00015 // grados (~15 m)

function haversineKm(a, b) {
  const R = 6371
  const toRad = (d) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

function perpDist(p, a, b) {
  const [x, y] = p, [x1, y1] = a, [x2, y2] = b
  const dx = x2 - x1, dy = y2 - y1
  if (dx === 0 && dy === 0) return Math.hypot(x - x1, y - y1)
  const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy))
}

function simplify(points, tol) {
  if (points.length <= 4) return points
  const keep = new Uint8Array(points.length)
  keep[0] = keep[points.length - 1] = 1
  const stack = [[0, points.length - 1]]
  while (stack.length) {
    const [s, e] = stack.pop()
    let max = 0, idx = -1
    for (let i = s + 1; i < e; i++) {
      const d = perpDist(points[i], points[s], points[e])
      if (d > max) { max = d; idx = i }
    }
    if (max > tol && idx > 0) { keep[idx] = 1; stack.push([s, idx], [idx, e]) }
  }
  const out = points.filter((_, i) => keep[i])
  return out.length >= 4 ? out : points
}

const round = (n) => Math.round(n * 1e5) / 1e5
const ringOut = (ring) => simplify(ring.map(([x, y]) => [round(x), round(y)]), TOLERANCE)

/** Polygon | MultiPolygon → lista de polígonos [anillo exterior, ...huecos]. */
function polygonsOf(geometry) {
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  return polys.map((poly) => poly.map(ringOut))
}

function centroid(polygons) {
  let sx = 0, sy = 0, n = 0
  for (const poly of polygons) for (const [x, y] of poly[0]) { sx += x; sy += y; n++ }
  return { lng: sx / n, lat: sy / n }
}

function bbox(polygons) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const poly of polygons) for (const [x, y] of poly[0]) {
    if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y
  }
  return [minX, minY, maxX, maxY]
}

const slug = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')

// Los nombres oficiales de barrios vienen sin tildes ni eñes: se corrigen para mostrarlos.
const BARRIO_LABELS = {
  'agronomia': 'Agronomía', 'constitucion': 'Constitución', 'nunez': 'Núñez', 'san-nicolas': 'San Nicolás',
  'villa-gral-mitre': 'Villa General Mitre', 'san-cristobal': 'San Cristóbal', 'villa-del-parque': 'Villa del Parque', 'villa-ortuzar': 'Villa Ortúzar', 'velez-sarsfield': 'Vélez Sarsfield', 'villa-pueyrredon': 'Villa Pueyrredón',
  'nueva-pompeya': 'Nueva Pompeya', 'parque-avellaneda': 'Parque Avellaneda', 'parque-chacabuco': 'Parque Chacabuco',
}
const titleCase = (s) => s.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase())

const barrios = JSON.parse(readFileSync(barriosPath, 'utf8'))
const partidos = JSON.parse(readFileSync(partidosPath, 'utf8'))

const zones = []
for (const f of barrios.features) {
  const name = String(f.properties.nombre)
  const id = `caba-${slug(name)}`
  const polygons = polygonsOf(f.geometry)
  zones.push({ id, name: BARRIO_LABELS[slug(name)] ?? titleCase(name), kind: 'barrio', comuna: Number(f.properties.comuna) || null, bbox: bbox(polygons), polygons })
}
for (const f of partidos.features) {
  const polygons = polygonsOf(f.geometry)
  const c = centroid(polygons)
  if (haversineKm(c, OBELISCO) > RADIUS_KM) continue
  const name = String(f.properties.nam)
  zones.push({ id: `pba-${slug(name)}`, name, kind: 'partido', comuna: null, bbox: bbox(polygons), polygons })
}
zones.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, 'es') : a.kind === 'barrio' ? -1 : 1))

const here = path.dirname(fileURLToPath(import.meta.url))
const out = path.join(here, '../../lib/city-map/zones.json')
writeFileSync(out, JSON.stringify({
  sources: [
    'Barrios de CABA — Gobierno de la Ciudad de Buenos Aires, Buenos Aires Data (CC BY 2.5 AR)',
    'Partidos de la Provincia de Buenos Aires — Instituto Geográfico Nacional (CC BY 4.0)',
  ],
  radiusKm: RADIUS_KM,
  zones,
}))
console.log(`${zones.filter((z) => z.kind === 'barrio').length} barrios + ${zones.filter((z) => z.kind === 'partido').length} partidos → ${out}`)
