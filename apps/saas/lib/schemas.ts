import { z } from 'zod'

// ── Helpers ──────────────────────────────────────────────────────────────────

const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'ID inválido')

// ── Orden (checkout público) ────────────────────────────────────────────────

const customizationOptionSchema: z.ZodType<any> = z.object({
  name: z.string().min(1).max(100),
  imageUrl: z.string().max(500).optional(),
  subGroups: z.array(z.lazy(() => customizationGroupSchema)).max(5).optional(),
})

const customizationGroupSchema: z.ZodType<any> = z.object({
  groupName: z.string().min(1).max(100),
  selectedOptions: z.array(customizationOptionSchema).max(20).default([]),
})

const selectedVariantSchema = z.object({
  name: z.string().min(1).max(100),
  price: z.number().min(0),
  takeawayPrice: z.number().min(0).nullish(),
  businessPrice: z.number().min(0).nullish(),
  // Multi-rubro: variante del catálogo comercial (se valida contra la carta en el servidor).
  variantId: z.string().max(40).nullish(),
})

const rewardItemSchema = z.object({
  storeItemId: z.string().regex(/^[a-f\d]{24}$/i, 'ID de item inválido'),
})

// ── Bundle de promoción (1 línea de carrito = 1 combo entero) ───────────────
// El server valida unidades contra slots.requiredQuantity/itemIds/categoryIds
// y cobra promotion.price una sola vez por bundle.

const promoBundleUnitSchema = z.object({
  menuItemId: z.string().min(1),
  itemName: z.string().max(200).optional(),
  slotName: z.string().min(1).max(100),
  customizations: z.array(customizationGroupSchema).max(10).default([]),
  selectedVariant: selectedVariantSchema.optional(),
  customizationSummary: z.string().max(300).optional(),
})

const promoBundleSlotSchema = z.object({
  slotName: z.string().min(1).max(100),
  units: z.array(promoBundleUnitSchema).min(1).max(50),
})

// Combo (colección propia): el server recalcula precio y platos contra la carta.
const comboUnitSchema = z.object({
  menuItemId: z.string().regex(/^[a-f\d]{24}$/i, 'ID de item inválido'),
  customizations: z.array(customizationGroupSchema).max(10).default([]),
  selectedVariant: selectedVariantSchema.optional(),
})

const orderItemSchema = z.object({
  type: z.enum(['menuItem', 'promotion', 'reward', 'combo']).optional().default('menuItem'),
  comboId: z.string().regex(/^[a-f\d]{24}$/i, 'ID de combo inválido').optional(),
  _comboUnits: z.array(comboUnitSchema).max(10).optional(),
  menuItemId: z.string().optional(),
  promotionId: z.string().optional(),
  quantity: z.number().int().min(1).max(99),
  customizations: z.array(customizationGroupSchema).max(10).default([]),
  selectedVariant: selectedVariantSchema.optional(),
  addedFrom: z.enum(['menu', 'upsell_sheet', 'checkout_banner', 'checkout_combos', 'promotion', 'group', 'best_sellers', 'liked_carousel', 'store']).optional(),
  // Display/legacy: nombre y slot de la unidad (líneas de promo por unidad)
  _itemName: z.string().max(200).optional(),
  // Solo para mostrar: el nombre que ve el cliente en el carrito. Nunca se usa
  // para precios; sirve para avisar qué plato ya no está si se borró de la carta.
  name: z.string().optional().transform(v => v?.slice(0, 200)),
  _slotName: z.string().max(100).optional(),
  // Bundle de promo: selección completa de slots (modelo nuevo)
  _bundle: z.array(promoBundleSlotSchema).max(20).optional(),
  // 21/11/2026: descuento % de carta con el que el carrito mostró el precio.
  // Nunca define el precio: si ya no vale, el server avisa (MENU_DISCOUNT_CHANGED).
  menuDiscountPromotionId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  menuDiscountPercent: z.number().min(0).max(100).optional(),
})

const deliveryAddressSchema = z.object({
  street: z.string().min(1).max(100).trim(),
  number: z.string().min(1).max(20).trim(),
  apt: z.string().max(20).trim().optional().default(''),
  city: z.string().min(1).max(100).trim(),
  neighborhood: z.string().max(100).trim().optional().default(''),
  complement: z.string().max(50).trim().optional().default(''),
})

export const createOrderSchema = z.object({
  locationId: z.string().min(1),
  items: z.array(orderItemSchema).min(1).max(50),
  customer: z.object({
    name: z.string().min(1).max(100).trim(),
    phone: z.string().max(30).trim().default(''),
    email: z
      .string()
      .regex(/^[^\s@]+@[^\s@]+$/, 'Email inválido')
      .optional()
      .or(z.literal(''))
      .transform(v => v ?? ''),
    birthDate: z.string().optional(), // formato YYYY-MM-DD
    pickupLocation: z.object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
    }).optional(),
  }),
  notes: z.string().max(500).trim().default(''),
  mode: z.enum(['takeaway', 'dine-in', 'business', 'delivery']),
  clientToken: z.string().uuid().optional().nullable(),
  /** Red de beneficios (03/12/2026): beneficio del cliente a canjear en este comercio. */
  networkBenefitId: z.string().regex(/^[a-f0-9]{24}$/i).optional().nullable(),
  joinClub: z.boolean().optional().default(false),
  orderTiming: z.enum(['immediate', 'scheduled']).optional().default('immediate'),
  scheduledPickupAt: z.string().datetime().optional(),
  qrPromoApplied: z.boolean().optional().default(false),
  promoSlug: z.string().optional().nullable(),
  promoCode: z.string().optional().nullable(),
  rewardItems: z.array(rewardItemSchema).max(5).optional().default([]),
  loyaltyPointsRequired: z.number().int().min(0).optional().default(0),
  source: z.string().optional().nullable(),
  corporateAccountId: z.string().optional().nullable(),
  paymentModeSnapshot: z.enum(['cash_mp', 'deferred', 'mixed']).optional().nullable(),
  // ── Delivery ──────────────────────────────────────────────────────────────
  deliveryAddress: deliveryAddressSchema.optional(),
  deliveryCost: z.number().min(0).optional(),
  /** Cotización de envío firmada por /delivery/quote (Rapiboy). */
  deliveryQuoteToken: z.string().max(2000).optional().nullable(),
  paymentMethod: z.enum(['mercadopago', 'kripton', 'transfer', 'cash']).optional().default('mercadopago'),
  baseTotal: z.number().min(0).optional(),
  surchargePercent: z.number().min(0).optional().default(0),
  sessionId: z.string().optional(),
})

export const deliveryQuoteSchema = z.object({
  locationId: z.string().min(1),
  address: deliveryAddressSchema,
})

export type CreateOrderInput = z.infer<typeof createOrderSchema>

// ── Forgot password ─────────────────────────────────────────────────────────

export const forgotPasswordSchema = z.object({
  email: z.string().email(),
})

// ── Reset password ──────────────────────────────────────────────────────────

export const resetPasswordSchema = z.object({
  token: z.string().min(64).max(64),
  password: z
    .string()
    .min(8, 'La contraseña debe tener al menos 8 caracteres')
    .max(128),
})

// ── Payment preference ───────────────────────────────────────────────────────

export const createPaymentPreferenceSchema = z.object({
  orderId: objectIdSchema,
  /**
   * `true` = la preferencia se está reintentando desde el flujo de emergencia
   * (el cliente ya creó el pedido y el pago falló). En ese contexto la orden
   * NO se cancela si la preferencia falla: el cliente conserva el pedido y
   * puede elegir otro método (efectivo/transferencia).
   *
   * Omitirlo (o `false`) mantiene el rollback de creación inicial sin cambios.
   */
  retry: z.boolean().optional().default(false),
})

// ── Visit logging (menú público) ────────────────────────────────────────────

const slugRegex = /^[a-z0-9-]{2,50}$/

export const logVisitSchema = z.object({
  tenantSlug: z.string().regex(slugRegex, 'Slug inválido'),
  locationPath: z.string().max(500).optional(),
  promo: z.string().max(80).optional().nullable(),
  // 20/11: el cliente manda el ?source= de la página (o el de la sesión). Antes
  // se leía de la URL del beacon, que nunca lo trae: todo quedaba en «other».
  // Un valor fuera de formato se ignora (no rompe el registro de la visita).
  source: z.string().max(60).optional().nullable()
    .transform(v => (v && /^[a-z0-9_-]{1,40}$/i.test(v) ? v.toLowerCase() : null)),
  // document.referrer: de dónde llegó la persona (el header Referer del beacon
  // es la propia página del menú).
  referrer: z.string().max(500).optional().nullable(),
})

// ── Leads (landing pública) ──────────────────────────────────────────────────

export const createLeadSchema = z.object({
  name:     z.string().min(1).max(100).trim(),
  business: z.string().min(1).max(150).trim(),
  email:    z.string().email().max(200).trim(),
  phone:    z.string().min(1).max(30).trim(),
  plan:     z.string().min(1).max(50).trim(),
  planId:   z.string().min(1).max(50).trim(),
  notes:    z.string().max(300).trim().optional().default(''),
})

// ── Network / contacto de restaurantes ──────────────────────────────────────

export const createNetworkSchema = z.object({
  nombre:           z.string().min(1).max(100).trim(),
  email:            z.string().email().max(200).trim(),
  telefono:         z.string().min(1).max(30).trim(),
  tipoRestaurante:  z.string().min(1).max(100).trim(),
  instagram:        z.string().max(100).trim().optional().default(''),
})

// ── Superadmin: crear usuario ────────────────────────────────────────────────

export const superadminCreateUserSchema = z.object({
  name:     z.string().min(1).max(100).trim(),
  email:    z.string().email().max(200).trim(),
  password: z.string().min(8).max(128),
  // superadmin no puede crearse desde la UI — solo los roles operativos
  role:     z.enum(['admin', 'manager', 'operations_manager', 'kitchen_lead', 'staff', 'cashier']),
  tenantId: objectIdSchema,
})

// ── Superadmin: crear tenant ─────────────────────────────────────────────────

export const superadminCreateTenantSchema = z.object({
  name:    z.string().min(2).max(100).trim(),
  slug:    z.string().regex(/^[a-z0-9-]{2,50}$/, 'Slug inválido — solo minúsculas, números y guiones'),
  plan:    z.enum(['trial', 'anfitrion', 'try', 'buy', 'full', 'high']).default('trial'),
  isActive: z.boolean().default(true),
  isOperational: z.boolean().default(true),
  // El resto de los campos opcionales del tenant se permiten pero limitados
  ownerName:  z.string().max(100).trim().optional(),
  ownerEmail: z.string().email().max(200).trim().optional().or(z.literal('')),
  // Multi-rubro (lib/verticals.ts): se normalizan en el route handler.
  vertical: z.string().max(40).trim().optional(),
  storefrontTemplate: z.string().max(40).trim().optional(),
  modules: z.array(z.string().max(40)).max(20).optional(),
})

// ── Onboarding ──────────────────────────────────────────────────────────────

export const onboardingRegisterSchema = z.object({
  // El nombre acepta cualquier letra (con/sin tilde), símbolo, mayúscula y espacio.
  name: z.string().min(2, 'Ingresá el nombre de tu negocio').max(150).trim(),
  // El enlace es texto libre: se normaliza con slugify() en el route handler.
  slug: z.string().max(80).trim().default(''),
  email: z.string().email('Email inválido').max(200).trim(),
  // Plan elegido en el picker. Se valida de nuevo en el server con resolveInitialPlan().
  selectedPlan: z.enum(['trial', 'try', 'buy', 'full']).default('trial'),
  // Origen del alta (p.ej. 'demo'). 'demo' fuerza trial del lado server.
  origen: z.string().max(40).trim().default(''),
  // Multi-rubro: actividad comercial (lib/verticals.ts); desconocida → Gastronomía.
  vertical: z.string().max(40).trim().optional(),
})

export const onboardingVerifySchema = z.object({
  token: z.string().min(10),
})

export const onboardingPasswordSchema = z.object({
  ticket: z.string().min(10),
  password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(128),
})

