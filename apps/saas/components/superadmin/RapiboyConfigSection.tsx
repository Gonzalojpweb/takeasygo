'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Save, Eye, EyeOff } from 'lucide-react'

// ─── Rapiboy Config Section (Superadmin) ─────────────────────────────────────
//
// Panel de configuración de Rapiboy para el superadmin.
// Solo el superadmin puede editar estos campos (no el admin del restaurante).
// Se integra en el panel de superadmin > tenants > sedes.

interface RapiboyConfig {
  enabled: boolean
  apiToken: string
  environment: 'production' | 'uat'
  margen: number
  codigoPlataforma: string
  webhookSecret: string
  transferBufferPercentage: number
  /** Habilitar transferencia para envíos Rapiboy (por defecto solo Mercado Pago). */
  allowTransfer?: boolean
}

interface Props {
  tenantSlug: string
  locationId: string
  initialConfig: RapiboyConfig
  onSave?: () => void
}

export default function RapiboyConfigSection({ tenantSlug, locationId, initialConfig, onSave }: Props) {
  const [config, setConfig] = useState<RapiboyConfig>(initialConfig)
  const [loading, setLoading] = useState(false)
  const [showApiToken, setShowApiToken] = useState(false)
  const [showWebhookSecret, setShowWebhookSecret] = useState(false)
  const [origin, setOrigin] = useState('https://takeasygo.com')
  useEffect(() => { setOrigin(window.location.origin) }, [])

  async function handleSave() {
    setLoading(true)
    try {
      const res = await fetch(`/api/${tenantSlug}/locations/${locationId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rapiboyConfig: config }),
      })
      if (!res.ok) throw new Error('Error saving')
      toast.success('Configuración de Rapiboy guardada')
      onSave?.()
    } catch {
      toast.error('Error al guardar la configuración de Rapiboy')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="rounded-xl border border-zinc-800 p-4 mt-4">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3 className="text-sm font-bold text-white">Rapiboy — Envíos OnDemand</h3>
          <p className="text-xs text-zinc-500 mt-0.5">
            Configuración por sede. Solo visible para superadmin.
          </p>
        </div>
        <label className="relative inline-flex items-center cursor-pointer">
          <input
            type="checkbox"
            checked={config.enabled}
            onChange={(e) => setConfig(p => ({ ...p, enabled: e.target.checked }))}
            className="sr-only peer"
          />
          <div className="w-9 h-5 bg-zinc-700 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-500"></div>
        </label>
      </div>

      {config.enabled && (
        <div className="space-y-3">
          {/* Environment */}
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1">Ambiente</label>
            <select
              value={config.environment}
              onChange={(e) => setConfig(p => ({ ...p, environment: e.target.value as 'production' | 'uat' }))}
              className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white"
            >
              <option value="uat">UAT (Pruebas)</option>
              <option value="production">Producción</option>
            </select>
          </div>

          {/* Medios de pago con Rapiboy */}
          <div className="rounded-lg border border-zinc-700 p-3">
            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <span>
                <span className="block text-xs font-semibold text-white">Permitir transferencia en envíos Rapiboy</span>
                <span className="block text-[10px] text-zinc-500 mt-0.5">
                  Apagado: los envíos Rapiboy de esta sede solo se pagan con Mercado Pago. Encendelo cuando el comercio tenga buena referencia de pagos del saldo semanal. El efectivo nunca va con Rapiboy.
                </span>
              </span>
              <input
                type="checkbox"
                checked={config.allowTransfer === true}
                onChange={(e) => setConfig(p => ({ ...p, allowTransfer: e.target.checked }))}
                className="mt-0.5 h-4 w-4 accent-emerald-500"
              />
            </label>
          </div>

          {/* API Token */}
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1">API Token</label>
            <div className="relative">
              <input
                type={showApiToken ? 'text' : 'password'}
                value={config.apiToken}
                onChange={(e) => setConfig(p => ({ ...p, apiToken: e.target.value }))}
                className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 pr-10 text-sm text-white"
                placeholder="Token de Rapiboy"
              />
              <button
                type="button"
                onClick={() => setShowApiToken(!showApiToken)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white"
              >
                {showApiToken ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </div>

          {/* Codigo Plataforma */}
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1">Código Plataforma</label>
            <input
              type="text"
              value={config.codigoPlataforma}
              onChange={(e) => setConfig(p => ({ ...p, codigoPlataforma: e.target.value }))}
              className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white"
              placeholder="Código fijo de TakeasyGO en Rapiboy"
            />
          </div>

          {/* Margen */}
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1">
              Margen de envío TakeasyGO (% sobre el costo de Rapiboy)
            </label>
            <input
              type="number"
              value={config.margen}
              onChange={(e) => setConfig(p => ({ ...p, margen: parseFloat(e.target.value) || 0 }))}
              className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white"
              min={0}
              step={1}
            />
            <p className="text-[10px] text-zinc-600 mt-1">
              Se suma al precio de Rapiboy en todos los medios de pago. TakeasyGO le paga el viaje a Rapiboy y se queda con el envío entero (Mercado Pago o transferencia; los envíos Rapiboy no aceptan efectivo). Ni el comercio ni el cliente ven este %: solo ven «Envío» / «Envíos».
            </p>
          </div>

          {/* Transfer Buffer Percentage */}
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1">
              Colchón (% sobre costo Rapiboy, todos los medios)
            </label>
            <input
              type="number"
              value={config.transferBufferPercentage}
              onChange={(e) => setConfig(p => ({ ...p, transferBufferPercentage: parseFloat(e.target.value) || 1.5 }))}
              className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-white"
              min={0}
              max={10}
              step={0.1}
            />
            <p className="text-[10px] text-zinc-600 mt-1">
              Se suma al envío en todos los medios de pago y es de TakeasyGO. Default: 1.5%. Cubre subas de Rapiboy al pedir el repartidor.
            </p>
          </div>

          {/* Webhook Secret */}
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1">Webhook Secret</label>
            <div className="relative">
              <input
                type={showWebhookSecret ? 'text' : 'password'}
                value={config.webhookSecret}
                onChange={(e) => setConfig(p => ({ ...p, webhookSecret: e.target.value }))}
                className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 pr-10 text-sm text-white"
                placeholder="Secret para validar webhooks"
              />
              <button
                type="button"
                onClick={() => setShowWebhookSecret(!showWebhookSecret)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white"
              >
                {showWebhookSecret ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
            <p className="text-[10px] text-zinc-500 mt-1">
              URL para darle a Rapiboy:{' '}
              <span className="font-mono text-zinc-300 break-all">
                {origin}/api/webhooks/rapiboy/{tenantSlug}
              </span>
              . El secreto va en el header <span className="font-mono">X-Rapiboy-Secret</span> (o{' '}
              <span className="font-mono">Authorization: Bearer</span>). Si Rapiboy solo admite una URL, agregar{' '}
              <span className="font-mono">?token=&lt;secreto&gt;</span>.
            </p>
          </div>

          {/* Save button */}
          <button
            onClick={handleSave}
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold py-2 rounded-lg transition-colors disabled:opacity-50"
          >
            <Save size={14} />
            {loading ? 'Guardando...' : 'Guardar configuración'}
          </button>
        </div>
      )}
    </div>
  )
}
