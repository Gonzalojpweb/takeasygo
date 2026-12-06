import { redirect } from 'next/navigation'
import { getRoleSession } from '@/lib/tenant-access'
import { listCitySnapshots } from '@/lib/city-map/snapshots'
import CityDemandDashboard from '@/components/superadmin/city-map/CityDemandDashboard'

export const dynamic = 'force-dynamic'

// Mapa de la ciudad: foto vigente + la anterior (para ver cómo crece cada barrio).
export default async function MapaCiudadPage() {
  const session = await getRoleSession('superadmin')
  if (!session) redirect('/login')

  const [current, previous] = await listCitySnapshots(2)

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 pb-10">
      <CityDemandDashboard current={current ?? null} previous={previous ?? null} />
    </div>
  )
}
