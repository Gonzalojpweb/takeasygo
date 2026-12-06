'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  KeyRound,
  TrendingUp,
  LayoutDashboard,
  Store,
  BarChart3,
  LogOut,
  UserCheck,
  Globe,
  BookMarked,
  Settings,
  HeartPulse,
  Shield,
  Users,
  Eye,
  Gift,
  Megaphone,
  ChevronRight,
  MessageSquare,
  MessageCircle,
  Building2,
  Tag,
  Trophy,
  ShoppingBag,
  QrCode,
  BookOpen,
  Bot,
  Braces,
  Printer,
  Smartphone,
  DollarSign,
  Link2,
  Contact,
  Layers,
  FileText,
  MousePointerClick,
  Handshake,
  MapPinned,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { signOut } from 'next-auth/react'

interface NavItem {
  href: string
  label: string
  icon: React.ElementType
}

interface NavGroup {
  section: string
  items: NavItem[]
}

function NavLink({ item, isActive }: { item: NavItem; isActive: boolean }) {
  const Icon = item.icon
  return (
    <Link href={item.href} className="group block">
      <div
        className={cn(
          'relative flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-all duration-200',
          isActive
            ? 'bg-primary/10 text-primary font-medium'
            : 'text-sidebar-foreground/60 hover:text-sidebar-foreground hover:bg-white/5'
        )}
      >
        {isActive && (
          <div className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-5 rounded-r-full bg-primary" />
        )}
        <Icon
          size={18}
          className={cn(
            'transition-colors duration-200',
            isActive ? 'text-primary' : 'text-sidebar-foreground/50 group-hover:text-sidebar-foreground/70'
          )}
        />
        <span className="flex-1">{item.label}</span>
        {isActive && <ChevronRight size={14} className="text-primary/70" />}
      </div>
    </Link>
  )
}

export default function SuperAdminSidebar() {
  const pathname = usePathname()

  const groups: NavGroup[] = [
    {
      section: 'Principal',
      items: [
        { href: '/superadmin', label: 'Dashboard', icon: LayoutDashboard },
      ],
    },
    {
      section: 'Gestión',
      items: [
        { href: '/superadmin/tenants', label: 'Tenants', icon: Store },
        { href: '/superadmin/organizaciones', label: 'Organizaciones', icon: Building2 },
        { href: '/superadmin/usuarios', label: 'Usuarios', icon: Users },
        { href: '/superadmin/business/companies', label: 'Empresas Business', icon: Building2 },
        { href: '/superadmin/sellers', label: 'Vendedores', icon: UserCheck },
        { href: '/superadmin/influencers', label: 'Influencers', icon: Megaphone },
        { href: '/superadmin/consumers', label: 'Consumidores', icon: Users },
        { href: '/superadmin/leads', label: 'Leads', icon: Eye },
      ],
    },
    {
      section: 'Red',
      items: [
        { href: '/superadmin/red', label: 'Red', icon: Globe },
        { href: '/superadmin/mapa-ciudad', label: 'Mapa de la ciudad', icon: MapPinned },
        { href: '/superadmin/red-beneficios', label: 'Red de beneficios', icon: Handshake },
        { href: '/superadmin/directory', label: 'Directorio', icon: BookMarked },
        { href: '/superadmin/salud', label: 'Salud de Red', icon: HeartPulse },
        { href: '/superadmin/visitas', label: 'Visitas', icon: Eye },
        { href: '/superadmin/invite-scans', label: 'Scans QR Invite', icon: QrCode },
      ],
    },
    {
      section: 'Tracción TGO',
      items: [
        { href: '/superadmin/founder-links', label: 'Founder Links', icon: Link2 },
        { href: '/superadmin/traccion-red', label: 'CTA de la red', icon: MousePointerClick },
      ],
    },
    {
      section: 'Inteligencia',
      items: [
        { href: '/superadmin/analytics', label: 'Analytics', icon: BarChart3 },
        { href: '/superadmin/auditoria', label: 'Auditoría', icon: Shield },
        { href: '/superadmin/seguridad', label: 'Seguridad de la cuenta', icon: KeyRound },
        { href: '/superadmin/feedback', label: 'Feedback UX', icon: MessageSquare },
        { href: '/superadmin/comisiones', label: 'Comisiones', icon: DollarSign },
        { href: '/superadmin/ingresos', label: 'Ingresos por comercio', icon: TrendingUp },
        { href: '/superadmin/google-contacts', label: 'Google Contacts', icon: Contact },
      ],
    },
    {
      section: 'Marketing',
      items: [
        { href: '/superadmin/marketing-metrics', label: 'Métricas de marketing', icon: BarChart3 },
        { href: '/superadmin/app-stories', label: 'Stories de la App', icon: Smartphone },
        { href: '/superadmin/promotions', label: 'Promociones Globales', icon: Tag },
        { href: '/superadmin/store-items', label: 'Ofertas Globales', icon: ShoppingBag },
        { href: '/superadmin/club', label: 'Club Global', icon: Trophy },
        { href: '/superadmin/club/whatsapp-reward-advance', label: 'Club WhatsApp', icon: MessageCircle },
        { href: '/superadmin/marketing-qr/promos', label: 'QrPromos Globales', icon: QrCode },
        { href: '/superadmin/marketing-qr', label: 'Marketing QR', icon: Gift },
        { href: '/superadmin/announcements', label: 'Anuncios', icon: Megaphone },
      ],
    },
    {
      section: 'Developer',
      items: [
        { href: '/superadmin/developer', label: 'Documentación', icon: BookOpen },
        { href: '/superadmin/pos-root', label: 'POS Root · Diseño', icon: FileText },
        { href: '/superadmin/api-docs', label: 'API (Swagger)', icon: Braces },
        { href: '/superadmin/asistente', label: 'Asistente TEO', icon: Bot },
      ],
    },
    {
      section: 'Sistema',
      items: [
        { href: '/superadmin/push', label: 'Push Notifications', icon: Smartphone },
        { href: '/superadmin/printer-agent', label: 'Agente de Impresión', icon: Printer },
        { href: '/superadmin/multisede', label: 'Multisede', icon: Layers },
        { href: '/superadmin/configuracion', label: 'Configuración', icon: Settings },
      ],
    },
  ]

  return (
    <div className="flex flex-col h-full bg-sidebar text-sidebar-foreground">
      {/* Logo */}
      <div className="px-5 pt-5 pb-4">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-primary flex items-center justify-center">
            <span className="text-white font-bold text-sm">T</span>
          </div>
          <div>
            <h1 className="text-white font-semibold text-base leading-none tracking-tight">TakeasyGo</h1>
            <p className="text-sidebar-foreground/40 text-[10px] font-medium mt-0.5">Super Admin</p>
          </div>
        </div>
      </div>

      {/* Nav */}
      <nav className="flex-1 px-3 overflow-y-auto min-h-0 space-y-1">
        {groups.map((group) => (
          <div key={group.section} className="pb-2">
            <p className="px-3 pt-3 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-sidebar-foreground/30">
              {group.section}
            </p>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const isActive = pathname === item.href
                return <NavLink key={item.href} item={item} isActive={isActive} />
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Logout */}
      <div className="p-3 border-t border-sidebar-border/30 mt-auto">
        <Button
          variant="ghost"
          className="w-full justify-start gap-3 px-3 py-2.5 rounded-lg text-sidebar-foreground/50 hover:text-destructive hover:bg-destructive/10 transition-all duration-200"
          onClick={() => signOut({ callbackUrl: '/login' })}
        >
          <LogOut size={18} />
          <span className="text-sm font-medium">Cerrar sesión</span>
        </Button>
      </div>
    </div>
  )
}
