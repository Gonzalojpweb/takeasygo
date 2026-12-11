import { posApi } from "./pos-api"

// ============================================================================
// Club en el POS (Fase 4, 29/10/2026): socio por celular y canjes a entregar.
// El código del canje lo trae el cliente; el POS nunca lo recibe.
// ============================================================================

export interface ClubMember {
  id: string
  name: string
  points: number
  tier: string | null
}

/** Línea «CANJE» tal como viaja en la ronda (la arma el server). */
export interface ClubRewardLine {
  name: string
  quantity: number
  productId: string
}

export interface ClubRedemption {
  id: string
  item: string
  pointsUsed: number
  expiresAt: string | null
  createdAt: string
  /** 10/12/2026: línea para cargarlo en la venta; null = premio borrado. */
  line?: ClubRewardLine | null
  /** false = el producto que entrega no está disponible hoy. */
  available?: boolean
}

/** Premio que el socio puede canjear con puntos en esta sede (10/12/2026). */
export interface ClubRewardOption {
  storeItemId: string
  name: string
  pointsCost: number
  imageUrl: string | null
  line: ClubRewardLine
  affordable: boolean
  tierOk: boolean
}

export interface ClubLookup {
  member: ClubMember | null
  redemptions: ClubRedemption[]
  /** Canje en el local habilitado por el comercio (Club con tienda). */
  canRedeem?: boolean
  maxRewardsPerOrder?: number
  rewards?: ClubRewardOption[]
}

export function lookupClubMember(tenantId: string, phone: string): Promise<ClubLookup> {
  return posApi<ClubLookup>(tenantId, "/club", { query: { phone } })
}

export function claimRedemption(tenantId: string, id: string, code: string): Promise<{ ok: true }> {
  return posApi(tenantId, `/club/redemptions/${encodeURIComponent(id)}`, { method: "POST", body: { code } })
}

// ── Canjes sin compra: bandeja «Canjes» (10/12/2026) ────────────────────────

export interface ClubRequest {
  id: string
  item: string
  memberName: string
  phoneLast4: string | null
  /** saved = no llegó · arrived = está en el local · preparing = validado, venta abierta */
  stage: "saved" | "arrived" | "preparing"
  arrivedAt: string | null
  createdAt: string
  expiresAt: string | null
  line: ClubRewardLine | null
  available: boolean
  codeHint: string
  order: { posId: string; orderNumber: string; status: string } | null
  acceptedVia: string | null
}

export interface ClubRequestsInbox {
  kitchenMode: "on_accept" | "on_arrival"
  arrived: ClubRequest[]
  preparing: ClubRequest[]
  saved: ClubRequest[]
}

export async function fetchClubRequests(tenantId: string): Promise<ClubRequestsInbox> {
  return posApi<ClubRequestsInbox>(tenantId, "/club/requests")
}

/** ¿De qué canje es este QR / código? (no lo entrega: eso lo hace la venta). */
export async function resolveClubCode(tenantId: string, code: string): Promise<{ id: string; kind: string }> {
  return posApi(tenantId, "/club/requests/resolve", { method: "POST", body: { code } })
}
