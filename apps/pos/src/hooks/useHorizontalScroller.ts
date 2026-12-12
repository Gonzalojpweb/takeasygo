import { useCallback, useEffect, useState, type RefObject } from "react"

/**
 * 11/12/2026: barras de desplazamiento lateral (chips de categorías) usables
 * con mouse. En una pantalla táctil se arrastran con el dedo; con mouse y sin
 * trackpad no había forma de llegar a la última categoría (la barra de scroll
 * está oculta a propósito).
 *
 * - La rueda vertical mueve la fila de costado (solo si la fila desborda y el
 *   gesto no es ya horizontal, así el trackpad sigue igual).
 * - Arrastrar con el mouse desplaza la fila; si hubo arrastre, el clic que
 *   cierra el gesto no elige el chip.
 * - `canLeft` / `canRight` dicen si mostrar las flechas ‹ ›; `scrollByPage`
 *   las mueve casi un ancho de fila.
 */
export function useHorizontalScroller(ref: RefObject<HTMLElement | null>, deps: readonly unknown[] = []) {
  const [canLeft, setCanLeft] = useState(false)
  const [canRight, setCanRight] = useState(false)

  const update = useCallback(() => {
    const el = ref.current
    if (!el) return
    const max = el.scrollWidth - el.clientWidth
    setCanLeft(el.scrollLeft > 2)
    setCanRight(max > 2 && el.scrollLeft < max - 2)
  }, [ref])

  useEffect(() => {
    const el = ref.current
    if (!el) return

    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return
      // Gesto ya horizontal (trackpad, Shift+rueda): lo resuelve el navegador.
      if (Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return
      const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? el.clientWidth : 1
      const before = el.scrollLeft
      el.scrollLeft += e.deltaY * unit
      // Solo se apropia del gesto si la fila se movió (en un extremo, la
      // página sigue desplazándose como siempre).
      if (el.scrollLeft !== before) e.preventDefault()
    }

    let down = false
    let dragged = false
    let startX = 0
    let startLeft = 0
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return
      down = true
      dragged = false
      startX = e.clientX
      startLeft = el.scrollLeft
    }
    const onPointerMove = (e: PointerEvent) => {
      if (!down) return
      const dx = e.clientX - startX
      if (!dragged && Math.abs(dx) < 6) return
      dragged = true
      el.classList.add("is-dragging")
      el.scrollLeft = startLeft - dx
    }
    const onPointerUp = () => {
      down = false
      el.classList.remove("is-dragging")
    }
    // Captura: el clic que termina un arrastre no elige el chip.
    const onClickCapture = (e: MouseEvent) => {
      if (!dragged) return
      dragged = false
      e.preventDefault()
      e.stopPropagation()
    }

    el.addEventListener("wheel", onWheel, { passive: false })
    el.addEventListener("pointerdown", onPointerDown)
    window.addEventListener("pointermove", onPointerMove)
    window.addEventListener("pointerup", onPointerUp)
    el.addEventListener("click", onClickCapture, true)
    el.addEventListener("scroll", update, { passive: true })
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null
    ro?.observe(el)
    update()
    return () => {
      el.removeEventListener("wheel", onWheel)
      el.removeEventListener("pointerdown", onPointerDown)
      window.removeEventListener("pointermove", onPointerMove)
      window.removeEventListener("pointerup", onPointerUp)
      el.removeEventListener("click", onClickCapture, true)
      el.removeEventListener("scroll", update)
      ro?.disconnect()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, update, ...deps])

  const scrollByPage = useCallback((dir: -1 | 1) => {
    const el = ref.current
    if (!el) return
    el.scrollBy({ left: dir * Math.max(120, el.clientWidth * 0.8), behavior: "smooth" })
  }, [ref])

  return { canLeft, canRight, scrollByPage }
}
