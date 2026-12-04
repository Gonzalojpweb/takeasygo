import { useEffect, useState } from "react"
import QRCode from "qrcode"
import { QrCode } from "lucide-react"
import { subscribeQrWait, type QrWaitState } from "../../services/mp-qr"
import { formatCurrency } from "../../utils/format"

/** QR de MercadoPago en la pantalla mientras el cliente paga (03/12/2026). */
export function QrWaitingDialog() {
  const [state, setState] = useState<QrWaitState | null>(null)
  const [image, setImage] = useState<string | null>(null)
  useEffect(() => subscribeQrWait(setState), [])
  const qrData = state?.qrData ?? null
  useEffect(() => {
    if (!qrData) {
      setImage(null)
      return
    }
    let alive = true
    QRCode.toDataURL(qrData, { margin: 1, width: 320, errorCorrectionLevel: "M" })
      .then((url) => alive && setImage(url))
      .catch(() => alive && setImage(null))
    return () => {
      alive = false
    }
  }, [qrData])
  if (!state) return null
  return (
    <div className="customer-modal-overlay approval-overlay" role="dialog" aria-modal="true" aria-labelledby="qr-title">
      <div className="customer-modal approval-modal">
        <div className="approval-body">
          <QrCode size={28} className="approval-icon" aria-hidden />
          <div id="qr-title" className="approval-title">Cobrar con QR de MercadoPago</div>
          <div className="cash-amount" style={{ minHeight: 0 }}>{formatCurrency(state.amountCents)}</div>
          <div style={{ background: "#fff", borderRadius: 16, padding: 12, display: "flex", justifyContent: "center" }}>
            {image ? <img src={image} alt="QR para pagar con MercadoPago" width={260} height={260} /> : <span className="spinner" aria-hidden />}
          </div>
          <p className="approval-message" role="status">{state.detail}</p>
          <button type="button" className="btn btn-ghost" style={{ minHeight: 48, width: "100%" }} onClick={state.cancel}>
            Cancelar cobro
          </button>
        </div>
      </div>
    </div>
  )
}
