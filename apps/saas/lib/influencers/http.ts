import { NextResponse } from 'next/server'
import { requireSuperAdmin } from '@/lib/apiAuth'
import { getIdentitySession } from '@/lib/tenant-access'
import { connectDB } from '@/lib/mongoose'
import { InfluencerError } from './service'

/** Superadmin + nombre para el historial. */
export async function superadminActor(): Promise<{ ok: true; name: string } | { ok: false; response: NextResponse }> {
  const authError = await requireSuperAdmin()
  if (authError) return { ok: false, response: authError }
  await connectDB()
  const session = await getIdentitySession()
  return { ok: true, name: session?.user?.name || session?.user?.email || 'Superadmin' }
}

export function influencerErrorResponse(err: unknown, where: string): NextResponse {
  if (err instanceof InfluencerError) return NextResponse.json({ error: err.message }, { status: err.status })
  if ((err as { code?: number })?.code === 11000) return NextResponse.json({ error: 'Ese código de link o email ya está en uso' }, { status: 409 })
  console.error(`[influencers] ${where}:`, err instanceof Error ? err.message : err)
  return NextResponse.json({ error: 'Error interno' }, { status: 500 })
}
