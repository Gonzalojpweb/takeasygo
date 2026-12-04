// ============================================================================
// Anuncios con guía paso a paso (04/12/2026)
// ============================================================================
// Un anuncio puede traer, además del contenido HTML de siempre, una «guía»:
// pantallas que el admin recorre (portada, qué cambia, paso a paso, mails,
// qué pasa si…, preguntas) y que termina en «Entendido, acepto». La guía es
// datos (no HTML): la arma TakeasyGO desde plantillas del superadmin y la
// dibuja components/announcements/AnnouncementGuide. El texto se muestra como
// texto (nunca como HTML), salvo **negritas** marcadas con dobles asteriscos.
// ============================================================================

export type GuideIcon =
  | 'sparkles' | 'calendar' | 'mail' | 'bell' | 'card' | 'wallet' | 'shield' | 'clock'
  | 'store' | 'pos' | 'check' | 'alert' | 'percent' | 'receipt' | 'refresh' | 'help' | 'zap' | 'search'

export type GuideTone = 'brand' | 'info' | 'warning' | 'success'

export interface GuideHighlight { icon: GuideIcon; title: string; text: string }
export interface GuideStep { title: string; text: string; where?: string }
export interface GuideCallout { tone: GuideTone; icon: GuideIcon; title: string; text: string }
export interface GuideQA { q: string; a: string }
export interface GuideExample { label: string; rows: Array<{ label: string; value: string; strong?: boolean }> }

/** Una pantalla de la guía. Todas las partes son opcionales salvo el título. */
export interface GuidePage {
  icon: GuideIcon
  kicker?: string
  title: string
  lead?: string
  highlights?: GuideHighlight[]
  steps?: GuideStep[]
  example?: GuideExample
  callouts?: GuideCallout[]
  faq?: GuideQA[]
  bullets?: string[]
}

export interface AnnouncementGuide {
  version: 1
  /** Color principal de la guía (hex). */
  accent: string
  /** Texto del botón final. */
  acceptLabel: string
  /** Lo que el admin confirma al aceptar (lista corta). */
  acknowledgements: string[]
  /** Botón opcional para ir a la sección del panel (ruta relativa al admin, ej. «billing»). */
  cta?: { label: string; adminPath: string }
  pages: GuidePage[]
}

const ICONS: readonly GuideIcon[] = ['sparkles', 'calendar', 'mail', 'bell', 'card', 'wallet', 'shield', 'clock', 'store', 'pos', 'check', 'alert', 'percent', 'receipt', 'refresh', 'help', 'zap', 'search']
const TONES: readonly GuideTone[] = ['brand', 'info', 'warning', 'success']

const str = (v: unknown, max = 600): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const icon = (v: unknown): GuideIcon => (ICONS.includes(v as GuideIcon) ? (v as GuideIcon) : 'sparkles')
const arr = <T>(v: unknown, map: (x: unknown) => T | null, max = 12): T[] =>
  Array.isArray(v) ? v.slice(0, max).map(map).filter((x): x is T => x !== null) : []

/** Normaliza una guía (de la base o de una plantilla). null = no es una guía válida. */
export function parseGuide(raw: unknown): AnnouncementGuide | null {
  if (!raw || typeof raw !== 'object') return null
  const g = raw as Record<string, unknown>
  const pages = arr<GuidePage>(g.pages, (p) => {
    if (!p || typeof p !== 'object') return null
    const o = p as Record<string, unknown>
    const title = str(o.title, 140)
    if (!title) return null
    return {
      icon: icon(o.icon),
      kicker: str(o.kicker, 60) || undefined,
      title,
      lead: str(o.lead, 700) || undefined,
      highlights: arr(o.highlights, (h) => {
        const x = h as Record<string, unknown>
        return x && str(x.title) ? { icon: icon(x.icon), title: str(x.title, 90), text: str(x.text, 300) } : null
      }),
      steps: arr(o.steps, (s) => {
        const x = s as Record<string, unknown>
        return x && str(x.title) ? { title: str(x.title, 120), text: str(x.text, 400), where: str(x.where, 120) || undefined } : null
      }),
      example: (() => {
        const e = o.example as Record<string, unknown> | undefined
        if (!e || typeof e !== 'object') return undefined
        const rows = arr(e.rows, (r) => {
          const x = r as Record<string, unknown>
          return x && str(x.label) ? { label: str(x.label, 80), value: str(x.value, 40), strong: x.strong === true } : null
        }, 6)
        return rows.length ? { label: str(e.label, 100), rows } : undefined
      })(),
      callouts: arr(o.callouts, (c) => {
        const x = c as Record<string, unknown>
        return x && str(x.title) ? { tone: (TONES.includes(x.tone as GuideTone) ? x.tone : 'info') as GuideTone, icon: icon(x.icon), title: str(x.title, 120), text: str(x.text, 500) } : null
      }, 4),
      faq: arr(o.faq, (f) => {
        const x = f as Record<string, unknown>
        return x && str(x.q) ? { q: str(x.q, 160), a: str(x.a, 500) } : null
      }),
      bullets: arr(o.bullets, (b) => (str(b, 240) || null)),
    }
  }, 10)
  if (pages.length === 0) return null
  const accent = /^#[0-9a-f]{6}$/i.test(str(g.accent)) ? str(g.accent) : '#f74211'
  const cta = g.cta && typeof g.cta === 'object' ? (g.cta as Record<string, unknown>) : null
  const adminPath = cta ? str(cta.adminPath, 60).replace(/^\/+/, '') : ''
  return {
    version: 1,
    accent,
    acceptLabel: str(g.acceptLabel, 60) || 'Entendido, acepto',
    acknowledgements: arr(g.acknowledgements, (a) => (str(a, 200) || null), 6),
    cta: cta && str(cta.label) && /^[a-z0-9/_-]+$/i.test(adminPath) ? { label: str(cta.label, 60), adminPath } : undefined,
    pages,
  }
}

// ─── Plantillas ──────────────────────────────────────────────────────────────

const SPAM_CALLOUT: GuideCallout = {
  tone: 'warning',
  icon: 'search',
  title: '¿No te llegó? Revisá Spam o Promociones',
  text: 'Los mails llegan de **Takeasygo**. Si no los ves en tu bandeja principal, buscalos en **Spam** o **Promociones**, tocá **«No es spam»** y agregá a Takeasygo a tus contactos: así los próximos llegan bien.',
}

export interface AnnouncementTemplate {
  key: string
  name: string
  description: string
  title: string
  type: 'feature' | 'update' | 'alert' | 'maintenance'
  requiresConsent: boolean
  /** Resumen en HTML (para listados y para quien no abre la guía). */
  content: string
  /** Lo que el superadmin tiene que tener listo antes de publicar. */
  beforePublishing: string[]
  guide: AnnouncementGuide
}

export const ANNOUNCEMENT_TEMPLATES: AnnouncementTemplate[] = [
  {
    key: 'auto-billing-2026-12',
    name: 'Débito automático del plan',
    description: 'El plan mensual se cobra solo por Mercado Pago. Cómo activarlo, mails, y qué pasa si el cobro no sale.',
    title: 'Nuevo: tu plan se paga solo con débito automático',
    type: 'feature',
    requiresConsent: true,
    content:
      '<p>Activá una sola vez el <b>débito automático</b> en <b>Facturación</b> y tu plan de TakeasyGO se paga solo cada mes con Mercado Pago. Te avisamos por mail un día antes de cada cobro (si no lo ves, revisá <b>Spam</b> o <b>Promociones</b>).</p>',
    beforePublishing: [
      'En cada comercio: Editar comercio → «Cobro automático del plan» encendido, con «Monto mensual» y «Día de cobro» cargados. Sin eso, el admin no ve el botón para autorizar.',
      'Mercado Pago de producción con los avisos de «Planes y suscripciones» (pagos autorizados) y de pagos de facturación activados.',
    ],
    guide: {
      version: 1,
      accent: '#f74211',
      acceptLabel: 'Entendido, acepto',
      acknowledgements: [
        'Voy a activar el débito automático en Facturación.',
        'Sé que me llega un mail un día antes de cada cobro y que, si no lo veo, lo busco en Spam o Promociones.',
        'Sé que si el cobro no se puede hacer tengo 48 horas para pagar antes de que se pause mi tienda.',
      ],
      cta: { label: 'Ir a Facturación', adminPath: 'billing' },
      pages: [
        {
          icon: 'zap',
          kicker: 'Nuevo en TakeasyGO',
          title: 'Tu plan ahora se paga solo',
          lead:
            'Sabemos que llevar un negocio es una lista que nunca termina: proveedores, personal, clientes, cocina, caja. Creemos que todo lo que se puede automatizar se tiene que automatizar, para que tu tiempo vaya a lo que hace crecer tu negocio. Por eso sumamos el **débito automático**: lo activás una vez y no tenés que acordarte nunca más de pagar el plan.',
          highlights: [
            { icon: 'calendar', title: 'Un día fijo por mes', text: 'Se cobra solo, siempre el mismo día. Lo ves en Facturación.' },
            { icon: 'wallet', title: 'Con tu Mercado Pago', text: 'Con el saldo de tu cuenta o con una tarjeta guardada.' },
            { icon: 'bell', title: 'Te avisamos antes', text: 'Un día antes de cada cobro, por mail y en el panel.' },
          ],
        },
        {
          icon: 'card',
          kicker: 'Paso a paso · 2 minutos',
          title: 'Cómo activarlo',
          lead: 'Lo hace el **administrador** del comercio, una sola vez.',
          steps: [
            { title: 'Entrá a Facturación', where: 'Menú del panel → Facturación', text: 'Vas a ver la tarjeta «Tu plan» con el monto y el día de cobro de cada mes.' },
            { title: 'Escribí el mail de tu Mercado Pago', where: 'Facturación → Tu plan', text: 'Poné el mail de la cuenta de Mercado Pago **que va a pagar**. Puede ser distinta a la del panel.' },
            { title: 'Tocá «Autorizar en Mercado Pago»', where: 'Facturación → Tu plan', text: 'Te lleva a Mercado Pago. Iniciá sesión con esa misma cuenta.' },
            { title: 'Confirmá en Mercado Pago', where: 'Mercado Pago', text: 'Elegí pagar con tu saldo o con una tarjeta y confirmá. Es una autorización: hoy no se cobra nada extra.' },
            { title: 'Listo', where: 'Facturación', text: 'De vuelta en el panel vas a ver **«El cobro automático está activo»**, con la cuenta que va a pagar.' },
          ],
          callouts: [
            { tone: 'info', icon: 'help', title: '¿Te quedó «Te falta confirmar el cobro en Mercado Pago»?', text: 'Significa que la autorización no se terminó. Tocá **«Continuar en Mercado Pago»** y confirmala.' },
          ],
        },
        {
          icon: 'mail',
          kicker: 'Importante',
          title: 'Vas a recibir mails nuestros',
          lead: 'Un día antes de cada cobro te mandamos un mail con el asunto **«Mañana se cobra tu plan de TakeasyGO»** y el monto, y también lo ves como aviso en el panel. Así te asegurás de tener saldo o la tarjeta al día.',
          callouts: [SPAM_CALLOUT],
          bullets: [
            'Los mails van al mail de los administradores del comercio.',
            'Si cambia tu día de cobro, también te avisamos: en ese caso hay que volver a autorizar en Facturación.',
          ],
        },
        {
          icon: 'shield',
          kicker: 'Para estar tranquilos',
          title: '¿Y si el cobro no sale?',
          lead: 'Puede pasar: falta de saldo, una tarjeta vencida. No se corta nada en el momento.',
          steps: [
            { title: 'Te avisamos y tenés 48 horas', text: 'En Facturación aparece **«No pudimos cobrar tu plan»** con el botón **«Pagar ahora»**. Pagás ahí mismo, con Mercado Pago, cuando quieras dentro de ese plazo.' },
            { title: 'Si pasan las 48 horas sin pago', text: 'La tienda online se pausa (tus clientes no pueden hacer pedidos) y el panel queda solo con Facturación para que puedas pagar.' },
            { title: 'Tu POS no se corta en medio del servicio', text: 'Sigue funcionando hasta el **próximo cierre de caja**, nunca con mesas abiertas. Después de cerrar la caja se bloquea hasta que se pague.' },
            { title: 'Apenas se acredita, todo vuelve solo', text: 'Tienda, panel y POS se reactivan automáticamente. No tenés que escribirnos.' },
          ],
        },
        {
          icon: 'help',
          kicker: 'Preguntas frecuentes',
          title: 'Lo que más nos preguntan',
          faq: [
            { q: '¿Quién define el monto y el día?', a: 'TakeasyGO, según tu plan. Los ves siempre en Facturación.' },
            { q: '¿Puedo pagar con otra cuenta de Mercado Pago?', a: 'Sí. Poné el mail de esa cuenta al autorizar e iniciá sesión con ella en Mercado Pago.' },
            { q: '¿Me cobran algo al autorizar?', a: 'No. La autorización solo deja programado el cobro del día de tu plan.' },
            { q: '¿Quiero cambiar de plan, qué hago?', a: 'Escribinos desde Facturación con el botón «¿Querés cambiar de plan? Escribinos».' },
          ],
        },
      ],
    },
  },
  {
    key: 'mp-commission-compensation-2026-12',
    name: 'Comisiones cobradas desde tu Mercado Pago',
    description: 'Lo que se debe a TakeasyGO (comisiones por transferencia o plan) se descuenta de a poco de los pedidos online pagados con Mercado Pago.',
    title: 'Nuevo: tus comisiones se pagan solas desde tu Mercado Pago',
    type: 'feature',
    requiresConsent: true,
    content:
      '<p>Si quedás debiendo algo a TakeasyGO (comisiones de pedidos por transferencia o tu plan), lo vamos a <b>descontar de a poco de tus pedidos online pagados con Mercado Pago</b>, con un tope por venta. Lo ves en <b>Comisiones → Descuentos en tus ventas</b>. Te avisamos por mail (si no lo ves, revisá <b>Spam</b> o <b>Promociones</b>).</p>',
    beforePublishing: [
      'En cada comercio: Editar comercio → Cobro automático → encender «Descontar deudas de las ventas con Mercado Pago» (al encenderlo se manda el mail de aviso a los administradores).',
      'Revisar el tope por venta de cada comercio: la guía dice 20 %, que es el valor sugerido.',
    ],
    guide: {
      version: 1,
      accent: '#7c3aed',
      acceptLabel: 'Entendido, acepto',
      acknowledgements: [
        'Sé que lo que deba a TakeasyGO se descuenta de a poco de mis pedidos online pagados con Mercado Pago, con un tope por pedido.',
        'Sé que lo veo en Comisiones → Descuentos en tus ventas y que puedo pagar el resto cuando quiera.',
        'Sé que me llegan mails de Takeasygo y que, si no los veo, los busco en Spam o Promociones.',
      ],
      cta: { label: 'Ver mis comisiones', adminPath: 'commissions' },
      pages: [
        {
          icon: 'sparkles',
          kicker: 'Nuevo en TakeasyGO',
          title: 'Tus comisiones se pagan solas',
          lead:
            'Tu tiempo vale más que una transferencia a fin de semana. Por eso automatizamos también los pagos pendientes con TakeasyGO: si alguna vez quedás debiendo algo, lo **descontamos de a poco de tus pedidos online pagados con Mercado Pago**. Sin recordatorios, sin pagos a mano y con tu tienda funcionando sin cortes.',
          highlights: [
            { icon: 'receipt', title: 'Qué se descuenta', text: 'Comisiones de pedidos cobrados por transferencia y el plan mensual si quedó sin pagar.' },
            { icon: 'percent', title: 'De a poco', text: 'Nunca más del 20 % de cada pedido. El resto te llega a vos, como siempre.' },
            { icon: 'check', title: 'Si no debés nada', text: 'No se descuenta nada. Tus ventas llegan completas.' },
          ],
        },
        {
          icon: 'wallet',
          kicker: 'Cómo funciona',
          title: 'Un ejemplo con números',
          lead: 'Supongamos que tenés comisiones pendientes y entra un pedido online de $10.000 pagado con Mercado Pago:',
          example: {
            label: 'Pedido de $10.000 con un tope del 20 %',
            rows: [
              { label: 'Pedido', value: '$10.000' },
              { label: 'Va a tu deuda con TakeasyGO (como máximo)', value: '$2.000' },
              { label: 'Te llega a vos', value: '$8.000', strong: true },
            ],
          },
          bullets: [
            'Se sigue descontando pedido a pedido hasta que la deuda llega a cero. Después, tus ventas vuelven a llegar completas.',
            'Primero se cubre el plan (si estaba impago) y después las comisiones.',
            'La comisión de siempre de cada pedido pagado con Mercado Pago se sigue descontando igual que hoy: esto es solo para lo que quedaba pendiente.',
          ],
        },
        {
          icon: 'search',
          kicker: 'Dónde lo ves',
          title: 'Todo a la vista, venta por venta',
          steps: [
            { title: 'Entrá a Comisiones', where: 'Menú del panel → Comisiones', text: 'Ahí está la sección **«Descuentos en tus ventas»**.' },
            { title: 'Mirá cuánto debías y cuánto falta', where: 'Comisiones → Descuentos en tus ventas', text: 'Ves la deuda al empezar, lo ya descontado y lo que te falta.' },
            { title: 'Revisá cada descuento', where: 'Comisiones → Descuentos en tus ventas', text: 'Cada venta muestra cuánto fue a la deuda. Si un pedido se devuelve, ese descuento vuelve a sumarse a la deuda.' },
            { title: '¿Querés terminar antes?', where: 'Comisiones / Facturación', text: 'Pagá las comisiones con el botón de pago de Comisiones, y el plan desde Facturación. Lo que pagues deja de descontarse.' },
          ],
        },
        {
          icon: 'mail',
          kicker: 'Importante',
          title: 'Te avisamos por mail',
          lead: 'Cuando se active en tu comercio te llega un mail con el asunto **«Tus deudas con TakeasyGO ahora se descuentan solas de tus ventas»**, con el tope por venta y un ejemplo.',
          callouts: [
            SPAM_CALLOUT,
            { tone: 'info', icon: 'alert', title: '¿Y si no alcanza con las ventas?', text: 'Si las comisiones vencidas superan **$15.000**, tus clientes no pueden pagarte por transferencia hasta que la deuda baje. Con los descuentos automáticos o un pago, se habilita solo.' },
          ],
        },
        {
          icon: 'help',
          kicker: 'Preguntas frecuentes',
          title: 'Lo que más nos preguntan',
          faq: [
            { q: '¿Necesito hacer algo?', a: 'No. Solo mantené tu cuenta de Mercado Pago conectada a TakeasyGO, como hasta ahora.' },
            { q: '¿Me pueden descontar todo un pedido?', a: 'No. Hay un tope por pedido (20 %): el resto siempre te llega a vos.' },
            { q: '¿Y las ventas en efectivo o en el local?', a: 'No se tocan. Solo se descuenta de pedidos online pagados con Mercado Pago.' },
            { q: '¿Dónde veo el detalle?', a: 'En Comisiones → Descuentos en tus ventas, venta por venta.' },
          ],
        },
      ],
    },
  },
]

export function getAnnouncementTemplate(key: unknown): AnnouncementTemplate | null {
  return ANNOUNCEMENT_TEMPLATES.find((t) => t.key === key) ?? null
}

// ─── Guías de los avisos automáticos (04/12/2026) ───────────────────────────
// Los avisos que crea el sistema por comercio (descuento de deudas al
// encenderlo, recordatorio del cobro del plan) usan la misma guía visual que
// los anuncios, con los datos reales de ese comercio.

const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-AR')}`

/** Guía «tus comisiones se pagan solas» con el tope por pedido de ESE comercio. */
export function compensationGuide(maxPercent: number): AnnouncementGuide {
  const base = getAnnouncementTemplate('mp-commission-compensation-2026-12')!.guide
  const pct = Math.max(1, Math.min(100, Math.round(maxPercent)))
  const ex = 10_000
  const toDebt = Math.round((ex * pct) / 100)
  const json = JSON.stringify(base).split('20 %').join(`${pct} %`)
  const guide = JSON.parse(json) as AnnouncementGuide
  for (const page of guide.pages) {
    if (page.example) {
      page.example.rows = [
        { label: 'Pedido', value: pesos(ex) },
        { label: 'Va a tu deuda con TakeasyGO (como máximo)', value: pesos(toDebt) },
        { label: 'Te llega a vos', value: pesos(ex - toDebt), strong: true },
      ]
    }
  }
  return guide
}

/** Guía del recordatorio «mañana se cobra tu plan» (no pide aceptación). */
export function billingReminderGuide(p: { amount: string; day: string }): AnnouncementGuide {
  return {
    version: 1,
    accent: '#f74211',
    acceptLabel: 'Entendido',
    acknowledgements: [
      `Sé que el ${p.day} se cobra mi plan (${p.amount}) y reviso que haya saldo.`,
      'Sé que si el cobro no se puede hacer tengo 48 horas para pagar desde Facturación.',
    ],
    cta: { label: 'Ver mi plan', adminPath: 'billing' },
    pages: [
      {
        icon: 'calendar',
        kicker: 'Recordatorio',
        title: 'Mañana se cobra tu plan',
        lead: `Te avisamos con un día de anticipación para que no tengas sorpresas: el **${p.day}** se cobra solo tu plan de TakeasyGO.`,
        example: {
          label: 'Tu próximo cobro',
          rows: [
            { label: 'Día', value: p.day },
            { label: 'Monto', value: p.amount, strong: true },
          ],
        },
        callouts: [
          { tone: 'brand', icon: 'wallet', title: 'Revisá tu medio de pago', text: 'Que tu cuenta de Mercado Pago tenga saldo o que la tarjeta esté al día. No tenés que hacer nada más: se cobra solo.' },
          { tone: 'info', icon: 'shield', title: 'Si el cobro no sale', text: 'Tenés **48 horas** para pagar con el botón **«Pagar ahora»** de Facturación. Pasado ese plazo la tienda online se pausa hasta que se pague, y vuelve sola apenas se acredita.' },
          SPAM_CALLOUT,
        ],
      },
    ],
  }
}
