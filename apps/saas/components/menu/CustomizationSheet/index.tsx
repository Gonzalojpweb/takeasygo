'use client'

import { channelPrice, toPesos } from '@takeasygo/business/browser'
import { Package, Sparkles, UtensilsCrossed } from 'lucide-react'
import { cloudinaryUrl } from '@/lib/utils'
import { cartMenuDiscountFor } from '@/lib/menu-discounts'
import { useState, useMemo, useEffect } from 'react'
import { trackDishViewed } from '@/lib/track'
import { calculateHalfHalfPrice, halfShare, normalizeHalfPricing, type HalfAndHalfPricing } from '@takeasygo/business/browser'
import type { CartItem, SelectedCustomization, SelectedCustomizationOption, SelectedVariant } from '@/types/cart'

import SheetHeader from './SheetHeader'
import VariantPills from './VariantPills'
import HalfAndHalfStep from './HalfAndHalfStep'
import CustomizationGroupSection from './CustomizationGroupSection'
import SheetFooter from './SheetFooter'
import { itemPoints, type PointsConfigLike } from '@/lib/loyalty-points'

interface VariantInfo {
  _id?: string
  name: string
  nameTranslations?: { en: string }
  price: number
  takeawayPrice?: number
  businessPrice?: number
  customizationGroups?: CustomizationGroup[]
}

interface CustomizationOption {
  _id?: string
  name: string
  extraPrice: number
  imageUrl?: string
  description?: string
  section?: string
  soldOut?: boolean
  subGroups?: CustomizationGroup[]
}

interface CustomizationGroup {
  _id: string
  name: string
  type: 'single' | 'multiple' | 'fixed'
  fixedCount?: number
  /** Tope de opciones seleccionables en grupos 'multiple' (sin límite si falta). */
  maxSelections?: number
  required: boolean
  options: CustomizationOption[]
  priceRule?: 'sum' | 'max' | 'average'
}

interface Props {
  item: any
  onConfirm: (cartItem: CartItem) => void
  onClose: () => void
  primaryColor: string
  bgColor: string
  textColor: string
  mode: 'takeaway' | 'dine-in' | 'business'
  hideQuantity?: boolean
  unitLabel?: string
  optionImageRegistry?: Record<string, string>
  isHalfAndHalf?: boolean
  halfPriceItems?: Array<{ _id: string; name: string; grandePrice: number; halfPrice?: number | null }>
  /** Regla de cobro de la mitad y mitad del comercio (default: la más cara). */
  halfPricing?: HalfAndHalfPricing | string | null
  /** 03/12/2026: regla de puntos del club; con ella el pie muestra «Ganá hasta X puntos». */
  pointsConfig?: PointsConfigLike | null
  /**
   * Tienda (05/12/2026): ficha de producto arriba (foto grande, marca, nombre,
   * descripción completa y precio) y textos de la plantilla. Ausente = la hoja
   * de personalización de siempre.
   */
  productView?: ProductView | null
}

export interface ProductView {
  /** Título de la ficha técnica («Características», «Especificaciones», «Condiciones»). */
  specsTitle: string
  /** Texto del botón de confirmar («Agregar al carrito», «Contratar»). */
  confirmLabel: string
  /** Ícono cuando no hay foto. */
  fallbackIcon: 'dish' | 'product' | 'service'
  /** Precio que se muestra en la ficha (centavos; el menor si hay variantes). */
  price: number
  /** «Desde» delante del precio (variantes con distintos precios). */
  fromPrice: boolean
}

function computeActiveGroups(
  rootGroups: CustomizationGroup[],
  selections: Record<string, string[]>,
  variantGroups?: CustomizationGroup[],
  disabledGroupIds: string[] = [],
  disabledOptionIds: string[] = []
): CustomizationGroup[] {
  const result: CustomizationGroup[] = []

  function filterGroupOptions(g: CustomizationGroup): CustomizationGroup {
    if (!g.options) return g
    const filteredOptions = g.options
      .filter(opt => !disabledOptionIds.includes(opt._id?.toString() ?? '') && !disabledOptionIds.includes(opt.name))
      .map(opt => {
        if (!opt.subGroups?.length) return opt
        const filteredSub = opt.subGroups
          .filter(sg => !disabledGroupIds.includes(sg._id?.toString() ?? '') && !disabledGroupIds.includes(sg.name))
          .map(sg => filterGroupOptions(sg))
        return { ...opt, subGroups: filteredSub }
      })
    return { ...g, options: filteredOptions }
  }

  function visit(groups: CustomizationGroup[]) {
    for (const rawGroup of groups) {
      if (disabledGroupIds.includes(rawGroup._id?.toString() ?? '') || disabledGroupIds.includes(rawGroup.name)) continue
      const group = filterGroupOptions(rawGroup)
      result.push(group)
      const selectedNames = selections[group._id] ?? []
      for (const opt of group.options) {
        if (selectedNames.includes(opt.name) && opt.subGroups?.length) {
          visit(opt.subGroups)
        }
      }
    }
  }

  visit(rootGroups)
  if (variantGroups?.length) {
    visit(variantGroups)
  }
  return result
}

export default function CustomizationSheet({
  item,
  onConfirm,
  onClose,
  primaryColor,
  bgColor,
  textColor,
  mode,
  hideQuantity = false,
  unitLabel,
  optionImageRegistry,
  isHalfAndHalf = false,
  halfPriceItems = [],
  halfPricing: halfPricingProp,
  pointsConfig = null,
  productView = null,
}: Props) {
  const halfPricing = normalizeHalfPricing(halfPricingProp)
  /** Lo que aporta cada sabor según la regla (la más cara, promedio o suma de medias). */
  const shareOf = (hp: { grandePrice: number; halfPrice?: number | null } | undefined) => hp ? halfShare(hp.grandePrice, hp.halfPrice ?? null, halfPricing) : 0
  const asHalfItem = (hp: { name: string; grandePrice: number; halfPrice?: number | null }) => ({ name: hp.name, variants: [{ name: 'Grande', price: hp.grandePrice }], price: hp.grandePrice, halfPrice: hp.halfPrice ?? null })
  const disabledVariantNames: string[] = item.disabledVariantNames ?? []
  const disabledGroupIds: string[] = item.disabledGroupIds ?? []
  const disabledOptionIds: string[] = item.disabledOptionIds ?? []

  const rootGroups: CustomizationGroup[] = item.customizationGroups ?? []
  const rawVariants: VariantInfo[] = item.variants ?? []
  const variants: VariantInfo[] = rawVariants.filter(v => !disabledVariantNames.includes(v.name))
  const hasVariants = variants.length > 0

  const [selections, setSelections] = useState<Record<string, string[]>>({})
  const [quantity, setQuantity] = useState(1)
  const [selectedVariant, setSelectedVariant] = useState<VariantInfo | null>(
    variants.length === 1 ? variants[0] : null
  )

  // ── Half-and-half (mitad y mitad) ──────────────────────────────────────────
  const isGrandeVariant = selectedVariant?.name?.toLowerCase() === 'grande'
  const halfAvailable = isHalfAndHalf && halfPriceItems.length >= 2 && isGrandeVariant
  const halfTypeSelection = selections['__half_type']?.[0] ?? null
  const isHalfMode = halfAvailable && halfTypeSelection === 'Mitad y mitad'

  const halfFirstItems: CustomizationOption[] = halfAvailable
    ? halfPriceItems.map(hp => ({ name: hp.name, extraPrice: shareOf(hp), _id: hp._id }))
    : []

  const firstHalfSelection = selections['__half_first']?.[0] ?? null
  const halfSecondItems: CustomizationOption[] = isHalfMode
    ? halfFirstItems.filter(opt => opt.name !== firstHalfSelection)
    : []

  const halfSyntheticGroups: CustomizationGroup[] = halfAvailable
    ? [
        {
          _id: '__half_type',
          name: 'Tipo de pizza',
          type: 'single',
          required: true,
          options: [
            { name: 'Un sabor', extraPrice: 0 },
            { name: 'Mitad y mitad', extraPrice: 0 },
          ],
        },
        ...(isHalfMode
          ? [
              {
                _id: '__half_first',
                name: 'Primera mitad',
                type: 'single' as const,
                required: true,
                options: halfFirstItems,
              },
              {
                _id: '__half_second',
                name: 'Segunda mitad',
                type: 'single' as const,
                required: true,
                options: halfSecondItems,
              },
            ]
          : []),
      ]
    : []

  const variantGroups = useMemo(
    () => (selectedVariant as any)?.customizationGroups ?? [],
    [(selectedVariant as any)?.customizationGroups]
  )

  const activeGroups = useMemo(() => {
    // Always compute and show groups (including category-level like media masa/piedra).
    // The half-and-half UI (HalfAndHalfStep) renders separately above them.
    return computeActiveGroups(rootGroups, selections, variantGroups, disabledGroupIds, disabledOptionIds)
  }, [rootGroups, selections, variantGroups, disabledGroupIds, disabledOptionIds])

  const isValid = useMemo(() => {
    if (halfAvailable) {
      if (!halfTypeSelection) return false
      if (isHalfMode) {
        return !!firstHalfSelection && !!selections['__half_second']?.[0]
      }
      return true
    }
    return (
      (!hasVariants || selectedVariant != null) &&
      activeGroups.every(g => {
        const count = (selections[g._id] ?? []).length
        if (g.type === 'fixed') {
          return count === (g.fixedCount ?? 1)
        }
        if (g.maxSelections != null && count > g.maxSelections) {
          return false
        }
        if (g.required) {
          return count > 0
        }
        return true
      })
    )
  }, [halfAvailable, halfTypeSelection, isHalfMode, firstHalfSelection, selections, hasVariants, selectedVariant, activeGroups])

  const extraPrice = useMemo(() => {
    if (isHalfMode) {
      const firstHalf = halfFirstItems.find(opt => opt.name === firstHalfSelection)
      const secondHalfName = selections['__half_second']?.[0]
      const secondHalf = halfSecondItems.find(opt => opt.name === secondHalfName)
      if (firstHalf && secondHalf) {
        const firstFull = halfPriceItems.find(hp => hp.name === firstHalfSelection)
        const secondFull = halfPriceItems.find(hp => hp.name === secondHalfName)
        if (firstFull && secondFull) {
          return calculateHalfHalfPrice(asHalfItem(firstFull), asHalfItem(secondFull), halfPricing)
        }
        return halfPricing === 'max' ? Math.max(firstHalf.extraPrice, secondHalf.extraPrice) : firstHalf.extraPrice + secondHalf.extraPrice
      }
      return 0
    }
    return activeGroups.reduce((sum, g) => {
      const selectedOpts = g.options.filter(opt => (selections[g._id] ?? []).includes(opt.name))
      if (selectedOpts.length === 0) return sum
      const rule = g.priceRule ?? 'sum'
      if (rule === 'max') return sum + Math.max(...selectedOpts.map(o => o.extraPrice))
      if (rule === 'average') return sum + selectedOpts.reduce((s, o) => s + o.extraPrice, 0) / selectedOpts.length
      return sum + selectedOpts.reduce((s, o) => s + o.extraPrice, 0)
    }, 0)
  }, [activeGroups, selections, isHalfMode, firstHalfSelection, halfFirstItems, halfSecondItems])

  const basePrice = useMemo(() => {
    if (isHalfMode) return 0
    return hasVariants && selectedVariant
      ? channelPrice(selectedVariant, mode)
      : channelPrice(item, mode)
  }, [hasVariants, selectedVariant, mode, item, isHalfMode])

  const unitPrice = basePrice + extraPrice

  useEffect(() => {
    trackDishViewed({ _id: item._id, name: item.name, categoryName: item.categoryName, price: basePrice })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-select single options in required groups (promo optimization)
  useEffect(() => {
    const requiredGroups = activeGroups.filter(g => g.required)
    const updates: Record<string, string[]> = {}
    let changed = false
    for (const g of requiredGroups) {
      const current = selections[g._id] ?? []
      if (current.length === 0 && g.options.length === 1) {
        updates[g._id] = [g.options[0].name]
        changed = true
      }
    }
    if (changed) {
      setSelections(prev => ({ ...prev, ...updates }))
    }
  }, [activeGroups]) // eslint-disable-line react-hooks/exhaustive-deps

  // Clear orphaned selections when variant changes
  useEffect(() => {
    const activeIds = new Set(activeGroups.map(g => g._id))
    setSelections(prev => {
      const cleaned: Record<string, string[]> = {}
      let changed = false
      for (const [key, val] of Object.entries(prev)) {
        if (activeIds.has(key)) cleaned[key] = val
        else changed = true
      }
      return changed ? cleaned : prev
    })
  }, [selectedVariant]) // eslint-disable-line react-hooks/exhaustive-deps

  // Reset half-and-half selections when switching away from Grande
  useEffect(() => {
    if (!halfAvailable && (selections['__half_type'] || selections['__half_first'] || selections['__half_second'])) {
      setSelections(prev => {
        const next = { ...prev }
        delete next['__half_type']
        delete next['__half_first']
        delete next['__half_second']
        return next
      })
    }
  }, [halfAvailable]) // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-select "Primera mitad" with current item name when "Mitad y mitad" is chosen
  useEffect(() => {
    if (isHalfMode && !firstHalfSelection) {
      setSelections(prev => ({ ...prev, __half_first: [item.name] }))
    }
  }, [isHalfMode, firstHalfSelection, item.name]) // eslint-disable-line react-hooks/exhaustive-deps

  function toggleOption(group: CustomizationGroup, optionName: string) {
    // Agotada: no se puede elegir (sí quitar, si quedó elegida de antes).
    const target = group.options.find(o => o.name === optionName)
    if (target?.soldOut && !(selections[group._id] ?? []).includes(optionName)) return
    setSelections(prev => {
      const current = prev[group._id] ?? []
      let next: Record<string, string[]>

      if (group.type === 'single') {
        next = { ...prev, [group._id]: [optionName] }
      } else if (group.type === 'fixed') {
        const isAlreadySelected = current.includes(optionName)
        const targetCount = group.fixedCount ?? 1
        if (isAlreadySelected) {
          next = { ...prev, [group._id]: current.filter(n => n !== optionName) }
        } else if (current.length < targetCount) {
          next = { ...prev, [group._id]: [...current, optionName] }
        } else if (targetCount === 1) {
          next = { ...prev, [group._id]: [optionName] }
        } else {
          next = prev
        }
      } else {
        const isAlreadySelected = current.includes(optionName)
        const reachedMax =
          !isAlreadySelected &&
          group.maxSelections != null &&
          current.length >= group.maxSelections
        next = reachedMax
          ? prev
          : {
              ...prev,
              [group._id]: isAlreadySelected
                ? current.filter(n => n !== optionName)
                : [...current, optionName],
            }
      }

      const newActiveGroups = computeActiveGroups(rootGroups, next, variantGroups, disabledGroupIds, disabledOptionIds)
      const newActiveIds = new Set(newActiveGroups.map(g => g._id))
      for (const hg of halfSyntheticGroups) {
        newActiveIds.add(hg._id)
      }
      const cleaned: Record<string, string[]> = {}
      for (const [key, val] of Object.entries(next)) {
        if (newActiveIds.has(key)) cleaned[key] = val
      }
      return cleaned
    })
  }

  function buildSelectedOptions(
    group: CustomizationGroup,
    selectedNames: string[]
  ): SelectedCustomizationOption[] {
    return group.options
      .filter(opt => selectedNames.includes(opt.name))
      .map(opt => {
        const option: SelectedCustomizationOption = {
          name: opt.name,
          extraPrice: opt.extraPrice,
        }
        if (opt.subGroups?.length) {
          const subGroups: SelectedCustomization[] = []
          for (const subGroup of opt.subGroups) {
            const subSelectedNames = selections[subGroup._id] ?? []
            if (subSelectedNames.length > 0) {
              subGroups.push({
                groupName: subGroup.name,
                selectedOptions: buildSelectedOptions(subGroup, subSelectedNames),
              })
            }
          }
          if (subGroups.length > 0) {
            option.subGroups = subGroups
          }
        }
        return option
      })
  }

  function handleConfirm() {
    let customizations: SelectedCustomization[]
    let customizationSummary: string
    let finalBasePrice: number
    let finalExtraPrice: number

    if (isHalfMode && firstHalfSelection) {
      const secondHalfName = selections['__half_second']?.[0] ?? ''
      const firstHalfItem = halfPriceItems.find(hp => hp.name === firstHalfSelection)
      const secondHalfItem = halfPriceItems.find(hp => hp.name === secondHalfName)

      customizations = [
        {
          groupName: 'Primera mitad',
          selectedOptions: [{ name: firstHalfSelection, extraPrice: shareOf(firstHalfItem) }],
        },
        {
          groupName: 'Segunda mitad',
          selectedOptions: [{ name: secondHalfName, extraPrice: shareOf(secondHalfItem) }],
        },
      ]
      customizationSummary = `Mitad ${firstHalfSelection} / Mitad ${secondHalfName}`
      finalBasePrice = 0
      finalExtraPrice = (firstHalfItem && secondHalfItem)
        ? calculateHalfHalfPrice(asHalfItem(firstHalfItem), asHalfItem(secondHalfItem), halfPricing)
        : 0
    } else {
      customizations = activeGroups
        .filter(g => (selections[g._id] ?? []).length > 0)
        .map(g => ({
          groupName: g.name,
          selectedOptions: buildSelectedOptions(g, selections[g._id] ?? []),
        }))

      function buildCustomizationSummary(c: SelectedCustomization[]): string {
        return c.flatMap(c => {
          const groupLabel = c.groupName ? `${c.groupName}: ` : ''
          const opts = c.selectedOptions.map(o => {
            let text = o.name
            if (o.subGroups && o.subGroups.length > 0) {
              const sub = buildCustomizationSummary(o.subGroups)
              if (sub) text += ` (${sub})`
            }
            return text
          })
          if (opts.length === 0) return []
          return [`${groupLabel}${opts.join(', ')}`]
        }).join(' · ')
      }

      customizationSummary = buildCustomizationSummary(customizations)
      finalBasePrice = basePrice
      finalExtraPrice = extraPrice
    }

    const selectedVariantData: SelectedVariant | undefined = selectedVariant
      ? {
          name: selectedVariant.name,
          price: selectedVariant.price,
          takeawayPrice: selectedVariant.takeawayPrice,
          businessPrice: selectedVariant.businessPrice,
          // Multi-rubro: el servidor identifica la variante del catálogo por id.
          ...((selectedVariant as { variantId?: string }).variantId ? { variantId: (selectedVariant as { variantId?: string }).variantId } : {}),
        }
      : undefined

    const itemName = isHalfMode
      ? `${item.name} Mitad y mitad`
      : selectedVariant
        ? `${item.name} - ${selectedVariant.name}`
        : item.name

    if (!isHalfMode && selectedVariant && customizationSummary) {
      customizationSummary = `${selectedVariant.name} · ${customizationSummary}`
    } else if (!isHalfMode && selectedVariant) {
      customizationSummary = selectedVariant.name
    }

    const unitPriceFinal = finalBasePrice + finalExtraPrice

    const cartItem: any = {
      ...(item as any),
      cartItemId: `${item._id}:${Date.now()}`,
      menuItemId: item._id,
      name: itemName,
      basePrice: finalBasePrice,
      extraPrice: finalExtraPrice,
      price: unitPriceFinal,
      quantity: hideQuantity ? 1 : quantity,
      customizations,
      customizationSummary,
      selectedVariant: selectedVariantData,
      type: 'menuItem',
      originalPrice: item.originalPrice,
      takeawayOriginalPrice: item.takeawayOriginalPrice,
      // Promos: mitad y mitad no suma sus precios como «agregados».
      _isHalf: isHalfMode,
      // 21/11/2026: descuento % de carta del plato o de la variante elegida.
      menuDiscount: isHalfMode ? undefined : cartMenuDiscountFor((hasVariants ? selectedVariant : item) as any, mode),
    }
    delete cartItem._menuDiscount
    onConfirm(cartItem)
  }

  function handleToggleHalfType(type: 'Un sabor' | 'Mitad y mitad') {
    setSelections(prev => ({ ...prev, __half_type: [type] }))
  }

  function handleSelectSecondHalf(name: string) {
    setSelections(prev => ({ ...prev, __half_second: [name] }))
  }

  return (
    <div className="fixed inset-0 z-[60] overflow-hidden">
      <div className="absolute inset-0 bg-black/70" onClick={onClose} />

      <div
        className={`absolute bottom-0 left-0 right-0 ${productView ? 'max-h-[92vh]' : 'max-h-[85vh]'} rounded-t-3xl overflow-hidden flex flex-col`}
        style={{ backgroundColor: bgColor }}
      >
        {/* Compact header */}
        <SheetHeader
          name={item.name}
          description={productView ? undefined : item.description}
          imageUrl={productView ? undefined : item.imageUrl}
          onClose={onClose}
        />

        {/* Scrollable content */}
        <div className="flex-1 overflow-y-auto overscroll-none px-4 pt-4 pb-4 space-y-6">
          {/* Tienda (05/12/2026): ficha de producto */}
          {productView && <ProductHero item={item} view={productView} primaryColor={primaryColor} />}
          {/* Multi-rubro (etapa 2): ficha del producto del catálogo comercial */}
          <CatalogSpecs item={item} primaryColor={primaryColor} title={productView?.specsTitle} />
          {/* Variants */}
          {hasVariants && (
            <VariantPills
              variants={variants}
              selectedVariant={selectedVariant}
              mode={mode}
              primaryColor={primaryColor}
              onSelect={setSelectedVariant}
            />
          )}

          {/* Half-and-half toggle + steps (replaces synthetic groups) */}
          {halfAvailable && (
            <HalfAndHalfStep
              halfTypeSelection={halfTypeSelection}
              firstHalfSelection={firstHalfSelection}
              halfFirstItems={halfFirstItems}
              halfSecondItems={halfSecondItems}
              secondHalfSelection={selections['__half_second']?.[0] ?? null}
              primaryColor={primaryColor}
              textColor={textColor}
              onToggleType={handleToggleHalfType}
              onSelectSecondHalf={handleSelectSecondHalf}
            />
          )}

          {/* Half-and-half UX message */}
          {isHalfMode && firstHalfSelection && (
            <div
              className="rounded-xl p-3"
              style={{ backgroundColor: `${primaryColor}12`, border: `1px solid ${primaryColor}30` }}
            >
              <p className="text-xs font-medium" style={{ color: primaryColor }}>
                Tu pizza es <strong>{item.name}</strong>, que ya queda como tu <strong>primera mitad</strong>. Elegí el segundo sabor para completar.
              </p>
            </div>
          )}

          {/* Customization groups */}
          {activeGroups.map((group, index) => (
            <div key={`${group._id}-${index}`} className="scroll-mt-6">
              <CustomizationGroupSection
                group={group}
                selectedNames={selections[group._id] ?? []}
                optionImageRegistry={optionImageRegistry}
                primaryColor={primaryColor}
                textColor={textColor}
                bgColor={bgColor}
                onToggle={(groupName, optionName) => toggleOption(group, optionName)}
              />
            </div>
          ))}
        </div>

        {/* Sticky footer */}
        <SheetFooter
          points={itemPoints(unitPrice * quantity, pointsConfig)}
          textColor={textColor}
          quantity={quantity}
          unitPrice={unitPrice}
          hideQuantity={hideQuantity}
          unitLabel={unitLabel}
          primaryColor={primaryColor}
          bgColor={bgColor}
          isValid={isValid}
          hasVariants={hasVariants}
          hasSelectedVariant={selectedVariant != null}
          onQuantityChange={setQuantity}
          onConfirm={handleConfirm}
          confirmLabel={productView?.confirmLabel}
          pickVariantLabel={productView ? 'Elegí una opción' : undefined}
        />
      </div>
    </div>
  )
}

/** Tienda: foto grande (entera, sobre blanco), marca, nombre, precio y descripción completa. */
function ProductHero({ item, view, primaryColor }: { item: any; view: ProductView; primaryColor: string }) {
  const brand = item?.catalogLink?.brand ? String(item.catalogLink.brand) : ''
  const Icon = view.fallbackIcon === 'service' ? Sparkles : view.fallbackIcon === 'product' ? Package : UtensilsCrossed
  return (
    <section className="-mx-4 -mt-4">
      <div className="relative flex aspect-square max-h-[42vh] w-full items-center justify-center overflow-hidden" style={{ backgroundColor: '#ffffff' }}>
        {item.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={cloudinaryUrl(item.imageUrl, { w: 900 })} alt={item.name} className="h-full w-full object-contain p-3" />
        ) : (
          <Icon size={56} style={{ color: primaryColor + '55' }} aria-hidden />
        )}
      </div>
      <div className="px-4 pt-4">
        {brand && <p className="mb-1 text-[11px] font-bold uppercase tracking-wider opacity-60">{brand}</p>}
        <h3 className="text-lg font-bold leading-snug">{item.name}</h3>
        <p className="mt-1 flex items-baseline gap-1">
          {view.fromPrice && <span className="text-xs opacity-60">Desde</span>}
          <span className="text-xl font-black" style={{ color: primaryColor }}>${toPesos(view.price).toLocaleString('es-AR')}</span>
        </p>
        {item.description && <p className="mt-3 whitespace-pre-line text-sm leading-relaxed opacity-80">{item.description}</p>}
      </div>
    </section>
  )
}

/** Ficha técnica de un producto del catálogo comercial (marca, modelo, especificaciones). */
function CatalogSpecs({ item, primaryColor, title: titleOverride }: { item: any; primaryColor: string; title?: string }) {
  const link = item?.catalogLink
  if (!link?.productId) return null
  const rows: Array<{ name: string; value: string }> = [
    ...(link.brand ? [{ name: 'Marca', value: String(link.brand) }] : []),
    ...(link.model ? [{ name: 'Modelo', value: String(link.model) }] : []),
    ...((Array.isArray(link.specs) ? link.specs : []) as Array<{ name?: string; value?: string }>)
      .filter(s => s?.name && s?.value)
      .map(s => ({ name: String(s.name), value: String(s.value) })),
  ]
  if (rows.length === 0) return null
  const title = link.kind === 'service' ? 'Condiciones' : (titleOverride ?? 'Características')
  return (
    <section>
      <h3 className="mb-2 text-xs font-bold uppercase tracking-wider" style={{ color: primaryColor }}>{title}</h3>
      <dl className="divide-y rounded-xl border text-sm" style={{ borderColor: primaryColor + '20' }}>
        {rows.map((r, i) => (
          <div key={`${r.name}-${i}`} className="flex gap-3 px-3 py-2" style={{ borderColor: primaryColor + '15' }}>
            <dt className="w-28 flex-shrink-0 opacity-60">{r.name}</dt>
            <dd className="flex-1 font-medium break-words">{r.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
