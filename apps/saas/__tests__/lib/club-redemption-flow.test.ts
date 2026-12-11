import { describe, it, expect } from 'vitest'
import {
  expiryAfterArrival,
  newRedemptionSecret,
  parseRedemptionCredential,
  phoneLast4,
  redemptionDynamicCode,
  redemptionPayload,
  redemptionRef,
  verifyRedemptionDynamicCode,
  ARRIVAL_GRACE_MS,
} from '@/lib/club/redemption-code'
import { checkRedemptionCredential } from '@/lib/club/pos-rewards'
import { memberStageOf, redemptionTicketLines, redemptionWhatsappText, shortName } from '@/lib/club/redemption-flow'
import { encrypt } from '@/lib/crypto'

// Datos ficticios: ids, códigos y nombres inventados. Clave de cifrado de prueba.
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64')
const ID = 'a'.repeat(24)
const OTHER_ID = 'b'.repeat(24)
const CODE = 'TGO-AB12-CD34'

describe('QR dinámico del canje', () => {
  it('lee QR, código manual y código fijo', () => {
    expect(parseRedemptionCredential(`TGOC:${ID}:123456`)).toEqual({ kind: 'qr', redemptionId: ID, code: '123456' })
    expect(parseRedemptionCredential('ab12cd34-123456')).toEqual({ kind: 'manual', ref: 'AB12CD34', code: '123456' })
    expect(parseRedemptionCredential('AB12CD34 123456')).toEqual({ kind: 'manual', ref: 'AB12CD34', code: '123456' })
    expect(parseRedemptionCredential('tgo-ab12-cd34')).toEqual({ kind: 'fixed', redemptionCode: CODE })
    expect(parseRedemptionCredential('hola')).toBeNull()
    expect(parseRedemptionCredential(42)).toBeNull()
  })

  it('el código manual usa la referencia del código fijo', () => {
    expect(redemptionRef(CODE)).toBe('AB12CD34')
    expect(redemptionPayload(ID, CODE, '654321')).toEqual({ qr: `TGOC:${ID.toUpperCase()}:654321`, manual: 'AB12CD34-654321' })
  })

  it('el QR usa solo caracteres alfanuméricos de QR (mayúsculas, dígitos, «:»)', () => {
    expect(redemptionPayload(ID, CODE, '654321').qr).toMatch(/^[0-9A-Z:]+$/)
  })

  it('lee el QR aunque la lectora USB cambie o pierda el «:»', () => {
    const upper = ID.toUpperCase()
    for (const raw of [`TGOC:${upper}:123456`, `TGOCÑ${upper}Ñ123456`, `tgoc;${ID};123456`, `TGOC${upper}123456`]) {
      expect(parseRedemptionCredential(raw)).toEqual({ kind: 'qr', redemptionId: ID, code: '123456' })
    }
  })

  it('acepta el paso vigente y el anterior, rechaza viejos y reutilizados', () => {
    const secret = newRedemptionSecret()
    const now = Date.UTC(2026, 11, 10, 15, 0, 10)
    const { code, step } = redemptionDynamicCode(secret, now)
    expect(verifyRedemptionDynamicCode(secret, code, null, now)).toBe(step)
    expect(verifyRedemptionDynamicCode(secret, code, null, now + 30_000)).toBe(step) // −1 paso
    expect(verifyRedemptionDynamicCode(secret, code, null, now + 120_000)).toBeNull() // captura vieja
    expect(verifyRedemptionDynamicCode(secret, code, step, now)).toBeNull() // ya usado
    expect(verifyRedemptionDynamicCode(secret, 'abc', null, now)).toBeNull()
  })

  it('al llegar, el canje vence en max(vencimiento, llegada + 2 h)', () => {
    const arrived = new Date('2026-12-10T15:00:00Z')
    const soon = new Date('2026-12-10T15:30:00Z')
    const later = new Date('2026-12-11T15:00:00Z')
    expect(expiryAfterArrival(soon, arrived).getTime()).toBe(arrived.getTime() + ARRIVAL_GRACE_MS)
    expect(expiryAfterArrival(later, arrived)).toBe(later)
    expect(expiryAfterArrival(null, arrived).getTime()).toBe(arrived.getTime() + ARRIVAL_GRACE_MS)
  })

  it('muestra solo los últimos 4 del celular', () => {
    expect(phoneLast4('+54 9 11 5555-0199')).toBe('0199')
    expect(phoneLast4('12')).toBeNull()
    expect(phoneLast4(null)).toBeNull()
  })
})

describe('Validación en caja (checkRedemptionCredential)', () => {
  const secret = newRedemptionSecret()
  const withQr = { _id: ID, redemptionCode: CODE, qrSecretEnc: encrypt(secret), qrLastStep: null }
  const legacy = { _id: ID, redemptionCode: CODE, qrSecretEnc: null, qrLastStep: null }

  it('acepta el QR dinámico y el código manual vigentes', () => {
    const { code } = redemptionDynamicCode(secret)
    expect(checkRedemptionCredential(withQr, `TGOC:${ID}:${code}`)?.via).toBe('qr')
    expect(checkRedemptionCredential(withQr, `AB12CD34-${code}`)?.via).toBe('qr')
  })

  it('rechaza el QR de otro canje y el código manual de otra referencia', () => {
    const { code } = redemptionDynamicCode(secret)
    expect(checkRedemptionCredential(withQr, `TGOC:${OTHER_ID}:${code}`)).toBeNull()
    expect(checkRedemptionCredential(withQr, `ZZ99ZZ99-${code}`)).toBeNull()
  })

  it('el código fijo solo vale en canjes viejos sin QR dinámico', () => {
    expect(checkRedemptionCredential(withQr, CODE)).toBeNull()
    expect(checkRedemptionCredential(legacy, CODE)).toEqual({ via: 'code', step: null })
    expect(checkRedemptionCredential(legacy, 'TGO-ZZZZ-ZZZZ')).toBeNull()
  })
})

describe('Etapa que ven el cliente y la caja', () => {
  it('pendiente: guardado o en el local', () => {
    expect(memberStageOf({ status: 'pending', fulfillment: null }, null)).toBe('saved')
    expect(memberStageOf({ status: 'pending', fulfillment: { stage: 'arrived' } }, null)).toBe('arrived')
  })
  it('validado: preparando hasta que la venta se entrega', () => {
    expect(memberStageOf({ status: 'claimed', orderId: ID }, 'confirmed')).toBe('preparing')
    expect(memberStageOf({ status: 'claimed', orderId: ID }, 'delivered')).toBe('delivered')
    expect(memberStageOf({ status: 'claimed', orderId: null }, null)).toBe('delivered')
    expect(memberStageOf({ status: 'expired' }, null)).toBe('expired')
  })
})

describe('Ticket en caja y WhatsApp a la sede', () => {
  it('nombre corto: sin apellido completo', () => {
    expect(shortName('Ana María Gómez')).toBe('Ana G.')
    expect(shortName('Ana')).toBe('Ana')
    expect(shortName('')).toBe('Cliente')
  })

  it('el ticket muestra lo justo para validar (sin código completo)', () => {
    const lines = redemptionTicketLines({
      locationName: 'Sede Centro',
      memberName: 'Ana G.',
      phoneLast4: '0199',
      rewardName: 'Café gratis',
      deliverLine: '1 x Café con leche',
      arrivedAt: new Date('2026-12-10T15:32:00Z'),
      timezone: 'America/Argentina/Buenos_Aires',
      codeHint: 'CD34',
      kitchenAuto: false,
    })
    const text = lines.map((l) => l.text).join('\n')
    expect(text).toContain('CANJE DEL CLUB')
    expect(text).toContain('termina en 0199')
    expect(text).toContain('Llegó: 12:32')
    expect(text).toContain('...CD34')
    expect(text).not.toContain('AB12')
    expect(text).toContain('Validá el QR')
  })

  it('un aviso individual o un resumen si llegaron varios', () => {
    const one = redemptionWhatsappText('Sede Centro', [{ memberName: 'Ana G.', rewardName: 'Café', at: '12:32' }])
    expect(one).toContain('Ana G. está en el local')
    const many = redemptionWhatsappText('Sede Centro', Array.from({ length: 8 }, (_, i) => ({ memberName: `Cliente ${i}`, rewardName: 'Café', at: '12:32' })))
    expect(many).toContain('8 canjes del Club')
    expect(many).toContain('… y 2 más')
  })
})
