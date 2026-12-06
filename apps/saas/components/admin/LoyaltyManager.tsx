'use client'

import { useDebounce } from '@/hooks/useDebounce'
import { useState, useEffect, useCallback, useRef } from 'react'
import { toPesos } from '@takeasygo/business/browser'
import { Html5Qrcode } from 'html5-qrcode'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import {
  Users,
  Search,
  Plus,
  MoreVertical,
  Download,
  Upload,
  UserCheck,
  UserX,
  Trash2,
  Loader2,
  TrendingUp,
  TrendingDown,
  QrCode,
  Star,
  Eye,
  KeyRound,
  Edit,
  X,
  FileSpreadsheet,
  Camera,
  CameraOff,
  History,
  MessageCircle,
  Filter,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { useAdminLocation } from '@/contexts/AdminLocationContext'
import MemberTransactions from './MemberTransactions'
import WhatsappRewardAdvanceDialog from '@/components/WhatsappRewardAdvanceDialog'

interface Member {
  _id: string
  name: string
  phone: string
  phoneHash: string
  email: string
  birthDate?: string | null
  status: 'active' | 'inactive' | 'blocked'
  joinedAt: string
  source: 'checkout' | 'qr_scan' | 'admin' | 'manual_import'
  cache: {
    totalOrders: number
    totalSpent: number
    lastOrderAt: string | null
  }
  loyalty?: {
    points: number
    tier: string
  }
  wallet?: {
    publicId: string
  }
  notes: string
}

interface Stats {
  overview: {
    total: number
    active: number
    inactive: number
    blocked: number
    returningRate: number
  }
  bySource: Record<string, number>
  recentMembers: Pick<Member, '_id' | 'name' | 'phone' | 'joinedAt' | 'source'>[]
  topSpenders: Pick<Member, '_id' | 'name' | 'phone' | 'cache'>[]
  period: { days: number; dateFrom: string }
  revenue: {
    total: number
    fromMembers: number
    ordersFromMembers: number
    memberShare: number
  }
  shares: {
    thisWeek: number
    thisMonth: number
  }
}

interface Props {
  tenantSlug: string
  canExport: boolean
}

const STATUS_COLORS: Record<string, string> = {
  active:   'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
  inactive: 'bg-muted text-muted-foreground border-border',
  blocked:  'bg-destructive/10 text-destructive border-destructive/20',
}

const SOURCE_LABELS: Record<string, string> = {
  checkout:      'En caja',
  qr_scan:       'QR',
  admin:         'Admin',
  manual_import: 'Importado',
}

const SOURCE_ICONS: Record<string, string> = {
  checkout:      'bg-blue-500/10 text-blue-500',
  qr_scan:       'bg-amber-500/10 text-amber-500',
  admin:         'bg-violet-500/10 text-violet-500',
  manual_import: 'bg-emerald-500/10 text-emerald-500',
}

export default function LoyaltyManager({ tenantSlug, canExport }: Props) {
  const { activeLocationId: locationId } = useAdminLocation()
  const [members, setMembers]       = useState<Member[]>([])
  const [stats, setStats]           = useState<Stats | null>(null)
  const [loading, setLoading]       = useState(true)
  const [statsLoading, setStatsLoading] = useState(true)
  const [search, setSearch]         = useState('')
  // 06/12/2026: una consulta cuando se deja de tipear (no una por tecla).
  const debouncedSearch = useDebounce(search.trim(), 300)
  const [page, setPage]             = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [showAddForm, setShowAddForm] = useState(false)
  const [addForm, setAddForm]       = useState({ name: '', phone: '', email: '', birthDate: '', notes: '' })
  const [addLoading, setAddLoading]  = useState(false)
  const [editingMember, setEditingMember] = useState<Member | null>(null)
  const [editForm, setEditForm]     = useState({ name: '', phone: '', email: '', birthDate: '', notes: '' })
  const [editLoading, setEditLoading] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [importDialog, setImportDialog] = useState(false)
  const [importText, setImportText]  = useState('')
  const [importLoading, setImportLoading] = useState(false)
  const [importResult, setImportResult] = useState<{ imported: number; skipped: number } | null>(null)
  const [scanDialog, setScanDialog] = useState(false)
  const [scanId, setScanId] = useState('')
  const [scanPhone, setScanPhone] = useState('')
  const [scanLoading, setScanLoading] = useState(false)
  const [scannedMember, setScannedMember] = useState<any | null>(null)
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const html5QrCodeRef = useRef<Html5Qrcode | null>(null)
  const [redeemDialog, setRedeemDialog] = useState(false)
  const [redeemPoints, setRedeemPoints] = useState(0)
  const [redeemLoading, setRedeemLoading] = useState(false)
  const [earnDialog, setEarnDialog] = useState(false)
  const [earnMode, setEarnMode] = useState<'orderTotal' | 'directPoints'>('orderTotal')
  const [earnOrderTotal, setEarnOrderTotal] = useState(0)
  const [earnDirectPoints, setEarnDirectPoints] = useState(0)
  const [earnLoading, setEarnLoading] = useState(false)
  const [pointsConfig, setPointsConfig] = useState<any>(null)
  const [historyMember, setHistoryMember] = useState<{ memberId: string; memberName: string } | null>(null)
  const [sosDialog, setSosDialog] = useState(false)

  const [showFilters, setShowFilters] = useState(false)
  const [filterMinOrders, setFilterMinOrders] = useState('')
  const [filterMaxOrders, setFilterMaxOrders] = useState('')
  const [filterAvgTicketMin, setFilterAvgTicketMin] = useState('')
  const [filterAvgTicketMax, setFilterAvgTicketMax] = useState('')
  const hasActiveFilters = filterMinOrders || filterMaxOrders || filterAvgTicketMin || filterAvgTicketMax

  const fetchMembers = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: '15',
        search: debouncedSearch,
      })
      if (locationId) params.set('locationId', locationId)
      if (filterMinOrders) params.set('minOrders', filterMinOrders)
      if (filterMaxOrders) params.set('maxOrders', filterMaxOrders)
      if (filterAvgTicketMin) params.set('avgTicketMin', filterAvgTicketMin)
      if (filterAvgTicketMax) params.set('avgTicketMax', filterAvgTicketMax)
      const res = await fetch(`/api/${tenantSlug}/loyalty/members?${params}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      setMembers(data.members)
      setTotalPages(data.pagination.pages)
    } catch (err: any) {
      toast.error(err.message || 'Error al cargar miembros')
    } finally {
      setLoading(false)
    }
  }, [tenantSlug, page, debouncedSearch, locationId, filterMinOrders, filterMaxOrders, filterAvgTicketMin, filterAvgTicketMax])

  const fetchStats = useCallback(async () => {
    setStatsLoading(true)
    try {
      const params = new URLSearchParams({ days: '30' })
      if (locationId) params.set('locationId', locationId)
      const res = await fetch(`/api/${tenantSlug}/loyalty/stats?${params}`)
      const data = await res.json()
      if (res.ok) setStats(data)
    } catch (err) {
      console.error('Error loading stats', err)
    } finally {
      setStatsLoading(false)
    }
  }, [tenantSlug, locationId])

  useEffect(() => { fetchMembers() }, [fetchMembers])
  useEffect(() => { fetchStats() }, [fetchStats])
  useEffect(() => {
    const params = new URLSearchParams()
    if (locationId) params.set('locationId', locationId)
    fetch(`/api/${tenantSlug}/loyalty/settings?${params}`)
      .then(r => r.json())
      .then(d => setPointsConfig(d.pointsConfig))
      .catch(() => {})
  }, [tenantSlug, locationId])

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault()
    setAddLoading(true)
    try {
      const res = await fetch(`/api/${tenantSlug}/loyalty/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...addForm, ...(locationId ? { locationId } : {}) }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      toast.success('Miembro agregado')
      setAddForm({ name: '', phone: '', email: '', birthDate: '', notes: '' })
      setShowAddForm(false)
      fetchMembers()
      fetchStats()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setAddLoading(false)
    }
  }

  async function handleUpdateStatus(memberId: string, status: string) {
    try {
      const res = await fetch(`/api/${tenantSlug}/loyalty/members/${memberId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      toast.success(`Miembro ${status === 'active' ? 'activado' : status === 'inactive' ? 'desactivado' : 'bloqueado'}`)
      fetchMembers()
      fetchStats()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  async function handleDelete(memberId: string) {
    if (!confirm('¿Eliminar este miembro? Esta acción no se puede deshacer.')) return
    setDeletingId(memberId)
    try {
      const res = await fetch(`/api/${tenantSlug}/loyalty/members/${memberId}`, {
        method: 'DELETE',
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      toast.success('Miembro eliminado')
      fetchMembers()
      fetchStats()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setDeletingId(null)
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault()
    if (!editingMember) return
    setEditLoading(true)
    try {
      const res = await fetch(`/api/${tenantSlug}/loyalty/members/${editingMember._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editForm),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      toast.success('Miembro actualizado')
      setEditingMember(null)
      fetchMembers()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setEditLoading(false)
    }
  }

  async function handleImport() {
    if (!importText.trim()) {
      toast.error('Pegá el contenido del CSV')
      return
    }
    setImportLoading(true)
    try {
      const res = await fetch(`/api/${tenantSlug}/loyalty/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csv: importText, ...(locationId ? { locationId } : {}) }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      setImportResult({ imported: data.imported, skipped: data.skipped })
      fetchMembers()
      fetchStats()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setImportLoading(false)
    }
  }

  async function handleScan() {
    if (!scanId.trim()) return
    setScanLoading(true)
    try {
      const res = await fetch(`/api/${tenantSlug}/loyalty/lookup?publicId=${scanId.trim()}${locationId ? `&locationId=${locationId}` : ''}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      setScannedMember(data.member)
      if (cameraActive) {
        stopCamera()
      }
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setScanLoading(false)
    }
  }

  async function handleScanByPhone() {
    if (!scanPhone.trim()) return
    setScanLoading(true)
    try {
      const res = await fetch(`/api/${tenantSlug}/loyalty/lookup?phone=${encodeURIComponent(scanPhone.trim())}${locationId ? `&locationId=${locationId}` : ''}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      setScannedMember(data.member)
      if (cameraActive) {
        stopCamera()
      }
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setScanLoading(false)
    }
  }

  const startCamera = async () => {
    setCameraError(null)
    try {
      if (!html5QrCodeRef.current) {
        html5QrCodeRef.current = new Html5Qrcode('reader')
      }

      await html5QrCodeRef.current.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: { width: 250, height: 250 },
        },
        async (decodedText) => {
          setScanId(decodedText)
          await handleScanById(decodedText)
        },
        () => {}
      )

      setCameraActive(true)
    } catch (err: any) {
      console.error('[QR Scanner] Error starting camera:', err)
      const msg = err?.message ?? ''
      const userMsg = msg.includes('NotAllowedError') || msg.includes('Permission denied')
        ? 'Permiso de cámara denegado. Permití el acceso desde la configuración del navegador.'
        : msg.includes('NotFoundError')
        ? 'No se detectó una cámara en este dispositivo.'
        : msg.includes('NotReadableError')
        ? 'La cámara está siendo usada por otra aplicación.'
        : msg.includes('SecurityError')
        ? 'La cámara requiere una conexión segura (HTTPS).'
        : 'No se pudo acceder a la cámara. Verificá los permisos del navegador.'
      setCameraError(userMsg)
      toast.error(userMsg)
    }
  }

  const stopCamera = async () => {
    if (html5QrCodeRef.current && cameraActive) {
      try {
        await html5QrCodeRef.current.stop()
        setCameraActive(false)
      } catch (err) {
        console.error('Error stopping camera:', err)
      }
    }
  }

  const handleScanById = async (publicId: string) => {
    setScanLoading(true)
    try {
      const res = await fetch(`/api/${tenantSlug}/loyalty/lookup?publicId=${publicId.trim()}${locationId ? `&locationId=${locationId}` : ''}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      setScannedMember(data.member)
      await stopCamera()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setScanLoading(false)
    }
  }

  async function handleRedeem() {
    if (!scannedMember || redeemPoints <= 0) {
      toast.error('Ingresá una cantidad de puntos válida')
      return
    }
    if (redeemPoints > scannedMember.points) {
      toast.error('El miembro no tiene suficientes puntos')
      return
    }
    setRedeemLoading(true)
    try {
      const res = await fetch(`/api/${tenantSlug}/loyalty/members/redeem`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          memberPublicId: scannedMember.publicId,
          points: redeemPoints,
          ...(locationId ? { locationId } : {}),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      toast.success(`Se canjearon ${redeemPoints} puntos correctamente`)
      setScannedMember((prev: any) => ({
        ...prev,
        points: data.newTotal,
      }))
      setRedeemDialog(false)
      setRedeemPoints(0)
      fetchMembers()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setRedeemLoading(false)
    }
  }

  function calcEarnPreview(amount: number): number {
    if (!pointsConfig?.enabled || amount < (pointsConfig.minOrderForPoints || 0)) return 0
    const mode = pointsConfig.mode || 'fixed_per_currency'
    let p = 0
    if (mode === 'fixed_per_currency') p = Math.floor(amount * (pointsConfig.pointsPerCurrency || 0.1))
    else if (mode === 'percentage') p = Math.floor(amount * (pointsConfig.pointsPercentage || 10) / 100)
    else if (mode === 'hybrid') {
      p = Math.floor(amount * (pointsConfig.pointsPerCurrency || 0.1))
      p += Math.floor(amount * (pointsConfig.pointsPercentage || 10) / 100)
    }
    p += pointsConfig.pointsPerOrder || 0
    return Math.max(0, p)
  }

  async function handleEarn() {
    if (!scannedMember) return
    const isDirect = earnMode === 'directPoints'
    if (isDirect && earnDirectPoints <= 0) return
    if (!isDirect && earnOrderTotal <= 0) return
    setEarnLoading(true)
    try {
      const body: Record<string, any> = {
        publicId: scannedMember.publicId,
        action: 'earn',
      }
      if (isDirect) {
        body.pointsToAdd = earnDirectPoints
      } else {
        body.orderTotal = earnOrderTotal
      }
      const res = await fetch(`/api/${tenantSlug}/loyalty/wallet/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          publicId: scannedMember.publicId,
          action: 'earn',
          ...(locationId ? { locationId } : {}),
          ...(isDirect ? { pointsToAdd: earnDirectPoints } : { orderTotal: earnOrderTotal }),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      const label = isDirect ? `${earnDirectPoints} puntos directos` : `compra de $${earnOrderTotal.toLocaleString()}`
      toast.success(`Se sumaron ${data.earnedPoints} puntos (${label})`)
      setScannedMember((prev: any) => ({
        ...prev,
        points: data.newTotal,
      }))
      setEarnDialog(false)
      setEarnOrderTotal(0)
      setEarnDirectPoints(0)
      setEarnMode('orderTotal')
      fetchMembers()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setEarnLoading(false)
    }
  }

  // Limpiar cámara cuando se cierra el diálogo
  useEffect(() => {
    return () => {
      if (html5QrCodeRef.current) {
        html5QrCodeRef.current.stop().catch(console.error)
      }
    }
  }, [])

  function openEdit(member: Member) {
    setEditingMember(member)
    setEditForm({
      name: member.name,
      phone: member.phone,
      email: member.email,
      birthDate: member.birthDate ? new Date(member.birthDate).toISOString().split('T')[0] : '',
      notes: member.notes ?? ''
    })
  }

  function formatDate(d: string | null) {
    if (!d) return '—'
    return new Date(d).toLocaleDateString('es-AR')
  }

  function formatCurrency(v: number) {
    return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 0 }).format(toPesos(v))
  }

  return (
    <div className="space-y-8 pb-10">
      <div className="flex flex-col sm:flex-row gap-4 items-center justify-between">
        <div className="flex items-center gap-3">
          <Badge variant="outline" className="px-4 py-1.5 border-2 border-amber-500/20 bg-amber-500/5 text-amber-600 text-[10px] font-bold uppercase tracking-widest whitespace-nowrap">
            {stats?.overview?.total ?? '—'} miembros
          </Badge>
          {stats && (
            <span className="text-muted-foreground text-sm font-medium">
              {stats.overview.active} activos
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {canExport && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => window.location.href = `/api/${tenantSlug}/loyalty/export?format=csv${locationId ? `&locationId=${locationId}` : ''}`}
              className="rounded-xl h-10 px-4 font-bold text-sm"
            >
              <Download size={16} className="mr-2 stroke-[2.5px]" /> Exportar
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setScanDialog(true)}
            className="rounded-xl h-10 px-4 font-bold text-sm bg-zinc-900 text-white hover:bg-zinc-800"
          >
            <QrCode size={16} className="mr-2 stroke-[2.5px]" /> Escanear QR
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setImportDialog(true)}
            className="rounded-xl h-10 px-4 font-bold text-sm"
          >
            <Upload size={16} className="mr-2 stroke-[2.5px]" /> Importar
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setSosDialog(true)}
            className="rounded-xl h-10 px-4 font-bold text-sm bg-emerald-500/10 text-emerald-600 border-emerald-500/30 hover:bg-emerald-500/20"
          >
            <MessageCircle size={16} className="mr-2 stroke-[2.5px]" /> Reward Advance
          </Button>
          <Button
            onClick={() => setShowAddForm(true)}
            className="bg-primary hover:bg-primary/90 text-white font-bold rounded-xl px-5 shadow-lg shadow-primary/20 transition-all active:scale-95"
          >
            <Plus size={16} className="mr-2 stroke-[3px]" /> Agregar
          </Button>
        </div>
      </div>

      {stats && !statsLoading && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          <StatCard
            icon={<Users size={20} className="text-primary" />}
            label="Total miembros"
            value={stats.overview.total}
            sub={`${stats.overview.active} activos`}
          />
          <StatCard
            icon={<TrendingUp size={20} className="text-emerald-500" />}
            label="Tasa recompra"
            value={`${stats.overview.returningRate}%`}
            sub="últimos 30 días"
          />
          <StatCard
            icon={<Star size={20} className="text-amber-500" />}
            label="Ingresos miembros"
            value={formatCurrency(stats.revenue.fromMembers)}
            sub={`${stats.revenue.memberShare}% del total`}
          />
          <StatCard
            icon={<QrCode size={20} className="text-blue-500" />}
            label="Nuevos (30d)"
            value={stats.recentMembers.length}
            sub="por QR"
          />
          <StatCard
            icon={<Camera size={20} className="text-purple-500" />}
            label="Compartidos"
            value={`${stats.shares.thisWeek} / ${stats.shares.thisMonth}`}
            sub="esta semana / este mes"
          />
        </div>
      )}

      <Card className="border-2 border-border/60 rounded-[2.5rem] overflow-hidden">
        <CardHeader className="p-6 border-b border-border/40 bg-muted/5">
          <div className="flex items-center gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground/40" />
              <Input
                placeholder="Buscar por nombre, teléfono o email..."
                value={search}
                onChange={e => { setSearch(e.target.value); setPage(1) }}
                className="pl-10 bg-muted/40 border-2 border-border/60 focus:border-primary/40 h-10 rounded-xl text-sm font-medium"
              />
            </div>
            <button
              onClick={() => setShowFilters(!showFilters)}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-medium transition-colors ${showFilters || hasActiveFilters ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted/30'}`}
            >
              <Filter size={14} />
              Filtros
              {hasActiveFilters && (
                <span className="w-5 h-5 rounded-full bg-primary text-primary-foreground text-[10px] font-bold flex items-center justify-center">
                  {[filterMinOrders, filterMaxOrders, filterAvgTicketMin, filterAvgTicketMax].filter(Boolean).length}
                </span>
              )}
            </button>
          </div>

          {showFilters && (
            <div className="mt-4 rounded-2xl border border-border bg-background p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-foreground">Filtros de Club</h3>
                {hasActiveFilters && (
                  <button
                    onClick={() => { setFilterMinOrders(''); setFilterMaxOrders(''); setFilterAvgTicketMin(''); setFilterAvgTicketMax(''); setPage(1) }}
                    className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
                  >
                    <X size={12} /> Limpiar filtros
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <label className="text-[10px] uppercase font-bold text-muted-foreground">Compras mínimas</label>
                  <Input
                    type="number"
                    min={0}
                    placeholder="0"
                    value={filterMinOrders}
                    onChange={e => { setFilterMinOrders(e.target.value); setPage(1) }}
                    className="h-9 rounded-lg text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] uppercase font-bold text-muted-foreground">Compras máximas</label>
                  <Input
                    type="number"
                    min={0}
                    placeholder="Sin límite"
                    value={filterMaxOrders}
                    onChange={e => { setFilterMaxOrders(e.target.value); setPage(1) }}
                    className="h-9 rounded-lg text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] uppercase font-bold text-muted-foreground">Ticket promedio mín ($)</label>
                  <Input
                    type="number"
                    min={0}
                    placeholder="0"
                    value={filterAvgTicketMin}
                    onChange={e => { setFilterAvgTicketMin(e.target.value); setPage(1) }}
                    className="h-9 rounded-lg text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] uppercase font-bold text-muted-foreground">Ticket promedio máx ($)</label>
                  <Input
                    type="number"
                    min={0}
                    placeholder="Sin límite"
                    value={filterAvgTicketMax}
                    onChange={e => { setFilterAvgTicketMax(e.target.value); setPage(1) }}
                    className="h-9 rounded-lg text-sm"
                  />
                </div>
              </div>
            </div>
          )}
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="flex items-center justify-center py-20">
              <Loader2 className="animate-spin h-8 w-8 text-primary" />
            </div>
          ) : members.length === 0 ? (
            <div className="py-20 text-center">
              <Users size={48} className="mx-auto text-muted-foreground/20 mb-4" />
              <p className="text-muted-foreground font-bold">No hay miembros registrados.</p>
              <p className="text-muted-foreground/60 text-sm mt-1">Activá el club y compartí el QR para captar clientes.</p>
            </div>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-6">Cliente</TableHead>
                    <TableHead>Contacto</TableHead>
                    <TableHead>Puntos</TableHead>
                    <TableHead>Cumpleaños</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead>Fuente</TableHead>
                    <TableHead>Pedidos</TableHead>
                    <TableHead>Total</TableHead>
                    <TableHead>Miembro desde</TableHead>
                    <TableHead className="pr-6"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {members.map((m: Member) => (
                    <TableRow key={m._id} className="hover:bg-muted/10">
                      <TableCell className="pl-6">
                        <div>
                          <p className="font-bold text-sm">{m.name}</p>
                          {m.notes && <p className="text-[10px] text-muted-foreground/60 truncate max-w-[150px]">{m.notes}</p>}
                        </div>
                      </TableCell>
                       <TableCell>
                         <p className="text-sm font-medium">{m.phone}</p>
                         <p className="text-xs text-muted-foreground">{m.email || '—'}</p>
                       </TableCell>
                       <TableCell>
                        <span className="font-bold text-sm text-amber-600">{(m.loyalty?.points ?? 0).toLocaleString('es-AR')}</span>
                      </TableCell>
                      <TableCell>
                         <span className="text-sm text-muted-foreground">
                           {m.birthDate ? formatDate(m.birthDate) : '—'}
                         </span>
                       </TableCell>
                       <TableCell>
                         <Badge className={cn('text-[9px] font-black uppercase tracking-widest border-2', STATUS_COLORS[m.status])}>
                           {m.status}
                         </Badge>
                       </TableCell>
                      <TableCell>
                        <Badge className={cn('text-[9px] font-bold border-2', SOURCE_ICONS[m.source])}>
                          {SOURCE_LABELS[m.source]}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <span className="font-bold text-sm">{m.cache?.totalOrders ?? 0}</span>
                      </TableCell>
                      <TableCell>
                        <span className="font-bold text-sm">{formatCurrency(m.cache?.totalSpent ?? 0)}</span>
                      </TableCell>
                      <TableCell>
                        <span className="text-sm text-muted-foreground">{formatDate(m.joinedAt)}</span>
                      </TableCell>
                      <TableCell className="pr-6">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="h-8 w-8 rounded-lg">
                              <MoreVertical size={16} />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuLabel className="text-[10px] uppercase tracking-widest text-muted-foreground/60">Acciones</DropdownMenuLabel>
                            <DropdownMenuItem onClick={() => openEdit(m)}>
                              <Eye size={14} className="mr-2" /> Ver / Editar
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => setHistoryMember({ memberId: m._id, memberName: m.name })}>
                              <History size={14} className="mr-2" /> Historial de Puntos
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={async () => {
                              if (!m.wallet?.publicId) { toast.error('Este miembro no tiene ID de cartera'); return }
                              try {
                                const res = await fetch(`/api/${tenantSlug}/loyalty/lookup?publicId=${encodeURIComponent(m.wallet.publicId)}${locationId ? `&locationId=${locationId}` : ''}`)
                                const data = await res.json()
                                if (!res.ok) throw new Error(data.error)
                                setScannedMember(data.member)
                                setEarnOrderTotal(0)
                                setEarnDirectPoints(0)
                                setEarnMode('orderTotal')
                                setEarnDialog(true)
                              } catch (err: any) {
                                toast.error(err.message)
                              }
                            }}>
                              <TrendingUp size={14} className="mr-2" /> Asignar puntos
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            {m.status === 'active' && (
                              <DropdownMenuItem onClick={() => handleUpdateStatus(m._id, 'inactive')}>
                                <UserX size={14} className="mr-2" /> Desactivar
                              </DropdownMenuItem>
                            )}
                            {m.status !== 'active' && (
                              <DropdownMenuItem onClick={() => handleUpdateStatus(m._id, 'active')}>
                                <UserCheck size={14} className="mr-2" /> Activar
                              </DropdownMenuItem>
                            )}
                            {m.status !== 'blocked' && (
                              <DropdownMenuItem onClick={() => handleUpdateStatus(m._id, 'blocked')}>
                                <UserX size={14} className="mr-2 text-destructive" /> Bloquear
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              onClick={async () => {
                                if (!confirm(`¿Re-emiter token para ${m.name}? El miembro debe validar su identidad por WhatsApp/teléfono ANTES de hacer click.`)) return
                                try {
                                  const res = await fetch(`/api/${tenantSlug}/admin/club-members/${m._id}/reissue-token`, { method: 'POST' })
                                  const data = await res.json()
                                  if (!res.ok) throw new Error(data.error)
                                  toast.success(`Token re-emitido para ${m.name}. Compartí el token por WhatsApp.`)
                                  // Show token in a prompt for admin to copy
                                  prompt('Token re-emitido. Copialo y compartilo por WhatsApp:', data.token)
                                } catch (err: any) {
                                  toast.error(err.message)
                                }
                              }}
                            >
                              <KeyRound size={14} className="mr-2" /> Re-emitir token
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => handleDelete(m._id)}
                              className="text-destructive focus:text-destructive"
                              disabled={deletingId === m._id}
                            >
                              <Trash2 size={14} className="mr-2" /> Eliminar
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              {totalPages > 1 && (
                <div className="flex items-center justify-center gap-2 p-4 border-t border-border/40">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage(p => p - 1)}
                    className="rounded-xl"
                  >
                    Anterior
                  </Button>
                  <span className="text-sm text-muted-foreground font-medium px-4">
                    {page} / {totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= totalPages}
                    onClick={() => setPage(p => p + 1)}
                    className="rounded-xl"
                  >
                    Siguiente
                  </Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {showAddForm && (
        <MemberFormDialog
          title="Agregar miembro"
          form={addForm}
          setForm={setAddForm}
          loading={addLoading}
          onSubmit={handleAddMember}
          onClose={() => setShowAddForm(false)}
        />
      )}

      {editingMember && (
        <MemberFormDialog
          title="Editar miembro"
          form={editForm}
          setForm={setEditForm}
          loading={editLoading}
          onSubmit={handleSaveEdit}
          onClose={() => setEditingMember(null)}
        />
      )}

      {historyMember && (
        <MemberTransactions
          memberId={historyMember.memberId}
          memberName={historyMember.memberName}
          tenantSlug={tenantSlug}
          open={!!historyMember}
          onClose={() => setHistoryMember(null)}
        />
      )}

      <Dialog open={importDialog} onOpenChange={setImportDialog}>
        <DialogContent className="max-w-lg rounded-[2rem]">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 flex items-center justify-center text-emerald-500">
                <FileSpreadsheet size={20} />
              </div>
              <DialogTitle>Importar desde CSV</DialogTitle>
            </div>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="text-sm text-muted-foreground">
              Pegá el contenido de tu archivo CSV. Debe incluir columnas: <strong>nombre</strong> y <strong>teléfono</strong>.
            </p>
            <textarea
              value={importText}
              onChange={e => setImportText(e.target.value)}
              placeholder="nombre,teléfono,email&#10;Juan Pérez,+5491112345678,juan@mail.com&#10;María García,+5491187654321,"
              rows={8}
              className="w-full bg-muted/40 border-2 border-border/60 focus:border-primary/40 rounded-xl px-4 py-3 text-sm font-mono outline-none transition-all resize-none"
            />
            {importResult && (
              <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
                <p className="text-sm font-bold text-emerald-600">
                  ✓ {importResult.imported} importados • {importResult.skipped} saltados
                </p>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setImportDialog(false)} className="rounded-xl">
              Cerrar
            </Button>
            <Button
              onClick={handleImport}
              disabled={importLoading || !importText.trim()}
              className="bg-emerald-500 hover:bg-emerald-600 text-white font-bold rounded-xl"
            >
              {importLoading ? <Loader2 className="animate-spin h-5 w-5 mr-2" /> : <Upload size={16} className="mr-2" />}
              Importar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={scanDialog} onOpenChange={(open) => {
        setScanDialog(open)
        if (!open) {
          setScanId('')
          setScanPhone('')
          setScannedMember(null)
          stopCamera()
        } else {
          requestAnimationFrame(() => startCamera())
        }
      }}>
        <DialogContent className="max-w-md rounded-[2.5rem] overflow-hidden p-0 border-none">
          <div className="bg-zinc-950 text-white p-8">
            <DialogHeader className="mb-8">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3 text-left">
                  <div className="w-10 h-10 rounded-2xl bg-white/10 flex items-center justify-center">
                    <QrCode size={20} className="text-amber-400" />
                  </div>
                  <div>
                    <DialogTitle className="text-lg font-bold text-white">Lector de Miembros</DialogTitle>
                    <p className="text-[10px] uppercase tracking-widest text-zinc-500 font-bold">Escaneo o ingreso manual</p>
                  </div>
                </div>
                <Button variant="ghost" size="icon" onClick={() => setScanDialog(false)} className="text-white hover:bg-white/10 rounded-xl flex-shrink-0">
                  <X size={20} />
                </Button>
              </div>
            </DialogHeader>

            {!scannedMember ? (
              <div className="space-y-6">
                {/* Scanner de QR — #reader siempre en DOM para que Html5Qrcode lo encuentre */}
                <div className="relative aspect-square rounded-3xl overflow-hidden bg-zinc-900">
                  <div id="reader" className={`w-full h-full ${cameraActive ? '' : 'invisible'}`} />
                  {!cameraActive && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-zinc-900">
                      <div className="w-20 h-20 mb-4 text-zinc-700">
                        <QrCode size={80} strokeWidth={1} />
                      </div>
                      <p className="text-sm text-zinc-500 font-medium px-8 text-center">
                        {cameraError || 'Cámara inactiva'}
                      </p>
                    </div>
                  )}
                  
                  {/* Botón de control de cámara */}
                  <Button
                    onClick={cameraActive ? stopCamera : startCamera}
                    className="absolute bottom-4 right-4 bg-zinc-800 hover:bg-zinc-700 text-white rounded-full p-3 shadow-xl z-10"
                    size="icon"
                  >
                    {cameraActive ? <CameraOff size={20} /> : <Camera size={20} />}
                  </Button>
                </div>

                {/* Input manual por ID */}
                <div className="space-y-2">
                  <label className="text-[10px] uppercase font-black tracking-widest text-zinc-500">ID de Miembro (TGO-XXXX...)</label>
                  <div className="flex gap-2">
                    <Input
                      value={scanId}
                      onChange={e => setScanId(e.target.value.toUpperCase())}
                      placeholder="TGO-..."
                      className="bg-zinc-900 border-zinc-800 focus:border-amber-500/50 h-12 rounded-xl font-mono text-center tracking-widest"
                    />
                    <Button
                      onClick={handleScan}
                      disabled={scanLoading || !scanId.trim()}
                      className="bg-amber-400 hover:bg-amber-500 text-zinc-950 font-black rounded-xl px-6 h-12 transition-all active:scale-95"
                    >
                      {scanLoading ? <Loader2 className="animate-spin h-5 w-5" /> : 'BUSCAR'}
                    </Button>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="flex-1 h-px bg-zinc-800" />
                  <span className="text-[10px] uppercase font-black tracking-widest text-zinc-600">o</span>
                  <div className="flex-1 h-px bg-zinc-800" />
                </div>

                {/* Input manual por teléfono */}
                <div className="space-y-2">
                  <label className="text-[10px] uppercase font-black tracking-widest text-zinc-500">Teléfono del cliente</label>
                  <div className="flex gap-2">
                    <Input
                      value={scanPhone}
                      onChange={e => setScanPhone(e.target.value)}
                      placeholder="+541160019734"
                      onKeyDown={e => e.key === 'Enter' && handleScanByPhone()}
                      className="bg-zinc-900 border-zinc-800 focus:border-amber-500/50 h-12 rounded-xl text-center font-mono tracking-widest"
                    />
                    <Button
                      onClick={handleScanByPhone}
                      disabled={scanLoading || !scanPhone.trim()}
                      className="bg-emerald-500 hover:bg-emerald-400 text-white font-black rounded-xl px-6 h-12 transition-all active:scale-95"
                    >
                      {scanLoading ? <Loader2 className="animate-spin h-5 w-5" /> : 'BUSCAR'}
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-6 animate-in zoom-in-95 duration-200">
                <div className="p-6 rounded-[2rem] bg-gradient-to-br from-zinc-800 to-zinc-900 border border-white/5 shadow-2xl relative overflow-hidden">
                  <div className="absolute -top-10 -right-10 w-40 h-40 bg-amber-400/10 blur-[80px]" />
                  
                  <div className="flex items-center gap-4 mb-6">
                    <div className="w-16 h-16 rounded-full bg-amber-400 flex items-center justify-center text-zinc-950 text-2xl font-black">
                      {scannedMember.name.charAt(0)}
                    </div>
                    <div>
                      <h4 className="text-xl font-black tracking-tight">{scannedMember.name}</h4>
                      <Badge className="bg-amber-400 text-zinc-950 border-none font-bold text-[9px] uppercase tracking-tighter">
                        Nivel {scannedMember.tier || 'Bronce'}
                      </Badge>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="p-4 rounded-2xl bg-black/20 border border-white/5">
                      <p className="text-[10px] uppercase font-bold text-zinc-500 mb-1">Puntos</p>
                      <p className="text-2xl font-black text-amber-400 tabular-nums">{scannedMember.points.toLocaleString('es-AR')}</p>
                    </div>
                    <div className="p-4 rounded-2xl bg-black/20 border border-white/5">
                      <p className="text-[10px] uppercase font-bold text-zinc-500 mb-1">Total pedidos</p>
                      <p className="text-2xl font-black tabular-nums">{scannedMember.totalOrders}</p>
                    </div>
                  </div>

                  <div className="mt-6 space-y-3">
                    <Button
                      onClick={() => {
                        setEarnOrderTotal(0)
                        setEarnDialog(true)
                      }}
                      className="w-full h-14 bg-emerald-500 hover:bg-emerald-400 text-white font-black uppercase tracking-widest rounded-2xl shadow-xl transition-all active:scale-95"
                    >
                      + Acumular puntos por compra
                    </Button>
                    <Button
                      onClick={() => {
                        setRedeemPoints(0)
                        setRedeemDialog(true)
                      }}
                      className="w-full h-14 bg-white text-zinc-950 hover:bg-zinc-100 font-black uppercase tracking-widest rounded-2xl shadow-xl transition-all active:scale-95"
                    >
                      Canjear Beneficio
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setScannedMember(null)
                        setScanId('')
                        setScanPhone('')
                        requestAnimationFrame(() => startCamera())
                      }}
                      className="w-full text-zinc-500 hover:text-white hover:bg-white/5 font-bold"
                    >
                      Escanear otro
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Diálogo de canje de puntos */}
      <Dialog open={redeemDialog} onOpenChange={(open) => {
        setRedeemDialog(open)
        if (!open) setRedeemPoints(0)
      }}>
        <DialogContent className="max-w-sm rounded-[2rem]">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-amber-500/10 flex items-center justify-center text-amber-500">
                <Star size={20} />
              </div>
              <DialogTitle>Canjear puntos</DialogTitle>
            </div>
          </DialogHeader>
          <div className="space-y-5 py-4">
            {scannedMember && (
              <div className="p-4 rounded-2xl bg-muted/30 border border-border/60">
                <p className="text-sm font-bold">{scannedMember.name}</p>
                <p className="text-2xl font-black text-amber-500 tabular-nums mt-1">
                  {scannedMember.points} puntos disponibles
                </p>
              </div>
            )}
            <div className="space-y-2">
              <label className="text-[10px] uppercase font-black tracking-widest text-muted-foreground/50">
                Puntos a canjear
              </label>
              <Input
                type="number"
                min={1}
                max={scannedMember?.points ?? 0}
                value={redeemPoints || ''}
                onChange={e => setRedeemPoints(Math.max(0, parseInt(e.target.value) || 0))}
                placeholder="Ingresá la cantidad..."
                className="h-12 rounded-xl text-lg font-bold text-center"
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button
              variant="ghost"
              onClick={() => { setRedeemDialog(false); setRedeemPoints(0) }}
              className="flex-1 rounded-xl h-11 font-bold"
            >
              Cancelar
            </Button>
            <Button
              onClick={handleRedeem}
              disabled={redeemLoading || redeemPoints <= 0 || redeemPoints > (scannedMember?.points ?? 0)}
              className="flex-1 bg-amber-500 hover:bg-amber-600 text-white font-black uppercase tracking-widest rounded-xl h-11"
            >
              {redeemLoading ? <Loader2 className="animate-spin h-5 w-5" /> : 'Canjear'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Diálogo de acumular puntos por compra presencial */}
      <Dialog open={earnDialog} onOpenChange={(open) => {
        setEarnDialog(open)
        if (!open) { setEarnOrderTotal(0); setEarnDirectPoints(0); setEarnMode('orderTotal') }
      }}>
        <DialogContent className="max-w-sm rounded-[2rem]">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 flex items-center justify-center text-emerald-500">
                <TrendingUp size={20} />
              </div>
              <DialogTitle>Acumular puntos</DialogTitle>
            </div>
          </DialogHeader>
          <div className="space-y-5 py-4">
            {scannedMember && (
              <div className="p-4 rounded-2xl bg-muted/30 border border-border/60">
                <p className="text-sm font-bold">{scannedMember.name}</p>
                <p className="text-2xl font-black text-emerald-500 tabular-nums mt-1">
                  {scannedMember.points} puntos actuales
                </p>
              </div>
            )}

            {/* Toggle de modo */}
            <div className="flex rounded-xl bg-muted/40 border border-border/60 p-1">
              <button
                onClick={() => setEarnMode('orderTotal')}
                className={cn(
                  "flex-1 py-2 text-xs font-bold rounded-lg transition-all",
                  earnMode === 'orderTotal' ? "bg-white text-foreground shadow-sm" : "text-muted-foreground"
                )}
              >
                Por monto ($)
              </button>
              <button
                onClick={() => setEarnMode('directPoints')}
                className={cn(
                  "flex-1 py-2 text-xs font-bold rounded-lg transition-all",
                  earnMode === 'directPoints' ? "bg-white text-foreground shadow-sm" : "text-muted-foreground"
                )}
              >
                Puntos directos
              </button>
            </div>

            {earnMode === 'orderTotal' ? (
              <div className="space-y-2">
                <label className="text-[10px] uppercase font-black tracking-widest text-muted-foreground/50">
                  Monto de la compra ($)
                </label>
                <Input
                  type="number"
                  min={1}
                  step="0.01"
                  value={earnOrderTotal || ''}
                  onChange={e => setEarnOrderTotal(Math.max(0, parseFloat(e.target.value) || 0))}
                  placeholder="Ej: 1500"
                  className="h-12 rounded-xl text-lg font-bold text-center"
                />
              </div>
            ) : (
              <div className="space-y-2">
                <label className="text-[10px] uppercase font-black tracking-widest text-muted-foreground/50">
                  Cantidad de puntos
                </label>
                <Input
                  type="number"
                  min={1}
                  value={earnDirectPoints || ''}
                  onChange={e => setEarnDirectPoints(Math.max(0, parseInt(e.target.value) || 0))}
                  placeholder="Ej: 100"
                  className="h-12 rounded-xl text-lg font-bold text-center"
                />
              </div>
            )}

            {earnMode === 'orderTotal' && earnOrderTotal > 0 && pointsConfig?.enabled && (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200">
                <div className="flex justify-between items-center">
                  <span className="text-sm font-semibold text-emerald-800">Puntos a sumar:</span>
                  <span className="text-2xl font-black text-emerald-600">
                    +{calcEarnPreview(earnOrderTotal)}
                  </span>
                </div>
                {earnOrderTotal < (pointsConfig.minOrderForPoints || 0) && (
                  <p className="text-xs text-emerald-600/70 mt-2 font-medium">
                    Monto mínimo para puntos: ${pointsConfig.minOrderForPoints}
                  </p>
                )}
              </div>
            )}
            {earnMode === 'directPoints' && earnDirectPoints > 0 && (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200">
                <div className="flex justify-between items-center">
                  <span className="text-sm font-semibold text-emerald-800">Puntos a sumar:</span>
                  <span className="text-2xl font-black text-emerald-600">
                    +{earnDirectPoints}
                  </span>
                </div>
              </div>
            )}
            {!pointsConfig?.enabled && earnMode === 'orderTotal' && (
              <p className="text-sm text-muted-foreground text-center">
                El sistema de puntos no está activado
              </p>
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button
              variant="ghost"
              onClick={() => { setEarnDialog(false); setEarnOrderTotal(0); setEarnDirectPoints(0); setEarnMode('orderTotal') }}
              className="flex-1 rounded-xl h-11 font-bold"
            >
              Cancelar
            </Button>
            <Button
              onClick={handleEarn}
              disabled={earnLoading || (earnMode === 'orderTotal' && (earnOrderTotal <= 0 || !pointsConfig?.enabled)) || (earnMode === 'directPoints' && earnDirectPoints <= 0)}
              className="flex-1 bg-emerald-500 hover:bg-emerald-600 text-white font-black uppercase tracking-widest rounded-xl h-11"
            >
              {earnLoading ? <Loader2 className="animate-spin h-5 w-5" /> : 'Acumular'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── WhatsApp Reward Advance Dialog ─────────────────────────── */}
      <WhatsappRewardAdvanceDialog
        open={sosDialog}
        onOpenChange={setSosDialog}
        tenantSlug={tenantSlug}
        apiPath="tenant"
        defaultMessageType="admin"
      />
    </div>
  )
}

function StatCard({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: string | number; sub: string }) {
  return (
    <Card className="bg-card border-2 border-border/60 rounded-[2rem] overflow-hidden">
      <CardContent className="p-6">
        <div className="flex items-start justify-between mb-3">
          <div className="w-10 h-10 rounded-2xl bg-muted flex items-center justify-center">
            {icon}
          </div>
        </div>
        <p className="text-2xl font-black tracking-tight">{value}</p>
        <p className="text-[10px] text-muted-foreground/60 uppercase font-bold tracking-widest mt-1">{label}</p>
        <p className="text-[10px] text-muted-foreground/40 mt-0.5">{sub}</p>
      </CardContent>
    </Card>
  )
}

function MemberFormDialog({
  title,
  form,
  setForm,
  loading,
  onSubmit,
  onClose,
}: {
  title: string
  form: { name: string; phone?: string; email: string; birthDate: string; notes: string }
  setForm: (f: any) => void
  loading: boolean
  onSubmit: (e: React.FormEvent) => void
  onClose: () => void
}) {
  const inputCls = "w-full bg-muted/40 border-2 border-border/60 focus:border-primary/40 h-11 rounded-xl px-4 text-sm font-medium outline-none transition-all"
  const labelCls = "text-[10px] uppercase font-black tracking-[0.2em] text-muted-foreground/50 mb-2 block"

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md rounded-[2rem]">
        <DialogHeader>
          <div className="flex items-center justify-between">
            <DialogTitle>{title}</DialogTitle>
            <Button variant="ghost" size="icon" onClick={onClose} className="rounded-xl h-8 w-8">
              <X size={16} />
            </Button>
          </div>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-5 py-4">
          <div className="space-y-2">
            <label className={labelCls}>Nombre *</label>
            <input
              required
              value={form.name}
              onChange={e => setForm((f: any) => ({ ...f, name: e.target.value }))}
              placeholder="Ej: Juan Pérez"
              className={inputCls}
            />
          </div>
          <div className="space-y-2">
            <label className={labelCls}>Teléfono</label>
            <input
              value={form.phone}
              onChange={e => setForm((f: any) => ({ ...f, phone: e.target.value }))}
              placeholder="Ej: +541160019734"
              className={inputCls}
            />
            <p className="text-[9px] text-muted-foreground/60 italic font-medium">
              Argentina: Usar +54 seguido de área y número (Sin el 9 ni el 0). Ej: +541160019734
            </p>
          </div>
          <div className="space-y-2">
            <label className={labelCls}>Email</label>
            <input
              type="email"
              value={form.email}
              onChange={e => setForm((f: any) => ({ ...f, email: e.target.value }))}
              placeholder="Ej: juan@mail.com"
              className={inputCls}
            />
          </div>
          <div className="space-y-2">
            <label className={labelCls}>Fecha de nacimiento</label>
            <input
              type="date"
              value={form.birthDate}
              onChange={e => setForm((f: any) => ({ ...f, birthDate: e.target.value }))}
              max={new Date(Date.now() - 13 * 365 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]}
              min={new Date(Date.now() - 120 * 365 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]}
              className={inputCls}
            />
          </div>
          <div className="space-y-2">
            <label className={labelCls}>Nota interna</label>
            <textarea
              value={form.notes}
              onChange={e => setForm((f: any) => ({ ...f, notes: e.target.value }))}
              placeholder="Nota opcional para uso interno..."
              rows={2}
              className="w-full bg-muted/40 border-2 border-border/60 focus:border-primary/40 rounded-xl px-4 py-3 text-sm font-medium outline-none transition-all resize-none"
            />
          </div>
          <div className="flex gap-3 pt-2">
            <Button type="button" variant="ghost" onClick={onClose} className="flex-1 rounded-xl h-11 font-bold">
              Cancelar
            </Button>
            <Button type="submit" disabled={loading} className="flex-1 bg-primary hover:bg-primary/90 text-white font-black uppercase tracking-widest rounded-xl h-11">
              {loading ? <Loader2 className="animate-spin h-5 w-5" /> : 'Guardar'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
