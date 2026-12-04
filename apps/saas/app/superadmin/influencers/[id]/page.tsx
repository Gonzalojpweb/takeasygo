import InfluencerDetail from '@/components/superadmin/influencers/InfluencerDetail'

export const dynamic = 'force-dynamic'

export default async function InfluencerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <InfluencerDetail id={id} />
}
