import type { NextAuthConfig } from 'next-auth'

export const authConfig = {
  session: { strategy: 'jwt', maxAge: 8 * 60 * 60 }, // 8 horas — SECURITY.md R-AUTH-05
  providers: [],
  // Página de error propia, en español (11/12/2026). Antes se veía la de
  // Auth.js en inglés («Server error»), sin decir qué pasó.
  pages: { error: '/auth/error' },
  callbacks: {
    async redirect({ url, baseUrl }) {
      if (url.startsWith('/')) return `${baseUrl}${url}`
      try {
        if (new URL(url).origin === new URL(baseUrl).origin) return url
      } catch {}
      return baseUrl
    },
    async signIn({ user, account }) {
      // Recuperación del SuperAdmin (19/11/2026, Fase 0): una cuenta superadmin
      // solo entra con contraseña + MFA. Google y el link por email quedan
      // bloqueados para ese rol (antes alcanzaba con controlar la casilla).
      if (account && account.provider !== 'credentials' && user?.email) {
        const { connectDB } = await import('@/lib/mongoose')
        const User = (await import('@/models/User')).default
        await connectDB()
        const target = await User.findOne({ email: String(user.email).toLowerCase().trim() })
          .select('_id role').lean<{ _id: unknown; role?: string }>()
        if (target?.role === 'superadmin') {
          const { logSystemAudit } = await import('@/lib/audit')
          await logSystemAudit({
            action: 'security.superadmin_provider_blocked',
            entity: 'session',
            userId: String(target._id),
            userRole: 'superadmin',
            details: { provider: account.provider },
          })
          // Motivo para /auth/error. Hace falta la cookie porque algunos
          // celulares repiten la vuelta de Google y la segunda llega como
          // «Configuration» (código ya usado), tapando el AccessDenied.
          try {
            const { cookies } = await import('next/headers')
            ;(await cookies()).set('tgo_auth_hint', 'superadmin_provider', {
              httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/auth', maxAge: 120,
            })
          } catch { /* sin contexto de request: queda el mensaje genérico */ }
          return false
        }
      }
      if (account?.provider === 'google' || account?.provider === 'nodemailer') {
        const { connectDB } = await import('@/lib/mongoose')
        const User = (await import('@/models/User')).default
        const LoyaltyMember = (await import('@/models/LoyaltyMember')).default
        await connectDB()
        const existingUser = await User.findOne({ email: user.email })
        if (existingUser) {
          let needsSave = false
          if (account.provider === 'nodemailer' && !existingUser.emailVerified) {
            existingUser.emailVerified = new Date()
            needsSave = true
          }
          if (user.image && existingUser.image !== user.image) {
            existingUser.image = user.image
            needsSave = true
          }
          if (user.name && !existingUser.name) {
            existingUser.name = user.name
            needsSave = true
          }
          if (needsSave) await existingUser.save()

          // Link orphan LoyaltyMembers (userId: null) matching this email.
          // When the user has a tenantId (admin/operator), scope by tenant to avoid
          // cross-tenant linking. For consumers (no tenantId), we link across all tenants
          // as a legacy fallback — this means a consumer with the same email at two
          // locations within the same tenant will still have memberships linked.
          // Club por sede (loyalty.perLocation): se vinculan TODAS las
          // membresías del email al usuario a propósito. Es el modelo
          // multisede del encargo: cliente único por tenant, membresía y
          // puntos por sede. Cada membresía conserva su locationId; el canje
          // y la suma de puntos se validan contra la sede del socio
          // (lib/loyalty-scope), no contra el usuario.
          if (user.email) {
            const linkFilter: Record<string, unknown> = {
              userId: null,
              email: user.email.toLowerCase().trim(),
            }
            if (existingUser.tenantId) {
              linkFilter.tenantId = existingUser.tenantId
            }
            await LoyaltyMember.updateMany(
              linkFilter,
              { $set: { userId: existingUser._id } }
            ).catch(() => {})
          }
        }
      }
      return true
    },
    async jwt({ token, user, account, trigger, session }) {
      if (user && account?.provider === 'credentials') {
        token.id = user.id
        token.role = (user as any).role || 'consumer'
        token.tenantId = (user as any).tenantId
        token.tenantSlug = (user as any).tenantSlug
        token.assignedLocation = (user as any).assignedLocation
        token.assignedLocations = (user as any).assignedLocations || []
        token.assignedTenants = (user as any).assignedTenants || []
        token.image = user.image
        token.name = user.name || token.name
        token.authProvider = 'credentials'
        token.mfa = (user as { mfa?: boolean }).mfa === true
      }
      else {
        if (user && account?.provider) token.authProvider = account.provider
        if (user || trigger === 'update') {
          const email = user?.email || token.email
          if (email) {
            const { connectDB } = await import('@/lib/mongoose')
            const User = (await import('@/models/User')).default
            const Tenant = (await import('@/models/Tenant')).default
            await connectDB()
            const dbUser = await User.findOne({ email })
            if (dbUser?.role === 'superadmin') {
              // Nunca se sube a superadmin refrescando el token: un token de
              // contraseña conserva el rol que obtuvo en el login (con o sin
              // MFA); cualquier otro (Google, email) se invalida.
              if (token.authProvider !== 'credentials') return null
              return token
            }
            if (dbUser) {
              token.id = dbUser._id.toString()
              token.role = dbUser.role || 'consumer'
              token.tenantId = dbUser.tenantId?.toString() || null
              token.assignedLocation = dbUser.assignedLocations?.[0]?.toString() || null
              token.assignedLocations = dbUser.assignedLocations?.map((id: any) => id.toString()) || []
              token.assignedTenants = dbUser.assignedTenants?.map((id: any) => id.toString()) || []
              token.name = dbUser.name || token.name
              if (dbUser.tenantId) {
                const tenant = await Tenant.findById(dbUser.tenantId).select('slug').lean<{ slug: string }>()
                token.tenantSlug = tenant?.slug || null
              }
            }
          }
        }
      }
      return token
    },
    async session({ session, token }) {
      if (token) {
        session.user.id = token.id as string
        session.user.role = token.role as string
        session.user.tenantId = token.tenantId as string | null
        session.user.tenantSlug = token.tenantSlug as string | null
        session.user.assignedLocation = token.assignedLocation as string | null
        session.user.assignedLocations = token.assignedLocations as string[]
        session.user.assignedTenants = token.assignedTenants as string[]
        session.user.image = token.image as string | null
        session.user.name = token.name as string | null
        // Multi-marca PR 8: emisión del JWT, para el corte sessionsValidAfter.
        ;(session.user as { issuedAt?: number | null }).issuedAt = typeof token.iat === 'number' ? token.iat : null
        // Recuperación del SuperAdmin: cómo se emitió la sesión y si verificó MFA.
        ;(session.user as { authProvider?: string | null }).authProvider = (token.authProvider as string | undefined) ?? null
        ;(session.user as { mfa?: boolean }).mfa = token.mfa === true
      }
      return session
    },
  },
} satisfies NextAuthConfig
