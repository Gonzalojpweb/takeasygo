import Link from 'next/link'
import { cookies } from 'next/headers'

// Error del inicio de sesión (11/12/2026). Reemplaza la página de Auth.js en
// inglés. El motivo sale del parámetro `error` de Auth.js o, si el celular
// repitió la vuelta de Google y llegó «Configuration», de la cookie corta
// `tgo_auth_hint` que deja el callback signIn (lib/auth.config.ts).

export const dynamic = 'force-dynamic'

type Message = { title: string; body: string; hint?: string; loginHref: string; loginLabel: string }

function messageFor(error: string | undefined, hint: string | undefined): Message {
  if (hint === 'superadmin_provider') {
    return {
      title: 'Esta cuenta no entra con Google',
      body: 'Es una cuenta de administración de TakeasyGO: solo puede ingresar con usuario, contraseña y código de seguridad.',
      hint: 'Si querías probar el Club como cliente, usá otra cuenta de Google o tu email.',
      loginHref: '/login',
      loginLabel: 'Ingresar con contraseña',
    }
  }
  switch (error) {
    case 'AccessDenied':
      return {
        title: 'No pudimos darte acceso',
        body: 'Esta cuenta no tiene permiso para ingresar de esta forma.',
        hint: 'Probá con otra cuenta o escribinos si creés que es un error.',
        loginHref: '/app/profile',
        loginLabel: 'Probar con otra cuenta',
      }
    case 'Verification':
      return {
        title: 'El link ya no es válido',
        body: 'El link de ingreso venció o ya se usó. Pedí uno nuevo.',
        loginHref: '/app/profile',
        loginLabel: 'Pedir otro link',
      }
    default:
      return {
        title: 'No pudimos completar el ingreso',
        body: 'Algo falló al volver de Google. Volvé a intentarlo en unos segundos.',
        hint: 'Si el problema sigue, cerrá la pestaña y entrá de nuevo desde la app.',
        loginHref: '/app/profile',
        loginLabel: 'Volver a intentar',
      }
  }
}

export default async function AuthErrorPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams
  const hint = (await cookies()).get('tgo_auth_hint')?.value
  const m = messageFor(typeof error === 'string' ? error : undefined, hint)

  return (
    <main className="flex min-h-[100svh] items-center justify-center bg-[#121018] px-4 py-10 text-white">
      <div className="w-full max-w-sm rounded-3xl bg-[#1c1828] p-7 text-center shadow-xl">
        <h1 className="mb-3 text-2xl font-extrabold leading-tight">{m.title}</h1>
        <p className="mb-3 text-[15px] leading-relaxed text-[#d9d3ea]">{m.body}</p>
        {m.hint && <p className="mb-6 text-sm leading-relaxed text-[#a9a1c2]">{m.hint}</p>}
        <div className="flex flex-col gap-3">
          <Link href={m.loginHref} className="min-h-12 rounded-2xl bg-[#4b22c9] px-4 py-3 font-bold text-white">
            {m.loginLabel}
          </Link>
          <Link href="/app" className="min-h-12 rounded-2xl border border-[#3a3350] px-4 py-3 font-semibold text-[#d9d3ea]">
            Ir al inicio
          </Link>
        </div>
      </div>
    </main>
  )
}
