// ============================================================================
// Comercio apto para el navegador (07/12/2026)
// ============================================================================
// La pantalla de Configuración recibía el documento completo del comercio,
// con las credenciales cifradas de MercadoPago, los tokens del split, Google
// Contacts, Kripton y la integración POS. Cifradas o no, nunca salen del
// servidor: acá se reemplazan por banderas («tiene token», «split vigente»).
// ============================================================================

type Doc = Record<string, any>

/** Una cuenta de MercadoPago sin secretos (lo que la pantalla necesita mostrar). */
export function sanitizeMpAccountForClient(acc: Doc) {
  return {
    _id: acc._id != null ? String(acc._id) : '',
    label: acc.label ?? 'Cuenta',
    isActive: !!acc.isActive,
    hasAccessToken: !!acc.accessToken,
    hasPublicKey: !!acc.publicKey,
    hasWebhookSecret: !!acc.webhookSecret,
    oauthIsConnected: !!acc.oauthIsConnected && !!acc.oauthAccessToken,
    oauthHasRefreshToken: !!acc.oauthRefreshToken,
    oauthAuthorizedAt: acc.oauthAuthorizedAt ?? null,
    oauthExpiresAt: acc.oauthExpiresAt ?? null,
    oauthRevokedAt: acc.oauthRevokedAt ?? null,
    createdAt: acc.createdAt ?? null,
    mpUserId: acc.mpUserId ?? null,
    oauthMpUserId: acc.oauthMpUserId ?? null,
  }
}

export type ClientMpAccount = ReturnType<typeof sanitizeMpAccountForClient>

/**
 * Copia del comercio (ya `lean()`) sin ningún secreto. Conserva la forma del
 * documento para que la pantalla siga leyendo los mismos campos.
 */
export function sanitizeTenantForClient<T extends Doc>(tenant: T): T {
  const t: Doc = JSON.parse(JSON.stringify(tenant))

  if (t.mercadopago) {
    t.mercadopago = {
      isConfigured: !!t.mercadopago.isConfigured,
      hasAccessToken: !!t.mercadopago.accessToken,
      hasPublicKey: !!t.mercadopago.publicKey,
      hasWebhookSecret: !!t.mercadopago.webhookSecret,
      mpUserId: t.mercadopago.mpUserId ?? null,
    }
  }
  if (t.mpOAuth) {
    const o = t.mpOAuth
    t.mpOAuth = {
      isConnected: !!o.isConnected && !!o.accessToken,
      authorizedAt: o.authorizedAt ?? null,
      expiresAt: o.expiresAt ?? null,
      revokedAt: o.revokedAt ?? null,
      lastRefreshedAt: o.lastRefreshedAt ?? null,
      commissionPercent: o.commissionPercent ?? null,
      mpUserId: o.mpUserId ?? null,
    }
  }
  if (Array.isArray(t.mpAccounts)) {
    t.mpAccounts = t.mpAccounts.map(sanitizeMpAccountForClient)
  }
  if (t.googleContacts) {
    delete t.googleContacts.accessToken
    delete t.googleContacts.refreshToken
    delete t.googleContacts.lastSyncCursor
  }
  if (t.kripton) {
    t.kripton = { ...t.kripton, apiKey: undefined, hasApiKey: !!t.kripton.apiKey }
    delete t.kripton.apiKey
  }
  if (t.posIntegration) {
    const creds = t.posIntegration.credentials ?? {}
    t.posIntegration = {
      ...t.posIntegration,
      credentials: { clientId: creds.clientId ?? null, apiEndpoint: creds.apiEndpoint ?? null, hasClientSecret: !!creds.clientSecret },
      hasWebhookSecret: !!t.posIntegration.webhookSecret,
    }
    delete t.posIntegration.webhookSecret
  }
  if (Array.isArray(t.externalApiKeys)) {
    t.externalApiKeys = t.externalApiKeys.map((k: Doc) => ({ _id: k._id, label: k.label, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt, isActive: k.isActive }))
  }
  return t as T
}
