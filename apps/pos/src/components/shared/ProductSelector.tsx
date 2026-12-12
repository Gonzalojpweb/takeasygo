import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import type { Product, MenuCategory } from "@takeasygo/types"
import { searchItems, type SearchFieldInput } from "@takeasygo/business/browser"
import { ChevronLeft, ChevronRight, Search, SlidersHorizontal, Star, X } from "lucide-react"
import { formatCurrency } from "../../utils/format"
import { isCoarsePointer } from "../../utils/touch"
import { menuThumbUrl } from "../../utils/images"
import { largeOptionGroups } from "../../utils/option-availability"
import { OptionAvailabilitySheet } from "./OptionAvailabilitySheet"
import { Highlight } from "./Highlight"
import type { ProductConfigDraft } from "./ProductConfigSheet"
import { findByCode, presetForVariant } from "../../utils/catalog-scan"
import { useHorizontalScroller } from "../../hooks/useHorizontalScroller"

// ============================================================================
// Selector de productos (Fase B, 2026-10)
// ============================================================================
// Pedido 24/10: con 50+ productos el mozo no puede tardar 5 minutos buscando.
// · Buscador siempre visible ARRIBA: busca en TODA la carta, sin tildes ni
//   mayúsculas, por nombre, descripción o categoría.
// · Obs. UX 30/10: categorías como CHIPS horizontales debajo de la búsqueda
//   (antes, columna a la izquierda); «Frecuentes» arranca elegido. Un toque
//   cambia la grilla sin cambiar de pantalla.
// · Tarjetas más grandes: el nombre manda, el precio acompaña, sin textos
//   largos. Contador abajo, discreto (nivel 4 de atención).
// · Obs. UX 30/10 (notebook): el paginado dejaba 4 platos por vista y
//   obligaba a tocar ‹ ›. Ahora la grilla tiene SCROLL vertical: rueda,
//   touchpad o arrastrando con el dedo. Las columnas se calculan con el ancho
//   real (ResizeObserver); en pantallas bajas las tarjetas son más bajas
//   (pos.css, --psel-tile-h). PgUp/PgDn saltan una vista.
// · Táctil: «Buscar» en el teclado de pantalla lo cierra (no agrega); al
//   tocar una tarjeta hay respuesta inmediata en la tarjeta y en el carrito.
// · Teclado: escribir busca (o «/»), flechas mueven, Enter agrega,
//   Esc limpia, Alt+1…9 elige categoría. Todo accesible con lector.
// ============================================================================

const POPULAR = "__popular"
const TILE_MIN_W = 184
/** Con fotos, la tarjeta es más ancha para que el nombre no quede apretado. */
const TILE_MIN_W_IMAGES = 216
const TILE_H = 84
const GAP = 10

interface ProductSelectorProps {
  products: Product[]
  categories: MenuCategory[]
  /** 21/11/2026: % de la promo «Descuento %» vigente del producto (etiqueta en la tarjeta). */
  promoPercentOf?: (product: Product) => number | null
  selectedCategory: string | null
  onSelectCategory: (category: string | null) => void
  /** preset: selección inicial (p. ej. la variante de un código de barras). */
  onSelectProduct: (product: Product, preset?: ProductConfigDraft) => void
  /** Carrusel de combos, entre las categorías y la grilla. */
  combos?: Product[]
  onSelectCombo?: (combo: Product) => void
  /** ids de los más pedidos (usePopularProducts). Vacío ⇒ sin «Frecuentes». */
  popularIds?: string[]
  /**
   * Fase J: presente ⇒ modo «Pausar / reanudar» (caja, encargado, admin):
   * tocar un artículo lo pausa o lo reanuda en vez de agregarlo.
   */
  onToggleAvailability?: (product: Product) => void
  /** 19/11: presente ⇒ botón «Sabores» (Disponibles hoy) para grupos grandes. */
  onToggleOptionSoldOut?: (optionId: string, soldOut: boolean) => Promise<void>
  /**
   * Obs. UX 25/10: volver (a la mesa / al salón) vive ARRIBA de las
   * categorías, no en un footer. Ausente ⇒ sin botón.
   */
  back?: { label: string; onClick: () => void; disabled?: boolean }
  /**
   * Configuración › Mostrador (30/10): tarjetas con la foto del menú en
   * miniatura (la misma de /takeaway). Sin foto ⇒ inicial del plato.
   */
  showImages?: boolean
  /**
   * Obs. UX 30/10: la hoja de personalización (ProductConfigSheet) se dibuja
   * encima de la grilla, dentro del selector: el carrito sigue a la vista.
   */
  overlay?: ReactNode
}

/** Miniatura de la tarjeta: si la foto no carga (sin conexión), la inicial. */
function TileThumb({ product }: { product: Product }) {
  const [failed, setFailed] = useState(false)
  const src = menuThumbUrl(product.imageUrl)
  if (!src || failed) {
    return <span className="psel-tile-thumb psel-tile-thumb--empty" aria-hidden>{product.name.trim().charAt(0).toUpperCase()}</span>
  }
  // El POS es Vite (no Next): <img> nativo, con carga diferida.
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="psel-tile-thumb" src={src} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} />
}

/** Debajo de este número de porciones el POS avisa «Quedan N». */
const LOW_STOCK_PORTIONS = 5

function unavailableLabel(p: Product): string {
  return p.unavailableReason === "stock" ? "Sin inventario" : "Faltante"
}


/**
 * Búsqueda en toda la carta: sin tildes ni mayúsculas, cada palabra tiene
 * que aparecer en nombre, descripción o categoría («mila nap» → Milanesa
 * napolitana). Pura para poder testearla.
 */
// 29/11/2026 (rendimiento): cada tarjeta es su propio componente memorizado.
// Al tocar un plato cambian el cursor y la marca «+1» de UNA o dos tarjetas:
// antes eso volvía a armar las cientos de tarjetas de la carta en cada toque.
interface TileProps {
  product: Product
  index: number
  marked: boolean
  /** Contador del último toque sobre ESTE plato (anima «+1»); null = ninguno. */
  tapN: number | null
  pauseMode: boolean
  showImages: boolean
  searching: boolean
  /** 06/12/2026: texto buscado (se resalta en el nombre). */
  query?: string
  promoPercent: number | null
  onPick: (index: number, product: Product) => void
}

const ProductTile = memo(function ProductTile({ product, index, marked, tapN, pauseMode, showImages, searching, query, promoPercent, onPick }: TileProps) {
  const price = formatCurrency(product.price)
  return (
    <button
      type="button"
      id={`psel-${product.id}`}
      role="option"
      aria-selected={marked}
      className={`psel-tile${marked ? " marked" : ""}${product.isAvailable ? "" : " unavailable"}${pauseMode ? " pause-mode" : ""}${tapN !== null ? " is-tapped" : ""}`}
      aria-disabled={!product.isAvailable && !pauseMode}
      onClick={() => onPick(index, product)}
      aria-label={`${product.name}, ${price}${product.isAvailable ? "" : `, ${unavailableLabel(product)}`}${product.modifiers?.length ? ", con opciones" : ""}`}
    >
      {showImages && <TileThumb product={product} />}
      <span className="psel-tile-name">{searching && query ? <Highlight text={product.name} query={query} /> : product.name}</span>
      {!product.isAvailable && (
        <span className={`psel-tile-status psel-tile-status--${product.unavailableReason ?? "manual"}`}>{unavailableLabel(product)}</span>
      )}
      {product.isAvailable && typeof product.stockPortions === "number" && product.stockPortions <= LOW_STOCK_PORTIONS && (
        <span className="psel-tile-status psel-tile-status--low">Quedan {product.stockPortions}</span>
      )}
      <span className="psel-tile-foot">
        <span className="psel-tile-price">{price}</span>
        {!pauseMode && promoPercent ? (
          <span className="psel-tile-cat text-success" style={{ fontWeight: 800 }}>🏷️ −{promoPercent}%</span>
        ) : null}
        {pauseMode && <span className="psel-tile-cat">{product.isAvailable ? "Tocá para pausar" : "Tocá para reanudar"}</span>}
        {!pauseMode && searching && <span className="psel-tile-cat">{product.category}</span>}
        {!pauseMode && !searching && product.modifiers && product.modifiers.length > 0 && (
          <SlidersHorizontal size={14} className="psel-tile-opts" aria-hidden />
        )}
      </span>
      {tapN !== null && <span key={tapN} className="psel-tile-plus" aria-hidden>+1</span>}
    </button>
  )
})

// 06/12/2026: búsqueda compartida de TakeasyGO (@takeasygo/business): sin
// tildes, por palabras, código o código de barras exacto primero, después
// empieza con / contiene y, si no hay nada, con errores de tipeo
// («milaneza» → Milanesa). Local sobre la carta guardada: anda sin conexión.
const productSearchFields = (p: Product): SearchFieldInput[] => [
  p.name,
  { text: p.category, weight: 0.6 },
  // Multi-rubro: también por código interno o de barras del catálogo.
  ...(p.catalog?.variants ?? []).flatMap((v) => [{ text: v.code, code: true }, { text: v.barcode, code: true }]),
  { text: p.description, weight: 0.3 },
]

export function searchProducts(products: Product[], query: string, tieBreak?: (a: Product, b: Product) => number): Product[] {
  if (!query.trim()) return products
  return searchItems(products, query, productSearchFields, { tieBreak })
}

function isTypingTarget(el: Element | null): boolean {
  if (!el) return false
  const tag = el.tagName
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (el as HTMLElement).isContentEditable
}

// 29/11/2026 (rendimiento): memo. Antes cada plato agregado redibujaba la
// carta entera (cientos de tarjetas) dos veces: en una tablet económica, varios
// segundos por toque. Quien lo usa tiene que pasar props estables.
export const ProductSelector = memo(function ProductSelector({
  products,
  categories,
  promoPercentOf,
  selectedCategory,
  onSelectCategory,
  onSelectProduct,
  combos,
  onSelectCombo,
  popularIds = [],
  onToggleAvailability,
  onToggleOptionSoldOut,
  back,
  showImages = false,
  overlay,
}: ProductSelectorProps) {
  const [pauseMode, setPauseMode] = useState(false)
  const [showAvailability, setShowAvailability] = useState(false)
  const hasLargeGroups = useMemo(() => largeOptionGroups(products).length > 0, [products])
  const [query, setQuery] = useState("")
  const [selectedSub, setSelectedSub] = useState<string | null>(null)
  // «Frecuentes» por defecto (si el comercio todavía no tiene, cae en «Todos»).
  const [popularActive, setPopularActive] = useState(selectedCategory === null)
  const [tapped, setTapped] = useState<{ id: string; n: number } | null>(null)
  const chipsRef = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState({ cols: 4, rows: 4 })
  const searchRef = useRef<HTMLInputElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  const topCategories = useMemo(() => categories.filter((c) => !c.parentId), [categories])
  const selectedTop = topCategories.find((c) => c.name === selectedCategory)
  const subcategories = useMemo(
    () => (selectedTop ? categories.filter((c) => c.parentId === selectedTop.id) : []),
    [categories, selectedTop]
  )
  const activeSub = subcategories.some((c) => c.id === selectedSub) ? selectedSub : null
  const popularSet = useMemo(() => new Set(popularIds), [popularIds])
  const hasPopular = popularIds.length > 0 && products.some((p) => popularSet.has(p.id))
  const showingPopular = popularActive && hasPopular && !query

  const countByCategory = useMemo(() => {
    const m = new Map<string, number>()
    for (const p of products) m.set(p.category, (m.get(p.category) ?? 0) + 1)
    return m
  }, [products])

  const filtered = useMemo(() => {
    // La búsqueda ignora la categoría: el operador escribe y encuentra.
    if (query.trim()) return searchProducts(products, query)
    if (showingPopular) {
      const rank = new Map(popularIds.map((id, i) => [id, i]))
      return products.filter((p) => rank.has(p.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!)
    }
    return products.filter((p) => {
      if (selectedCategory && p.category !== selectedCategory) return false
      if (activeSub && p.subcategoryId !== activeSub) return false
      return true
    })
  }, [products, query, showingPopular, popularIds, selectedCategory, activeSub])

  // ── Columnas por el ancho real; filas visibles para PgUp/PgDn ──────────
  useLayoutEffect(() => {
    const el = gridRef.current
    if (!el) return
    const measure = () => {
      const { width, height } = el.getBoundingClientRect()
      const tileH = el.querySelector(".psel-tile")?.getBoundingClientRect().height || TILE_H
      const minW = showImages ? TILE_MIN_W_IMAGES : TILE_MIN_W
      const cols = Math.max(1, Math.floor((width + GAP) / (minW + GAP)))
      const rows = Math.max(1, Math.floor((height + GAP) / (tileH + GAP)))
      setLayout((prev) => (prev.cols === cols && prev.rows === rows ? prev : { cols, rows }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [showImages])

  // El producto marcado (cursor) define la página: una sola fuente de verdad.
  // Filtro nuevo ⇒ el cursor vuelve al primero (se descarta si la clave cambió).
  const filterKey = `${query}|${selectedCategory ?? ""}|${activeSub ?? ""}|${showingPopular}`
  const [cursorState, setCursorState] = useState({ key: filterKey, value: 0 })
  const cursor = cursorState.key === filterKey ? cursorState.value : 0
  const setCursor = useCallback((next: number | ((prev: number) => number)) => {
    setCursorState((prev) => {
      const base = prev.key === filterKey ? prev.value : 0
      return { key: filterKey, value: typeof next === "function" ? next(base) : next }
    })
  }, [filterKey])

  const safeCursor = Math.min(cursor, Math.max(0, filtered.length - 1))

  // Manejador estable para las tarjetas memorizadas: llama siempre a la
  // última versión de setCursor/add sin cambiar de identidad.
  const pickRef = useRef<(index: number, product: Product) => void>(() => {})
  const onPick = useCallback((index: number, product: Product) => pickRef.current(index, product), [])

  // Filtro nuevo ⇒ la grilla vuelve arriba.
  useLayoutEffect(() => {
    if (gridRef.current) gridRef.current.scrollTop = 0
  }, [filterKey])

  // Moverse con el teclado lleva el producto marcado a la vista.
  const scrollToCursor = useRef(false)
  useEffect(() => {
    if (!scrollToCursor.current) return
    scrollToCursor.current = false
    const id = filtered[safeCursor]?.id
    if (id) document.getElementById(`psel-${id}`)?.scrollIntoView({ block: "nearest" })
  }, [safeCursor, filtered])

  const selectCategory = useCallback((name: string | null) => {
    setQuery("")
    setPopularActive(name === POPULAR)
    setSelectedSub(null)
    onSelectCategory(name === POPULAR ? null : name)
  }, [onSelectCategory])

  const add = useCallback((p: Product | undefined) => {
    if (!p) return
    if (pauseMode && onToggleAvailability) { onToggleAvailability(p); return }
    if (!p.isAvailable) return
    setTapped((prev) => ({ id: p.id, n: (prev?.n ?? 0) + 1 }))
    onSelectProduct(p)
  }, [onSelectProduct, onToggleAvailability, pauseMode])
  useEffect(() => {
    pickRef.current = (index, product) => { setCursor(index); add(product) }
  }, [setCursor, add])

  useEffect(() => {
    if (!tapped) return
    const id = window.setTimeout(() => setTapped(null), 650)
    return () => window.clearTimeout(id)
  }, [tapped])


  // ── Teclado global del selector ─────────────────────────────────────────
  // Solo actúa si no hay un diálogo encima (role=dialog captura su teclado).
  const categoryOptions = useMemo(
    () => [...(hasPopular ? [POPULAR] : []), null, ...topCategories.map((c) => c.name)],
    [hasPopular, topCategories]
  )
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return
      const inSearch = document.activeElement === searchRef.current
      if (isTypingTarget(document.activeElement) && !inSearch) return

      if (e.altKey && /^[1-9]$/.test(e.key)) {
        const opt = categoryOptions[Number(e.key) - 1]
        if (opt !== undefined) { e.preventDefault(); selectCategory(opt) }
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return

      const move = (delta: number) => {
        e.preventDefault()
        scrollToCursor.current = true
        setCursor((c) => Math.min(Math.max(0, filtered.length - 1), Math.max(0, Math.min(c, filtered.length - 1) + delta)))
      }
      switch (e.key) {
        case "ArrowRight": if (!inSearch || query === "") move(1); return
        case "ArrowLeft": if (!inSearch || query === "") move(-1); return
        case "ArrowDown": move(layout.cols); return
        case "ArrowUp": move(-layout.cols); return
        case "PageDown": move(layout.cols * layout.rows); return
        case "PageUp": move(-layout.cols * layout.rows); return
        case "Enter": {
          // Código exacto (lector de código de barras o tipeado): agrega el
          // producto, o abre sus opciones con la variante del código marcada.
          const scanned = inSearch && !pauseMode ? findByCode(products, query) : null
          if (scanned) {
            e.preventDefault()
            setQuery("")
            if (scanned.product.isAvailable) onSelectProduct(scanned.product, presetForVariant(scanned.product, scanned.variantName) ?? undefined)
            return
          }
          if (inSearch && isCoarsePointer()) {
            e.preventDefault()
            searchRef.current?.blur()
            return
          }
          if (inSearch || (!isTypingTarget(document.activeElement) && document.activeElement?.tagName !== "BUTTON")) {
            e.preventDefault()
            add(filtered[safeCursor])
          }
          return
        }
        case "Escape":
          if (query) { e.preventDefault(); setQuery(""); searchRef.current?.focus() }
          return
        case "/":
          if (!inSearch) { e.preventDefault(); searchRef.current?.focus() }
          return
      }
      // Escribir una letra en cualquier lado empieza a buscar.
      if (!inSearch && e.key.length === 1 && /\S/.test(e.key)) {
        searchRef.current?.focus()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [categoryOptions, selectCategory, filtered, safeCursor, layout.cols, layout.rows, add, query, setCursor, products, pauseMode, onSelectProduct])

  const emptyText = query
    ? `Nada coincide con «${query}»`
    : selectedCategory
      ? `No hay productos en ${selectedCategory}`
      : "No hay productos disponibles"

  // El chip activo siempre a la vista (la fila se desplaza de costado).
  const activeChipKey = showingPopular ? POPULAR : query ? "__search" : "cat:" + (selectedCategory ?? "")
  useEffect(() => {
    chipsRef.current?.querySelector<HTMLElement>(".psel-chip.active")?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, [activeChipKey])

  // 11/12/2026: con mouse (sin pantalla táctil) la fila se mueve con la rueda,
  // arrastrando o con las flechas ‹ ›.
  const chipsScroll = useHorizontalScroller(chipsRef, [topCategories.length, hasPopular])
  const subchipsRef = useRef<HTMLDivElement>(null)
  const subchipsScroll = useHorizontalScroller(subchipsRef, [subcategories.length, selectedTop?.id, Boolean(query), showingPopular])

  return (
    <div className={`psel${showImages ? " psel--images" : ""}`} ref={rootRef}>
      <div className="psel-head">
        <div className="psel-searchrow">
          {back && (
            <button type="button" className="psel-back btn-back" onClick={back.onClick} disabled={back.disabled}>
              <ChevronLeft size={20} strokeWidth={2.5} aria-hidden /> {back.label}
            </button>
          )}
          <label className="psel-search">
            <Search size={20} aria-hidden />
            <input
              ref={searchRef}
              type="search"
              inputMode="search"
              enterKeyHint="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar en toda la carta…"
              aria-label="Buscar producto en toda la carta"
              aria-controls="psel-grid"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
            />
            {query ? (
              <button type="button" className="psel-search-clear" onClick={() => { setQuery(""); searchRef.current?.focus() }} aria-label="Limpiar búsqueda">
                <X size={18} aria-hidden />
              </button>
            ) : (
              <kbd className="kbd psel-search-kbd" aria-hidden>/</kbd>
            )}
          </label>
          {onToggleAvailability && (
            <button
              type="button"
              className={`btn ${pauseMode ? "btn-danger" : "btn-secondary"} psel-pause-toggle`}
              aria-pressed={pauseMode}
              onClick={() => setPauseMode((v) => !v)}
              title="Pausar o reanudar artículos (faltantes)"
            >
              {pauseMode ? "Listo" : "Faltantes"}
            </button>
          )}
          {onToggleOptionSoldOut && hasLargeGroups && (
            <button
              type="button"
              className="btn btn-secondary psel-pause-toggle"
              onClick={() => setShowAvailability(true)}
              title="Marcar sabores agotados o reponerlos"
            >
              Sabores
            </button>
          )}
        </div>

        <div className="psel-chips-wrap">
        {chipsScroll.canLeft && (
          <button type="button" className="psel-chips-arrow psel-chips-arrow--left" tabIndex={-1} aria-label="Ver categorías anteriores" onClick={() => chipsScroll.scrollByPage(-1)}>
            <ChevronLeft size={18} aria-hidden />
          </button>
        )}
        <div className="psel-chips" ref={chipsRef} role="toolbar" aria-label="Categorías">
          {hasPopular && (
            <button type="button" className={`psel-chip psel-chip--popular${showingPopular ? " active" : ""}`} onClick={() => selectCategory(POPULAR)}
              aria-pressed={showingPopular} title="Alt+1">
              <Star size={15} aria-hidden /> Frecuentes
            </button>
          )}
          <button type="button" className={`psel-chip${!showingPopular && !query && selectedCategory === null ? " active" : ""}`}
            onClick={() => selectCategory(null)} aria-pressed={!showingPopular && !query && selectedCategory === null}
            title={`Alt+${hasPopular ? 2 : 1}`}>
            Todos
          </button>
          {topCategories.map((cat, i) => {
            const active = !showingPopular && !query && selectedCategory === cat.name
            const shortcut = i + (hasPopular ? 3 : 2)
            return (
              <button key={cat.id} type="button" className={`psel-chip${active ? " active" : ""}`} onClick={() => selectCategory(cat.name)}
                aria-pressed={active} title={shortcut <= 9 ? `Alt+${shortcut}` : undefined}
                aria-label={`${cat.name}, ${countByCategory.get(cat.name) ?? 0} productos`}>
                {cat.name}
              </button>
            )
          })}
        </div>
        {chipsScroll.canRight && (
          <button type="button" className="psel-chips-arrow psel-chips-arrow--right" tabIndex={-1} aria-label="Ver más categorías" onClick={() => chipsScroll.scrollByPage(1)}>
            <ChevronRight size={18} aria-hidden />
          </button>
        )}
        </div>

        {!query && !showingPopular && selectedTop && subcategories.length > 0 && (
          <div className="psel-chips-wrap psel-chips-wrap--sub">
          {subchipsScroll.canLeft && (
            <button type="button" className="psel-chips-arrow psel-chips-arrow--left" tabIndex={-1} aria-label="Ver subcategorías anteriores" onClick={() => subchipsScroll.scrollByPage(-1)}>
              <ChevronLeft size={16} aria-hidden />
            </button>
          )}
          <div className="psel-subchips" ref={subchipsRef} role="group" aria-label={`Subcategorías de ${selectedTop.name}`}>
            {subcategories.map((sub) => (
              <button key={sub.id} type="button" className={`psel-subchip${activeSub === sub.id ? " active" : ""}`}
                aria-pressed={activeSub === sub.id}
                onClick={() => { setQuery(""); setSelectedSub(activeSub === sub.id ? null : sub.id) }}>
                {sub.name}
              </button>
            ))}
          </div>
          {subchipsScroll.canRight && (
            <button type="button" className="psel-chips-arrow psel-chips-arrow--right" tabIndex={-1} aria-label="Ver más subcategorías" onClick={() => subchipsScroll.scrollByPage(1)}>
              <ChevronRight size={16} aria-hidden />
            </button>
          )}
          </div>
        )}
      </div>

      <section className="psel-main" aria-label="Productos">
        {!query && !pauseMode && onSelectCombo && combos && combos.length > 0 && (
          <div className="psel-combos" role="group" aria-label="Combos">
            {combos.map((combo) => {
              const data = combo.comboData
              return (
                <button key={combo.id} type="button" className="psel-combo" disabled={!combo.isAvailable} onClick={() => onSelectCombo(combo)}>
                  {data?.style?.badgeLabel && <small className="psel-combo-badge">{data.style.badgeLabel}</small>}
                  <strong>{combo.name}</strong>
                  <span>
                    {!combo.isAvailable
                      ? "No disponible"
                      : data?.priceMode === "fixed"
                        ? formatCurrency(data.fixedPrice ?? 0)
                        : `${data?.maxItems ?? 2} platos · según lo elegido`}
                  </span>
                </button>
              )
            })}
          </div>
        )}
        <div
          id="psel-grid"
          ref={gridRef}
          className="psel-grid"
          role="listbox"
          aria-label="Resultados"
          aria-activedescendant={filtered[safeCursor] ? `psel-${filtered[safeCursor].id}` : undefined}
          style={{ gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`, gap: GAP }}
        >
          {filtered.map((product, index) => (
            <ProductTile
              key={product.id}
              product={product}
              index={index}
              marked={index === safeCursor}
              tapN={tapped?.id === product.id ? tapped.n : null}
              pauseMode={pauseMode}
              showImages={showImages}
              searching={Boolean(query)}
              query={query}
              promoPercent={promoPercentOf ? promoPercentOf(product) || null : null}
              onPick={onPick}
            />
          ))}
          {filtered.length === 0 && (
            <div className="empty-state psel-empty">
              <span className="empty-state-text">{emptyText}</span>
            </div>
          )}
        </div>
      </section>

      <footer className="psel-foot">
        <span className="psel-count" aria-live="polite">{filtered.length} {filtered.length === 1 ? "producto" : "productos"}</span>
        <div className="psel-hints" aria-hidden>
          <span><kbd className="kbd">↑↓←→</kbd> mover</span>
          <span><kbd className="kbd">Enter</kbd> agregar</span>
          <span><kbd className="kbd">Alt+1…9</kbd> categoría</span>
          <span><kbd className="kbd">Esc</kbd> limpiar</span>
        </div>
      </footer>
      {overlay}
      {showAvailability && onToggleOptionSoldOut && (
        <OptionAvailabilitySheet products={products} onToggle={onToggleOptionSoldOut} onClose={() => setShowAvailability(false)} />
      )}
    </div>
  )
})
