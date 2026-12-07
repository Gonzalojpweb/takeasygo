// ─────────────────────────────────────────────────────────────────────────────
// /api/v1/customers — Búsqueda y perfil de clientes para el ROS
// ─────────────────────────────────────────────────────────────────────────────
// El ROS busca clientes al crear órdenes. El Sync Layer:
// 1. Busca por phoneHash o por el índice ciego (searchTokens: huellas HMAC
//    que calcula el SaaS) en MongoDB, sin descifrar. nameSearchToken (nombre
//    en claro) queda solo como respaldo de registros viejos sin huellas.
// 2. Descifra solo los resultados filtrados vía /internal/decrypt del SaaS
// 3. Aplica feature gate según el plan del tenant

import { Router, type Request, type Response } from "express"
import { ConsumerModel } from "@takeasygo/db"
import { canAccess, normalizeForSearch, escapeRegex, type Plan } from "@takeasygo/business"
import { customerQueryTokens, customerSearchTokens, decryptNames, encryptFields } from "../services/internal-api"
import crypto from "crypto"
import { findTenantById } from "../services/tenant-lookup"

// ── Types ────────────────────────────────────────────────────────────────────

interface CustomerSearchResult {
  customerId: string
  name: string
  phone?: string
  email?: string
  totalOrders: number
  totalSpent: number
  lastOrderAt: Date | null
  isLoyaltyMember: boolean
  // Premium only
  segment?: string | null
  healthScore?: number | null
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function hashPhoneForSearch(phone: string): string {
  const digits = phone.replace(/\D/g, "")
  const normalized = digits.length >= 10 ? digits.slice(-10) : digits
  return crypto.createHash("sha256").update(normalized).digest("hex")
}

function getBasicFields(consumer: any): CustomerSearchResult {
  return {
    customerId: consumer.customerId,
    name: "", // will be decrypted
    totalOrders: consumer.totalOrders ?? 0,
    totalSpent: consumer.totalSpent ?? 0,
    lastOrderAt: consumer.lastOrderAt ?? null,
    isLoyaltyMember: consumer.isLoyaltyMember ?? false,
  }
}

function getPremiumFields(consumer: any, profile?: any): CustomerSearchResult {
  return {
    ...getBasicFields(consumer),
    phone: "", // will be decrypted
    email: "", // will be decrypted
    segment: profile?.segment ?? null,
    healthScore: profile?.healthScore?.total ?? null,
  }
}

// ── Routes ───────────────────────────────────────────────────────────────────

export function customersRouter(): Router {
  const router = Router()

  // ── GET /api/v1/customers/search ──────────────────────────────────────────
  // Búsqueda de clientes para el ROS.
  // Query params: ?q=<nombre o teléfono> | ?phone=<teléfono exacto>
  router.get("/search", async (req: Request, res: Response) => {
    try {
      const tenantId = req.auth?.tenantId
      if (!tenantId) {
        return res.status(401).json({ error: "Missing tenant context" })
      }

      const q = (req.query.q as string || "").trim()
      const phone = (req.query.phone as string || "").trim()

      if (!q && !phone) {
        return res.status(400).json({ error: "q or phone parameter required" })
      }

      // 1. Get tenant plan for feature gate (colección real de comercios)
      const tenant = await findTenantById<{ plan?: string }>(tenantId, ["plan"])
      if (!tenant) {
        return res.status(404).json({ error: "Tenant not found" })
      }

      const plan: Plan = (tenant.plan as Plan) || "trial"
      const isPremium = canAccess(plan, "crm")

      // 2. Search by phoneHash or nameSearchToken
      let consumers: any[] = []

      if (phone) {
        // Exact phone search via phoneHash
        const phoneHash = hashPhoneForSearch(phone)
        consumers = await ConsumerModel.find({
          tenantIds: tenantId,
          phoneHash,
        })
          .limit(20)
          .lean()
      } else if (q) {
        // Check if query looks like a phone (digits only or starts with +)
        const isPhoneQuery = /^[\d+\s()-]+$/.test(q)

        if (isPhoneQuery) {
          // Search by phoneHash
          const phoneHash = hashPhoneForSearch(q)
          consumers = await ConsumerModel.find({
            tenantIds: tenantId,
            phoneHash,
          })
            .limit(20)
            .lean()
        }

        // Índice ciego (06/12/2026): nombre, final del teléfono o email, sin
        // datos en claro. Si el SaaS no responde, sigue con el respaldo.
        if (consumers.length === 0) {
          const tokens = await customerQueryTokens(q).catch((err) => {
            console.warn("[customers] search-tokens no disponible:", (err as Error)?.message)
            return [] as string[]
          })
          if (tokens.length > 0) {
            consumers = await ConsumerModel.find({ tenantIds: tenantId, searchTokens: { $all: tokens } })
              .limit(20)
              .lean()
          }
        }

        // Respaldo: registros viejos con nameSearchToken (nombre en claro)
        if (consumers.length === 0) {
          const normalizedQ = normalizeForSearch(q)
          consumers = await ConsumerModel.find({
            tenantIds: tenantId,
            nameSearchToken: { $regex: escapeRegex(normalizedQ), $options: "i" },
          })
            .limit(20)
            .lean()
        }
      }

      if (consumers.length === 0) {
        return res.json({ customers: [], total: 0 })
      }

      // 3. Decrypt names via internal API
      const encryptedNames = consumers.map((c) => c.name).filter(Boolean)
      const decryptedNames = await decryptNames(encryptedNames)

      // Map decrypted names back to consumers
      const nameMap = new Map<string, string>()
      let nameIdx = 0
      for (const consumer of consumers) {
        if (consumer.name) {
          nameMap.set(consumer._id.toString(), decryptedNames[nameIdx] || "")
          nameIdx++
        }
      }

      // 4. Build response based on plan
      const results: CustomerSearchResult[] = consumers.map((consumer) => {
        const base = isPremium
          ? getPremiumFields(consumer)
          : getBasicFields(consumer)

        base.name = nameMap.get(consumer._id.toString()) || ""

        return base
      })

      // 5. For premium, also decrypt phone and email for each result
      if (isPremium) {
        const encryptedPhones = consumers
          .map((c) => c.phone)
          .filter(Boolean)
        const encryptedEmails = consumers
          .map((c) => c.email)
          .filter(Boolean)

        const [decryptedPhones, decryptedEmails] = await Promise.all([
          encryptedPhones.length > 0
            ? decryptNames(encryptedPhones)
            : Promise.resolve([]),
          encryptedEmails.length > 0
            ? decryptNames(encryptedEmails)
            : Promise.resolve([]),
        ])

        let phoneIdx = 0
        let emailIdx = 0
        for (const result of results) {
          const consumer = consumers.find(
            (c) => c.customerId === result.customerId
          )
          if (consumer?.phone) {
            result.phone = decryptedPhones[phoneIdx] || ""
            phoneIdx++
          }
          if (consumer?.email) {
            result.email = decryptedEmails[emailIdx] || ""
            emailIdx++
          }
        }
      }

      return res.json({ customers: results, total: results.length })
    } catch (error) {
      console.error("[customers] search error:", error)
      return res.status(500).json({ error: "Internal error" })
    }
  })

  // ── GET /api/v1/customers/:customerId/orders ──────────────────────────────
  // Historial de órdenes de un cliente (solo premium).
  router.get("/:customerId/orders", async (req: Request, res: Response) => {
    try {
      const tenantId = req.auth?.tenantId
      if (!tenantId) {
        return res.status(401).json({ error: "Missing tenant context" })
      }

      const { customerId } = req.params

      // Feature gate: orders history requires CRM (premium)
      const tenant = await findTenantById<{ plan?: string }>(tenantId, ["plan"])
      if (!tenant) {
        return res.status(404).json({ error: "Tenant not found" })
      }

      const plan: Plan = (tenant.plan as Plan) || "trial"
      if (!canAccess(plan, "crm")) {
        return res
          .status(403)
          .json({ error: "CRM no disponible en tu plan actual." })
      }

      // Find consumer by customerId
      const consumer = await ConsumerModel.findOne({
        customerId,
        tenantIds: tenantId,
      }).lean()

      if (!consumer) {
        return res.status(404).json({ error: "Customer not found" })
      }

      // Query orders by customerId or phoneHash
      const orderFilter: Record<string, any> = {
        tenantId,
        deletedAt: null,
      }

      if (consumer.customerId) {
        orderFilter["customer.customerId"] = consumer.customerId
      } else if (consumer.phoneHash) {
        orderFilter["customer.phoneHash"] = consumer.phoneHash
      }

      // Use the SyncOrderModel from @takeasygo/db
      const { SyncOrderModel } = await import("@takeasygo/db")

      const page = Math.max(
        1,
        parseInt((req.query.page as string) || "1", 10)
      )
      const limit = Math.min(
        50,
        Math.max(1, parseInt((req.query.limit as string) || "10", 10))
      )

      const [orders, total] = await Promise.all([
        SyncOrderModel.find(orderFilter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        SyncOrderModel.countDocuments(orderFilter),
      ])

      return res.json({
        orders,
        total,
        page,
        totalPages: Math.ceil(total / limit),
      })
    } catch (error) {
      console.error("[customers] orders error:", error)
      return res.status(500).json({ error: "Internal error" })
    }
  })

  // ── POST /api/v1/customers ─────────────────────────────────────────────────
  // Crear un nuevo cliente desde el POS.
  router.post("/", async (req: Request, res: Response) => {
    try {
      const tenantId = req.auth?.tenantId
      if (!tenantId) {
        return res.status(401).json({ error: "Missing tenant context" })
      }

      const { name, phone, email } = req.body

      if (!name || typeof name !== "string" || name.trim().length === 0) {
        return res.status(400).json({ error: "name is required" })
      }

      // 1. Encrypt sensitive fields via SaaS internal API
      const encryptBatch: { field: string; value: string }[] = [
        { field: "name", value: name.trim() },
      ]
      if (phone) encryptBatch.push({ field: "phone", value: phone.trim() })
      if (email) encryptBatch.push({ field: "email", value: email.trim() })

      const { encrypted } = await encryptFields(encryptBatch)

      const encryptedName = encrypted[0] || ""
      const encryptedPhone = phone ? encrypted[encryptBatch.findIndex(e => e.field === "phone")] || "" : ""
      const encryptedEmail = email ? encrypted[encryptBatch.findIndex(e => e.field === "email")] || "" : ""

      // 2. Compute search tokens
      const phoneDigits = phone ? phone.replace(/\D/g, "") : ""
      const phoneHash = phoneDigits ? crypto.createHash("sha256").update(phoneDigits.slice(-10)).digest("hex") : ""

      // 3. Create consumer document
      const consumer = await ConsumerModel.create({
        customerId: crypto.randomUUID(),
        name: encryptedName,
        phone: encryptedPhone,
        email: encryptedEmail,
        phoneHash,
        // 06/12/2026: ya no se guarda el nombre en claro; huellas del índice ciego.
        // Si el SaaS no responde, el cliente se crea igual (el respaldo lo completa).
        searchTokens: await customerSearchTokens({ name: name.trim(), phone: phone?.trim(), email: email?.trim() }).catch(() => [] as string[]),
        tenantIds: [tenantId],
        totalOrders: 0,
        totalSpent: 0,
        firstOrderAt: null,
        lastOrderAt: null,
        isLoyaltyMember: false,
        isCorporate: false,
        source: 'pos_manual',
      })

      return res.status(201).json({
        customerId: consumer.customerId,
        name: name.trim(),
        phone: phone?.trim() || null,
        email: email?.trim() || null,
      })
    } catch (error: any) {
      if (error?.code === 11000) {
        return res.status(409).json({ error: "Ya existe un cliente con ese teléfono o email" })
      }
      console.error("[customers] create error:", error)
      return res.status(500).json({ error: "Internal error" })
    }
  })

  // ── PUT /api/v1/customers/:customerId ──────────────────────────────────────
  // Actualizar un cliente existente desde el POS.
  router.put("/:customerId", async (req: Request, res: Response) => {
    try {
      const tenantId = req.auth?.tenantId
      if (!tenantId) {
        return res.status(401).json({ error: "Missing tenant context" })
      }

      const { customerId } = req.params
      const { name, phone, email } = req.body

      // Find existing consumer
      const consumer = await ConsumerModel.findOne({
        customerId,
        tenantIds: tenantId,
      }).lean()

      if (!consumer) {
        return res.status(404).json({ error: "Customer not found" })
      }

      // 1. Encrypt changed fields
      const encryptBatch: { field: string; value: string }[] = []

      if (name && typeof name === "string" && name.trim()) {
        encryptBatch.push({ field: "name", value: name.trim() })
      }
      if (phone && typeof phone === "string") {
        encryptBatch.push({ field: "phone", value: phone.trim() })
      }
      if (email && typeof email === "string") {
        encryptBatch.push({ field: "email", value: email.trim() })
      }

      let encrypted: string[] = []
      if (encryptBatch.length > 0) {
        const result = await encryptFields(encryptBatch)
        encrypted = result.encrypted
      }

      // 2. Build update
      const update: Record<string, any> = {}
      let idx = 0

      if (name && typeof name === "string" && name.trim()) {
        update.name = encrypted[idx++] || ""
        // 06/12/2026: se borra el nombre en claro heredado; las huellas van abajo.
        update.nameSearchToken = ""
      }
      if (phone && typeof phone === "string") {
        update.phone = encrypted[idx++] || ""
        const phoneDigits = phone.replace(/\D/g, "")
        update.phoneHash = phoneDigits
          ? crypto.createHash("sha256").update(phoneDigits.slice(-10)).digest("hex")
          : ""
      }
      if (email && typeof email === "string") {
        update.email = encrypted[idx++] || ""
      }

      const newTokens = await customerSearchTokens({
        name: typeof name === "string" ? name.trim() : undefined,
        phone: typeof phone === "string" ? phone.trim() : undefined,
        email: typeof email === "string" ? email.trim() : undefined,
      }).catch(() => [] as string[])
      await ConsumerModel.updateOne(
        { _id: consumer._id },
        newTokens.length ? { $set: update, $addToSet: { searchTokens: { $each: newTokens } } } : { $set: update },
      )

      return res.json({
        customerId: consumer.customerId,
        name: name?.trim() || "",
        phone: phone?.trim() || null,
        email: email?.trim() || null,
      })
    } catch (error: any) {
      if (error?.code === 11000) {
        return res.status(409).json({ error: "Ya existe un cliente con ese teléfono o email" })
      }
      console.error("[customers] update error:", error)
      return res.status(500).json({ error: "Internal error" })
    }
  })

  return router
}
