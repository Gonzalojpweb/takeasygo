import { NextRequest, NextResponse } from 'next/server'
import { requireSuperAdmin } from '@/lib/apiAuth'
import { getSessionIdentity } from '@/lib/tenant-access'
import { CityMapError, DEFAULT_CITY_MAP_PERIOD, generateCitySnapshot, isCityMapPeriod } from '@/lib/city-map/snapshots'

// Leer toda la red puede tardar: más margen que el default.
export const maxDuration = 60

// POST — genera una foto nueva del mapa de demanda (solo SuperAdmin con MFA).
// Body: { months?: 3 | 6 | 12 }
export async function POST(request: NextRequest) {
  const authError = await requireSuperAdmin('city-map', request)
  if (authError) return authError

  const body = (await request.json().catch(() => ({}))) as { months?: unknown }
  const months = body.months === undefined ? DEFAULT_CITY_MAP_PERIOD : Number(body.months)
  if (!isCityMapPeriod(months)) {
    return NextResponse.json({ error: 'Período inválido (3, 6 o 12 meses)', code: 'invalid_period' }, { status: 400 })
  }

  try {
    const identity = await getSessionIdentity()
    const snapshot = await generateCitySnapshot(months, {
      userId: identity?.id ?? null,
      name: identity?.name ?? identity?.email ?? 'Superadmin',
    })
    return NextResponse.json({ snapshot: { id: snapshot.id, createdAt: snapshot.createdAt, totals: snapshot.report.totals } }, { status: 201 })
  } catch (err) {
    if (err instanceof CityMapError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    console.error('[city-map] generate:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'No se pudo generar la foto' }, { status: 500 })
  }
}
