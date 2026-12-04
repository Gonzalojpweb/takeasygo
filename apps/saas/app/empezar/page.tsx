import { Metadata } from 'next'
import OnboardingWizard from './OnboardingWizard'
import { issueFormToken } from '@/lib/onboarding-guard'

// Token de formulario por visita (no se cachea).
export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Comenzar — Takeasygo',
  description: 'Creá tu cuenta y empezá a vender con Takeasygo',
}

export default async function EmpezarPage({ searchParams }: { searchParams: Promise<{ origen?: string }> }) {
  const { origen } = await searchParams
  // Solo letras, números y guiones: es una etiqueta de origen, no texto libre.
  const safeOrigen = typeof origen === 'string' ? origen.replace(/[^a-z0-9-]/gi, '').slice(0, 40) : ''
  const formToken = issueFormToken()
  // Influencers (04/12/2026): si llegó por el link de un influencer vigente,
  // se lo decimos (y su mensaje). La atribución la decide el servidor al registrarse.
  let recommended: { name: string; welcomeMessage: string; freeMonths: number } | null = null
  try {
    const { cookies } = await import('next/headers')
    const { REF_COOKIE } = await import('@/lib/influencers/cookie')
    const { influencerFromCookie } = await import('@/lib/influencers/service')
    const { connectDB } = await import('@/lib/mongoose')
    const value = (await cookies()).get(REF_COOKIE)?.value
    if (value) {
      await connectDB()
      const inf = await influencerFromCookie(value)
      if (inf?.inWindow) recommended = { name: inf.name, welcomeMessage: inf.welcomeMessage, freeMonths: inf.freeMonths }
    }
  } catch { /* sin aviso: el alta sigue igual */ }
  return (
    <main className="min-h-screen bg-gray-50 flex flex-col justify-center py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <div className="flex justify-center mb-6">
          <div className="w-12 h-12 bg-black rounded-xl flex items-center justify-center">
            <span className="text-white text-2xl font-serif italic">T</span>
          </div>
        </div>
        <h2 className="text-center text-3xl font-extrabold text-gray-900">
          Creá tu menú digital
        </h2>
        <p className="mt-2 text-center text-sm text-gray-600">
          Solo te tomará unos minutos
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        {recommended && (
          <div className="mb-4 rounded-lg border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-gray-800">
            <p className="font-semibold">Llegaste recomendado por {recommended.name}</p>
            {recommended.freeMonths > 0 && (
              <p className="mt-0.5">Tenés {recommended.freeMonths} {recommended.freeMonths === 1 ? 'mes' : 'meses'} sin licencia al activar tu cuenta.</p>
            )}
            {recommended.welcomeMessage && <p className="mt-1 italic text-gray-600">«{recommended.welcomeMessage}»</p>}
          </div>
        )}
        <div className="bg-white py-8 px-4 shadow sm:rounded-lg sm:px-10 border border-gray-100">
          <OnboardingWizard formToken={formToken} origen={safeOrigen} />
        </div>
      </div>
    </main>
  )
}
