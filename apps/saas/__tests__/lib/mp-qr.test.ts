import { describe, it, expect } from 'vitest'
import { createQrOrder, qrOrderStatus, ensureQrPos, qrExternalIds, type FetchLike } from '@/lib/mp-qr'

// MercadoPago simulado: guarda las llamadas y responde según la ruta.
function fakeMp(routes: Record<string, (init: RequestInit) => unknown>) {
  const calls: Array<{ path: string; init: RequestInit }> = []
  const fetchImpl: FetchLike = async (url, init) => {
    const path = url.replace('https://api.mercadopago.com', '')
    calls.push({ path, init })
    const key = Object.keys(routes).find(k => path.startsWith(k))
    if (!key) return new Response(JSON.stringify({ message: 'not found' }), { status: 404 })
    return new Response(JSON.stringify(routes[key](init)), { status: 200 })
  }
  return { calls, fetchImpl }
}

describe('QR presencial de MercadoPago', () => {
  it('crea el QR dinámico en pesos, con la comisión de la red como marketplace_fee', async () => {
    const mp = fakeMp({ '/v1/orders': () => ({ id: 'ORD1', type_response: { qr_data: '000201...' } }) })
    const r = await createQrOrder('tok', { posExternalId: 'TGOP1', amountCents: 850_000, externalReference: 'pos-1', description: 'Cobro', feeCents: 42_500 }, mp.fetchImpl)
    expect(r).toEqual({ id: 'ORD1', qrData: '000201...' })
    const body = JSON.parse(String(mp.calls[0].init.body))
    expect(body).toMatchObject({ type: 'qr', total_amount: '8500.00', marketplace_fee: '425.00', config: { qr: { external_pos_id: 'TGOP1', mode: 'dynamic' } }, transactions: { payments: [{ amount: '8500.00' }] } })
    expect((mp.calls[0].init.headers as Record<string, string>)['X-Idempotency-Key']).toBeTruthy()
  })

  it('sin comisión no manda marketplace_fee', async () => {
    const mp = fakeMp({ '/v1/orders': () => ({ id: 'ORD2', type_response: { qr_data: 'x' } }) })
    await createQrOrder('tok', { posExternalId: 'P', amountCents: 1000, externalReference: 'r', description: 'd' }, mp.fetchImpl)
    expect(JSON.parse(String(mp.calls[0].init.body)).marketplace_fee).toBeUndefined()
  })

  it('aprobado solo si está procesado por el mismo monto', async () => {
    const ok = fakeMp({ '/v1/orders/': () => ({ status: 'processed', transactions: { payments: [{ id: 'PAY1', status: 'processed', amount: '8500.00', paid_amount: '8500.00' }] } }) })
    expect(await qrOrderStatus('tok', 'ORD1', 850_000, ok.fetchImpl)).toMatchObject({ state: 'approved', paymentId: 'PAY1' })
    expect((await qrOrderStatus('tok', 'ORD1', 900_000, ok.fetchImpl)).state).toBe('error')
    const waiting = fakeMp({ '/v1/orders/': () => ({ status: 'created', transactions: { payments: [{ status: 'created' }] } }) })
    expect((await qrOrderStatus('tok', 'ORD1', 850_000, waiting.fetchImpl)).state).toBe('waiting')
    const expired = fakeMp({ '/v1/orders/': () => ({ status: 'expired' }) })
    expect((await qrOrderStatus('tok', 'ORD1', 850_000, expired.fetchImpl)).state).toBe('expired')
  })

  it('sucursal y caja: reusa las existentes por external_id; crea las que faltan', async () => {
    const { storeExternalId, posExternalId } = qrExternalIds('65f000000000000000000001')
    const mp = fakeMp({
      '/users/me': () => ({ id: 777 }),
      '/users/777/stores/search': () => ({ results: [{ id: 55 }] }),
      '/pos?': () => ({ results: [] }),
      '/v2/pos': () => ({ id: 9, external_id: posExternalId }),
    })
    const r = await ensureQrPos('tok', { _id: '65f000000000000000000001', name: 'Centro', address: 'Corrientes 1234' }, mp.fetchImpl)
    expect(r).toEqual({ mpUserId: '777', storeId: '55', posExternalId })
    const created = mp.calls.find(c => c.path === '/v2/pos')!
    expect(JSON.parse(String(created.init.body))).toMatchObject({ external_store_id: storeExternalId, external_id: posExternalId, config: { qr: { operating_mode: 'pdv' } } })
    expect(mp.calls.some(c => c.path === '/users/777/stores' && c.init.method === 'POST')).toBe(false)
  })
})
