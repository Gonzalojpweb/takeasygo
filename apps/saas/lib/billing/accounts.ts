// ============================================================================
// Cobro automático — validación de TODAS las cuentas de Mercado Pago (etapa 4)
// ============================================================================
// Rama automatico (PLAN-COBRO-AUTOMATICO.md, decisión 1: cobro en cascada).
// Un comercio puede tener varias cuentas (tenant.mpAccounts). Para descontar
// deudas de sus ventas (etapa 5) — y en el futuro debitar en cascada con
// Wallet Connect — sirve cualquier cuenta que hoy tenga el permiso de
// TakeasyGO vigente. Acá se valida cada una:
//   · permiso conectado, sin revocar, sin vencer (lib/mp-split-guard);
//   · que el permiso sea de la MISMA cuenta que las credenciales cargadas
//     (oauthMpUserId === mpUserId, si las dos están);
//   · si vence en menos de 7 días (aviso, sigue sirviendo).
// Semáforo: ok (todas sirven) · risk (alguna no sirve) · none (ninguna sirve).
// Se reutiliza el control diario del split (checkSplitHealth): lo de acá solo
// suma criterios y deja el resultado guardado para el superadmin.
// ============================================================================

import type { Types } from 'mongoose'
import Tenant from '@/models/Tenant'
import { checkSplitHealth, splitOverview, type SplitAccountState, type TenantMpLike } from '@/lib/mp-split-guard'

const EXPIRING_SOON_MS = 7 * 24 * 60 * 60 * 1000

export type AccountsStatus = 'ok' | 'risk' | 'none'

export interface ValidatedAccount {
  accountId: string
  label: string
  isActive: boolean
  state: SplitAccountState
  /** true = el permiso es de la misma cuenta; false = es de otra; null = no se puede saber. */
  sameUser: boolean | null
  expiresSoon: boolean
  /** Sirve para cobrar/descontar ahora. */
  usable: boolean
  /** Motivo en palabras simples si no sirve (o aviso si vence pronto). */
  note: string | null
}

export interface AccountsValidation {
  status: AccountsStatus
  usableCount: number
  total: number
  accounts: ValidatedAccount[]
}

type TenantForAccounts = TenantMpLike & {
  mercadopago?: { isConfigured?: boolean } | null
  mpAccounts?: Array<NonNullable<TenantMpLike['mpAccounts']>[number] & { mpUserId?: number | null }> | null
}

const STATE_NOTE: Record<SplitAccountState, string | null> = {
  connected: null,
  expired: 'El permiso de TakeasyGO venció: hay que reconectar la cuenta.',
  revoked: 'El dueño quitó el permiso de TakeasyGO desde Mercado Pago: hay que reconectarla.',
  not_connected: 'La cuenta nunca autorizó a TakeasyGO.',
}

/** Valida cada cuenta con lo que hay guardado (sin llamar a Mercado Pago). */
export function validateMpAccounts(tenant: TenantForAccounts, now: Date = new Date()): AccountsValidation {
  const overview = splitOverview(tenant)
  const byId = new Map((tenant.mpAccounts ?? []).map((a) => [String(a._id ?? ''), a]))
  const accounts: ValidatedAccount[] = overview.accounts.map((a) => {
    const raw = byId.get(a.accountId)
    const manualUser = (raw as { mpUserId?: number | null } | undefined)?.mpUserId ?? null
    const oauthUser = a.mpUserId
    const sameUser = manualUser != null && oauthUser != null ? Number(manualUser) === Number(oauthUser) : null
    const expiresSoon = a.state === 'connected' && !!a.expiresAt && new Date(a.expiresAt).getTime() - now.getTime() < EXPIRING_SOON_MS
    const usable = a.state === 'connected' && sameUser !== false
    let note = STATE_NOTE[a.state]
    if (a.state === 'connected' && sameUser === false) note = 'El permiso es de otra cuenta de Mercado Pago distinta a la cargada: hay que reconectar con la cuenta correcta.'
    else if (usable && expiresSoon) note = 'El permiso vence en menos de 7 días (se renueva solo; si falla, hay que reconectar).'
    return { accountId: a.accountId, label: a.label, isActive: a.isActive, state: a.state, sameUser, expiresSoon, usable, note }
  })
  const usableCount = accounts.filter((a) => a.usable).length
  const status: AccountsStatus = usableCount === 0 ? 'none' : usableCount === accounts.length ? 'ok' : 'risk'
  return { status, usableCount, total: accounts.length, accounts }
}

/** Cuentas que hoy sirven para cobrar o descontar (etapa 5), en orden: la activa primero. */
export function usableAccountIds(tenant: TenantForAccounts, now: Date = new Date()): string[] {
  return validateMpAccounts(tenant, now).accounts
    .filter((a) => a.usable)
    .sort((x, y) => Number(y.isActive) - Number(x.isActive))
    .map((a) => a.accountId)
}

const TENANT_FIELDS = '_id slug name mercadopago.isConfigured mpOAuth mpAccounts mpSplitGuard'

/**
 * Valida y guarda el resultado en tenant.billing.accountsCheck. Con `live`,
 * antes prueba cada permiso contra Mercado Pago (marca los revocados y avisa,
 * igual que el control diario).
 */
export async function runAccountsCheck(tenantId: Types.ObjectId | string, opts: { live?: boolean; now?: Date } = {}): Promise<AccountsValidation | null> {
  const now = opts.now ?? new Date()
  let tenant = await Tenant.findById(tenantId).select(TENANT_FIELDS).lean<TenantForAccounts & { _id: Types.ObjectId }>()
  if (!tenant) return null
  if (opts.live) {
    await checkSplitHealth(tenant)
    tenant = await Tenant.findById(tenantId).select(TENANT_FIELDS).lean<TenantForAccounts & { _id: Types.ObjectId }>()
    if (!tenant) return null
  }
  const v = validateMpAccounts(tenant, now)
  await Tenant.updateOne({ _id: tenant._id }, {
    $set: {
      'billing.accountsCheck': {
        checkedAt: now,
        live: !!opts.live,
        status: v.status,
        usableCount: v.usableCount,
        total: v.total,
        details: v.accounts.map((a) => ({ accountId: a.accountId, label: a.label, state: a.state, usable: a.usable, note: a.note })),
      },
    },
  })
  return v
}
