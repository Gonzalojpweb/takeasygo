// TEMPORAL (no se commitea: tiene datos del comercio). Tótem exterior para
// Parrilla Los Compadres · Palermo: 3 composiciones de alto impacto.
//   npx tsx scripts/_tmp-compadres-totem.ts            → arma, valida y guarda los datos para vista previa (solo lectura)
//   npx tsx scripts/_tmp-compadres-totem.ts --apply    → además las crea PAUSADAS (idempotente por título)
import fs from 'node:fs'
import path from 'node:path'
import mongoose from 'mongoose'
import { compositionConfigSchema } from '../lib/display/composition-schema'
import { buildCompositionBoard } from '../lib/display/composition'

const env = fs.readFileSync(path.join(process.cwd(), '.env.local'), 'utf8')
const uri = /^MONGODB_URI=(.*)$/m.exec(env)![1].trim().replace(/^"|"$/g, '')
const APPLY = process.argv.includes('--apply')
const OUT = process.argv.find((a) => a.startsWith('--out='))?.slice(6)
type AnyDoc = Record<string, any>
const items = (c: AnyDoc) => [...(c?.items || []), ...(c?.subcategories || []).flatMap((s: AnyDoc) => s.items || [])]
const photo = (xs: AnyDoc[]) => xs.filter((i) => i.imageUrl && i.isAvailable !== false && Number(i.price) > 0)
const cat = (menu: AnyDoc, re: RegExp) => (menu.categories || []).find((c: AnyDoc) => c.isAvailable !== false && re.test(c.name))

async function main() {
  await mongoose.connect(uri)
  const db = mongoose.connection.db!
  const t = await db.collection('tenants').findOne({ slug: 'parrilla-compadres' })
  const loc = await db.collection('locations').findOne({ tenantId: t!._id, slug: 'palermo' })
  const menu = await db.collection('menus').findOne({ tenantId: t!._id, locationId: loc!._id })
  const parr = cat(menu!, /parrillada/i); const carnes = cat(menu!, /carnes a las brasas/i); const provo = cat(menu!, /provoleta/i)
  const parrHero = photo(items(parr)).find((i) => i.isFeatured) || photo(items(parr))[0]
  const carnesPh = photo(items(carnes))
  const asado = carnesPh.find((i) => i.isFeatured) || carnesPh[0]
  const grid = carnesPh.filter((i) => String(i._id) !== String(asado._id)).slice(0, 4)
  const base = { style: 'dark', showQr: true, orientation: 'portrait', designWidth: 1080, designHeight: 1920, transition: 'fade', viewing: 'far' } as const

  const plans = [
    { title: 'Tótem exterior · La parrillada', config: { ...base, pageSeconds: 12, modules: [
      { type: 'hero-product', config: { productId: String(parrHero._id), priceChannel: 'dine-in', badge: 'Para compartir · a las brasas', kenBurns: true, showDiscount: true }, animation: { enter: 'scaleIn', duration: 1.2, delay: 0, ease: 'power3.out', stagger: 0.08 } },
      { type: 'qr-cta', config: { headline: 'Pasá o pedí desde acá', subtext: 'Escaneá y mirá la carta completa' }, animation: { enter: 'fadeUp', duration: 0.9, delay: 0.4, ease: 'power3.out', stagger: 0.08 } },
    ] } },
    { title: 'Tótem exterior · Cortes a las brasas', config: { ...base, pageSeconds: 14, modules: [
      { type: 'hero-product', config: { productId: String(asado._id), priceChannel: 'dine-in', badge: 'El corte de la casa', kenBurns: true, showDiscount: true } },
      { type: 'product-grid', config: { productIds: grid.map((i) => String(i._id)), priceChannel: 'dine-in', showDescriptions: false }, animation: { enter: 'stagger', duration: 0.8, delay: 0.2, ease: 'power3.out', stagger: 0.14 } },
      { type: 'qr-cta', config: { headline: 'Escaneá y pedí', subtext: 'Carnes a las brasas, todos los días' } },
    ] } },
    { title: 'Tótem exterior · Pizarra parrillera', config: { ...base, style: 'brand', pageSeconds: 14, transition: 'slide', modules: [
      { type: 'brand-header', config: { tagline: 'Parrilla de barrio en Palermo', showLogo: true } },
      { type: 'price-list', config: { categoryIds: [carnes, provo].filter(Boolean).map((c: AnyDoc) => String(c._id)), priceChannel: 'dine-in', showSubcategories: true }, animation: { enter: 'stagger', duration: 0.8, delay: 0, ease: 'power3.out', stagger: 0.12 } },
      { type: 'qr-cta', config: { headline: 'La carta en tu celular', subtext: 'Escaneá y pedí sin esperar' } },
    ] } },
  ]

  const boards: AnyDoc[] = []
  for (const p of plans) {
    const r = compositionConfigSchema.safeParse(p.config)
    console.log(`${r.success ? 'OK ' : 'MAL'} ${p.title} · ${p.config.modules.map((m) => m.type).join(' + ')}${r.success ? '' : ' · ' + JSON.stringify(r.error.issues[0])}`)
    if (!r.success) continue
    boards.push({ title: p.title, board: buildCompositionBoard(menu, t!, r.data, [], [], {}) })
    if (!APPLY) continue
    const exists = await db.collection('appstories').findOne({ 'owner.tenantId': t!._id, title: p.title, surfaces: 'screen' })
    if (exists) { console.log('    ya existía: no se toca'); continue }
    const now = new Date()
    const ins = await db.collection('appstories').insertOne({
      title: p.title, description: '', shortDescription: '', imageUrl: '', videoUrl: '', videoPosterUrl: '', type: 'promotion', ctaText: '', ctaLink: '',
      isActive: false, sortOrder: 0, scheduledStart: null, scheduledEnd: null, surfaces: ['screen'],
      owner: { kind: 'tenant', tenantId: t!._id, locationId: loc!._id }, daypart: null, media: null, displayDurationMs: null, videoDurationMs: null,
      screenTemplate: { kind: 'composition', config: r.data }, createdAt: now, updatedAt: now, __v: 0,
    })
    console.log('    creada PAUSADA:', String(ins.insertedId))
  }
  if (OUT) fs.writeFileSync(OUT, JSON.stringify(boards))
  console.log(`plan del comercio: ${t!.plan}${t!.plan === 'high' ? '' : ' (no es Élite: no se muestra en pantallas hasta pasar a Élite)'}`)
  await mongoose.disconnect()
}
main().catch((e) => { console.error('ERROR', e.message); process.exit(1) })
