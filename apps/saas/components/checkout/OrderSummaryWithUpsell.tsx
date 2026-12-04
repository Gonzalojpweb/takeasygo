'use client'
/* eslint-disable @typescript-eslint/no-explicit-any -- platos crudos de la carta pública, como en CheckoutContext */

import { useState } from 'react'
import { toast } from 'sonner'
import { useCheckout } from '@/contexts/CheckoutContext'
import { toPesos } from '@takeasygo/business/browser'
import CheckoutCombos from '@/components/menu/CheckoutCombos'
import CustomizationSheet from '@/components/menu/CustomizationSheet'
import { EarnPoints } from '@/components/menu/club/EarnPoints'
import { itemPoints, orderPointsPreview } from '@/lib/loyalty-points'
import type { CartItem } from '@/types/cart'

export default function OrderSummaryWithUpsell() {
const { state, subtotal, baseTotal, increaseQty, decreaseQty, discountAmount, rewardStoreItems, toggleReward, hiddenRewardClaims, clubDiscount, clubDiscountAmount, comboMenu, annotateForCheckout, comboPrice, addComboToCart, addCustomizedComboToCart } = useCheckout()
const { cart, activeQrPromo, deliveryMode, deliveryQuote, loyaltyConfig, tenantSlug, locationId } = state
// Los premios se listan en su propia caja (abajo), no como renglones con cantidad.
const menuCartLines = cart.filter(i => i.type !== 'reward')

// 03/12/2026 — «Lo que otros combinaron con tu pedido» + «Ganá hasta X puntos».
const [comboCustomizing, setComboCustomizing] = useState<any | null>(null)
const [brand, setBrand] = useState({ primary: '#f74211', bg: '#ffffff', text: '#1a1a1a' })
const pointsConfig = loyaltyConfig?.enabled && loyaltyConfig.pointsConfig ? loyaltyConfig.pointsConfig : null
// Puntos sobre los productos (sin envío ni recargos), como acredita el server.
const orderPoints = orderPointsPreview(Math.max(0, subtotal - discountAmount - clubDiscountAmount), pointsConfig)

function handleComboAdd(item: any) {
  addComboToCart(item)
  toast.success(`${item.name} agregado`)
}
function handleComboCustomize(rawItem: any) {
  const item = annotateForCheckout(rawItem)
  setComboCustomizing({ ...item, price: comboPrice(rawItem), variants: item.variants ?? [] })
}
function handleComboConfirm(cartItem: CartItem) {
  addCustomizedComboToCart(cartItem)
  setComboCustomizing(null)
  toast.success(`${cartItem.name} agregado`)
}

if (cart.length === 0) {
  return (
    <div className="py-6 text-center text-zinc-400 text-sm">
      Tu carrito está vacío.
    </div>
  )
}

return (
  <div>
    <h2 className="font-semibold text-sm text-zinc-500 uppercase tracking-wide mb-2">Resumen</h2>

    {/* Cart items */}
    {menuCartLines.length > 0 && (
    <div className="bg-zinc-50 rounded-2xl p-4 space-y-3">
      {menuCartLines.map((item) => {
          const hasCustomizations = item.customizations.length > 0
          return (
            <div key={item.cartItemId} className="flex items-start gap-3">
              <div className="flex items-center gap-2 flex-shrink-0 pt-0.5">
                <button
                  type="button"
                  onClick={() => decreaseQty(item.cartItemId)}
                  className="w-7 h-7 rounded-full bg-zinc-200 flex items-center justify-center text-zinc-600 hover:bg-zinc-300 transition-colors"
                >
                  {item.quantity === 1 ? <Delete size={12} /> : <Minus size={12} />}
                </button>
                <span className="text-sm font-bold w-4 text-center tabular-nums">{item.quantity}</span>
                {!hasCustomizations ? (
                  <button
                    type="button"
                    onClick={() => increaseQty(item.cartItemId)}
                    className="w-7 h-7 rounded-full bg-zinc-900 flex items-center justify-center text-white hover:bg-zinc-700 transition-colors"
                  >
                    <Plus size={12} />
                  </button>
                ) : (
                  <div className="w-7 h-7" />
                )}
              </div>

              {item.imageUrl && (
                <img
                  src={item.imageUrl}
                  alt={item.name}
                  className="w-12 h-12 object-cover rounded-xl flex-shrink-0"
                />
              )}

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {item.type === 'promotion' && (
                    <span className="text-[9px] font-black uppercase tracking-wider px-1 py-0.5 rounded bg-blue-100 text-blue-700 leading-none">Promo</span>
                  )}
                  <p className="text-sm font-medium text-zinc-700 break-words">{item.name}</p>
                </div>
                {item.description && (
                  <p className="text-xs text-zinc-400 break-words mt-0.5">{item.description}</p>
                )}
                {item.customizationSummary && (
                  <p className="text-xs text-zinc-400 break-words mt-0.5">{item.customizationSummary}</p>
                )}
                {!item.customizationSummary && item.selectedVariant && (
                  <p className="text-xs text-zinc-400 break-words mt-0.5">{item.selectedVariant.name}</p>
                )}
                {(() => {
                  const pts = itemPoints(item.price * item.quantity, pointsConfig)
                  return pts != null ? <EarnPoints points={pts} primary={brand.primary} bg={brand.bg} text={brand.text} prefix="+" size="xs" className="mt-1" /> : null
                })()}
              </div>

              <span className="text-sm font-semibold text-zinc-800 flex-shrink-0 pt-0.5">
                ${toPesos(item.price * item.quantity).toLocaleString('es-AR')}
              </span>
            </div>
          )
        })}
      </div>
    )}

    {/* Rewards in cart (redeemed as $0 lines) */}
      {rewardStoreItems.map(r => (
        <div key={r._id} className="mt-2 flex items-center justify-between py-2 px-3 bg-emerald-50 rounded-xl border border-emerald-200">
          <div className="flex items-center gap-2 min-w-0">
            {r.imageUrl && (
              <img src={r.imageUrl} alt={r.name} className="w-8 h-8 object-cover rounded-lg flex-shrink-0" />
            )}
            <div className="min-w-0">
              <p className="text-sm font-semibold text-emerald-800 truncate">{r.name}</p>
              <p className="text-[10px] text-emerald-600 font-medium">Canje con {r.pointsCost} pts</p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => toggleReward(r)}
              className="text-[10px] font-bold text-emerald-700 hover:text-emerald-900 underline"
            >
              Quitar
            </button>
            <span className="text-sm font-bold text-emerald-700">$0</span>
          </div>
        </div>
      ))}

      {/* Price breakdown */}
      <div className="pt-3 space-y-2">
        <div className="flex justify-between text-sm text-zinc-500">
          <span>Subtotal</span>
          <span>${toPesos(subtotal).toLocaleString('es-AR')}</span>
        </div>
        {activeQrPromo && (
          <div className="flex justify-between text-sm text-green-600 font-semibold">
            <span className="flex items-center gap-1">
              <Percent size={12} />
              {activeQrPromo.checkoutDiscountLabel || 'Descuento QR'} ({activeQrPromo.discountPercentage}%)
            </span>
            <span>-${toPesos(discountAmount).toLocaleString('es-AR')}</span>
          </div>
        )}
        {!activeQrPromo && hiddenRewardClaims.length > 0 && (() => {
          let hrTotal = 0
          for (const claim of hiddenRewardClaims) {
            const cartItem = state.cart.find(i => i.menuItemId === claim.menuItemId)
            if (cartItem) hrTotal += Math.floor(cartItem.price * cartItem.quantity * (claim.discountPercentage / 100))
          }
          return hrTotal > 0 ? (
            <div className="flex justify-between text-sm text-amber-600 font-semibold">
              <span className="flex items-center gap-1">
                🎁 Recompensa ({hiddenRewardClaims.length})
              </span>
              <span>-${toPesos(hrTotal).toLocaleString('es-AR')}</span>
            </div>
          ) : null
        })()}
        {clubDiscount && clubDiscountAmount > 0 && (
          <div className="flex justify-between text-sm text-[#f74211] font-semibold">
            <span className="flex items-center gap-1">
              ⭐ Descuento por ser miembro del club ({clubDiscount.discountPercent}%)
            </span>
            <span>-${toPesos(clubDiscountAmount).toLocaleString('es-AR')}</span>
          </div>
        )}
        {deliveryMode && deliveryQuote.withinRange && (
          <div className="flex justify-between text-sm text-zinc-500">
            <span className="flex items-center gap-1">🚚 Envío</span>
            <span>${toPesos(deliveryQuote.cost).toLocaleString('es-AR')}</span>
          </div>
        )}
        <div className="flex justify-between text-lg font-black text-zinc-900 border-t border-zinc-200 pt-2">
          <span>Total</span>
          <span>${toPesos(baseTotal).toLocaleString('es-AR')}</span>
        </div>
        {orderPoints && (
          <div className="flex justify-end pt-0.5">
            {orderPoints.belowMinimum ? (
              <p className="text-xs text-zinc-500">
                Sumá puntos en {loyaltyConfig?.clubName || 'el Club'} desde <b className="text-zinc-700">${toPesos(orderPoints.minimumCents).toLocaleString('es-AR')}</b>
              </p>
            ) : (
              <EarnPoints points={orderPoints.points} primary={brand.primary} bg={brand.bg} text={brand.text} prefix="Con este pedido ganás hasta" size="md" />
            )}
          </div>
        )}
      </div>

      {/* «Lo que otros combinaron con tu pedido» (03/12/2026) */}
      <div className="mt-5">
        <CheckoutCombos
          tenantSlug={tenantSlug}
          locationId={locationId}
          menuMode="takeaway"
          menuItems={comboMenu}
          cartItemIds={menuCartLines.map(l => l.menuItemId).filter((id): id is string => Boolean(id))}
          pointsConfig={pointsConfig}
          priceOf={comboPrice}
          onAdd={handleComboAdd}
          onCustomize={handleComboCustomize}
          onBranding={setBrand}
        />
      </div>

      {comboCustomizing && (
        <CustomizationSheet
          item={comboCustomizing}
          onConfirm={handleComboConfirm}
          onClose={() => setComboCustomizing(null)}
          primaryColor={brand.primary}
          bgColor={brand.bg}
          textColor={brand.text}
          mode="takeaway"
          pointsConfig={pointsConfig}
        />
      )}
    </div>
  )
}

// Inline icons to avoid import issues with circular deps
function Minus({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
      <path d="M5 12h14" />
    </svg>
  )
}

function Plus({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function Delete({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
      <path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
    </svg>
  )
}

function Percent({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
      <path d="M19 5L5 19M6.5 9a2.5 2.5 0 110-5 2.5 2.5 0 010 5zM17.5 20a2.5 2.5 0 110-5 2.5 2.5 0 010 5z" />
    </svg>
  )
}
