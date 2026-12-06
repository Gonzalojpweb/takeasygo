import { NextResponse } from 'next/server'
import { z } from 'zod'
import { setTenantFlag } from '@/lib/feature-flags-server'
import { FLAGS } from '@/lib/feature-flags'
import { inventoryRoute, readInventoryBody, InventoryError } from '@/lib/inventory/route'

const toggleSchema = z.object({
  enabled: z.boolean(),
})

/**
 * POST /api/[tenant]/inventory/toggle-v3
 * Permite a los usuarios con capacidad 'manage' (admin, manager, ops)
 * activar o desactivar la versión V3 de inventario para el tenant en la base de datos.
 */
export const POST = inventoryRoute('manage', async (ctx) => {
  const raw = await readInventoryBody(ctx.request)
  const parsed = toggleSchema.safeParse(raw)
  if (!parsed.success) {
    throw InventoryError.validation('El campo enabled (booleano) es requerido')
  }

  const { enabled } = parsed.data

  // 06/12/2026: antes $set por ruta ('flags.inventory.v3') guardaba la flag
  // anidada y la app no la reconocía. setTenantFlag la guarda plana.
  await setTenantFlag(ctx.tenantObjectId, FLAGS.INVENTORY_V3, enabled)

  return NextResponse.json({
    ok: true,
    enabled,
    message: enabled
      ? 'Versión V3 activada para el comercio'
      : 'Versión clásica activada para el comercio',
  })
})
