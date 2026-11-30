'use client'

import { withMenuDiscountClaims } from '@/lib/menu-discounts'
import { useState, useCallback } from 'react'
import { useCheckout } from '@/contexts/CheckoutContext'
import { toast } from 'sonner'
import { toPesos } from '@takeasygo/business/browser'
import { useRouter } from 'next/navigation'
import { MapPin, Loader2, CheckCircle2 } from 'lucide-react'
import { captureRewardAdvanceAccepted } from '@/lib/tia/events'
import { trackCheckoutSubmitted } from '@/lib/track'
import { buildRewardPayloadFromCart } from '@/lib/cart-items'

type GeoStatus = 'idle' | 'loading' | 'granted' | 'denied' | 'error'

export default function CheckoutPaymentFooter() {
  const { state, dispatch, steps, baseTotal, total, subtotal, discountAmount, deliveryCost, rewardNeedsAdvance, missingPoints, canUseSos, effectiveAdvanceLimit, transferData } = useCheckout()
  const router = useRouter()
  const [geoStatus, setGeoStatus] = useState<GeoStatus>('idle')
  const [pickupLocation, setPickupLocation] = useState<{ lat: number; lng: number } | null>(null)
  const {
    currentStep, cart, form, mode, deliveryMode, tenantSlug, locationId,
    scheduleOrder, scheduledPickupAt, deliveryAddress, deliveryQuote, deliveryConfirmed,
    activeQrPromo, promoCode, joinClub, loyaltyConfig,
    kriptonEnabled, transferEnabled, selectedPaymentMethod, loading, redirectingToMp,
  } = state

  const requestGeoLocation = useCallback(async () => {
    if (!navigator.geolocation) {
      setGeoStatus('error')
      toast.info('Tu navegador no soporta geolocalización')
      return
    }

    setGeoStatus('loading')

    try {
      const permission = await navigator.permissions.query({ name: 'geolocation' })
      if (permission.state === 'denied') {
        setGeoStatus('denied')
        toast.info('Permiso de ubicación bloqueado. Activalo en la configuración del navegador.', { duration: 8000 })
        return
      }
    } catch {
      // permissions API not supported — proceed with getCurrentPosition
    }

    try {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 8000,
          maximumAge: 300000,
        })
      })
      const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude }
      setPickupLocation(loc)
      setGeoStatus('granted')
      toast.success('Ubicación capturada ✓', { duration: 2000 })
    } catch (err: any) {
      console.warn('[Geolocation] Error:', err?.message || err)
      if (err?.code === 1) {
        setGeoStatus('denied')
        toast.info('Permiso de ubicación denegado. Podés habilitarlo en la configuración del navegador.', { duration: 8000 })
      } else {
        setGeoStatus('error')
        toast.info('No se pudo obtener tu ubicación. Podés continuar sin ella.', { duration: 5000 })
      }
    }
  }, [])

  const customerStepIndex = deliveryMode ? 2 : 1
  const isLastStep = currentStep === steps.length - 1

  function handleNext() {
    // Validate current step before advancing
    if (currentStep === 0 && cart.length === 0) {
      return toast.error('Tu carrito está vacío')
    }

    if (deliveryMode && currentStep === 1) {
      if (!deliveryAddress.street.trim() || !deliveryAddress.number.trim() || !deliveryAddress.city.trim()) {
        return toast.error('Completá la dirección de entrega')
      }
      if (!deliveryQuote.withinRange) {
        return toast.error('Calculá el costo de envío antes de continuar')
      }
    }

    if (currentStep === customerStepIndex) {
      if (!form.name.trim()) return toast.error('El nombre es obligatorio')
      if (joinClub && !form.phone.trim()) return toast.error('El teléfono es obligatorio para unirse al club')
      if (joinClub && !form.email.trim()) return toast.error('El email es obligatorio para unirse al club')
      if (joinClub && form.email.trim() && !/^[^\s@]+@[^\s@]+$/.test(form.email.trim())) return toast.error('Formato de email inválido')
      if (!deliveryMode && scheduleOrder && !scheduledPickupAt) return toast.error('Seleccioná una fecha y hora para retirar')
    }

    if (isLastStep) {
      handleSubmit()
      return
    }

    dispatch({ type: 'NEXT_STEP' })
  }

  async function handleSubmit() {
    if (!form.name.trim()) return toast.error('El nombre es obligatorio')
    if (joinClub && !form.phone.trim()) return toast.error('El teléfono es obligatorio para unirse al club')
    if (joinClub && !form.email.trim()) return toast.error('El email es obligatorio para unirse al club')
    if (joinClub && form.email.trim() && !/^[^\s@]+@[^\s@]+$/.test(form.email.trim())) return toast.error('Formato de email inválido')
    if (scheduleOrder && !scheduledPickupAt) return toast.error('Seleccioná una fecha y hora para retirar')
    if (!selectedPaymentMethod) return toast.error('Seleccioná un método de pago')

    dispatch({ type: 'SET_LOADING', loading: true })

    trackCheckoutSubmitted({ total, itemsCount: cart.length, orderMode: mode, locationId })

    let lastOrder: any = null

    try {
      const orderBody: Record<string, any> = {
        paymentMethod: selectedPaymentMethod,
        locationId,
        customer: {
          name: form.name,
          phone: form.phone ? `${form.countryCode} ${form.phone}` : '',
          email: form.email,
          ...(joinClub && form.birthDate && { birthDate: form.birthDate }),
        },
        // 21/11/2026: las líneas con descuento % de carta avisan con qué promo se mostraron.
        items: withMenuDiscountClaims(cart),
        mode: deliveryMode ? 'delivery' : mode,
        notes: form.notes,
        clientToken: localStorage.getItem('tgo-client-token') ?? undefined,
        joinClub: joinClub && loyaltyConfig?.enabled,
        qrPromoApplied: !!activeQrPromo,
        promoSlug: activeQrPromo?.promoSlug ?? undefined,
        promoCode: promoCode || undefined,
        // Los premios del carrito viajan como rewardItems (el server arma la
        // línea $0 dentro de la orden a partir de ellos).
        ...(buildRewardPayloadFromCart(cart) ?? {}),
        source: sessionStorage.getItem('tgo_attribution_source') || activeQrPromo?.source || undefined,
        sessionId: sessionStorage.getItem('hr_sessionId') || undefined,
        ...(deliveryMode ? {
          deliveryAddress: {
            street: deliveryAddress.street,
            number: deliveryAddress.number,
            apt: deliveryAddress.apt || '',
            city: deliveryAddress.city,
          },
          deliveryCost: deliveryQuote.cost,
          deliveryQuoteToken: deliveryQuote.quoteToken ?? undefined,
        } : {}),
      }

      if (deliveryMode) {
        if (!deliveryAddress.street.trim() || !deliveryAddress.number.trim() || !deliveryAddress.city.trim()) {
          dispatch({ type: 'SET_LOADING', loading: false })
          return toast.error('Completá la dirección de entrega')
        }
        if (!deliveryQuote.withinRange) {
          dispatch({ type: 'SET_LOADING', loading: false })
          return toast.error('Calculá el costo de envío antes de continuar')
        }
      }

      if (scheduleOrder && scheduledPickupAt) {
        orderBody.orderTiming = 'scheduled'
        orderBody.scheduledPickupAt = scheduledPickupAt
      }

      if (!deliveryMode && pickupLocation) {
        orderBody.customer.pickupLocation = pickupLocation
      }

      const orderRes = await fetch(`/api/${tenantSlug}/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(localStorage.getItem(`club_token_${tenantSlug}`)
            ? { 'x-member-token': localStorage.getItem(`club_token_${tenantSlug}`)! }
            : {}),
        },
        body: JSON.stringify(orderBody),
      })

      if (orderRes.status === 409) {
        const data = await orderRes.json()
        dispatch({ type: 'SET_ACTIVE_ORDER', orderNumber: data.activeOrderNumber })
        dispatch({ type: 'SET_LOADING', loading: false })
        return
      }

      // El envío cambió desde que se calculó: se muestra el nuevo y el cliente confirma de nuevo.
      if (orderRes.status === 422) {
        const data = await orderRes.clone().json().catch(() => null)
        if (data?.errorCode === 'DELIVERY_PRICE_CHANGED' && data.deliveryQuote) {
          dispatch({
            type: 'SET_DELIVERY_QUOTE',
            quote: {
              loading: false,
              cost: data.deliveryQuote.cost,
              quoteToken: data.deliveryQuote.quoteToken ?? null,
              allowedMethods: Array.isArray(data.deliveryQuote.allowedMethods) ? data.deliveryQuote.allowedMethods : null,
              distance: data.deliveryQuote.distance,
              withinRange: true,
              error: null,
            },
          })
          dispatch({ type: 'SET_LOADING', loading: false })
          toast.warning(data.error)
          return
        }
      }

      if (!orderRes.ok) {
        let errMsg = 'Error al crear el pedido'
        try {
          const errData = await orderRes.json()
          if (errData.error) errMsg = errData.error
        } catch {}
        throw new Error(errMsg)
      }

      const { order } = await orderRes.json()
      lastOrder = order

      if (rewardNeedsAdvance) {
        captureRewardAdvanceAccepted(missingPoints)
      }

      // NOTA: el carrito NO se limpia acá. Se limpia recién cuando el pago está
      // iniciado (preferencia creada o navegación a tracking). Si create-preference
      // falla, el rollback cancela la orden y el cliente necesita el carrito
      // intacto para reintentar — limpiarlo antes lo dejaba sin nada.

      // Save customer identity for personalization (cosmetic only, never source of truth)
      try {
        const prevRaw = localStorage.getItem(`tgo-customer-${tenantSlug}`)
        const prev = prevRaw ? JSON.parse(prevRaw) : {}
        localStorage.setItem(`tgo-customer-${tenantSlug}`, JSON.stringify({
          name: form.name,
          totalOrders: (prev.totalOrders || 0) + 1,
          lastOrderAt: Date.now(),
        }))
      } catch {}

      // Create payment preference
      if (selectedPaymentMethod === 'transfer') {
        try {
          localStorage.setItem('tgo-pending-order', JSON.stringify({
            orderNumber: order.orderNumber,
            tenantSlug,
            orderId: order._id,
            createdAt: Date.now(),
          }))
        } catch {}

        sessionStorage.removeItem(`cart_${tenantSlug}`)
        router.push(`/${tenantSlug}/tracking/${order.orderNumber}`)
      } else if (selectedPaymentMethod === 'cash') {
        try {
          localStorage.setItem('tgo-pending-order', JSON.stringify({
            orderNumber: order.orderNumber,
            tenantSlug,
            orderId: order._id,
            createdAt: Date.now(),
          }))
        } catch {}

        sessionStorage.removeItem(`cart_${tenantSlug}`)
        router.push(`/${tenantSlug}/tracking/${order.orderNumber}`)
      } else if (kriptonEnabled && selectedPaymentMethod === 'kripton') {
        const prefRes = await fetch(`/api/${tenantSlug}/payments/create-kripton-preference`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: order._id }),
        })
        if (!prefRes.ok) {
          const errData = await prefRes.json()
          throw new Error(errData.error || 'Error al crear el pago con Kripton')
        }
        const { url } = await prefRes.json()

        try {
          localStorage.setItem('tgo-pending-order', JSON.stringify({
            orderNumber: order.orderNumber,
            tenantSlug,
            orderId: order._id,
            createdAt: Date.now(),
          }))
        } catch {}

        sessionStorage.removeItem(`cart_${tenantSlug}`)
        dispatch({ type: 'SET_REDIRECTING', redirecting: true })
        setTimeout(() => { window.location.href = url }, 120)
      } else {
        const prefRes = await fetch(`/api/${tenantSlug}/payments/create-preference`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: order._id }),
        })
        if (!prefRes.ok) {
          const errData = await prefRes.json().catch(() => null)
          // El servidor hizo rollback de la orden (queda cancelada, no zombie)
          // y el carrito sigue intacto: el cliente puede reintentar de una.
          throw new Error(errData?.error || 'No se pudo iniciar el pago. Revisá la configuración de la cuenta.')
        }
        const { sandboxInitPoint, initPoint } = await prefRes.json()

        const redirectUrl = process.env.NODE_ENV === 'development' ? sandboxInitPoint : initPoint

        try {
          localStorage.setItem('tgo-pending-order', JSON.stringify({
            orderNumber: order.orderNumber,
            tenantSlug,
            orderId: order._id,
            createdAt: Date.now(),
          }))
        } catch {}

        sessionStorage.removeItem(`cart_${tenantSlug}`)
        dispatch({ type: 'SET_REDIRECTING', redirecting: true })
        setTimeout(() => { window.location.href = redirectUrl }, 120)
      }
    } catch (err: any) {
      toast.error(err.message || 'Error al procesar el pedido')
      dispatch({ type: 'SET_LOADING', loading: false })
    }
  }

  const isCartEmpty = cart.length === 0
  const methodLabel = selectedPaymentMethod === 'kripton' ? 'Kripton' : selectedPaymentMethod === 'transfer' ? 'Transferencia' : selectedPaymentMethod === 'cash' ? 'Efectivo' : selectedPaymentMethod === 'mercadopago' ? 'MercadoPago' : 'Pago'
  const buttonText = isLastStep
    ? loading
      ? 'Procesando...'
      : scheduleOrder
        ? '📅 Programar y pagar'
        : deliveryMode
          ? `🚚 Pago ${methodLabel}`
          : `💳 Pago ${methodLabel}`
    : 'Continuar'

  return (
    <>
      <div
        className="fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-zinc-100 px-4 py-3 pb-6 shadow-[0_-4px_20px_rgba(0,0,0,0.06)]"
        style={{ paddingBottom: 'calc(1.5rem + env(safe-area-inset-bottom, 0px))' }}>
        <div className="max-w-md mx-auto">
          {!isLastStep && (
            <div className="flex justify-between items-center mb-2 px-1">
              <span className="text-sm text-zinc-500">Total parcial</span>
              <span className="text-lg font-black text-zinc-900">${toPesos(baseTotal).toLocaleString('es-AR')}</span>
            </div>
          )}
          {!isLastStep && deliveryMode && deliveryQuote.withinRange && deliveryCost > 0 && (
            <div className="flex justify-between items-center mb-1 px-1">
              <span className="text-xs text-zinc-400 flex items-center gap-1">🚚 Envío</span>
              <span className="text-xs text-zinc-500">${toPesos(deliveryCost).toLocaleString('es-AR')}</span>
            </div>
          )}

          <div className="flex gap-3">
            {currentStep > 0 && (
              <button
                type="button"
                onClick={() => dispatch({ type: 'PREV_STEP' })}
                className="flex-1 py-4 rounded-2xl border-2 border-zinc-200 text-zinc-700 font-bold text-base hover:bg-zinc-50 transition-colors"
              >
                Volver
              </button>
            )}
            <button
              type="button"
              onClick={handleNext}
              disabled={loading || isCartEmpty}
              className="flex-1 py-4 rounded-2xl bg-zinc-900 text-white font-bold text-base disabled:opacity-50 disabled:cursor-not-allowed hover:bg-zinc-800 transition-colors active:scale-[0.99]"
            >
              {buttonText}
            </button>
          </div>

          {!deliveryMode && isLastStep && geoStatus !== 'granted' && (
            <button
              type="button"
              onClick={requestGeoLocation}
              disabled={geoStatus === 'loading'}
              className="w-full mt-2 py-3 rounded-xl border-2 border-dashed border-zinc-300 text-zinc-600 text-sm font-medium flex items-center justify-center gap-2 hover:border-zinc-400 hover:bg-zinc-50 transition-colors disabled:opacity-60"
            >
              {geoStatus === 'loading' ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  Obteniendo ubicación...
                </>
              ) : geoStatus === 'denied' ? (
                <>
                  <MapPin size={16} />
                  Ubicación bloqueada — activala en la config del navegador
                </>
              ) : (
                <>
                  <MapPin size={16} />
                  Usar mi ubicación para pickup
                </>
              )}
            </button>
          )}
          {!deliveryMode && isLastStep && geoStatus === 'granted' && (
            <div className="w-full mt-2 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm font-medium flex items-center justify-center gap-2">
              <CheckCircle2 size={16} />
              Ubicación capturada para pickup ✓
            </div>
          )}
        </div>
      </div>

      {redirectingToMp && (
        <div className="fixed inset-0 z-[100] bg-white flex flex-col items-center justify-center px-6">
          <div className="text-center max-w-sm">
            <div className="w-12 h-12 border-2 border-zinc-300 border-t-zinc-900 rounded-full animate-spin mx-auto mb-6" />
            <h2 className="text-xl font-black text-zinc-900 mb-3">
              Redirigiendo a {selectedPaymentMethod === 'kripton' ? 'Kripton' : selectedPaymentMethod === 'transfer' ? 'Transferencia' : selectedPaymentMethod === 'cash' ? 'Efectivo' : 'Mercado Pago'}
            </h2>
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 text-left space-y-3">
              <p className="text-sm font-bold text-amber-800">⚠️ Importante:</p>
              <p className="text-sm text-amber-700 leading-relaxed">
                Después de pagar, <strong className="text-amber-900">NO cierres la aplicación</strong>.
                Esperá 2 segundos y volverás automáticamente para ver el seguimiento de tu pedido.
              </p>
              <div className="flex items-center gap-2 text-amber-700">
                <span className="text-lg">✅</span>
                <span className="text-sm font-medium">Pago aprobado</span>
                <span className="text-zinc-400">→</span>
                <span className="text-lg">📦</span>
                <span className="text-sm font-medium">Ver seguimiento</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
