import { describe, it, expect } from 'vitest'
import { buildBenefitEmail } from '@/lib/network/notify'

const base = { title: '20% en tu próxima compra', receiverTenantId: 'r1', expiresAt: new Date('2026-12-31T15:00:00Z') }

describe('aviso «Ganaste un beneficio»', () => {
  it('cliente con cuenta: link a Mis beneficios', () => {
    const { subject, html } = buildBenefitEmail({ emitterName: 'Pizzería Demo', baseUrl: 'https://tgo.test', benefits: [{ ...base, claimToken: null, receiverName: 'Café Demo' }] })
    expect(subject).toBe('Ganaste un beneficio en Café Demo 🎁')
    expect(html).toContain('https://tgo.test/app/beneficios"')
    expect(html).toContain('Ver mi beneficio')
    expect(html).toContain('31 de diciembre')
  })

  it('sin cuenta: link para guardarlo con el token', () => {
    const { html } = buildBenefitEmail({ emitterName: 'Pizzería Demo', baseUrl: 'https://tgo.test', benefits: [{ ...base, claimToken: 'tok_123', receiverName: 'Café Demo' }] })
    expect(html).toContain('/app/beneficios?reclamar=tok_123')
    expect(html).toContain('Guardar mi beneficio')
  })

  it('varios beneficios y escapa los nombres', () => {
    const { subject, html } = buildBenefitEmail({ emitterName: 'A<b>', baseUrl: 'https://tgo.test', benefits: [
      { ...base, claimToken: null, receiverName: 'Uno' }, { ...base, claimToken: null, receiverName: 'Dos' },
    ] })
    expect(subject).toBe('Ganaste 2 beneficios por tu compra en A<b> 🎁')
    expect(html).toContain('A&lt;b&gt;')
    expect(html).not.toContain('A<b>')
  })
})
