import type { ReactNode } from "react"
import { highlightRanges } from "@takeasygo/business/browser"

// Resaltado de lo buscado (06/12/2026): mismo criterio que todo TakeasyGO
// (sin tildes ni mayúsculas: «milanesa» resalta «Milanésa»).
export function Highlight({ text, query }: { text: string; query: string }) {
  const ranges = highlightRanges(text, query)
  if (ranges.length === 0) return <>{text}</>
  const parts: ReactNode[] = []
  let at = 0
  ranges.forEach(([s, e], i) => {
    if (s > at) parts.push(text.slice(at, s))
    parts.push(
      <mark key={i} style={{ background: "rgba(255, 196, 0, 0.38)", color: "inherit", borderRadius: 3, padding: 0 }}>
        {text.slice(s, e)}
      </mark>
    )
    at = e
  })
  if (at < text.length) parts.push(text.slice(at))
  return <>{parts}</>
}
