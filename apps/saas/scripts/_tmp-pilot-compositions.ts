// TEMPORAL (no se commitea): arma composiciones de muestra para los 3 pilotos.
// Lee la carta real, elige productos, valida con el esquema real y, con --apply,
// crea las piezas PAUSADAS (isActive: false). Idempotente por título.
import fs from 'node:fs'
import path from 'node:path'
import mongoose from 'mongoose'
import { compositionConfigSchema } from '../lib/display/composition-schema'

const env = fs.readFileSync(path.join(process.cwd(), '.env.local'), 'utf8')
const uri = /^MONGODB_URI=(.*)$/m.exec(env)![1].trim().replace(/^"|"$/g, '')
const APPLY = process.argv.includes('--apply')
type AnyDoc = Record<string, any>

const allItems = (cat: AnyDoc) => [...(cat.items || []), ...(cat.subcategories || []).flatMap((s: AnyDoc) => s.items || [])]
const byName = (menu: AnyDoc, re: RegExp) => (menu.categories || []).find((c: AnyDoc) => c.isAvailable !== false && re.test(c.name))
const withPhoto = (items: AnyDoc[]) => items.filter((i) => i.imageUrl && i.isAvailable !== false)
const pickHero = (items: AnyDoc[]) => (withPhoto(items).find((i) => i.isFeatured) || withPhoto(items)[0])

async function main() {
  await mongoose.connect(uri)
  const db = mongoose.connection.db!
  const plans: Array<{ slug: string; title: string; config: unknown }> = []
  const T = async (slug: string) => {
    const t = await db.collection('tenants').findOne({ slug })
    const loc = await db.collection('locations').findOne({ tenantId: t!._id, isActive: true })
    const menu = await db.collection('menus').findOne({ tenantId: t!._id, locationId: loc!._id })
    return { t: t!, loc: loc!, menu: menu! }
  }

  // ── Keke & Larry: tótem vertical + TV horizontal ──
  {
    const { menu, t } = await T('kekelarry')
    const burgas = byName(menu, /burga/i); const bebidas = byName(menu, /bebida/i); const papas = byName(menu, /papa/i)
    const hero = pickHero(allItems(burgas))
    const combos = await db.collection('combos').find({ tenantId: t._id, isActive: true, 'style.imageUrl': { $nin: [null, ''] } }).limit(1).toArray()
    const promo = await db.collection('promotions').findOne({ tenantId: t._id, isActive: true, type: 'sale', imageUrl: { $nin: [null, ''] } })
    plans.push({ slug: 'kekelarry', title: 'Tótem — estrella + carta (muestra)', config: {
      style: 'brand', pageSeconds: 12, showQr: true, orientation: 'portrait', designWidth: 1080, designHeight: 1920, transition: 'fade',
      modules: [
        { type: 'hero-product', config: { productId: String(hero._id), badge: 'Un clásico de la casa', kenBurns: true, showDiscount: true } },
        { type: 'price-list', config: { categoryIds: [String(burgas._id), String(papas._id)], priceChannel: 'dine-in', showSubcategories: true } },
        { type: 'qr-cta', config: { headline: 'Escaneá y pedí', subtext: 'Sin fila. Lo retirás cuando está listo.' } },
      ],
    } })
    plans.push({ slug: 'kekelarry', title: 'TV — combos y promo (muestra)', config: {
      style: 'brand', pageSeconds: 10, showQr: true, orientation: 'landscape', designWidth: 1920, designHeight: 1080, transition: 'slide',
      modules: [
        { type: 'brand-header', config: { tagline: '', showLogo: true } },
        ...(combos[0] ? [{ type: 'combo-highlight', config: { comboId: String(combos[0]._id), badge: 'Combo', kenBurns: true } }] : []),
        ...(promo ? [{ type: 'promo-banner', config: { promotionId: String(promo._id), headline: 'Promo', kenBurns: true, showDiscount: true } }] : []),
        { type: 'drinks-row', config: { productIds: withPhoto(allItems(bebidas)).slice(0, 6).map((i) => String(i._id)), priceChannel: 'dine-in' } },
      ],
    } })
  }
  // ── Que Cachapa: tótem vertical ──
  {
    const { menu, t } = await T('que-cachapa')
    const arepas = byName(menu, /arepa/i); const teq = byName(menu, /teque/i); const cach = byName(menu, /^cachapa/i); const patac = byName(menu, /patac/i)
    const hero = pickHero([...allItems(arepas), ...allItems(patac)])
    const grid = [...withPhoto(allItems(cach)), ...withPhoto(allItems(teq))].slice(0, 4)
    const promo = await db.collection('promotions').findOne({ tenantId: t._id, isActive: true, type: { $in: ['discount', 'sale'] } })
    plans.push({ slug: 'que-cachapa', title: 'Tótem — arepas, cachapas y promo (muestra)', config: {
      style: 'brand', pageSeconds: 12, showQr: true, orientation: 'portrait', designWidth: 1080, designHeight: 1920, transition: 'fade',
      modules: [
        { type: 'brand-header', config: { tagline: 'El sabor de Venezuela', showLogo: true } },
        { type: 'hero-product', config: { productId: String(hero._id), badge: 'La favorita', kenBurns: true, showDiscount: true } },
        { type: 'product-grid', config: { productIds: grid.map((i) => String(i._id)), priceChannel: 'dine-in', showDescriptions: false } },
        ...(promo ? [{ type: 'promo-banner', config: { promotionId: String(promo._id), headline: '¡Hoy!', kenBurns: true, showDiscount: true } }] : []),
        { type: 'qr-cta', config: { headline: 'Pedí desde tu celular', subtext: 'Escaneá y te avisamos cuando está listo' } },
      ],
    } })
  }
  // ── Parrilla Los Compadres: pizarra vertical (la mitad de la carta no tiene foto) ──
  {
    const { menu } = await T('parrilla-compadres')
    const parr = byName(menu, /parrillada/i); const vinos = byName(menu, /vino/i); const cerv = byName(menu, /cerveza/i); const aper = byName(menu, /aperitivo/i)
    const hero = pickHero(allItems(parr))
    plans.push({ slug: 'parrilla-compadres', title: 'Pizarra — parrillada + bebidas (muestra)', config: {
      style: 'dark', pageSeconds: 14, showQr: true, orientation: 'portrait', designWidth: 1080, designHeight: 1920, transition: 'fade',
      modules: [
        { type: 'hero-product', config: { productId: String(hero._id), badge: 'Para compartir', kenBurns: true, showDiscount: true } },
        { type: 'price-list', config: { categoryIds: [vinos, cerv, aper].filter(Boolean).map((c: AnyDoc) => String(c._id)), priceChannel: 'dine-in', showSubcategories: true } },
        { type: 'qr-cta', config: { headline: 'Escaneá y pedí', subtext: 'La carta completa en tu celular' } },
      ],
    } })
  }

  for (const p of plans) {
    const r = compositionConfigSchema.safeParse(p.config)
    const cfg = p.config as AnyDoc
    console.log(`${r.success ? 'OK ' : 'MAL'} ${p.slug} · ${p.title} · ${cfg.orientation} ${cfg.designWidth}×${cfg.designHeight} · ${cfg.modules.map((m: AnyDoc) => m.type).join(' + ')}${r.success ? '' : ' · ' + JSON.stringify(r.error.issues[0])}`)
    if (!r.success || !APPLY) continue
    const t = await db.collection('tenants').findOne({ slug: p.slug })
    const loc = await db.collection('locations').findOne({ tenantId: t!._id, isActive: true })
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
  await mongoose.disconnect()
}
main().catch((e) => { console.error('ERROR', e.message); process.exit(1) })
