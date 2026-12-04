import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/mongoose'
import { getRoleSession } from '@/lib/tenant-access'
import Influencer from '@/models/Influencer'
import { influencerRows, statsFor } from '@/lib/influencers/service'
import InfluencerPanel from '@/components/influencer/InfluencerPanel'

export const dynamic = 'force-dynamic'

// Panel del influencer: su link, sus números y sus comercios (sin datos
// personales de los comercios: solo nombre, rubro y estado).
export default async function InfluencerHome() {
  const session = await getRoleSession('influencer')
  if (!session?.user.id) redirect('/login')
  await connectDB()
  const inf = await Influencer.findOne({ userId: session.user.id }).lean<any>()
  if (!inf) {
    return <p className="rounded-3xl border-2 border-border/60 bg-card p-6 text-sm text-muted-foreground">Tu cuenta todavía no tiene un link asignado. Escribinos y lo activamos.</p>
  }
  const id = inf._id as mongoose.Types.ObjectId
  const [stats, rows] = await Promise.all([statsFor([id]), influencerRows(id)])
  const h = await headers()
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'takeasygo.com'
  const proto = h.get('x-forwarded-proto') ?? 'https'
  return (
    <InfluencerPanel
      name={inf.name}
      link={`${proto}://${host}/r/${inf.code}`}
      paused={inf.status === 'paused'}
      conditions={{ windowDays: inf.windowDays, commissionPercent: inf.commissionPercent, freeMonths: inf.freeMonths }}
      stats={stats.get(String(id))!}
      rows={JSON.parse(JSON.stringify(rows))}
    />
  )
}
