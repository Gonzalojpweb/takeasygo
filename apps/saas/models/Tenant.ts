import mongoose, { Schema, Document, Types } from 'mongoose'

export interface IBusinessConfig {
  enabled: boolean
  activatedAt: Date | null
  activatedBy: Types.ObjectId | null
}

export interface ITransferConfig {
  enabled: boolean
  alias: string | null
  cbu: string | null
  cvu: string | null
  bankName: string | null
  holderName: string | null
  /** Comisión de plataforma por transferencia (null = usar global) */
  commissionPercent?: number | null
}

/** Cuenta bancaria para transferencias — una activa a la vez (tipo radio) */
export interface ITransferAccount {
  _id?: Types.ObjectId
  label: string
  alias: string
  cbu: string | null
  cvu: string | null
  bankName: string | null
  holderName: string | null
  isActive: boolean
  createdAt: Date
}

export interface IPaymentSurcharge {
  /** Porcentaje de recargo (ej: 10 = 10%). Not a cents value. */
  feePercent: number
}

export interface IPaymentMethodsVisibility {
  mercadopago: boolean
  kripton: boolean
  transfer: boolean
}

export interface ITenant extends Document {
  name: string
  slug: string
  /** Multi-marca PR 7: organización a la que pertenece (null = comercio independiente). */
  organizationId?: Types.ObjectId | null
  /** Alta rápida de Superadmin: quién, cuándo, con qué plantilla y la clave anti-duplicados. */
  provisioning?: {
    idempotencyKey?: string
    by?: string
    at?: Date
    rubro?: string
    menuSource?: string
    clonedFromTenantId?: Types.ObjectId | null
  }
  /**
   * Multi-rubro (etapa 1): actividad comercial. Ausente = 'gastronomia' con
   * todos sus módulos (comportamiento de siempre). Ver lib/verticals.ts.
   */
  vertical?: string
  /** Plantilla visual elegida (gastronomia | retail | tecnologia | servicios). Ausente = la recomendada por el rubro. */
  storefrontTemplate?: string
  /** Módulos sumados o quitados por el superadmin respecto de los del rubro. */
  moduleOverrides?: { enabled: string[]; disabled: string[] }
  /**
   * Cómo cobra el comercio una pizza mitad y mitad (carta online y POS):
   * 'max' = la Grande más cara (default) · 'average' = promedio de las dos
   * Grandes · 'half_sum' = suma de los precios de media de cada sabor.
   */
  halfAndHalf?: { pricing: 'max' | 'average' | 'half_sum' }
  plan: 'trial' | 'try' | 'buy' | 'full' | 'anfitrion' | 'high'
  status: 'active' | 'paused' | 'deleted'
  isActive: boolean  // Computed: status === 'active' || status === 'paused'
  isOperational: boolean // Si el local ya está aceptando pedidos o está en modo catálogo
  /** true = aparece en explore sin importar distancia del usuario */
  alwaysVisible: boolean
  pausedAt?: Date | null
  pausedReason?: string
  cuisineTypes: string[]
  /** Estado del alta auto-gestionada. 'none' = tenant precargo (no pasa por onboarding). */
  onboarding: {
    status: 'none' | 'draft' | 'pending_review' | 'approved' | 'rejected'
    step: number
    ticketHash: string | null
    ticketExpiry: Date | null
    submittedAt: Date | null
    reviewedAt: Date | null
    reviewedBy: string | null
    rejectionReason: string | null
    /** Fotos del menú que subió el prospecto. Internas: viajan con la solicitud a revisión. */
    menuPhotos: string[]
    /** Plan elegido por el prospecto en el picker. NO toca `tenant.plan` hasta que
     *  un superadmin aprueba la revisión (ver onboarding/review route). */
    selectedPlan: 'trial' | 'try' | 'buy' | 'full'
    /** De dónde vino el alta. 'demo' bloquea la elección de plan pago en el server. */
    origen: string | null
  }
  subscription: {
    preapprovalId: string | null
    status: 'authorized' | 'pending' | 'cancelled' | 'paused' | null
    plan: 'try' | 'buy' | 'full' | null
    nextBillingDate: Date | null
    lastUpdated: Date | null
  }
  /**
   * Cobro automático (rama automatico, 03/12/2026 — apps/saas/PLAN-COBRO-AUTOMATICO.md).
   * Lo edita SOLO el superadmin (/api/superadmin/tenants/[id]/billing).
   */
  billing?: {
    /** Día del mes en que se cobra el plan (1–28, hora de Argentina). null = sin día fijado. */
    chargeDay: number | null
    /** Monto mensual que se cobra. null = sin monto cargado. @storedAs cents */
    monthlyAmountCents: number | null
    /** Cobro automático de la suscripción encendido (avisos 24 h, cobro y pausa por falta de pago). */
    autoCharge: boolean
    /**
     * Compensación: descontar deudas con TakeasyGO (comisiones de transferencia
     * y plan impago) de las ventas con Mercado Pago del comercio. Apagada por defecto.
     */
    compensation: {
      enabled: boolean
      /** Máximo de cada venta que puede ir a la deuda. Default 20. @storedAs percent */
      maxPercent: number
      enabledAt: Date | null
      enabledBy: string | null
      /** Saldo a favor del comercio (se descontó de más): se usa contra la próxima deuda. @storedAs cents */
      creditCents?: number
    }
    /**
     * Suscripción de Mercado Pago del cobro automático (etapa 2). Distinta de
     * `subscription` (flujo viejo de cambio de plan). external_reference
     * «billing:<tenantId>».
     */
    mpSubscription?: {
      preapprovalId: string | null
      /** pending = creada, falta que el comercio autorice en el link. */
      status: 'pending' | 'authorized' | 'paused' | 'cancelled' | null
      payerEmail: string | null
      /** Día con el que se autorizó. Si el superadmin lo cambia, hay que volver a autorizar. */
      chargeDay: number | null
      /** Monto vigente en Mercado Pago. @storedAs cents */
      amountCents: number | null
      authorizedAt: Date | null
      /** true = el superadmin cambió el día (o se canceló): el comercio tiene que volver a autorizar. */
      needsReauth: boolean
      lastSyncError: string | null
      updatedAt: Date | null
    }
    /**
     * Pausa por falta de pago (etapa 3). DISTINTA de `status: 'paused'` (pausa
     * manual del superadmin): acá el admin SÍ entra (solo a Facturación para
     * pagar), la tienda pública se cierra con un mensaje neutro y el POS se
     * bloquea recién en el próximo cierre de caja, nunca con mesas abiertas.
     */
    hold?: {
      active: boolean
      since: Date | null
      /** BillingCharge impago que la causó. */
      chargeId: string | null
      /** El POS se bloquea cuando no queden cajas abiertas ni mesas abiertas. */
      posBlockPending: boolean
      posBlockedAt: Date | null
      /** Prórroga del superadmin: no se pausa antes de esta fecha. */
      extendedUntil: Date | null
    }
    /** Última validación de TODAS las cuentas de Mercado Pago (etapa 4, lib/billing/accounts). */
    accountsCheck?: {
      checkedAt: Date | null
      /** true = se probó contra Mercado Pago; false = con lo guardado. */
      live: boolean
      status: 'ok' | 'risk' | 'none' | null
      usableCount: number
      total: number
      details: Array<{ accountId: string; label: string; state: string; usable: boolean; note: string | null }>
    }
    updatedAt: Date | null
    updatedBy: string | null
  }
  // ── Transferencia bancaria ──────────────────────────────────────
  transfer: ITransferConfig
  /** Multi-account transfer — one active at a time */
  transferAccounts: ITransferAccount[]
  // ── Recargos por método de pago ────────────────────────────────
  paymentSurcharges: {
    mercadopago: IPaymentSurcharge
    kripton: IPaymentSurcharge
    transfer: IPaymentSurcharge
  }
  // ── Visibilidad de métodos de pago ────────────────────────────
  paymentMethodsVisibility: IPaymentMethodsVisibility
  // ── Pago en efectivo ──────────────────────────────────────────
  cash: {
    enabled: boolean
    discountPercent: number
  }
  branding: {
    primaryColor: string
    secondaryColor: string
    backgroundColor: string
    textColor: string
    logoUrl: string
    fontFamily: string
    borderRadius: 'sharp' | 'rounded' | 'pill'
    menuLayout: 'grid' | 'list'
    menuLayoutApplyTo: 'both' | 'takeaway' | 'dine-in'
    darkMode: boolean
    fonts: {
      heading: { source: string; family: string; weight?: string; files?: { woff2?: string; woff?: string; ttf?: string }; adobeFamily?: string }
      body: { source: string; family: string; weight?: string; files?: { woff2?: string; woff?: string; ttf?: string }; adobeFamily?: string }
      display: { source: string; family: string; weight?: string; files?: { woff2?: string; woff?: string; ttf?: string }; adobeFamily?: string }
      tag: { source: string; family: string; weight?: string; files?: { woff2?: string; woff?: string; ttf?: string }; adobeFamily?: string }
    }
    bestSellers?: {
      showSection?: boolean
      sectionTitle?: string
      sectionSubtitle?: string
      accentColor?: string
      cardBgColor?: string
      badgeBgColor?: string
    }
    combosCarousel?: {
      showSection?: boolean
      sectionTitle?: string
      position?: 'afterBestsellers' | 'afterFeatured' | 'beforeCategories' | 'afterCategories'
      style?: {
        backgroundColor?: string
        textColor?: string
        badgeColor?: string
        accentColor?: string
      }
    }
    /**
     * Carrusel automático «Los que se ganaron un ❤️» (platos con más likes de
     * compradores). Reglas y saneo en lib/menu/liked-items.ts.
     */
    likedCarousel?: {
      showSection?: boolean
      sectionTitle?: string
      sectionSubtitle?: string
      position?: 'afterFeatured' | 'beforeBestsellers' | 'afterBestsellers' | 'beforeCategories' | 'afterCategories'
      /** Likes mínimos para que un plato entre (piso 2, por defecto 3). */
      minLikes?: number
      style?: {
        backgroundColor?: string
        textColor?: string
        accentColor?: string
        cardBgColor?: string
        heartColor?: string
      }
    }
    /** Color de fondo para contenedores de sección (Destacados, Club) - estilo nativo tipo PedidosYa */
    sectionContainerColor?: string
  }
  profile: {
    menuDescription: string
    about: string
    social: {
      instagram: string
      facebook: string
      twitter: string
    }
    branding: {
      behance: string
    }
  }
  features: {
    reservations: boolean
    crm: { enabled: boolean }
    tgoGrowthPushEnabled: boolean
    cashPaymentEnabledBySuperadmin: boolean
    /**
     * Gate E opt-in (por tenant): si es true, los pedidos online se rechazan
     * (409 NO_POS_ACTIVE) cuando ninguna caja POS de la sede reportó heartbeat
     * en los últimos 120s. Off/undefined = comportamiento actual (sin gate).
     */
    posLocationGate: boolean
    /** POS bundle activo: cuando es true, los pedidos se envían al Sync Layer para el POS */
    posEnabled: boolean
    /** Fase 6: comercio que opera solo con el POS (panel web reducido a oficina). */
    posOnly?: boolean
    /** WhatsApp en el seguimiento: pagos por transferencia (lo habilita el superadmin). Sin dato = habilitado. */
    whatsappOrderTransfer?: boolean
    /** WhatsApp en el seguimiento: pagos por Mercado Pago (lo habilita el superadmin). Sin dato = habilitado. */
    whatsappOrderMercadoPago?: boolean
    /** Aviso por WhatsApp a la sede cuando un cliente llega a retirar un canje (lo activa el superadmin; apagado por defecto). */
    whatsappRedemptionNotify?: boolean
  }
  /**
   * Feature flags por tenant (clave plana con namespace, ej:
   * 'multisede.strictLocationId'). Resolución: env de emergencia > flags > default.
   * Ver apps/saas/lib/feature-flags.ts.
   */
  flags?: Record<string, boolean | string | number | null | undefined>
  business: {
    enabled: boolean
    activatedAt: Date | null
    activatedBy: Types.ObjectId | null
  }
  loyalty: {
    enabled:        boolean
    clubName:       string   // nombre del club (por defecto 'Club [nombre restaurante]')
    welcomeMessage: string   // mensaje de bienvenida editable
    /** Per-location club: cuando es true, cada sede tiene su propio club, puntos y config independiente */
    perLocation:    boolean
    createdAt:      Date | null
    /** Límite SOS configurable por el admin (perilla deslizadora). 0 = desactivado */
    sosLimit:       number
    /** Límite máximo SOS fijado por el superadmin por-tenant. El admin no puede superarlo. */
    sosMaxLimit:    number
  }
  /** Configuración de Wallet Digital (Google & Apple) */
  wallet: {
    enabled: boolean
    /** Colores de la tarjeta digital */
    cardColor: string       // Color de fondo de la tarjeta (hex)
    labelColor: string      // Color de texto/labels (hex)
    logoUrl: string         // Logo del restaurante en la tarjeta
    heroImageUrl: string    // Imagen hero de la tarjeta
    /** Configuración Apple Wallet (opcional, para tenants premium) */
    applePassTypeIdentifier?: string  // pass.com.tenantname.loyalty
    appleTeamIdentifier?: string      // Team ID de Apple Developer
    /** Configuración Google Wallet */
    googleIssuerId?: string             // Issuer ID de Google Cloud
    /** Geofencing */
    geofenceRadius?: number     // Radio en metros para notificaciones de proximidad
    geofenceMessage?: string    // Mensaje personalizado de proximidad
  }
  mercadopago: {
    accessToken: string | null
    publicKey: string | null
    webhookSecret: string | null
    isConfigured: boolean
    /** user_id de MP al que pertenece el accessToken (resuelto vía /users/me) */
    mpUserId?: number | null
  }
  /** OAuth credentials for Marketplace Split Payments (marketplace_fee) */
  mpOAuth: {
    accessToken: string | null     // OAuth access_token (encrypted AES-256-GCM)
    refreshToken: string | null    // OAuth refresh_token (encrypted)
    expiresAt: Date | null         // When the access token expires
    authorizedAt: Date | null      // When the tenant authorized
    isConnected: boolean
    /** Per-tenant commission override (null = use global platformFeePercent) */
    commissionPercent?: number | null
    /** user_id de MP al que pertenece el token OAuth */
    mpUserId?: number | null
    /** Última renovación automática exitosa vía refresh_token */
    lastRefreshedAt?: Date | null
    /** MercadoPago respondió que el permiso fue quitado (lib/mp-split-guard). */
    revokedAt?: Date | null
  }
  /**
   * Candado del split de MercadoPago (lib/mp-split-guard). Con el candado,
   * la conexión la administra TakeasyGO: el admin no puede reemplazarla ni
   * borrar la cuenta conectada, y MercadoPago SOLO cobra con split (si se
   * cae, se pausa en vez de cobrar sin comisión).
   * locked null = se deduce (bloqueado si alguna vez se conectó el split).
   */
  mpSplitGuard?: {
    locked: boolean | null
    lockedAt: Date | null
    lockedBy: string | null
    unlockedAt: Date | null
    unlockedBy: string | null
  }
  /** Multi-account MercadoPago — one active at a time */
  mpAccounts: {
    _id?: Types.ObjectId
    label: string
    accessToken: string     // encrypted AES-256-GCM
    publicKey: string       // encrypted
    webhookSecret: string   // encrypted
    isActive: boolean
    // OAuth (per-account)
    oauthAccessToken?: string | null
    oauthRefreshToken?: string | null
    oauthExpiresAt?: Date | null
    oauthIsConnected?: boolean
    oauthAuthorizedAt?: Date | null
    /** Última renovación automática exitosa vía refresh_token */
    oauthLastRefreshedAt?: Date | null
    createdAt: Date
    /** user_id de MP al que pertenece el accessToken manual */
    mpUserId?: number | null
    /** user_id de MP al que pertenece el oauthAccessToken */
    oauthMpUserId?: number | null
    /** MercadoPago respondió que el permiso fue quitado (lib/mp-split-guard). */
    oauthRevokedAt?: Date | null
  }[]
  /** Modo de cuentas MP:
   *  - 'shared' (default): todas las sedes usan la cuenta activa del tenant.
   *  - 'perLocation': cada sede usa Location.settings.mpAccountId (con
   *    fallback a la cuenta activa si la sede no tiene override).
   *  Solo tiene efecto cuando el flag mp.perLocation está ON. */
  mpMode?: 'shared' | 'perLocation'
  /** Timezone por defecto del tenant (capa intermedia en config.layers).
   *  null/ausente = hereda del sistema (America/Argentina/Buenos_Aires).
   *  Las sedes pueden overridear con Location.timezone. */
  timezone?: string | null
  // ── Google Contacts Sync ───────────────────────────────────────────────
  googleContacts: {
    accessToken: string | null     // OAuth access_token (encrypted AES-256-GCM)
    refreshToken: string | null    // OAuth refresh_token (encrypted)
    expiresAt: Date | null         // When the access token expires
    authorizedAt: Date | null      // When the tenant authorized
    connectedEmail: string | null  // Email of the connected Google account
    isConnected: boolean
    lastSyncAt: Date | null        // Last successful sync timestamp
    lastSyncCursor: string | null  // Cursor for incremental sync (lastSyncId)
    lastDisconnectedAt: Date | null // When the sync was disconnected
  }
  // ── Integración Kripton ─────────────────────────────────────────────────
  kripton: {
    apiKey: string | null          // Token de API (cifrado AES-256-GCM)
    isConfigured: boolean          // Si el tenant configuró Kripton
    cryptoNetworkId: number | null // Red crypto por defecto (para Payments, no Payment Links)
    usePaymentLinks: boolean       // true = Payment Links (default)
  }
  // ── Integración POS (FUDO / BISTROSOFT / etc.) ─────────────────────────────
  posIntegration: {
    provider: 'fudo' | 'bistrosoft' | 'none'
    enabled: boolean
    credentials: {
      clientId: string | null      // Cifrado AES-256-GCM
      clientSecret: string | null  // Cifrado AES-256-GCM
      apiEndpoint: string | null   // URL base override (opcional)
    }
    productMapping: {
      takeasyGoItemId: string       // ObjectId del item en TakeasyGO (opcional si es promoción)
      promotionId: string           // ObjectId de la promoción (alternativa a takeasyGoItemId)
      posItemId: string             // ID del item en el POS
      posItemName: string           // Nombre legible del item en el POS
    }[]
    lastSyncAt: Date | null         // Última vez que se sincronizó el catálogo del POS
    webhookSecret: string | null    // Para verificar firma de webhooks entrantes del POS. Cifrado.
  }
  // ── API Keys externas (estilo Stripe) ──────────────────────────────────────
  // Permite que un POS, PWA o sistema externo se autentique sin cookies
  externalApiKeys: {
    keyHash: string       // SHA-256 del key real — nunca guardamos el key en claro
    label: string         // "POS App", "PWA Cocina", etc.
    createdAt: Date
    lastUsedAt: Date | null
    isActive: boolean
  }[]
  cachedScores: {
    icoScore: number | null
    capacityScore: number | null
    updatedAt: Date | null
  }
    /** Promoción de takeaway para primer scan QR */
    qrPromo: {
      isEnabled: boolean
      type: 'discount' | 'info' | 'loyalty'
      discountPercentage: number // 0-100
      frequency: 'once' | 'every_visit' | 'daily'
      title: string
      subtitle: string
      buttonText: string
      termsText: string
      imageUrl?: string
      /** Textos personalizables del banner (editables solo por superadmin) */
      badgeLabel: string       // "SOLO POR HOY"
      offLabel: string         // "OFF"
      takeawayWarningTitle: string  // "DESCUENTO EXCLUSIVO PARA TAKEAWAY"
      takeawayWarningText: string   // "No aplicable para consumir en el local"
      loadingText: string      // "Procesando..."
      checkoutDiscountLabel: string // "Descuento QR"
    }
  /** Configuración de sistema de puntos para club de fidelización */
  pointsConfig: {
    enabled: boolean
    mode: 'fixed_per_currency' | 'percentage' | 'hybrid' // fijo por moneda, % del monto, o ambos
    pointsPerCurrency: number // puntos por cada $1 gastado (ej: 0.1 = 1 punto cada $10)
    pointsPercentage: number // % del monto que se convierte en puntos (ej: 10 = 10%)
    pointsPerOrder: number // puntos fijos por pedido (opcional)
    /** Monto mínimo para acumular puntos en centavos. @storedAs cents */
    minOrderForPoints: number // monto mínimo para acumular puntos
    /** Valor en centavos de cada 1 punto al canjear. @storedAs cents */
    pointsRedemptionValue: number // valor en pesos de cada 1 punto
    redemptionEnabled: boolean
    /** Puntos de bienvenida al registrarse en el club (standalone) */
    welcomePoints: number
  }
  /** Configuración de Store (tienda de canje de puntos) */
  store: {
    enabled: boolean
    title: string  // "Tienda de Recompensas"
    description: string
    heroImageUrl?: string
    allowOnlineRedemption: boolean  // Si requiere presencial o puede ser online
    redemptionExpiryHours?: number  // Horas para expirar código de canje
    /** Permitir canje de ítems de la tienda durante el checkout */
    enableCheckoutRedemption: boolean
    /** Cantidad maxima de premios canjeables por pedido en checkout (default 1, tope tecnico 5) */
    maxRewardsPerOrder?: number
    /** Ubicación asociada a la config de store (null = todas) */
    locationId?: string | null
    /**
     * Canje sin compra (10/12/2026): cuándo sale la comanda de cocina.
     * 'on_accept' = cuando el cajero valida el QR (por defecto);
     * 'on_arrival' = sola, apenas el cliente marca «Ya estoy en el local».
     */
    redemptionKitchenMode?: 'on_accept' | 'on_arrival'
  }
  notifications: {
    whatsappPhone: string | null
    notifyOnOrder: boolean
    notifyOnReservation: boolean
    cis?: {
      notifyAtRisk: boolean
      notifyDormant: boolean
      notifyNewVip: boolean
      notifyFrequencyDrop: boolean
      notifyRecovered: boolean
      emailEnabled: boolean
      pushEnabled: boolean
    }
  }
  /** Labels personalizables por tenant para los badges de tipo de promoción (solo superadmin) */
  promotionLabels: {
    sale: string
    info: string
    announcement: string
    loyalty: string
  }
  /** Mensajes personalizables del modal de registro al Club (solo superadmin) */
  loyaltyMessaging: {
    modalSubtitle: string
    successTitle: string
    successMessage: string
    welcomePointsMsg: string
  }
  createdAt: Date
  updatedAt: Date
  specialDates: {
    id: string
    name: string
    date: { month: number; day: number }
    triggerItems: string[]
    suggestedItems: string[]
  }[]
  /**
   * Balance acumulado de comisiones MANUALES pendientes de cobro (centavos).
   * El campo se llama `transfer` por historia: desde 2026-10-25 suma también
   * las de efectivo (lib/commission-rules). Lo descuentan los mismos flujos
   * de pago de comisiones.
   */
  commissionBalance: {
    transfer: number
  }
  /**
   * Matriz de comisiones manuales (SUPERADMIN, 2026-10-25): qué combinaciones
   * medio × modo pagan comisión. enabled !== true ⇒ regla histórica
   * (transferencia + delivery). Ver lib/commission-rules.
   */
  commissionRules?: {
    enabled: boolean
    cash: { modes: string[]; percent: number | null }
    transfer: { modes: string[] }
  }
  /** Quién paga la comisión manual, por medio (ADMIN): cliente (recargo) o comercio (absorbe). */
  commissionPayer?: {
    cash: 'customer' | 'merchant'
    transfer: 'customer' | 'merchant'
  }
  /** Umbral de notificación de comisiones (en pesos). null = usar global */
  commissionThreshold?: number | null
}

const TenantSchema = new Schema<ITenant>(
  {
    // Multi-marca PR 7: 0 o 1 organización (campo escalar). Ausente = independiente.
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: undefined },
    provisioning: {
      type: {
        idempotencyKey: { type: String },
        by: { type: String },
        at: { type: Date },
        rubro: { type: String },
        menuSource: { type: String },
        clonedFromTenantId: { type: Schema.Types.ObjectId, default: null },
      },
      default: undefined,
    },
    // Multi-rubro (lib/verticals.ts). Sin default: un comercio existente queda
    // sin rubro y se resuelve como Gastronomía.
    vertical: { type: String, default: undefined },
    storefrontTemplate: { type: String, default: undefined },
    moduleOverrides: {
      type: {
        _id: false,
        enabled: { type: [String], default: [] },
        disabled: { type: [String], default: [] },
      },
      default: undefined,
    },
    // Mitad y mitad: regla de cobro (sin dato = 'max', lo de siempre).
    halfAndHalf: {
      type: {
        _id: false,
        pricing: { type: String, enum: ['max', 'average', 'half_sum'], default: 'max' },
      },
      default: undefined,
    },
    name: {
      type: String,
      required: [true, 'El nombre es obligatorio'],
      trim: true,
    },
    slug: {
      type: String,
      required: [true, 'El slug es obligatorio'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[a-z0-9-]+$/, 'El slug solo puede contener letras minúsculas, números y guiones'],
    },
    plan: {
      type: String,
      enum: ['trial', 'try', 'buy', 'full', 'anfitrion', 'high'],
      default: 'trial',
    },
    status: {
      type: String,
      enum: ['active', 'paused', 'deleted'],
      default: 'active',
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    isOperational: {
      type: Boolean,
      default: true,
    },
    alwaysVisible: {
      type: Boolean,
      default: false,
    },
    pausedAt: {
      type: Date,
      default: null,
    },
    pausedReason: {
      type: String,
      default: '',
    },
    cuisineTypes: {
      type: [String],
      default: [],
    },
    onboarding: {
      status: {
        type: String,
        enum: ['none', 'draft', 'pending_review', 'approved', 'rejected'],
        default: 'none',
      },
      step: { type: Number, default: 1 },
      ticketHash: { type: String, default: null },
      ticketExpiry: { type: Date, default: null },
      submittedAt: { type: Date, default: null },
      reviewedAt: { type: Date, default: null },
      reviewedBy: { type: String, default: null },
      rejectionReason: { type: String, default: null },
      menuPhotos: {
        type: [String],
        default: [],
        validate: {
          validator: (v: string[]) => v.length <= 6,
          message: 'Menu photos max 6 images',
        },
      },
      selectedPlan: {
        type: String,
        enum: ['trial', 'try', 'buy', 'full'],
        default: 'trial',
      },
      origen: { type: String, default: null },
    },
    subscription: {
      preapprovalId: { type: String, default: null },
      status: {
        type: String,
        enum: ['authorized', 'pending', 'cancelled', 'paused', null],
        default: null,
      },
      plan: {
        type: String,
        enum: ['try', 'buy', 'full', null],
        default: null,
      },
      nextBillingDate: { type: Date, default: null },
      lastUpdated: { type: Date, default: null },
    },
    // Cobro automático (03/12/2026): lo edita solo el superadmin.
    billing: {
      chargeDay: { type: Number, default: null, min: 1, max: 28 },
      monthlyAmountCents: { type: Number, default: null, min: 0 },
      autoCharge: { type: Boolean, default: false },
      compensation: {
        enabled: { type: Boolean, default: false },
        maxPercent: { type: Number, default: 20, min: 1, max: 100 },
        enabledAt: { type: Date, default: null },
        enabledBy: { type: String, default: null },
        creditCents: { type: Number, default: 0, min: 0 },
      },
      mpSubscription: {
        preapprovalId: { type: String, default: null },
        status: { type: String, enum: ['pending', 'authorized', 'paused', 'cancelled', null], default: null },
        payerEmail: { type: String, default: null },
        chargeDay: { type: Number, default: null },
        amountCents: { type: Number, default: null },
        authorizedAt: { type: Date, default: null },
        needsReauth: { type: Boolean, default: false },
        lastSyncError: { type: String, default: null },
        updatedAt: { type: Date, default: null },
      },
      hold: {
        active: { type: Boolean, default: false },
        since: { type: Date, default: null },
        chargeId: { type: String, default: null },
        posBlockPending: { type: Boolean, default: false },
        posBlockedAt: { type: Date, default: null },
        extendedUntil: { type: Date, default: null },
      },
      accountsCheck: {
        checkedAt: { type: Date, default: null },
        live: { type: Boolean, default: false },
        status: { type: String, enum: ['ok', 'risk', 'none', null], default: null },
        usableCount: { type: Number, default: 0 },
        total: { type: Number, default: 0 },
        details: {
          type: [{ _id: false, accountId: String, label: String, state: String, usable: Boolean, note: { type: String, default: null } }],
          default: [],
        },
      },
      updatedAt: { type: Date, default: null },
      updatedBy: { type: String, default: null },
    },
    branding: {
      primaryColor: { type: String, default: '' },
      secondaryColor: { type: String, default: '' },
      backgroundColor: { type: String, default: '' },
      textColor: { type: String, default: '' },
      logoUrl: { type: String, default: '' },
      fontFamily: { type: String, default: 'Inter' },
      borderRadius: {
        type: String,
        enum: ['sharp', 'rounded', 'pill'],
        default: 'rounded',
      },
      menuLayout: {
        type: String,
        enum: ['grid', 'list'],
        default: 'grid',
      },
      menuLayoutApplyTo: {
        type: String,
        enum: ['both', 'takeaway', 'dine-in'],
        default: 'takeaway',
      },
      darkMode: { type: Boolean, default: false },
      fonts: {
        type: {
          heading: {
            source: { type: String, enum: ['google', 'adobe', 'custom'], default: 'google' },
            family: { type: String, default: 'Inter' },
            weight: { type: String, default: '' },
            files: {
              woff2: { type: String, default: '' },
              woff: { type: String, default: '' },
              ttf: { type: String, default: '' },
            },
            adobeFamily: { type: String, default: '' },
          },
          body: {
            source: { type: String, enum: ['google', 'adobe', 'custom'], default: 'google' },
            family: { type: String, default: 'Inter' },
            weight: { type: String, default: '' },
            files: {
              woff2: { type: String, default: '' },
              woff: { type: String, default: '' },
              ttf: { type: String, default: '' },
            },
            adobeFamily: { type: String, default: '' },
          },
          display: {
            source: { type: String, enum: ['google', 'adobe', 'custom'], default: 'google' },
            family: { type: String, default: 'Playfair Display' },
            weight: { type: String, default: '' },
            files: {
              woff2: { type: String, default: '' },
              woff: { type: String, default: '' },
              ttf: { type: String, default: '' },
            },
            adobeFamily: { type: String, default: '' },
          },
          tag: {
            source: { type: String, enum: ['google', 'adobe', 'custom'], default: 'google' },
            family: { type: String, default: 'Inter' },
            weight: { type: String, default: '' },
            files: {
              woff2: { type: String, default: '' },
              woff: { type: String, default: '' },
              ttf: { type: String, default: '' },
            },
            adobeFamily: { type: String, default: '' },
          },
        },
        default: () => ({
          heading: { source: 'google', family: 'Inter', weight: '' },
          body: { source: 'google', family: 'Inter', weight: '' },
          display: { source: 'google', family: 'Playfair Display', weight: '' },
          tag: { source: 'google', family: 'Inter', weight: '' },
        }),
      },
      bestSellers: {
        type: {
          showSection: { type: Boolean, default: true },
          sectionTitle: { type: String, default: 'Los más vendidos' },
          sectionSubtitle: { type: String, default: '' },
          accentColor: { type: String, default: '' },
          cardBgColor: { type: String, default: '#ffffff' },
          badgeBgColor: { type: String, default: '#ef4444' },
        },
        default: () => ({
          showSection: true,
          sectionTitle: 'Los más vendidos',
          sectionSubtitle: '',
          accentColor: '',
          cardBgColor: '#ffffff',
          badgeBgColor: '#ef4444',
        }),
      },
      combosCarousel: {
        type: {
          showSection: { type: Boolean, default: true },
          sectionTitle: { type: String, default: 'COMBOS' },
          position: {
            type: String,
            enum: ['afterBestsellers', 'afterFeatured', 'beforeCategories', 'afterCategories'],
            default: 'afterBestsellers',
          },
          style: {
            backgroundColor: { type: String, default: '' },
            textColor: { type: String, default: '' },
            badgeColor: { type: String, default: '' },
            accentColor: { type: String, default: '' },
          },
        },
        default: () => ({
          showSection: true,
          sectionTitle: 'COMBOS',
          position: 'afterBestsellers',
          style: {
            backgroundColor: '',
            textColor: '',
            badgeColor: '',
            accentColor: '',
          },
        }),
      },
      likedCarousel: {
        type: {
          showSection: { type: Boolean, default: true },
          sectionTitle: { type: String, default: 'Los que se ganaron un ❤️' },
          sectionSubtitle: { type: String, default: '' },
          position: {
            type: String,
            enum: ['afterFeatured', 'beforeBestsellers', 'afterBestsellers', 'beforeCategories', 'afterCategories'],
            default: 'afterBestsellers',
          },
          minLikes: { type: Number, default: 3, min: 2, max: 50 },
          style: {
            backgroundColor: { type: String, default: '' },
            textColor: { type: String, default: '' },
            accentColor: { type: String, default: '' },
            cardBgColor: { type: String, default: '' },
            heartColor: { type: String, default: '' },
          },
        },
        default: () => ({
          showSection: true,
          sectionTitle: 'Los que se ganaron un ❤️',
          sectionSubtitle: '',
          position: 'afterBestsellers',
          minLikes: 3,
          style: { backgroundColor: '', textColor: '', accentColor: '', cardBgColor: '', heartColor: '' },
        }),
      },
      sectionContainerColor: { type: String, default: '' },
    },
    profile: {
      menuDescription: { type: String, default: '' },
      about: { type: String, default: '' },
      social: {
        instagram: { type: String, default: '' },
        facebook: { type: String, default: '' },
        twitter: { type: String, default: '' },
      },
      branding: {
        behance: { type: String, default: '' },
      },
    },
    features: {
      reservations: { type: Boolean, default: false },
      crm: { enabled: { type: Boolean, default: false } },
      tgoGrowthPushEnabled: { type: Boolean, default: false },
      cashPaymentEnabledBySuperadmin: { type: Boolean, default: false },
      posLocationGate: { type: Boolean, default: false },
      posEnabled: { type: Boolean, default: false },
      posOnly: { type: Boolean, default: false },
      // Sin default a propósito: «sin dato» = comportamiento anterior
      // (habilitado). Ver lib/whatsapp-order-link.ts.
      whatsappOrderTransfer: { type: Boolean, default: undefined },
      whatsappOrderMercadoPago: { type: Boolean, default: undefined },
      whatsappRedemptionNotify: { type: Boolean, default: false },
    },
    // Feature flags por tenant (ver lib/feature-flags.ts). Mixed para permitir
    // claves planas con namespace (ej: 'multisede.strictLocationId') sin nesting.
    flags: { type: Schema.Types.Mixed, default: {} },
    business: {
      enabled: { type: Boolean, default: false },
      activatedAt: { type: Date, default: null },
      activatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    },
    loyalty: {
      enabled:        { type: Boolean, default: false },
      clubName:       { type: String,  default: '' },
      welcomeMessage: { type: String,  default: '' },
      perLocation:    { type: Boolean, default: false },
      createdAt:      { type: Date,    default: null },
      sosLimit:       { type: Number,  default: 0, min: 0 },
      sosMaxLimit:    { type: Number,  default: 0, min: 0 },
    },
    // Configuración de Wallet Digital
    wallet: {
      enabled:        { type: Boolean, default: false },
      cardColor:      { type: String,  default: '' },
      labelColor:     { type: String,  default: '#FFFFFF' },
      logoUrl:        { type: String,  default: '' },
      heroImageUrl:   { type: String,  default: '' },
      applePassTypeIdentifier: { type: String, default: null },
      appleTeamIdentifier:     { type: String, default: null },
      googleIssuerId:          { type: String, default: null },
      geofenceRadius:  { type: Number, default: 500 },
      geofenceMessage: { type: String, default: '¡Estás cerca! Pasate a visitarnos.' },
    },
    mercadopago: {
      accessToken: { type: String, default: null },
      publicKey: { type: String, default: null },
      webhookSecret: { type: String, default: null },
      isConfigured: { type: Boolean, default: false },
      /** user_id de MP al que pertenece el accessToken (resuelto vía /users/me) */
      mpUserId: { type: Number, default: null },
    },
    /** OAuth para Split de Pagos (marketplace_fee) */
    mpOAuth: {
      accessToken:  { type: String, default: null },
      refreshToken: { type: String, default: null },
      expiresAt:    { type: Date, default: null },
      authorizedAt: { type: Date, default: null },
      isConnected:  { type: Boolean, default: false },
      /** Per-tenant commission override (null = usar global platformFeePercent) */
      commissionPercent: { type: Number, default: null, min: 0, max: 100 },
      /** user_id de MP al que pertenece el token OAuth */
      mpUserId: { type: Number, default: null },
      /** Última renovación automática exitosa vía refresh_token */
      lastRefreshedAt: { type: Date, default: null },
      /** MercadoPago respondió que el permiso fue quitado */
      revokedAt: { type: Date, default: null },
    },
    /** Candado del split de MercadoPago (lib/mp-split-guard). */
    mpSplitGuard: {
      locked:     { type: Boolean, default: null },
      lockedAt:   { type: Date, default: null },
      lockedBy:   { type: String, default: null },
      unlockedAt: { type: Date, default: null },
      unlockedBy: { type: String, default: null },
    },
    // ── Multi-account MercadoPago ──────────────────────────────────────────
    mpAccounts: {
      type: [{
        label:             { type: String, required: true },
        accessToken:       { type: String, required: true },
        publicKey:         { type: String, required: true },
        webhookSecret:     { type: String, required: true },
        isActive:          { type: Boolean, default: false },
        oauthAccessToken:  { type: String, default: null },
        oauthRefreshToken: { type: String, default: null },
        oauthExpiresAt:    { type: Date, default: null },
        oauthIsConnected:  { type: Boolean, default: false },
        oauthAuthorizedAt: { type: Date, default: null },
        /** Última renovación automática exitosa vía refresh_token */
        oauthLastRefreshedAt: { type: Date, default: null },
        createdAt:         { type: Date, default: Date.now },
        /** user_id de MP al que pertenece el accessToken manual */
        mpUserId:          { type: Number, default: null },
        /** user_id de MP al que pertenece el oauthAccessToken */
        oauthMpUserId:     { type: Number, default: null },
        /** MercadoPago respondió que el permiso fue quitado */
        oauthRevokedAt:    { type: Date, default: null },
      }],
      default: [],
    },
    /** Modo de cuentas MP: 'shared' (default) o 'perLocation'.
     *  Solo tiene efecto con el flag mp.perLocation ON. */
    mpMode: {
      type: String,
      enum: ['shared', 'perLocation'],
      default: 'shared',
    },
    /** Timezone por defecto del tenant (capa intermedia en config.layers).
     *  null = hereda del sistema. Las sedes pueden overridear. */
    timezone: {
      type: String,
      default: null,
    },
    // ── Google Contacts Sync ───────────────────────────────────────────────
    googleContacts: {
      accessToken:          { type: String, default: null },
      refreshToken:         { type: String, default: null },
      expiresAt:            { type: Date, default: null },
      authorizedAt:         { type: Date, default: null },
      connectedEmail:       { type: String, default: null },
      isConnected:          { type: Boolean, default: false },
      lastSyncAt:           { type: Date, default: null },
      lastSyncCursor:       { type: String, default: null },
      lastDisconnectedAt:   { type: Date, default: null },
    },
    // ── Integración Kripton ─────────────────────────────────────────────────
    kripton: {
      apiKey:           { type: String, default: null },
      isConfigured:     { type: Boolean, default: false },
      cryptoNetworkId:  { type: Number, default: null },
      usePaymentLinks:  { type: Boolean, default: true },
    },
    // ── Integración POS ──────────────────────────────────────────────────────
    posIntegration: {
      provider: {
        type: String,
        enum: ['fudo', 'bistrosoft', 'none'],
        default: 'none',
      },
      enabled: { type: Boolean, default: false },
      credentials: {
        clientId:    { type: String, default: null },
        clientSecret: { type: String, default: null },
        apiEndpoint: { type: String, default: null },
      },
      productMapping: {
        type: [{
          takeasyGoItemId: { type: String, default: null },
          promotionId:     { type: String, default: null },
          posItemId:       { type: String, required: true },
          posItemName:     { type: String, default: '' },
        }],
        default: [],
      },
      lastSyncAt:    { type: Date, default: null },
      webhookSecret: { type: String, default: null },
    },
    // ── API Keys externas (estilo Stripe) ─────────────────────────────────────
    externalApiKeys: {
      type: [{
        keyHash:    { type: String, required: true },
        label:      { type: String, default: 'API Key' },
        createdAt:  { type: Date, default: Date.now },
        lastUsedAt: { type: Date, default: null },
        isActive:   { type: Boolean, default: true },
      }],
      default: [],
    },
    cachedScores: {
      icoScore: { type: Number, default: null },
      capacityScore: { type: Number, default: null },
      updatedAt: { type: Date, default: null },
    },
    /** Promoción de takeaway para primer scan QR */
    qrPromo: {
      isEnabled: { type: Boolean, default: false },
      type: { type: String, enum: ['discount', 'info', 'loyalty'], default: 'discount' },
      discountPercentage: { type: Number, default: 15, min: 0, max: 100 },
      frequency: { type: String, enum: ['once', 'every_visit', 'daily'], default: 'once' },
      title: { type: String, default: '¡Primera vez por QR!' },
      subtitle: { type: String, default: 'Obtené {discount}% OFF en tu primer pedido takeaway' },
      buttonText: { type: String, default: 'Ver menú' },
      termsText: { type: String, default: 'Válido solo para pedidos takeaway. No acumulable con otras promociones.' },
      imageUrl: { type: String, default: '' },
      badgeLabel: { type: String, default: 'SOLO POR HOY' },
      offLabel: { type: String, default: 'OFF' },
      takeawayWarningTitle: { type: String, default: 'DESCUENTO EXCLUSIVO PARA TAKEAWAY' },
      takeawayWarningText: { type: String, default: 'No aplicable para consumir en el local' },
      loadingText: { type: String, default: 'Procesando...' },
      checkoutDiscountLabel: { type: String, default: 'Descuento QR' },
    },
    /** Configuración de sistema de puntos para club de fidelización */
    pointsConfig: {
      enabled: { type: Boolean, default: false },
      mode: { type: String, enum: ['fixed_per_currency', 'percentage', 'hybrid'], default: 'fixed_per_currency' },
      pointsPerCurrency: { type: Number, default: 0.1, min: 0 }, // 0.1 = 1 punto cada $10
      pointsPercentage: { type: Number, default: 10, min: 0, max: 100 }, // 10% del monto
      pointsPerOrder: { type: Number, default: 0, min: 0 }, // puntos fijos por pedido
      minOrderForPoints: { type: Number, default: 0, min: 0 }, // monto mínimo
      pointsRedemptionValue: { type: Number, default: 10, min: 0 }, // valor en pesos de cada 1 punto (ej: 10 = $10)
      redemptionEnabled: { type: Boolean, default: true },
      welcomePoints: { type: Number, default: 0, min: 0 },
    },
    /** Configuración de Store (tienda de canje de puntos) */
    store: {
      enabled: { type: Boolean, default: false },
      title: { type: String, default: 'Tienda de Recompensas' },
      description: { type: String, default: 'Canjea tus puntos por recompensas exclusivas' },
      heroImageUrl: { type: String, default: '' },
      allowOnlineRedemption: { type: Boolean, default: false },
      redemptionExpiryHours: { type: Number, default: 24, min: 1, max: 168 }, // 1 hora a 7 días
      enableCheckoutRedemption: { type: Boolean, default: false },
      maxRewardsPerOrder: { type: Number, default: 1, min: 1, max: 5 },
      locationId: { type: String, default: null },
      redemptionKitchenMode: { type: String, enum: ['on_accept', 'on_arrival'], default: 'on_accept' },
    },
    // ── Transferencia bancaria ─────────────────────────────────────────────
    transfer: {
      enabled:         { type: Boolean, default: false },
      alias:           { type: String, default: null },
      cbu:             { type: String, default: null },
      cvu:             { type: String, default: null },
      bankName:        { type: String, default: null },
      holderName:      { type: String, default: null },
      commissionPercent: { type: Number, default: null, min: 0, max: 100 },
    },
    // ── Multi-account transfer ────────────────────────────────────────────
    transferAccounts: {
      type: [{
        label:      { type: String, required: true },
        alias:      { type: String, required: true },
        cbu:        { type: String, default: null },
        cvu:        { type: String, default: null },
        bankName:   { type: String, default: null },
        holderName: { type: String, default: null },
        isActive:   { type: Boolean, default: false },
        createdAt:  { type: Date, default: Date.now },
      }],
      default: [],
    },
    // ── Recargos por método de pago ──────────────────────────────────────
    paymentSurcharges: {
      mercadopago: { feePercent: { type: Number, default: 0, min: 0, max: 100 } },
      kripton: { feePercent: { type: Number, default: 0, min: 0, max: 100 } },
      transfer: { feePercent: { type: Number, default: 0, min: 0, max: 100 } },
    },
    // ── Visibilidad de métodos de pago (por location/sede) ──────────────
    paymentMethodsVisibility: {
      mercadopago: { type: Boolean, default: true },
      kripton: { type: Boolean, default: false },
      transfer: { type: Boolean, default: true },
    },
    // ── Pago en efectivo ──────────────────────────────────────────────
    cash: {
      enabled: { type: Boolean, default: false },
      discountPercent: { type: Number, default: 0, min: 0, max: 100 },
    },
    /** Configuración de notificaciones WhatsApp para admins */
    notifications: {
      whatsappPhone: { type: String, default: null },
      notifyOnOrder: { type: Boolean, default: true },
      notifyOnReservation: { type: Boolean, default: true },
      cis: {
        notifyAtRisk: { type: Boolean, default: true },
        notifyDormant: { type: Boolean, default: true },
        notifyNewVip: { type: Boolean, default: true },
        notifyFrequencyDrop: { type: Boolean, default: true },
        notifyRecovered: { type: Boolean, default: true },
        emailEnabled: { type: Boolean, default: true },
        pushEnabled: { type: Boolean, default: true },
      },
    },
    /** Labels de tipo de promoción — configurables solo por superadmin */
    promotionLabels: {
      sale:         { type: String, default: 'PROMO' },
      info:         { type: String, default: 'INFO' },
      announcement: { type: String, default: 'AVISO' },
      loyalty:      { type: String, default: 'CLUB' },
    },
    /** Mensajes del modal de Club — configurables solo por superadmin */
    loyaltyMessaging: {
      modalSubtitle:    { type: String, default: 'Completá tus datos para unirte al club y comenzar a sumar puntos' },
      successTitle:     { type: String, default: '¡Registro exitoso!' },
      successMessage:   { type: String, default: 'Bienvenido al club de fidelización' },
      welcomePointsMsg: { type: String, default: '{points} puntos de bienvenida' },
    },
    /** Fechas especiales de upselling */
    specialDates: {
      type: [{
        id: { type: String, required: true },
        name: { type: String, required: true },
        date: {
          month: { type: Number, required: true, min: 1, max: 12 },
          day: { type: Number, required: true, min: 1, max: 31 },
        },
        triggerItems: { type: [String], default: [] },
        suggestedItems: { type: [String], default: [] },
      }],
      default: [],
    },
    // ── Balance de comisiones pendientes ──────────────────────────────────
    commissionBalance: {
      transfer: { type: Number, default: 0 },
    },
    // ── Comisiones manuales: matriz (superadmin) + quién paga (admin) ──────
    commissionRules: {
      enabled: { type: Boolean, default: false },
      cash: {
        modes: { type: [{ type: String, enum: ['delivery', 'takeaway', 'dine-in', 'business'] }], default: [] },
        percent: { type: Number, default: null, min: 0, max: 100 },
      },
      transfer: {
        modes: { type: [{ type: String, enum: ['delivery', 'takeaway', 'dine-in', 'business'] }], default: [] },
      },
    },
    commissionPayer: {
      cash: { type: String, enum: ['customer', 'merchant'], default: 'customer' },
      transfer: { type: String, enum: ['customer', 'merchant'], default: 'customer' },
    },
    commissionThreshold: { type: Number, default: null, min: 0 },
  },
  {
    timestamps: true,
  }
)

// Multi-marca PR 7: solo indexa los comercios que pertenecen a una organización.
TenantSchema.index(
  { organizationId: 1 },
  { partialFilterExpression: { organizationId: { $type: 'objectId' } } }
)
// Alta rápida: una misma clave (doble toque, reintento con mala señal) no crea dos comercios.
TenantSchema.index(
  { 'provisioning.idempotencyKey': 1 },
  { unique: true, partialFilterExpression: { 'provisioning.idempotencyKey': { $type: 'string' } } }
)

// Virtual para isActive basado en status (para compatibilidad)
TenantSchema.virtual('computedIsActive').get(function() {
  return this.status === 'active' || this.status === 'paused'
})

if (process.env.NODE_ENV !== 'production') {
  delete (mongoose.models as any).Tenant
}

const Tenant = mongoose.models.Tenant as mongoose.Model<ITenant> || mongoose.model<ITenant>('Tenant', TenantSchema)
export default Tenant
