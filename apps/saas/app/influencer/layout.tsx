import { getRoleSession } from '@/lib/tenant-access'
import { redirect } from 'next/navigation'
import { LogOut, Megaphone } from 'lucide-react'
import { signOut } from '@/lib/auth'

export const dynamic = 'force-dynamic'

// Panel del influencer (04/12/2026): solo el rol 'influencer'.
export default async function InfluencerLayout({ children }: { children: React.ReactNode }) {
  const session = await getRoleSession('influencer')
  if (!session) redirect('/login')
  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b border-border bg-card/80 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4">
          <div className="flex items-center gap-2">
            <Megaphone className="text-primary" size={20} />
            <span className="font-bold text-foreground">TakeasyGO</span>
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">Influencers</span>
          </div>
          <form action={async () => { 'use server'; await signOut({ redirectTo: '/login' }) }}>
            <button type="submit" className="inline-flex min-h-10 items-center gap-1 rounded-xl px-3 text-sm text-muted-foreground hover:text-foreground">
              <LogOut size={16} /> Salir
            </button>
          </form>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
    </div>
  )
}
