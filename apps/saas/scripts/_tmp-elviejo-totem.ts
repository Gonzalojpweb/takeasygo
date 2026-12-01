// TEMPORAL (no se commitea: tiene datos del comercio). Parrilla El Viejo Palermo:
// 3 composiciones de alto impacto para exterior, sin fotos (la carta no tiene),
// en vertical (tótem de pie) y en horizontal (la pantalla «Calle» hoy está en horizontal).
// Cuando carguen fotos en la carta, el producto estrella pasa solo a la versión con foto.
//   npx tsx scripts/_tmp-elviejo-totem.ts           → arma y valida (solo lectura)
//   npx tsx scripts/_tmp-elviejo-totem.ts --apply   → además las crea PAUSADAS (idempotente por título)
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
const sellable = (xs: AnyDoc[]) => xs.filter((i) => i.isAvailable !== false && Number(i.price) > 0 || (i.variants || []).length)
const cat = (menu: AnyDoc, re: RegExp) => (menu.categories || []).find((c: AnyDoc) => c.isAvailable !== false && re.test(c.name))

async function main() {
  await mongoose.connect(uri)
  const db = mongoose.connection.db!
  const t = await db.collection('tenants').findOne({ slug: 'parrilla-el-viejo-palermo' })
  const loc = await db.collection('locations').findOne({ tenantId: t!._id, slug: 'palermo' })
  const menu = await db.collection('menus').findOne({ tenantId: t!._id, locationId: loc!._id })
  const compartir = cat(menu!, /parrilla para compartir/i)
  const ojos = cat(menu!, /ojos de bife/i)
  const lena = cat(menu!, /parrilla a le/i)
  const provo = cat(menu!, /provoleta/i)
  const achuras = cat(menu!, /achuras/i)
  const pick = (c: AnyDoc, re?: RegExp) => { const xs = sellable(items(c)); return (re && xs.find((i) => re.test(i.name))) || xs.find((i) => i.isFeatured) || xs[0] }
  const superBife = pick(compartir, /batistuta|bife/i)
  const messi = pick(ojos, /messi/i)

  const canvases = [
    { tag: 'vertical', orientation: 'portrait', designWidth: 1080, designHeight: 1920 },
    { tag: 'horizontal', orientation: 'landscape', designWidth: 1920, designHeight: 1080 },
  ] as const
  const plans: Array<{ title: string; config: AnyDoc }> = []
  for (const cv of canvases) {
    const base = { showQr: true, orientation: cv.orientation, designWidth: cv.designWidth, designHeight: cv.designHeight, viewing: 'far' }
    plans.push({ title: `Exterior (${cv.tag}) · El Súper Bife`, config: { ...base, style: 'dark', pageSeconds: 12, transition: 'fade', modules: [
      { type: 'hero-product', config: { productId: String(superBife._id), priceChannel: 'dine-in', badge: 'Para compartir · a la leña', kenBurns: true, showDiscount: true }, animation: { enter: 'scaleIn', duration: 1.1, delay: 0, ease: 'power3.out', stagger: 0.08 } },
      { type: 'qr-cta', config: { headline: 'Pasá o pedí desde acá', subtext: 'Escaneá y mirá la carta completa' } },
    ] } })
    plans.push({ title: `Exterior (${cv.tag}) · Ojos de bife campeones`, config: { ...base, style: 'dark', pageSeconds: 14, transition: 'slide', modules: [
      { type: 'hero-product', config: { productId: String(messi._id), priceChannel: 'dine-in', badge: 'Ojos de bife especiales', kenBurns: true, showDiscount: true } },
      { type: 'price-list', config: { categoryIds: [String(ojos._id)], priceChannel: 'dine-in', showSubcategories: true }, animation: { enter: 'stagger', duration: 0.8, delay: 0.2, ease: 'power3.out', stagger: 0.14 } },
      { type: 'qr-cta', config: { headline: 'Escaneá y pedí', subtext: 'Parrilla a la leña en Palermo' } },
    ] } })
    plans.push({ title: `Exterior (${cv.tag}) · Pizarra a la leña`, config: { ...base, style: 'brand', pageSeconds: 14, transition: 'slide', modules: [
      { type: 'brand-header', config: { tagline: 'Parrilla a la leña · Palermo', showLogo: true } },
      { type: 'price-list', config: { categoryIds: [lena, provo, achuras].filter(Boolean).map((c: AnyDoc) => String(c._id)), priceChannel: 'dine-in', showSubcategories: true }, animation: { enter: 'stagger', duration: 0.8, delay: 0, ease: 'power3.out', stagger: 0.12 } },
      { type: 'qr-cta', config: { headline: 'La carta en tu celular', subtext: 'Escaneá y pedí sin esperar' } },
    ] } })
  }

  const boards: AnyDoc[] = []
  for (const p of plans) {
    const r = compositionConfigSchema.safeParse(p.config)
    console.log(`${r.success ? 'OK ' : 'MAL'} ${p.title} · ${p.config.modules.map((m: AnyDoc) => m.type).join(' + ')}${r.success ? '' : ' · ' + JSON.stringify(r.error.issues[0])}`)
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
  await mongoose.disconnect()
}
main().catch((e) => { console.error('ERROR', e.message); process.exit(1) })
