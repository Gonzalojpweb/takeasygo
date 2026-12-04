'use client'

import { useState, useEffect } from 'react'
import { Plus, Edit2, Trash2, Megaphone, CheckCircle2, Clock, Info, Users, ChevronDown, ChevronUp, ShieldCheck, Eye, Sparkles, LayoutTemplate } from 'lucide-react'
import AnnouncementGuideModal from '@/components/announcements/AnnouncementGuide'
import { ANNOUNCEMENT_TEMPLATES, parseGuide, type AnnouncementGuide } from '@/lib/announcements/guide'
import { toast } from 'sonner'
import { format } from 'date-fns'
import { es } from 'date-fns/locale'
import { cn } from '@/lib/utils'

interface Acceptance {
  userId: string
  acceptedAt: string
  userName?: string
  userEmail?: string
}

interface Announcement {
  _id: string
  title: string
  content: string
  type: 'feature' | 'update' | 'alert' | 'maintenance'
  status: 'draft' | 'published'
  publishedAt?: string
  targetPlans: string[]
  readBy: string[]
  acceptances: Acceptance[]
  requiresConsent: boolean
  createdAt: string
  guide?: unknown
  templateKey?: string | null
}

const TYPE_LABELS = {
  feature: { label: 'Nueva Función', color: 'bg-indigo-100 text-indigo-700' },
  update: { label: 'Actualización', color: 'bg-blue-100 text-blue-700' },
  alert: { label: 'Alerta', color: 'bg-red-100 text-red-700' },
  maintenance: { label: 'Mantenimiento', color: 'bg-amber-100 text-amber-700' }
}

export default function AnnouncementsPage() {
  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  const [loading, setLoading] = useState(true)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [acceptanceDetails, setAcceptanceDetails] = useState<Acceptance[]>([])
  const [loadingDetails, setLoadingDetails] = useState(false)
  
  // Form state
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [type, setType] = useState<Announcement['type']>('update')
  const [status, setStatus] = useState<Announcement['status']>('draft')
  const [requiresConsent, setRequiresConsent] = useState(false)
  const [saving, setSaving] = useState(false)
  // 04/12/2026: anuncios con guía paso a paso desde plantillas.
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [creatingTpl, setCreatingTpl] = useState<string | null>(null)
  const [preview, setPreview] = useState<{ title: string; guide: AnnouncementGuide } | null>(null)

  async function createFromTemplate(key: string) {
    setCreatingTpl(key)
    try {
      const res = await fetch('/api/superadmin/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateKey: key }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      toast.success('Borrador creado: revisalo con «Vista previa» y publicalo desde Editar')
      setTemplatesOpen(false)
      fetchAnnouncements()
    } catch (err) {
      toast.error((err as Error).message || 'No se pudo crear el borrador')
    } finally {
      setCreatingTpl(null)
    }
  }

  useEffect(() => {
    fetchAnnouncements()
  }, [])

  async function fetchAnnouncements() {
    try {
      const res = await fetch('/api/superadmin/announcements')
      const data = await res.json()
      if (res.ok) {
        setAnnouncements(data.announcements)
      } else {
        toast.error(data.error)
      }
    } catch (err) {
      toast.error('Error al cargar anuncios')
    } finally {
      setLoading(false)
    }
  }

  function openModal(ann?: Announcement) {
    if (ann) {
      setEditingId(ann._id)
      setTitle(ann.title)
      setContent(ann.content)
      setType(ann.type)
      setStatus(ann.status)
      setRequiresConsent(ann.requiresConsent ?? false)
    } else {
      setEditingId(null)
      setTitle('')
      setContent('')
      setType('update')
      setStatus('draft')
      setRequiresConsent(false)
    }
    setIsModalOpen(true)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)

    const payload = { title, content, type, status, targetPlans: [], requiresConsent }
    const url = editingId ? `/api/superadmin/announcements/${editingId}` : '/api/superadmin/announcements'
    const method = editingId ? 'PUT' : 'POST'

    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })

      if (res.ok) {
        toast.success(editingId ? 'Anuncio actualizado' : 'Anuncio creado')
        setIsModalOpen(false)
        fetchAnnouncements()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Error al guardar')
      }
    } catch (err) {
      toast.error('Error de red')
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('¿Estás seguro de eliminar este anuncio?')) return

    try {
      const res = await fetch(`/api/superadmin/announcements/${id}`, { method: 'DELETE' })
      if (res.ok) {
        toast.success('Anuncio eliminado')
        setAnnouncements(prev => prev.filter(a => a._id !== id))
      } else {
        toast.error('Error al eliminar')
      }
    } catch (err) {
      toast.error('Error de red')
    }
  }

  async function toggleAcceptances(ann: Announcement) {
    if (expandedId === ann._id) {
      setExpandedId(null)
      setAcceptanceDetails([])
      return
    }

    setExpandedId(ann._id)
    setLoadingDetails(true)

    try {
      const res = await fetch(`/api/superadmin/announcements/${ann._id}/acceptances`)
      const data = await res.json()
      if (res.ok) {
        setAcceptanceDetails(data.acceptances || [])
      } else {
        setAcceptanceDetails([])
        toast.error('Error al cargar detalles')
      }
    } catch {
      setAcceptanceDetails([])
    } finally {
      setLoadingDetails(false)
    }
  }

  if (loading) {
    return <div className="p-8 text-center text-zinc-500">Cargando...</div>
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Megaphone className="text-zinc-400" />
            Novedades del Sistema
          </h1>
          <p className="text-zinc-500 text-sm mt-1">
            Gestiona los comunicados y "Release Notes" que verán los restaurantes.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setTemplatesOpen(v => !v)}
            className="border border-zinc-200 bg-white text-zinc-800 px-4 py-2 rounded-xl text-sm font-medium hover:bg-zinc-50 transition flex items-center gap-2"
          >
            <LayoutTemplate size={16} />
            Anuncio con guía
          </button>
          <button
            onClick={() => openModal()}
            className="bg-zinc-900 text-white px-4 py-2 rounded-xl text-sm font-medium hover:bg-zinc-800 transition flex items-center gap-2"
          >
            <Plus size={16} />
            Nuevo Anuncio
          </button>
        </div>
      </div>

      {templatesOpen && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-5">
          <h2 className="flex items-center gap-2 text-base font-bold text-zinc-900"><Sparkles size={16} className="text-indigo-500" /> Anuncios con guía paso a paso</h2>
          <p className="mt-1 text-sm text-zinc-500">
            Se abren en pantalla completa para los administradores y encargados, aunque ya tengan la sesión iniciada (se revisa cada minuto), y terminan con «Entendido, acepto». Se crean como borrador: revisalos con la vista previa y publicalos desde Editar.
          </p>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {ANNOUNCEMENT_TEMPLATES.map(tpl => {
              const exists = announcements.some(a => a.templateKey === tpl.key)
              return (
                <div key={tpl.key} className="flex flex-col rounded-xl border border-zinc-200 p-4">
                  <div className="flex items-center gap-2">
                    <span className="h-3 w-3 rounded-full" style={{ background: tpl.guide.accent }} />
                    <p className="font-semibold text-zinc-900">{tpl.name}</p>
                  </div>
                  <p className="mt-1 text-sm text-zinc-500">{tpl.description}</p>
                  <p className="mt-3 text-xs font-bold uppercase tracking-wide text-zinc-400">Antes de publicar</p>
                  <ul className="mt-1 space-y-1">
                    {tpl.beforePublishing.map((b, i) => (
                      <li key={i} className="flex gap-2 text-xs text-zinc-600"><CheckCircle2 size={13} className="mt-0.5 shrink-0 text-amber-500" />{b}</li>
                    ))}
                  </ul>
                  <div className="mt-4 flex gap-2 pt-1">
                    <button onClick={() => setPreview({ title: tpl.title, guide: tpl.guide })} className="flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:bg-zinc-50">
                      <Eye size={13} /> Vista previa
                    </button>
                    <button
                      onClick={() => createFromTemplate(tpl.key)}
                      disabled={creatingTpl === tpl.key}
                      className="flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
                    >
                      <Plus size={13} /> {creatingTpl === tpl.key ? 'Creando…' : exists ? 'Crear otro borrador' : 'Crear borrador'}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-zinc-200 overflow-hidden">
        {announcements.length === 0 ? (
          <div className="p-12 text-center text-zinc-500">
            No hay anuncios creados.
          </div>
        ) : (
          <table className="w-full text-sm text-left">
            <thead className="bg-zinc-50 text-zinc-500 text-xs uppercase border-b border-zinc-200">
              <tr>
                <th className="px-6 py-4 font-medium">Anuncio</th>
                <th className="px-6 py-4 font-medium">Estado</th>
                <th className="px-6 py-4 font-medium">Lecturas</th>
                <th className="px-6 py-4 font-medium">Fecha</th>
                <th className="px-6 py-4 font-medium text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {announcements.map(ann => (
                <>
                  <tr key={ann._id} className="hover:bg-zinc-50/50 transition">
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <span className={cn('px-2 py-1 rounded-md text-[10px] font-bold uppercase tracking-wider', TYPE_LABELS[ann.type].color)}>
                          {TYPE_LABELS[ann.type].label}
                        </span>
                        <span className="font-medium text-zinc-900">{ann.title}</span>
                        {ann.requiresConsent && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-100 text-orange-700 flex items-center gap-1">
                            <ShieldCheck size={10} /> Consentimiento
                          </span>
                        )}
                        {ann.guide ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-700 flex items-center gap-1">
                            <Sparkles size={10} /> Guía
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      {ann.status === 'published' ? (
                        <span className="flex items-center gap-1.5 text-green-600 text-xs font-medium">
                          <CheckCircle2 size={14} /> Publicado
                        </span>
                      ) : (
                        <span className="flex items-center gap-1.5 text-amber-600 text-xs font-medium">
                          <Clock size={14} /> Borrador
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-zinc-500">
                      <button
                        onClick={() => toggleAcceptances(ann)}
                        className="flex items-center gap-1.5 hover:text-indigo-600 transition cursor-pointer"
                      >
                        <Users size={14} /> {ann.readBy?.length || 0}
                        {expandedId === ann._id ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                      </button>
                    </td>
                    <td className="px-6 py-4 text-zinc-500 whitespace-nowrap">
                      {format(new Date(ann.createdAt), "d MMM, yyyy", { locale: es })}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex justify-end gap-2">
                        {(() => {
                          const g = parseGuide(ann.guide)
                          return g ? (
                            <button onClick={() => setPreview({ title: ann.title, guide: g })} title="Vista previa" className="p-2 text-zinc-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition">
                              <Eye size={16} />
                            </button>
                          ) : null
                        })()}
                        <button onClick={() => openModal(ann)} className="p-2 text-zinc-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition">
                          <Edit2 size={16} />
                        </button>
                        <button onClick={() => handleDelete(ann._id)} className="p-2 text-zinc-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition">
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                  {expandedId === ann._id && (
                    <tr key={`${ann._id}-details`}>
                      <td colSpan={5} className="px-6 py-4 bg-zinc-50">
                        {loadingDetails ? (
                          <div className="text-center text-zinc-400 text-xs py-2">Cargando detalles...</div>
                        ) : acceptanceDetails.length === 0 ? (
                          <div className="text-center text-zinc-400 text-xs py-2">Sin lecturas registradas aún</div>
                        ) : (
                          <div className="space-y-2">
                            <div className="text-xs font-bold text-zinc-500 uppercase tracking-wider mb-2">
                              Usuarios que aceptaron ({acceptanceDetails.length})
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                              {acceptanceDetails.map((acc, i) => (
                                <div key={i} className="flex items-center gap-3 bg-white rounded-lg p-3 border border-zinc-200">
                                  <div className="w-8 h-8 rounded-full bg-green-100 flex items-center justify-center text-green-600 text-xs font-bold">
                                    {acc.userName?.[0] || acc.userEmail?.[0]?.toUpperCase() || '?'}
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <div className="text-xs font-medium text-zinc-900 truncate">{acc.userName || 'Sin nombre'}</div>
                                    <div className="text-[10px] text-zinc-400 truncate">{acc.userEmail}</div>
                                    <div className="text-[10px] text-green-600 font-medium">
                                      {acc.acceptedAt ? format(new Date(acc.acceptedAt), "d MMM yyyy, HH:mm", { locale: es }) : 'Sin fecha'}
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-xl">
            <div className="p-6 border-b border-zinc-100 flex justify-between items-center sticky top-0 bg-white">
              <h2 className="text-xl font-bold">
                {editingId ? 'Editar Anuncio' : 'Crear Nuevo Anuncio'}
              </h2>
              <button onClick={() => setIsModalOpen(false)} className="text-zinc-400 hover:text-zinc-600">✕</button>
            </div>
            
            <form onSubmit={handleSubmit} className="p-6 space-y-5">
              <div>
                <label className="block text-sm font-medium text-zinc-700 mb-1">Título</label>
                <input
                  required
                  type="text"
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  className="w-full border border-zinc-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-zinc-400"
                  placeholder="Ej: Nuevas métricas en Dashboard"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-zinc-700 mb-1">Tipo de Anuncio</label>
                  <select
                    value={type}
                    onChange={e => setType(e.target.value as Announcement['type'])}
                    className="w-full border border-zinc-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-zinc-400"
                  >
                    <option value="feature">Nueva Función</option>
                    <option value="update">Actualización General</option>
                    <option value="alert">Alerta / Aviso</option>
                    <option value="maintenance">Mantenimiento</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-zinc-700 mb-1">Estado</label>
                  <select
                    value={status}
                    onChange={e => setStatus(e.target.value as Announcement['status'])}
                    className="w-full border border-zinc-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-zinc-400"
                  >
                    <option value="draft">Borrador (Oculto)</option>
                    <option value="published">Publicado (Visible)</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-3 p-4 bg-orange-50 border border-orange-200 rounded-xl">
                <input
                  type="checkbox"
                  id="requiresConsent"
                  checked={requiresConsent}
                  onChange={e => setRequiresConsent(e.target.checked)}
                  className="w-4 h-4 rounded border-orange-300 text-orange-600 focus:ring-orange-500"
                />
                <div>
                  <label htmlFor="requiresConsent" className="text-sm font-medium text-orange-800 cursor-pointer">
                    Requiere aceptación obligatoria
                  </label>
                  <p className="text-xs text-orange-600 mt-0.5">
                    El admin no puede cerrar el banner sin hacer clic en "He leído y acepto". Se registra fecha y usuario.
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-zinc-700 mb-1">
                  Contenido (HTML permitido)
                </label>
                <div className="bg-blue-50 text-blue-800 text-xs p-3 rounded-lg mb-2 flex gap-2">
                  <Info size={14} className="shrink-0 mt-0.5" />
                  <p>Puedes usar etiquetas HTML básicas como &lt;b&gt;, &lt;ul&gt;, &lt;li&gt;, o enlaces &lt;a href="..."&gt; para darle formato al texto.</p>
                </div>
                <textarea
                  required
                  value={content}
                  onChange={e => setContent(e.target.value)}
                  rows={8}
                  className="w-full border border-zinc-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-zinc-400 font-mono"
                  placeholder="<p>Estamos emocionados de anunciar...</p>"
                />
              </div>

              <div className="pt-4 border-t border-zinc-100 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-5 py-2.5 text-sm font-medium text-zinc-600 hover:bg-zinc-100 rounded-xl transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2.5 text-sm font-bold text-white bg-zinc-900 hover:bg-zinc-800 rounded-xl transition disabled:opacity-50"
                >
                  {saving ? 'Guardando...' : 'Guardar Anuncio'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {preview && (
        <AnnouncementGuideModal title={preview.title} guide={preview.guide} onClose={() => setPreview(null)} />
      )}
    </div>
  )
}
