import type { ComponentType } from "react"
import { LayoutGrid, Utensils, Banknote, BarChart3, Gauge, FileText, Settings, UserRound, Contact } from "lucide-react"

// ============================================================================
// Contextos operativos del ROS — definición única
// ============================================================================
// ROS Design System:
//   · Navigation representa CONTEXTOS, nunca escenas (W0S §3).
//   · "Los roles no cambian el sistema. Cambian el acceso al sistema."
//     (Operational Roles Matrix): cada contexto declara qué roles lo operan.
//   · El Context Panel nunca desaparece (Scene Architecture DD-001): cuando no
//     hay entidad activa muestra un estado vacío PROPIO del contexto, no el
//     de otro ("Seleccioná una mesa" en Caja era incorrecto).
//
// Roles POS: admin | manager | cashier (terminal de caja, token hub) y
// waiter (celular del mozo, token handheld). Reportes (Ventas) es
// Manager/Admin; el mozo solo opera el Salón (Roles Matrix).
// ============================================================================

export type ContextId = "counter" | "waiter" | "flota" | "caja" | "ventas" | "resumen" | "facturacion" | "config" | "usuario" | "clientes"

export interface RosContext {
  id: ContextId
  /** Etiqueta corta de la navegación. */
  label: string
  /** Título del Header: "¿dónde estoy?". */
  title: string
  icon: ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>
  roles: readonly string[]
  /** Estado vacío del Context Panel en este contexto. */
  empty: { title: string; hint: string }
  /** «account»: Usuario y Configuración, abajo y separados de la operación. */
  section?: "operation" | "account"
}

const ALL_HUB_ROLES = ["admin", "manager", "cashier"] as const
const KNOWN_ROLES = ["admin", "manager", "cashier", "waiter"] as const

// Orden del sidebar (piloto 06/11, por frecuencia de uso en el turno):
// Counter, Caja, Ventas, Facturación, Clientes, Resumen; abajo y separados,
// Usuario y Configuración. Salón (vista del mozo) solo para el rol waiter.
export const ROS_CONTEXTS: readonly RosContext[] = [
  {
    id: "counter",
    label: "Counter",
    title: "Counter",
    icon: LayoutGrid,
    roles: ALL_HUB_ROLES,
    empty: { title: "Sin mesa seleccionada", hint: "Tocá una mesa del salón o empezá una venta de mostrador." },
  },
  {
    id: "waiter",
    label: "Salón",
    title: "Salón — Mesas",
    icon: Utensils,
    // Piloto 06/11: solo el mozo. En la terminal de caja el salón ya es
    // una vista del Counter; tenerlo dos veces confundía al cajero.
    roles: ["waiter"],
    empty: { title: "Sin mesa seleccionada", hint: "Elegí una mesa para tomar el pedido o ver su estado en cocina." },
  },
  {
    id: "caja",
    label: "Caja",
    title: "Caja",
    icon: Banknote,
    roles: ALL_HUB_ROLES,
    empty: { title: "Sin caja activa", hint: "Abrí la caja del turno para empezar a registrar movimientos." },
  },
  {
    id: "ventas",
    label: "Ventas",
    title: "Ventas del día",
    icon: BarChart3,
    roles: ["admin", "manager"],
    empty: { title: "Sin venta seleccionada", hint: "Elegí una venta para ver su detalle." },
  },
  {
    // Fase L: factura electrónica operada desde el POS (comprobantes,
    // reintento, reimpresión, nota de crédito, Libro IVA) + centro de ayuda.
    // La configuración (CUIT, certificado) sigue en el panel de admin.
    id: "facturacion",
    label: "Facturación",
    title: "Factura electrónica",
    icon: FileText,
    roles: ALL_HUB_ROLES,
    empty: { title: "Sin comprobante seleccionado", hint: "Elegí un comprobante para reintentarlo, reimprimirlo o emitir la nota de crédito." },
  },
  {
    // Fase 4 (29/10): ficha operativa del cliente, club y canjes a entregar.
    id: "clientes",
    label: "Clientes",
    title: "Clientes",
    icon: Contact,
    roles: ALL_HUB_ROLES,
    empty: { title: "Sin cliente seleccionado", hint: "Buscá por nombre o celular." },
  },
  {
    // Fase H: dashboard del día (KPIs por canal, comensales, tendencias).
    // El cajero lo ve sin ingresos (el server los oculta).
    id: "resumen",
    label: "Resumen",
    title: "Resumen del día",
    icon: Gauge,
    roles: ALL_HUB_ROLES,
    empty: { title: "Ahora en el local", hint: "Mesas, comensales y pedidos en tiempo real." },
  },
  // Flota oculta por ahora (decisión del dueño 31/10): el contexto y su
  // widget siguen en el código; para volver a mostrarla, descomentar este
  // bloque y el ícono Bike en el import de lucide-react.
  // {
  //   id: "flota",
  //   label: "Flota",
  //   title: "Flota",
  //   icon: Bike,
  //   roles: ALL_HUB_ROLES,
  //   empty: { title: "Sin trabajo seleccionado", hint: "Elegí un pedido listo o un repartidor para ver el detalle." },
  // },
  {
    // Fase 3 (29/10): mi perfil (todos) y equipo de la sede (admin y encargado).
    id: "usuario",
    label: "Usuario",
    title: "Usuario",
    icon: UserRound,
    roles: KNOWN_ROLES,
    empty: { title: "Usuario", hint: "Tu perfil y, si sos encargado, el equipo de la sede." },
    section: "account",
  },
  {
    // Fase 1 (29/10): configuración del POS — impresoras, comprobantes y,
    // en las fases siguientes, cajas, turnos, deliverys y dispositivos.
    id: "config",
    label: "Configuración",
    title: "Configuración",
    icon: Settings,
    roles: ["admin", "manager"],
    empty: { title: "Configuración", hint: "Elegí una sección y un elemento para editarlo." },
    section: "account",
  },
]

/**
 * Contextos visibles para un rol. Sin rol conocido (Sync viejo) se muestran los de caja.
 * `modules` = módulos del rubro (perfil del Sync): un comercio sin salón
 * (`dineIn`) no muestra la vista del mozo. Sin `modules`, todo como siempre.
 */
export function contextsForRole(role: string | undefined, modules?: readonly string[]): RosContext[] {
  const effective = role && KNOWN_ROLES.includes(role as (typeof KNOWN_ROLES)[number]) ? role : "cashier"
  const features = posFeatures(modules)
  return ROS_CONTEXTS.filter((c) => c.roles.includes(effective) && (c.id !== "waiter" || features.dineIn))
}

/** Qué partes gastronómicas del POS ve el comercio según su rubro. */
export interface PosFeatures {
  /** Salón, mesas y vista del mozo. */
  dineIn: boolean
  /** Reservaciones. */
  reservations: boolean
}

/**
 * Multi-rubro (06/12/2026): un comercio que no es gastronómico no ve Salón ni
 * Reservaciones (ruido visual). Sin lista de módulos (Sync anterior, sesión
 * guardada) se muestra todo, para no quitarle nada a un restaurante.
 */
export function posFeatures(modules: readonly string[] | null | undefined): PosFeatures {
  if (!Array.isArray(modules)) return { dineIn: true, reservations: true }
  return { dineIn: modules.includes("dineIn"), reservations: modules.includes("reservations") }
}

export function findContext(id: string): RosContext {
  return ROS_CONTEXTS.find((c) => c.id === id) ?? ROS_CONTEXTS[0]
}

const ROLE_LABELS: Record<string, string> = {
  admin: "Administrador",
  manager: "Encargado",
  cashier: "Cajero",
  waiter: "Mozo",
}

export function roleLabel(role: string | undefined): string {
  return (role && ROLE_LABELS[role]) || "Operador"
}
