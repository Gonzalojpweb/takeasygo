import { connectDB } from '@/lib/mongoose'
import Lead from '@/models/Lead'
import { rateLimit } from '@/lib/rateLimit'
import { createLeadSchema } from '@/lib/schemas'
import { encrypt, hashEmail } from '@/lib/crypto'
import { decodeRefCookie, REF_COOKIE } from '@/lib/influencers/cookie'
import { NextRequest, NextResponse } from 'next/server'

export async function POST(request: NextRequest) {
    try {
        const ip = request.headers.get('x-forwarded-for') || 'unknown'
        const { success } = await rateLimit(`lead:${ip}`, 10, 60_000)
        if (!success) {
            return NextResponse.json({ error: 'Demasiadas solicitudes' }, { status: 429 })
        }

        const parsed = createLeadSchema.safeParse(await request.json())
        if (!parsed.success) {
            return NextResponse.json(
                { error: 'Datos inválidos', details: parsed.error.flatten().fieldErrors },
                { status: 400 }
            )
        }

        await connectDB()
        const { name, email, phone, ...rest } = parsed.data
        // Influencers (04/12/2026): si llegó por el link de un influencer, el
        // lead lo guarda; cuando se da de alta con ese email, queda atribuido.
        const ref = decodeRefCookie(request.cookies.get(REF_COOKIE)?.value)
        await Lead.create({
            ...rest,
            name:  encrypt(name),
            email: encrypt(email),
            phone: encrypt(phone),
            emailHash: hashEmail(email.toLowerCase().trim()),
            influencerCode: ref?.code ?? null,
            influencerClickedAt: ref?.clickedAt ?? null,
        })

        return NextResponse.json({ ok: true }, { status: 201 })
    } catch (error) {
        return NextResponse.json({ error: 'Error al procesar la solicitud' }, { status: 500 })
    }
}
