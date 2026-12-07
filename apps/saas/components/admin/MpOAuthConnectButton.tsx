'use client'

import { useState } from 'react'
import { Zap, CheckCircle2, AlertCircle, ExternalLink, RefreshCw } from 'lucide-react'

interface Props {
  tenantSlug: string
  isConnected: boolean
  authorizedAt?: string | null
  /** 07/12/2026: cuenta de mpAccounts a la que va el split. Sin esto, va a la activa. */
  accountId?: string | null
  /** Nombre de la cuenta (para el texto). */
  accountLabel?: string | null
}

// Traduce el reason= que manda el callback a un mensaje accionable.
export function reasonMsg(reason: string | null): string {
  switch (reason) {
    case 'no_session':
      return 'Tu sesión no se mantuvo al volver de MercadoPago. Volvé a entrar en otra pestaña y reintentá.'
    case 'bad_state':
      return 'El enlace de autorización expiró (dura 10 minutos). Volvé a intentarlo.'
    case 'mp_denied':
      return 'Autorización cancelada o rechazada en MercadoPago.'
    case 'missing_code_or_state':
      return 'MercadoPago devolvió la autorización incompleta. Volvé a intentarlo.'
    case 'tenant_mismatch':
      return 'La sesión pertenece a otro comercio. Entrá con la cuenta correcta.'
    case 'no_credentials':
      return 'Faltan credenciales OAuth de MercadoPago en la plataforma (las carga el superadmin).'
    case 'exchange_failed':
      return 'MercadoPago rechazó la autorización: la Redirect URI registrada en MP debe coincidir exactamente con la de la plataforma (https://www.takeasygo.com/api/mp-oauth/callback).'
    case 'exchange_network_error':
      return 'Sin conexión con MercadoPago. Volvé a intentarlo.'
    case 'no_access_token':
      return 'MercadoPago no devolvió el token de acceso. Volvé a intentarlo.'
    case 'db_save_failed':
      return 'Error guardando la autorización. Reintentá en unos minutos.'
    case 'user_id_mismatch':
      return 'Iniciaste sesión en MercadoPago con otra cuenta. Cerrá sesión en MercadoPago y autorizá con la MISMA cuenta de esas credenciales. No se cambió nada.'
    case 'user_id_conflict':
      return 'Esa cuenta de MercadoPago ya está conectada a otro comercio de TakeasyGO. Escribinos.'
    case 'link_invalid':
      return 'El link de autorización ya se usó o venció. Pedile uno nuevo a TakeasyGO.'
    case 'encrypt_failed':
      return 'No se pudo guardar la autorización de forma segura. No se cambió nada; reintentá en unos minutos.'
    default:
      return 'No se pudo autorizar el Split de Pagos. Volvé a intentarlo.'
  }
}

export default function MpOAuthConnectButton({ tenantSlug, isConnected: initialConnected, authorizedAt, accountId, accountLabel }: Props) {
  const [connecting, setConnecting] = useState(false)

  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  // El resultado de la autorización (?mp_oauth=) lo muestra MercadoPagoSettings,
  // que siempre está en pantalla (este botón puede no estarlo).
  const connected = initialConnected

  const handleConnect = () => {
    setConnecting(true)
    setErrorMsg(null)
    // Redirect to our connect endpoint which will redirect to MP OAuth
    const qs = accountId && accountId !== 'legacy' ? `?accountId=${encodeURIComponent(accountId)}` : ''
    window.location.href = `/api/${tenantSlug}/admin/mp-oauth/connect${qs}`
  }

  if (connected) {
    return (
      <div className="flex items-start gap-3 p-4 rounded-xl bg-emerald-50 border border-emerald-100">
        <div className="w-9 h-9 rounded-lg bg-emerald-100 flex items-center justify-center shrink-0">
          <CheckCircle2 size={18} className="text-emerald-600" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-emerald-900">Conectado para Split de Pagos</p>
          <p className="text-xs text-emerald-700 font-medium mt-0.5">
            TakeasyGO cobra su comisión automáticamente en cada venta.
          </p>
          {authorizedAt && (
            <p className="text-[10px] text-emerald-500 mt-1">
              Autorizado: {new Date(authorizedAt).toLocaleDateString('es-AR')}
            </p>
          )}
        </div>
        <button
          onClick={handleConnect}
          title="Reconectar"
          className="shrink-0 p-2 rounded-lg hover:bg-emerald-100 transition-colors"
        >
          <RefreshCw size={14} className="text-emerald-500" />
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3 p-4 rounded-xl bg-amber-50 border border-amber-100">
        <div className="w-9 h-9 rounded-lg bg-amber-100 flex items-center justify-center shrink-0">
          <AlertCircle size={18} className="text-amber-600" />
        </div>
        <div>
          <p className="text-sm font-bold text-amber-900">Split de pagos no activado{accountLabel ? ` · ${accountLabel}` : ''}</p>
          <p className="text-xs text-amber-700 font-medium mt-0.5 leading-relaxed">
            Para que TakeasyGO cobre su comisión automáticamente, necesitás autorizar el acceso a tu cuenta de MercadoPago.
            Es un proceso de un solo clic.
          </p>
        </div>
      </div>

      {errorMsg && (
        <p className="text-xs text-destructive font-medium">{errorMsg}</p>
      )}

      <button
        onClick={() => { setErrorMsg(null); handleConnect() }}
        disabled={connecting}
        className="w-full flex items-center justify-center gap-2 h-12 rounded-xl bg-[#009ee3] text-white font-bold text-sm shadow-md shadow-[#009ee3]/20 hover:bg-[#008ccc] active:scale-[0.98] transition-all disabled:opacity-60"
      >
        {connecting ? (
          <>
            <RefreshCw size={16} className="animate-spin" />
            Redirigiendo a MercadoPago...
          </>
        ) : (
          <>
            <Zap size={16} />
            Conectar con MercadoPago
            <ExternalLink size={13} className="opacity-60" />
          </>
        )}
      </button>

      <p className="text-[10px] text-slate-400 text-center font-medium px-4 leading-relaxed">
        Solo le pedimos el permiso necesario para enviar tu parte del pago automáticamente.
        Podés desconectar en cualquier momento.
      </p>
    </div>
  )
}
