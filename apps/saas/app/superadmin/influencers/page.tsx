import InfluencersManager from '@/components/superadmin/influencers/InfluencersManager'

export const dynamic = 'force-dynamic'

// Influencers (04/12/2026). El acceso de Superadmin lo exige el layout de
// /superadmin y, de nuevo, cada API de /api/superadmin/influencers.
export default function InfluencersPage() {
  return <InfluencersManager />
}
