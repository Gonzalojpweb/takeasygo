'use client'

import { filterBySearch } from '@takeasygo/business/browser'
import { useState, useEffect, useRef } from 'react'
import {
  LayoutDashboard, ShoppingBag, UtensilsCrossed, Users, BarChart3,
  Settings, Printer, ClipboardList, Shield, Activity, CalendarDays,
  CreditCard, Search, ChevronRight, X, BookOpen,
  Target, CheckCircle2, Star, HelpCircle, ArrowRight,
  Sparkles, ShieldCheck, Lock, Database, Clock,
  Gift, Globe, Smartphone, Zap, QrCode,
  BrainCircuit, Truck, Tag
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Plan } from '@/lib/plans'

// ── Types ─────────────────────────────────────────────────────────────────────

type PlanBadge = 'todos' | 'inicial' | 'crecimiento' | 'premium'
type RoleBadge = 'admin' | 'gerente' | 'staff' | 'cajero'

interface Step {
  action: string
  detail?: string
}

interface Section {
  id: string
  icon: React.ElementType
  label: string
  color: string
  bgColor: string
  plan: PlanBadge
  roles: RoleBadge[]
  objective: string
  description: string
  features: { title: string; desc: string; highlight?: 'security' }[]
  steps?: Step[]
  tips?: string[]
}

// ── Data ──────────────────────────────────────────────────────────────────────

const SECTIONS: Section[] = [
  {
    id: 'dashboard',
    icon: LayoutDashboard,
    label: 'Dashboard',
    color: 'text-violet-600',
    bgColor: 'bg-violet-500/10',
    plan: 'todos',
    roles: ['admin', 'gerente', 'staff', 'cajero'],
    objective: 'Tener una vista rápida del estado actual de tu negocio sin entrar en cada módulo.',
    description: 'El Dashboard es la pantalla de inicio del panel. Concentra la información más importante de tu operación en tiempo real: pedidos activos, alertas, score ICO y actividad reciente.',
    features: [
      { title: 'Tarjetas de estado', desc: 'Contadores de pedidos totales, pendientes, confirmados y cancelados del día.' },
      { title: 'Gauge ICO', desc: 'Score de Fiabilidad Operativa visible de un vistazo. Verde = operación sólida. Rojo = hay problemas a resolver.' },
      { title: 'Alertas operativas', desc: 'Avisos automáticos cuando hay pedidos sin confirmar por más de 10 minutos o situaciones que requieren atención.' },
      { title: 'Pedidos recientes', desc: 'Lista de las últimas órdenes con nombre del cliente, total y estado actual.' },
      { title: 'Widget de calificaciones', desc: 'Resumen de las valoraciones recibidas de los clientes.' },
      { title: 'Checklist de onboarding', desc: 'Para cuentas nuevas: guía paso a paso para completar la configuración inicial.' },
    ],
    tips: [
      'Revisá el Dashboard cada mañana antes de abrir para detectar pedidos pendientes de la noche anterior.',
      'Si el gauge ICO está en rojo, entrá al módulo ICO para ver qué factor está fallando y cómo mejorarlo.',
      'Las alertas desaparecen automáticamente cuando se resuelve la situación.',
    ],
  },
  {
    id: 'pedidos',
    icon: ShoppingBag,
    label: 'Pedidos',
    color: 'text-blue-600',
    bgColor: 'bg-blue-500/10',
    plan: 'inicial',
    roles: ['admin', 'gerente', 'staff', 'cajero'],
    objective: 'Gestionar en tiempo real todos los pedidos entrantes: confirmarlos, prepararlos y marcarlos como listos para que el cliente retire.',
    description: 'El módulo de Pedidos es el corazón operativo del día a día. Acá trabajás vos y tu equipo durante el servicio. Muestra todos los pedidos activos organizados por estado y permite avanzarlos en el flujo de preparación.',
    features: [
      { title: 'Vista en tiempo real', desc: 'Los pedidos aparecen automáticamente al llegar, sin necesidad de refrescar la página.' },
      { title: 'Flujo de estados', desc: 'Pendiente → Confirmado → Preparando → Listo → Entregado. Cada cambio notifica al cliente.' },
      { title: 'Indicadores de carga', desc: 'Métricas de cuántos pedidos llegaron en los últimos 30 y 60 minutos para anticipar picos.' },
      { title: 'Detalle del pedido', desc: 'Al abrir un pedido podés ver los ítems, customizaciones, notas del cliente y datos de contacto.' },
      { title: 'Impresión de ticket', desc: 'Botón de impresión manual en cada pedido, además de la impresión automática al confirmar.' },
      { title: 'Filtros por sede', desc: 'Si tenés múltiples sedes, podés filtrar la vista por local.' },
    ],
    steps: [
      { action: 'Entra al módulo Pedidos', detail: 'Verás los pedidos en estado Pendiente organizados por hora de llegada.' },
      { action: 'Confirmá el pedido', detail: 'Tocá "Confirmar" para aceptarlo. El cliente recibe notificación y empieza el contador de tiempo.' },
      { action: 'Cambiá a Preparando', detail: 'Cuando el equipo de cocina empieza, pasá el pedido a este estado.' },
      { action: 'Marcá como Listo', detail: 'Al finalizar la preparación. El cliente recibe notificación para ir a retirar.' },
      { action: 'Marcá como Entregado', detail: 'Al momento de la entrega física al cliente.' },
    ],
    tips: [
      'Confirmá los pedidos lo más rápido posible — el tiempo desde que llega hasta que se confirma impacta directamente en tu score ICO.',
      'Las notas del cliente aparecen destacadas en el detalle del pedido. Revisalas siempre antes de empezar a preparar.',
      'Podés imprimir el ticket en cualquier momento desde el detalle del pedido si la impresión automática falla.',
    ],
  },
  {
    id: 'pedidos-programados',
    icon: Clock,
    label: 'Pedidos Programados',
    color: 'text-sky-600',
    bgColor: 'bg-sky-500/10',
    plan: 'inicial',
    roles: ['admin', 'gerente', 'staff', 'cajero'],
    objective: 'Permitir a los clientes programar la fecha y hora de retiro de su pedido, y gestionar esas órdenes desde el panel.',
    description: 'Los Pedidos Programados permiten que tus clientes no solo pidan para ya, sino que agenden su pedido para un momento específico del día. El sistema valida automáticamente horarios del local, capacidad por franja y anticipación. Los pedidos agendados aparecen en el panel con badges azules y se activan automáticamente cuando llega la hora.',
    features: [
      { title: 'Selector Ahora vs Programar', desc: 'En el checkout, el cliente elige si quiere su pedido inmediato o programado. Si elige programar, se despliega un calendario + grilla de horarios disponibles.' },
      { title: 'Validación automática', desc: 'El sistema verifica que la fecha y hora elegida esté dentro del horario del local, que tenga la anticipación mínima requerida y que la franja no esté llena.' },
      { title: 'Configuración por sede', desc: 'Cada local configura sus propios parámetros: anticipación mínima (default 30 min), máxima (default 24 hs), duración de franjas (default 15 min), capacidad por franja (default 10 pedidos) y ventana de gracia (default 15 min).' },
      { title: 'Badge visual en el panel', desc: 'Los pedidos programados muestran un badge azul ("Programado" o "Activo") y un borde diferenciador en la lista de pedidos.' },
      { title: 'Filtro "Programados"', desc: 'Nuevo tab en el módulo Pedidos para ver solo los pedidos agendados, ordenados por hora programada.' },
      { title: 'Activación automática (Cron)', desc: 'Cada 5 minutos, el sistema revisa los pedidos pendientes de activación y los pasa a estado "active" cuando llega su hora programada.' },
      { title: 'Tracking con countdown', desc: 'El cliente ve una vista especial en el tracking con la fecha/hora programada y una cuenta regresiva en tiempo real hasta que el pedido se activa.' },
      { title: 'Comanda impresa con indicador', desc: 'Los tickets de cocina y caja muestran "PROGRAMADO: DD/MM HH:MM hs" en negrita para que el personal identifique pedidos agendados.' },
      { title: 'Horarios fallback inteligentes', desc: 'Si el admin no configuró horarios de servicio, el sistema usa horarios por defecto: Lun-Vie 08-23, Sáb 09-23, Dom 10-22.' },
    ],
    steps: [
      { action: 'Configurá los parámetros por sede', detail: 'En Configuración → Pedidos Programados, ajustá la anticipación mínima/máxima, duración de franjas y capacidad.' },
      { action: 'Activá la funcionalidad', detail: 'Asegurate de que el toggle "Pedidos programados" esté activado para cada sede donde querés ofrecerlo.' },
      { action: 'Revisá los pedidos programados en el panel', detail: 'En Pedidos → tab "Programados", vas a ver todos los pedidos agendados ordenados por hora.' },
      { action: 'El sistema activa automáticamente', detail: 'No necesitás hacer nada: el cron job activa los pedidos cuando llega su hora. Solo preparalos como un pedido normal.' },
    ],
    tips: [
      'La anticipación mínima de 30 minutos evita que un cliente programe un pedido para dentro de 5 minutos, lo cual no tiene sentido operativo.',
      'Si una franja horaria se llena (llega al máximo de pedidos configurado), esa hora ya no aparece disponible para nuevos clientes.',
      'La ventana de gracia de 15 minutos permite que un pedido programado para las 12:00 siga siendo válido hasta las 12:15 antes de expirar.',
      'El cron job se ejecuta cada 5 minutos. Si configurás la activación justo después de que corrió, el pedido se activa en el siguiente ciclo (máx 5 min de espera).',
    ],
  },
  {
    id: 'menu',
    icon: UtensilsCrossed,
    label: 'Menú',
    color: 'text-emerald-600',
    bgColor: 'bg-emerald-500/10',
    plan: 'todos',
    roles: ['admin', 'gerente'],
    objective: 'Crear y mantener actualizado el menú digital que verán tus clientes al escanear el QR o acceder al link.',
    description: 'El módulo de Menú es donde construís toda la oferta gastronómica de tu restaurante. Desde acá podés agregar categorías, ítems con fotos y precios, customizaciones, disponibilidad horaria y configurar el sistema de upselling inteligente.',
    features: [
      { title: 'Categorías', desc: 'Organizá tu menú en secciones (Entradas, Platos, Postres, Bebidas, etc.) con imagen, descripción y orden personalizable.' },
      { title: 'Ítems con imagen', desc: 'Cada producto puede tener foto, precio, descripción, tags (vegetariano, vegano, etc.) y marcarse como destacado.' },
      { title: 'Customizaciones', desc: 'Grupos de opciones por ítem: elección de punto de cocción, extras, salsas, etc. Pueden ser obligatorias u opcionales, con precio extra.' },
      { title: 'Disponibilidad programada', desc: 'Configurá días y horarios en que cada ítem o categoría está disponible. Fuera del horario, el ítem se oculta automáticamente.' },
      { title: 'Menú bilingüe', desc: 'Traducción automática al inglés con IA. Tus clientes pueden ver el menú en su idioma.' },
      { title: 'Productos destacados', desc: 'Marcá ítems como "Featured" para que aparezcan en la sección de destacados al tope del menú y en las sugerencias de upselling.' },
      { title: 'Sugerir junto a (Upselling manual)', desc: 'Para cada ítem, podés elegir qué otros productos sugerir cuando ese ítem se agrega al carrito. Esto activa la Capa 0 del upselling.' },
      { title: 'Importación CSV', desc: 'Subí tu menú completo desde un archivo Excel/CSV en vez de cargarlo ítem por ítem.' },
      { title: 'Link y QR por sede', desc: 'Cada ubicación tiene su propio link público y código QR para compartir o imprimir.' },
    ],
    steps: [
      { action: 'Creá las categorías primero', detail: 'Antes de agregar ítems, definí la estructura: Entradas, Platos principales, Postres, Bebidas.' },
      { action: 'Agregá los ítems a cada categoría', detail: 'Completá nombre, precio, descripción e imagen. El precio es el único campo obligatorio además del nombre.' },
      { action: 'Configurá las customizaciones', detail: 'Si un ítem tiene opciones (punto de cocción, extras), creá los grupos de customización.' },
      { action: 'Marcá los destacados', detail: 'Activá isFeatured en tus mejores platos para que aparezcan en el carrusel de destacados.' },
      { action: 'Configurá el upselling manual', detail: 'En "Sugerir junto a", elegí qué productos complementan cada ítem (bebidas con platos, postre con principal, etc.).' },
      { action: 'Revisá el menú público', detail: 'Usá el link "Ver menú" para ver exactamente cómo lo ve tu cliente.' },
    ],
    tips: [
      'Las fotos hacen una diferencia enorme. Un menú con imágenes convierte hasta 3 veces más que uno sin fotos.',
      'Configurá el "Sugerir junto a" en tus 5 ítems más vendidos. Ese es el 80% del impacto del upselling.',
      'Usá la disponibilidad programada para ítems de temporada o de horario especial (desayuno, brunch, etc.).',
      'Si tenés muchos ítems, la importación CSV es mucho más rápida que cargar uno por uno.',
    ],
  },
  {
    id: 'upselling',
    icon: Sparkles,
    label: 'Sistema de Upselling',
    color: 'text-amber-600',
    bgColor: 'bg-amber-500/10',
    plan: 'inicial',
    roles: ['admin', 'gerente'],
    objective: 'Aumentar el ticket promedio sugiriendo productos complementarios en el momento exacto en que el cliente está comprando.',
    description: 'El sistema de upselling inteligente funciona automáticamente en el menú digital de tus clientes. Cuando alguien agrega un producto al carrito, el sistema sugiere otros ítems relevantes. Tiene tres capas de inteligencia que se activan progresivamente.',
    features: [
      { title: 'Capa 0 — Manual (admin configura)', desc: 'Vos decidís exactamente qué sugerir con cada ítem. Configurás en el módulo Menú → ítem → "Sugerir junto a". Tiene prioridad máxima.' },
      { title: 'Capa 1 — Comportamental (automática)', desc: 'El sistema analiza los últimos 90 días de órdenes y detecta qué productos se piden juntos frecuentemente. Se activa sola cuando hay historial suficiente.' },
      { title: 'Capa 2 — Estática (fallback desde el día 1)', desc: 'Sin historial ni configuración, el sistema sugiere ítems destacados y add-ons de precio bajo. Funciona desde el primer pedido.' },
      { title: 'UpsellSheet', desc: 'Bottom sheet que aparece automáticamente al agregar un ítem al carrito, mostrando hasta 2 sugerencias relevantes.' },
      { title: 'Banner pre-checkout', desc: 'Antes de pagar, se muestra un banner con ítems destacados que el cliente aún no tiene en su carrito.' },
      { title: 'Analytics de conversión (Premium)', desc: 'En el módulo Reportes, el plan Premium incluye métricas de qué productos se sugirieron, cuántos se agregaron y cuántos terminaron en orden pagada.' },
    ],
    steps: [
      { action: 'Identificá tus combos naturales', detail: 'Pensá en qué productos van bien juntos en tu negocio: bebida + plato, postre + principal, extra + hamburguesa.' },
      { action: 'Configurá el "Sugerir junto a"', detail: 'En Menú → [ítem] → sección "Sugerir junto a". Elegí 1 o 2 productos que tengan sentido junto a ese ítem.' },
      { action: 'Marcá tus destacados', detail: 'Los ítems marcados como "Destacado" se usan en la Capa 2 y el banner pre-checkout.' },
      { action: 'Dejá que el sistema aprenda', detail: 'Con el tiempo, la Capa 1 comportamental va a mejorar las sugerencias automáticamente sin que hagas nada.' },
      { action: 'Medí los resultados (Premium)', detail: 'En Reportes → Analytics de Upselling, podés ver qué productos tienen mejor conversión.' },
    ],
    tips: [
      'Las sugerencias más efectivas son las que tienen sentido gastronómico: no sugerir una entrada junto a un postre.',
      'Los ítems de precio bajo (add-ons, extras) convierten mejor en el UpsellSheet que los platos principales.',
      'No sobrrecargues con sugerencias: el sistema muestra máximo 2. Que sean las correctas.',
    ],
  },
  {
    id: 'usuarios',
    icon: Users,
    label: 'Usuarios',
    color: 'text-purple-600',
    bgColor: 'bg-purple-500/10',
    plan: 'crecimiento',
    roles: ['admin'],
    objective: 'Dar acceso al panel a tu equipo con el nivel de permisos adecuado para cada rol.',
    description: 'El módulo de Usuarios te permite crear cuentas para cada miembro de tu equipo y asignarles el rol correcto. Cada rol tiene acceso a diferentes módulos del panel para proteger información sensible y dar autonomía operativa sin perder el control.',
    features: [
      { title: 'Roles disponibles', desc: 'Admin (acceso total), Gerente (operación sin billing ni usuarios), Staff (pedidos y menú), Cajero (pedidos e historial).' },
      { title: 'Crear usuarios', desc: 'Ingresá nombre, email y contraseña. El usuario puede cambiar su contraseña después desde el panel.' },
      { title: 'Editar y desactivar', desc: 'Podés cambiar el rol de un usuario en cualquier momento o desactivar su acceso sin eliminarlo.' },
      { title: 'Múltiples usuarios', desc: 'Sin límite de usuarios en planes Crecimiento y Premium.' },
    ],
    steps: [
      { action: 'Creá un usuario por cada persona del equipo', detail: 'Nunca compartas la misma cuenta entre dos personas — así podés identificar quién hizo qué en auditoría.' },
      { action: 'Asigná el rol correcto', detail: 'Staff para cocineros y mosos que solo necesitan ver pedidos. Gerente para encargados que también necesitan ver reportes. Cajero para quien gestiona entregas e historial.' },
      { action: 'Compartí las credenciales de forma segura', detail: 'Enviá usuario y contraseña por separado. El equipo puede iniciar sesión desde cualquier dispositivo.' },
    ],
    tips: [
      'Usá el log de Auditoría para ver qué acciones hizo cada usuario si necesitás revisar algo.',
      'El rol Staff no puede ver reportes ni métricas — ideal para el equipo de cocina.',
      'Si alguien deja el equipo, desactivá su usuario inmediatamente desde este módulo.',
    ],
  },
  {
    id: 'reportes',
    icon: BarChart3,
    label: 'Reportes',
    color: 'text-blue-600',
    bgColor: 'bg-blue-500/10',
    plan: 'crecimiento',
    roles: ['admin', 'gerente'],
    objective: 'Entender cómo está rindiendo tu negocio con datos reales: ventas, productos, clientes y eficiencia operativa.',
    description: 'El módulo de Reportes concentra todas las métricas de tu operación. Está dividido en dos niveles: reportes básicos disponibles desde el plan Crecimiento, y KPIs operativos avanzados exclusivos del plan Premium.',
    features: [
      { title: 'Revenue del mes', desc: 'Ventas totales del mes actual con comparativa vs el mes anterior y porcentaje de crecimiento.' },
      { title: 'Ticket promedio', desc: 'Cuánto gasta en promedio cada cliente por pedido.' },
      { title: 'Top 5 productos', desc: 'Los ítems más vendidos por unidades y por revenue generado.' },
      { title: 'Tasa de cancelación', desc: 'Porcentaje de pedidos cancelados. Con tendencia vs mes anterior en plan Premium.' },
      { title: 'Exportación Excel / PDF', desc: 'Descargá los reportes del período seleccionado en el formato que necesites.' },
      { title: '⭐ KPIs operativos (Premium)', desc: 'Tiempo de Preparación Promedio (TPP), % pedidos en tiempo, distribución horaria, hora pico, conversión de pagos MercadoPago.' },
      { title: '⭐ Recompra de clientes (Premium)', desc: 'Qué porcentaje de tus clientes vuelven en los últimos 90 días y con qué frecuencia.' },
      { title: '⭐ Revenue por categoría (Premium)', desc: 'Cuánto aporta cada sección del menú al total de ventas.' },
      { title: '⭐ Revenue por sede (Premium)', desc: 'Comparativa de performance entre tus diferentes locales.' },
      { title: '⭐ Analytics de Upselling (Premium)', desc: 'Tasa de conversión y revenue generado por el sistema de sugerencias.' },
      { title: '⭐ Tendencia diaria (Premium)', desc: 'Gráfico de pedidos y ventas por día del mes para identificar patrones.' },
    ],
    tips: [
      'Revisá los reportes una vez por semana como mínimo para detectar tendencias antes de que se conviertan en problemas.',
      'El ticket promedio es el KPI más directo para medir el impacto del upselling.',
      'Si tu tasa de cancelación sube, es una señal de que el equipo está desbordado. Revisá el ICO.',
      'Los datos de recompra son el mejor indicador de satisfacción del cliente a largo plazo.',
    ],
  },
  {
    id: 'ico',
    icon: Activity,
    label: 'ICO — Score Operativo',
    color: 'text-rose-600',
    bgColor: 'bg-rose-500/10',
    plan: 'todos',
    roles: ['admin'],
    objective: 'Tener un diagnóstico objetivo de qué tan bien está funcionando tu operación y qué áreas mejorar para crecer.',
    description: 'El ICO (Índice de Consistencia Operativa) es el score de salud de tu restaurante. Analiza tu historial de pedidos y calcula un puntaje de 0 a 100 basado en factores clave de la operación. Cada plan accede a una versión diferente.',
    features: [
      { title: 'ICO Trial (al cierre)', desc: 'Se genera automáticamente al completar tus primeros 30 pedidos. Es un informe de contexto único que resume tu operación inicial.' },
      { title: 'ICO Simplificado (Crecimiento)', desc: 'Score global con las principales áreas de mejora identificadas. Se actualiza periódicamente.' },
      { title: '⭐ ICO Avanzado (Premium)', desc: 'Diagnóstico completo con desglose por factores, peso de cada dimensión, recomendaciones específicas e historial de evolución del score.' },
      { title: 'Factores evaluados', desc: 'Tiempo de confirmación, tiempo de preparación, tasa de cancelación, tasa de pedidos en tiempo, consistencia horaria y más.' },
      { title: 'Alertas proactivas', desc: 'Cuando el score baja de un umbral, aparece alerta en el Dashboard para que actúes rápido.' },
    ],
    steps: [
      { action: 'Revisá tu score ICO semanal', detail: 'Entrá al módulo ICO y leé el diagnóstico. El score es un reflejo de tu operación real.' },
      { action: 'Identificá el factor que más te baja', detail: 'En el plan Premium, cada factor tiene su propio puntaje. Empezá por el más bajo.' },
      { action: 'Aplicá las recomendaciones', detail: 'El ICO sugiere acciones concretas para mejorar cada factor.' },
      { action: 'Volvé a revisar en 2 semanas', detail: 'Los cambios en la operación se reflejan en el score después de algunos días de datos.' },
    ],
    tips: [
      'El factor más común que baja el ICO es el tiempo de confirmación de pedidos. Configurá notificaciones de audio en el dispositivo que usás para el panel.',
      'Un ICO por encima de 80 indica una operación sólida y consistente.',
      'El ICO no mide ventas — mide eficiencia. Podés vender mucho y tener un ICO bajo si el servicio es inconsistente.',
    ],
  },
  {
    id: 'reservas',
    icon: CalendarDays,
    label: 'Reservaciones',
    color: 'text-teal-600',
    bgColor: 'bg-teal-500/10',
    plan: 'crecimiento',
    roles: ['admin', 'gerente'],
    objective: 'Gestionar las reservas de mesa de tus clientes con vista de calendario y confirmaciones.',
    description: 'El módulo de Reservaciones permite administrar las reservas que hacen tus clientes con anticipación. Podés ver el calendario de ocupación, confirmar o rechazar reservas y gestionar la disponibilidad de mesas.',
    features: [
      { title: 'Vista de calendario', desc: 'Visualizá todas las reservas del mes por día. Identificá de un vistazo qué días están más ocupados.' },
      { title: 'Confirmación de reservas', desc: 'Aceptá o rechazá cada solicitud de reserva con un clic.' },
      { title: 'Gestión de mesas', desc: 'Asigná mesas específicas a cada reserva.' },
      { title: 'Datos del cliente', desc: 'Nombre, teléfono, cantidad de personas y notas especiales de cada reserva.' },
    ],
    tips: [
      'Confirmá las reservas dentro de las 2 horas de recibirlas para que el cliente tenga certeza.',
      'Usá las notas de la reserva para registrar pedidos especiales o alergias.',
    ],
  },
  {
    id: 'impresoras',
    icon: Printer,
    label: 'Impresoras',
    color: 'text-orange-600',
    bgColor: 'bg-orange-500/10',
    plan: 'inicial',
    roles: ['admin', 'gerente'],
    objective: 'Configurar las impresoras térmicas para que los tickets de cocina y caja se impriman automáticamente al llegar cada pedido.',
    description: 'El módulo de Impresoras conecta el sistema con tus impresoras térmicas de cocina o caja. Una vez configuradas, cuando llega un pedido nuevo o se confirma, se imprime automáticamente sin que el equipo tenga que hacer nada.',
    features: [
      { title: 'Registro de impresoras', desc: 'Agregá la dirección IP o nombre de red de cada impresora térmica.' },
      { title: 'Asignación por rol', desc: 'Definí qué tickets va a imprimir cada impresora: cocina, barra, caja.' },
      { title: 'Asignación por sede', desc: 'Cada local puede tener sus propias impresoras configuradas de forma independiente.' },
      { title: 'Impresión automática', desc: 'Al confirmar un pedido, el ticket se envía automáticamente a las impresoras configuradas.' },
      { title: 'Impresión manual', desc: 'Desde el detalle de cualquier pedido podés imprimir el ticket manualmente.' },
      { title: 'Límites por plan', desc: 'Por sede: Trial e Inicial hasta 2 impresoras (comandas y caja), Crecimiento hasta 3, Premium hasta 4.' },
    ],
    steps: [
      { action: 'Conectá la impresora a la red WiFi del local', detail: 'La impresora y el dispositivo donde usás el panel deben estar en la misma red.' },
      { action: 'Obtené la IP de la impresora', detail: 'Generalmente se imprime con un botón de diagnóstico en la impresora.' },
      { action: 'Registrá la impresora en el panel', detail: 'Ingresá la IP, un nombre descriptivo y asignale el rol (cocina, caja, etc.).' },
      { action: 'Hacé una impresión de prueba', detail: 'Usá el botón "Test" para verificar que la conexión funciona.' },
    ],
    tips: [
      'Usá nombres descriptivos para las impresoras: "Cocina Principal", "Barra", "Caja 1".',
      'Si la impresora deja de responder, verificá que su IP no haya cambiado (configurar IP fija en el router evita esto).',
      'En locales con mucho volumen, tener una impresora en cocina y otra en caja evita confusiones.',
    ],
  },
  {
    id: 'delivery',
    icon: Truck,
    label: 'Delivery',
    color: 'text-orange-600',
    bgColor: 'bg-orange-500/10',
    plan: 'inicial',
    roles: ['admin', 'gerente'],
    objective: 'Gestionar repartidores y configurar zonas de delivery con precios por distancia.',
    description: 'El módulo Delivery te permite administrar tu flota de repartidores y configurar las zonas de cobertura con tarifas dinámicas según la distancia. Cada repartidor recibe un link único para acceder a la app de delivery, donde recibe pedidos asignados, marca llegada y confirma entregas.',
    features: [
      { title: 'Gestión de flota', desc: 'Creá repartidores con nombre y teléfono. Cada uno obtiene un link único para acceder a la app de delivery. Podés desactivarlos cuando lo necesites.' },
      { title: 'Link único por repartidor', desc: 'Al crear un repartidor se genera un link exclusivo que solo funciona para esa persona. Compartilo por WhatsApp. El link se muestra una sola vez.' },
      { title: 'Zonas de delivery por sede', desc: 'En Configuración → Sedes, definí rangos de distancia en km con su precio correspondiente. Ej: 0-3 km = $800, 3-7 km = $1200.' },
      { title: 'Cálculo automático de tarifa', desc: 'Cuando un cliente ingresa su domicilio, el sistema calcula la distancia y aplica la tarifa del rango correspondiente. El costo se muestra antes de confirmar la orden.' },
      { title: 'Repartidores activos e inactivos', desc: 'Vista clara de quién está disponible. Los repartidores desactivados no pueden acceder a la app con su link.' },
    ],
    steps: [
      { action: 'Agregá un repartidor', detail: 'En Delivery → "Agregar delivery", ingresá nombre y teléfono. Se genera un link único.' },
      { action: 'Copiá y compartí el link', detail: 'El link aparece en un banner verde. Copialo y enviáselo al repartidor por WhatsApp. Solo se muestra una vez.' },
      { action: 'Configurá las zonas de delivery', detail: 'En Configuración → Sedes, seleccioná una sede, activá Delivery y agregá rangos (ej: 0-3 km → $800, 3-7 km → $1200).' },
      { action: 'Desactivá repartidores', detail: 'Si un repartidor ya no trabaja con vos, desactivalo desde el panel. Su link dejará de funcionar.' },
    ],
    tips: [
      'Los rangos de km deben ser contiguos — no pueden quedar espacios sin cubrir entre un rango y el siguiente.',
      'Empezá con un rango amplio (0-10 km = $1500) y después ajustá según la demanda.',
      'El repartidor recibe pedidos asignados automáticamente y marca cada etapa (toma, llegada, completado).',
      'El teléfono del repartidor está visible en su ficha para que puedas contactarlo directamente.',
      'Si desactivás el delivery en una sede, los clientes no verán la opción de envío a domicilio.',
    ],
  },
  {
    id: 'demora',
    icon: Clock,
    label: 'Aviso de Demora',
    color: 'text-red-600',
    bgColor: 'bg-red-500/10',
    plan: 'inicial',
    roles: ['admin', 'gerente'],
    objective: 'Informar a los clientes sobre demoras estimadas antes de que hagan su pedido.',
    description: 'El Aviso de Demora te permite configurar tiempos de preparación extendidos por sede y por tipo de servicio (takeaway o delivery). Cuando activás una demora, el cliente ve una advertencia en el menú y el tiempo estimado se ajusta automáticamente.',
    features: [
      { title: 'Configuración por sede', desc: 'Cada sede tiene su propia configuración de demora. Seleccioná una sede específica para activarla.' },
      { title: 'Independiente por modo', desc: 'Podés activar demora solo para takeaway, solo para delivery, o ambos. Cada modo tiene su propio tiempo adicional y mensaje.' },
      { title: 'Minutos adicionales', desc: 'Configurá entre 0 y 120 minutos extra que se suman al tiempo de preparación estimado.' },
      { title: 'Mensaje personalizado', desc: 'Agregá un texto explicativo (ej: "Alta demanda en la cocina", "Falta personal de delivery"). Hasta 120 caracteres.' },
      { title: 'Advertencia visual en el menú', desc: 'Cuando hay una demora activa, el cliente ve un aviso destacado antes de ordenar. El panel admin muestra un indicador rojo con pulso.' },
    ],
    steps: [
      { action: 'Seleccioná una sede', detail: 'En Pedidos, asegurate de tener una sede específica seleccionada (no "Todas las sedes").' },
      { action: 'Activá el aviso de demora', detail: 'En la tarjeta "Aviso de demora", activá el toggle para takeaway y/o delivery.' },
      { action: 'Configurá los minutos extra', detail: 'Usá el slider para definir cuántos minutos adicionales se suman al tiempo estimado.' },
      { action: 'Opcional: agregá un mensaje', detail: 'Escribí el motivo de la demora para que los clientes estén informados.' },
      { action: 'Guardá los cambios', detail: 'Hacé clic en "Guardar". El aviso se activa al instante en el menú público.' },
    ],
    tips: [
      'Activá las demoras durante los picos de demanda (horario de almuerzo, cena) para gestionar expectativas.',
      'Desactivá la demora cuando la operación vuelva a la normalidad para no desalentar pedidos.',
      'Usá el mensaje para ser transparente con el cliente — reduce reclamos y pedidos cancelados.',
      'Las demoras solo aplican a takeaway y delivery. Dine-in y pedidos corporativos no se ven afectados.',
    ],
  },
  {
    id: 'historial',
    icon: ClipboardList,
    label: 'Historial de Órdenes',
    color: 'text-slate-600',
    bgColor: 'bg-slate-500/10',
    plan: 'inicial',
    roles: ['admin', 'gerente', 'cajero'],
    objective: 'Consultar cualquier pedido pasado para resolver disputas, verificar entregas o hacer seguimiento de clientes.',
    description: 'El Historial contiene todos los pedidos procesados por tu restaurante, con filtros para encontrar rápidamente lo que buscás.',
    features: [
      { title: 'Búsqueda por número de orden', desc: 'Encontrá cualquier pedido específico ingresando su número de orden.' },
      { title: 'Filtros por fecha', desc: 'Filtrá por rango de fechas para ver los pedidos de un día, semana o mes específico.' },
      { title: 'Filtros por estado', desc: 'Filtrá por entregados, cancelados, pendientes, etc.' },
      { title: 'Filtros por sede', desc: 'Si tenés múltiples locales, filtrá por ubicación.' },
      { title: 'Detalle completo', desc: 'Cada orden muestra ítems, customizaciones, datos del cliente, total y timestamps de cada estado.' },
    ],
    tips: [
      'Usá el historial para confirmarle a un cliente que su pedido fue procesado y entregado.',
      'Los pedidos cancelados también aparecen en el historial — útil para detectar patrones de cancelación.',
    ],
  },
  {
    id: 'auditoria',
    icon: Shield,
    label: 'Auditoría',
    color: 'text-red-600',
    bgColor: 'bg-red-500/10',
    plan: 'premium',
    roles: ['admin'],
    objective: 'Tener trazabilidad completa de todas las acciones que realizó cada usuario del equipo en el panel.',
    description: 'El log de Auditoría registra automáticamente cada acción relevante en el panel: quién creó un pedido, quién canceló, quién modificó el menú, quién cambió configuraciones. Es fundamental para la transparencia y resolución de incidentes.',
    features: [
      { title: 'Registro automático', desc: 'Cada acción se registra sin necesidad de configuración. No podés desactivarlo.' },
      { title: 'Quién hizo qué', desc: 'Cada entrada muestra usuario, acción realizada, módulo afectado y timestamp exacto.' },
      { title: 'Filtros por usuario y acción', desc: 'Podés filtrar el log por usuario específico, tipo de acción o rango de fechas.' },
      { title: 'Exportable', desc: 'Podés exportar el log para auditorías externas o revisiones de cumplimiento.' },
    ],
    tips: [
      'Revisá el log de auditoría si notás cambios inesperados en el menú o configuración.',
      'Es tu herramienta principal para saber qué pasó y quién lo hizo en caso de un problema.',
      'Cada usuario solo puede ver sus propias acciones — solo el Admin ve el log completo.',
    ],
  },
  {
    id: 'configuracion',
    icon: Settings,
    label: 'Configuración',
    color: 'text-zinc-600',
    bgColor: 'bg-zinc-500/10',
    plan: 'todos',
    roles: ['admin'],
    objective: 'Personalizar tu restaurante en la plataforma: branding, sedes, horarios, integraciones de pago y preferencias de operación.',
    description: 'Configuración es el módulo donde definís cómo se ve y cómo funciona tu restaurante en TakeasyGO. Desde el logo y los colores hasta las credenciales de MercadoPago.',
    features: [
      { title: 'Branding', desc: 'Color primario, color de fondo, color de texto, logo, radio de bordes de los botones y layout del menú (lista o grilla).' },
      { title: 'Perfil del restaurante', desc: 'Nombre, descripción, historia, redes sociales para el footer del menú.' },
      { title: 'Sedes / Ubicaciones', desc: 'Podés tener múltiples locales (Crecimiento y Premium). Cada sede tiene su nombre, dirección, teléfono, horarios y QR propio.' },
      { title: 'Integración MercadoPago', desc: 'Configurá tus credenciales de MercadoPago (Access Token, Public Key y Webhook Secret) para recibir pagos. Las tres son obligatorias para garantizar que cada notificación de pago sea auténtica.' },
      { title: 'Tiempo estimado de preparación', desc: 'Por sede: cuántos minutos tarda la preparación de un pedido promedio. Se usa para calcular el % de pedidos en tiempo (KPI Premium).' },
      { title: 'Modo Dine-in', desc: 'Activar o desactivar el menú digital para consumo en mesa, sin flujo de pedido online.' },
      { title: 'Protección de datos de clientes (AES-256-GCM)', desc: 'Nombre, teléfono y email de cada pedido se almacenan cifrados con AES-256-GCM — el estándar de la banca y las plataformas de pago internacionales. Ningún dato personal se guarda en texto plano: aunque alguien accediera a la base de datos, los datos de tus clientes serían ilegibles.', highlight: 'security' as const },
    ],
    steps: [
      { action: 'Configurá el branding primero', detail: 'El menú digital usa estos colores. Elegí colores que representen tu marca y que tengan buen contraste.' },
      { action: 'Completá el perfil del restaurante', detail: 'El about y las redes sociales aparecen en el footer del menú público.' },
      { action: 'Conectá MercadoPago con los tres campos', detail: 'Access Token, Public Key y Webhook Secret son obligatorios. El Webhook Secret autentica cada notificación de pago: sin él, los pedidos no se confirman automáticamente.' },
      { action: 'Configurá el tiempo estimado de preparación', detail: 'Sé honesto: si normalmente tardás 20 minutos, poné 20. Esto afecta el KPI de pedidos en tiempo.' },
    ],
    tips: [
      'Usá colores con alto contraste entre primario y fondo. Un contraste bajo hace que el menú sea difícil de leer.',
      'El layout "grilla" funciona mejor para menús con fotos. El "lista" es mejor para menús extensos.',
      'Nunca compartás tu Access Token de MercadoPago. Tiene acceso a tu dinero.',
      'El Webhook Secret lo encontrás en tu Panel de Developers de MP → Tu app → Webhooks. Es distinto del Access Token.',
    ],
  },
  {
    id: 'facturacion',
    icon: CreditCard,
    label: 'Facturación',
    color: 'text-indigo-600',
    bgColor: 'bg-indigo-500/10',
    plan: 'todos',
    roles: ['admin'],
    objective: 'Gestionar tu suscripción a TakeasyGO: ver tu plan actual, cambiar de plan y gestionar el método de pago.',
    description: 'El módulo de Facturación te muestra tu plan actual, sus características, y te permite actualizar tu suscripción cuando querés acceder a más funcionalidades.',
    features: [
      { title: 'Plan actual', desc: 'Ves en qué plan estás, cuándo vence y qué incluye.' },
      { title: 'Comparativa de planes', desc: 'Vista lado a lado de todos los planes disponibles con sus features para facilitar la decisión de upgrade.' },
      { title: 'Cambio de plan', desc: 'Podés upgradearte directamente desde este módulo con pago por MercadoPago.' },
      { title: 'Historial de pagos', desc: 'Registro de tus pagos anteriores de suscripción.' },
    ],
    tips: [
      'Si estás en Trial y llegaste a los 30 pedidos, esta es la primera parada para elegir tu plan.',
      'Hacé el upgrade antes de que tu plan venza para no perder continuidad en el servicio.',
    ],
  },
  {
    id: 'integracion-pos',
    icon: Database,
    label: 'Integración POS',
    color: 'text-amber-600',
    bgColor: 'bg-amber-500/10',
    plan: 'crecimiento',
    roles: ['admin'],
    objective: 'Conectar TakeasyGO con tu sistema de gestión (FUDO/BISTROSOFT) para inyectar pedidos automáticamente.',
    description: 'El módulo de Integración POS permite que los pedidos pagados en TakeasyGO lleguen directamente a tu cocina a través de tu software de gestión actual. Esto elimina la necesidad de cargar pedidos manualmente en el POS.',
    features: [
      { title: 'Inyección automática', desc: 'Los pedidos pagados viajan al POS en segundos con reintentos automáticos.' },
      { title: 'Mapeo de productos', desc: 'Vincula ítems de TakeasyGO con IDs del POS para mantener stock y reportes sincronizados.' },
      { title: 'Sincronización de estados', desc: 'Cuando marcás un pedido como listo en el POS, TakeasyGO notifica al cliente.' },
      { title: 'API Keys externas', desc: 'Generá llaves de acceso para integrar pantallas de cocina o aplicaciones de terceros.' },
      { title: 'Seguridad AES-256', desc: 'Tus credenciales de FUDO se almacenan con cifrado de grado bancario.', highlight: 'security' as const },
    ],
    steps: [
      { action: 'Obtené las credenciales en tu POS', detail: 'Entrá a FUDO → Aplicaciones Externas y generá Client ID, Secret y Webhook Secret.' },
      { action: 'Configurá en TakeasyGO', detail: 'Pegá las credenciales en el panel y probá la conexión.' },
      { action: 'Mapeá los productos', detail: 'Sincronizá el catálogo del POS y vinculá cada item de TakeasyGO con su par en el POS.' },
      { action: 'Guardá y activá', detail: 'Una vez activada, la inyección es automática para todos los nuevos pedidos pagados.' },
    ],
    tips: [
      'Configurá el webhook en FUDO para que los cambios de estado vuelvan a TakeasyGO en tiempo real.',
      'Si un producto no está mapeado, se intentará inyectar por nombre como fallback.',
      'Las API Keys te permiten construir tus propias integraciones o usar nuestro Panel de Cocina PWA.',
    ],
  },
  {
    id: 'club-miembros',
    icon: QrCode,
    label: 'Club de Fidelización',
    color: 'text-emerald-600',
    bgColor: 'bg-emerald-500/10',
    plan: 'inicial',
    roles: ['admin', 'gerente'],
    objective: 'Configurar la identidad de tu club de fidelización y gestionar todos tus miembros desde un solo lugar.',
    description: 'El Club de Fidelización es el programa de puntos de tu restaurante. Desde acá definís el nombre del club, activás o desactivás el programa, personalizás el mensaje de bienvenida que ven los clientes al registrarse, y gestionás toda la base de miembros: agregar, buscar, exportar, importar y administrar estados.',
    features: [
      { title: 'Información del club', desc: 'Nombre personalizado del club, toggle de activación, mensaje de bienvenida y límite de miembros según tu plan (Trial: 30, Inicial: 150, Crecimiento+: Ilimitado).' },
      { title: 'Gestión de miembros', desc: 'Vista completa de todos los miembros activos con datos de contacto, puntos acumulados, nivel y última actividad.' },
      { title: 'Agregar miembros manualmente', desc: 'Podés registrar un miembro nuevo desde el panel ingresando nombre, teléfono y opcionalmente email y fecha de nacimiento.' },
      { title: 'Importar miembros (CSV)', desc: 'Subí una lista de miembros desde un archivo CSV con columnas: nombre, teléfono, email y fecha de nacimiento.' },
      { title: 'Exportar miembros', desc: 'Descargá la lista completa de miembros en formato Excel con todos sus datos: puntos, nivel, total de órdenes, total gastado y última visita.' },
      { title: 'Estados de miembros', desc: 'Los miembros pueden estar activos, bloqueados o inactivos. Podés cambiar el estado de cualquier miembro desde el panel.' },
      { title: 'Búsqueda por nombre o teléfono', desc: 'Buscá rápidamente cualquier miembro por nombre o número de teléfono.' },
    ],
    steps: [
      { action: 'Configurá el nombre del club y el mensaje de bienvenida', detail: 'El nombre aparece en las tarjetas de wallet digital y en la comunicación con el cliente.' },
      { action: 'Activá el club', detail: 'El toggle principal activa el programa. Los clientes pueden registrarse escaneando el QR o en el checkout.' },
      { action: 'Cargá miembros iniciales', detail: 'Usá la importación CSV si ya tenés una base de clientés registrados por otro medio.' },
      { action: 'Exportá periódicamente', detail: 'Descargá la lista de miembros para hacer seguimiento externo o campañas de marketing.' },
    ],
    tips: [
      'El plan Trial tiene un límite de 30 miembros. Al llegar al límite, no se pueden registrar nuevos hasta que upgrades tu plan.',
      'La exportación en Excel incluye todos los datos de los miembros, incluyendo puntos y nivel — útil para análisis externos.',
      'Si un cliente se da de baja o quiere ser eliminado, podés bloquear su membresía desde el panel.',
    ],
  },
  {
    id: 'go-plus',
    icon: Zap,
    label: 'GO+ — Puntos y Reward Advance',
    color: 'text-orange-600',
    bgColor: 'bg-orange-500/10',
    plan: 'crecimiento',
    roles: ['admin', 'gerente'],
    objective: 'Configurar el sistema de acumulación de puntos y el mecanismo de Reward Advance (SOS) para retener clientes.',
    description: 'GO+ es el módulo que agrupa todo lo relacionado con la economía de puntos de tu club. Acá definís cómo se acumulan los puntos (modo de cálculo, valores, restricciones) y configurás el Reward Advance (antes SOS), que permite a los clientes canjear premios aunque les falten puntos, generando un saldo negativo que se salda en la próxima compra.',
    features: [
      { title: 'Sistema de Puntos', desc: 'Activá la acumulación de puntos y elegí el modo de cálculo: Fijo por monto (ej: 1 punto cada $10), Porcentaje (ej: 10% del monto) o Híbrido (ambos).' },
      { title: 'Puntos por $ y porcentaje', desc: 'Configurá cuántos puntos da cada $1 gastado (ej: 0.1 = 1 punto cada $10) y/o el porcentaje del monto que se convierte en puntos.' },
      { title: 'Puntos fijos por pedido', desc: 'Sumá una cantidad fija de puntos por cada pedido completado, independientemente del monto.' },
      { title: 'Monto mínimo para acumular', desc: 'Definí un monto de compra mínimo para que el cliente comience a acumular puntos.' },
      { title: 'Valor de canje', desc: 'Cuánto vale cada punto en ARS para los cálculos de la tienda de canje.' },
      { title: 'Toggle de canje', desc: 'Podés pausar el uso de puntos temporalmente sin perder la configuración.' },
      { title: 'Preview de cálculo', desc: 'Vista previa en vivo de cuántos puntos gana un cliente en un pedido de ejemplo ($1,000).' },
      { title: 'Reward Advance (SOS)', desc: 'Cuando al cliente le faltan puntos para un premio, el sistema le presta la diferencia. Su saldo queda negativo hasta que complete una compra que reponga los puntos.' },
      { title: 'Límite configurable', desc: 'Definís el máximo de puntos que el sistema puede prestar por transacción. 0 = desactivado. El tope máximo lo define el superadmin de TakeasyGO.' },
      { title: 'Calculadora de recomendaciones', desc: 'Ingresá el ticket promedio de tu local y la calculadora te recomienda el SOS ideal según la matriz de optimización. Explica por qué usamos 5.75% como tasa de acumulación.' },
      { title: 'Escenarios de referencia', desc: 'La calculadora muestra 4 escenarios según ticket promedio: Cafetería básica ($5k → SOS 280), Café especialidad ($8k → 440), Hamburguesería ($18k → 1000), Pizzería gourmet ($28k → 1500).' },
    ],
    steps: [
      { action: 'Activá el sistema de puntos', detail: 'Toggle principal y elegí el modo de cálculo que mejor se adapte a tu negocio.' },
      { action: 'Configurá los valores', detail: 'Ajustá puntos por $, porcentaje, puntos fijos y monto mínimo según tu estrategia.' },
      { action: 'Configurá el Reward Advance', detail: 'Usá la calculadora para determinar el SOS ideal para tu ticket promedio.' },
      { action: 'Comunicá a tus clientes', detail: 'Los puntos se acumulan automáticamente después de cada pago. El SOS permite canje aunque falten puntos.' },
    ],
    tips: [
      'El 5.75% de acumulación está calibrado para que un cliente necesite entre 4 y 5 visitas para alcanzar un premio — el punto óptimo de retención.',
      'El Reward Advance recomendado es el 20% del valor del premio. Así, el cliente salda la deuda con 1 visita posterior.',
      'Si el SOS está muy alto, el cliente acumula una deuda que destruye el incentivo de volver. Usá la calculadora para encontrar el valor justo.',
      'Los cambios en la configuración de puntos afectan solo a pedidos futuros — los puntos ya acumulados no se modifican.',
    ],
  },
  {
    id: 'wallet-digital',
    icon: Smartphone,
    label: 'Wallet Digital',
    color: 'text-violet-600',
    bgColor: 'bg-violet-500/10',
    plan: 'inicial',
    roles: ['admin', 'gerente'],
    objective: 'Diseñar la tarjeta digital de tu club que los miembros pueden agregar a Google Wallet y Apple Wallet, y configurar notificaciones automáticas por proximidad geográfica.',
    description: 'El módulo de Wallet Digital permite personalizar la tarjeta de fidelización que tus clientes ven en sus teléfonos. Podés elegir colores, logo y vista previa en vivo de cómo se ve la tarjeta. También incluye el sistema de Geofencing, que envía notificaciones push automáticas cuando un miembro está cerca de tu local.',
    features: [
      { title: 'Toggle de Wallet Digital', desc: 'Activá o desactivá la wallet para todos tus miembros. Cuando está activa, los miembros pueden agregar su tarjeta a Google Wallet o Apple Wallet.' },
      { title: 'Color de tarjeta y texto', desc: 'Selector de color con preview en vivo. Elegí el color de fondo de la tarjeta y el color del texto para que combine con tu marca.' },
      { title: 'URL del logo', desc: 'El logo de tu restaurante aparece en la tarjeta. Si está vacío, se usa el logo del branding general.' },
      { title: 'Preview en vivo', desc: 'Vista previa de la tarjeta con los colores seleccionados, nombre del club, nivel del miembro y puntos.' },
      { title: 'Geofencing — Radio de proximidad', desc: 'Configurá el radio en metros (50 a 5000) para detectar cuándo un miembro está cerca de tu local.' },
      { title: 'Mensaje automático de proximidad', desc: 'Texto que recibe el miembro cuando entra en el área de geofencia. Personalizable con título y cuerpo del mensaje.' },
      { title: 'Enviar notificación de prueba', desc: 'Botón para enviar una notificación de proximidad manualmente y verificar que el sistema funciona.' },
    ],
    steps: [
      { action: 'Activá la wallet digital', detail: 'Toggle principal. Una vez activo, los miembros pueden agregar su tarjeta desde el perfil del club.' },
      { action: 'Personalizá los colores', detail: 'Elegí el color de fondo y de texto. Usá colores de tu marca para consistencia visual.' },
      { action: 'Configurá el geofencing', detail: 'Definí el radio de proximidad (ej: 200 metros) y el mensaje que recibirán los miembros al acercarse.' },
      { action: 'Probá la notificación', detail: 'Usá el botón "Enviar notificación" para verificar que el mensaje llega correctamente.' },
    ],
    tips: [
      'Usá colores con alto contraste entre fondo y texto. Una tarjeta ilegible genera mala experiencia.',
      'El radio de geofencing de 200 a 500 metros es ideal para zonas urbanas. Radios muy grandes (5000m) pueden generar notificaciones irrelevantes.',
      'Las notificaciones de proximidad se envían automáticamente cuando un miembro con la wallet entra en el área configurada.',
      'Personalizá el mensaje de proximidad para incluir una oferta especial o recordatorio de puntos disponibles.',
    ],
  },
  {
    id: 'tienda',
    icon: Gift,
    label: 'Tienda de Canje',
    color: 'text-pink-600',
    bgColor: 'bg-pink-500/10',
    plan: 'crecimiento',
    roles: ['admin', 'gerente'],
    objective: 'Crear un catálogo de productos que los miembros del club pueden canjear con sus puntos de fidelidad.',
    description: 'El módulo de Tienda de Canje permite configurar los productos disponibles para canje por puntos del club de fidelidad. Los miembros acumulan puntos en cada visita y pueden canjearlos por productos del catálogo. El flujo completo incluye: publicación de productos en la tienda, canje desde la app del miembro, generación de código de canje único y validación presencial en el local.',
    features: [
      { title: 'Catálogo de productos', desc: 'Agregá productos canjeables con nombre, descripción, imagen, costo en puntos, stock y nivel de fidelidad requerido.' },
      { title: 'Control de stock automático', desc: 'Cada producto tiene stock disponible que se descuenta automáticamente al realizarse un canje.' },
      { title: 'Límite por miembro', desc: 'Configurás cuántas veces un mismo miembro puede canjear un producto (maxPerMember).' },
      { title: 'Carrusel de destacados', desc: 'Los productos marcados como destacados aparecen en el carrusel de la página de exploración.' },
      { title: 'Código de canje único', desc: 'Cada canje genera un código único (formato TGO-XXXX-XXXX) para validación presencial.' },
      { title: 'Validación presencial', desc: 'El staff del local puede buscar un canje por código y marcarlo como entregado desde el panel de administración.' },
      { title: 'Tokens de wallet', desc: 'Los miembros pueden sincronizar sus canjes con Google Wallet / Apple Wallet automáticamente.' },
    ],
    steps: [
      { action: 'Activá la tienda en Configuración', detail: 'Asegurate de que el toggle "Tienda de Canje" esté activado en la configuración del club.' },
      { action: 'Creá los productos canjeables', detail: 'Ingresá nombre, costo en puntos, stock disponible y nivel de fidelidad requerido para cada producto.' },
      { action: 'Publicá los productos destacados', detail: 'Marcá como "destacado" los productos que quieras que aparezcan en el carrusel de exploración.' },
      { action: 'Comunicá a tus miembros', detail: 'Los miembros ven la tienda desde su perfil del club en la app. Pueden canjear puntos directamente.' },
      { action: 'Validá los canjes en el local', detail: 'Cuando un miembro llega a retirar, usá el validador de canjes en el panel para buscar el código y marcar como entregado.' },
    ],
    tips: [
      'Ofrecé productos de distintos niveles de puntos para que todos los miembros puedan participar.',
      'Revisá el stock periódicamente para evitar que un producto aparezca disponible cuando ya no hay existencias.',
      'El código de canje se genera automáticamente, no hace falta que configures nada adicional.',
      'Usá productos destacados para promover los canjes más populares o las novedades de tu tienda.',
    ],
  },
  {
    id: 'trafico',
    icon: Globe,
    label: 'Tráfico y Fuentes',
    color: 'text-cyan-600',
    bgColor: 'bg-cyan-500/10',
    plan: 'crecimiento',
    roles: ['admin', 'gerente'],
    objective: 'Entender de dónde vienen tus clientes para optimizar tus campañas de marketing.',
    description: 'El módulo de Tráfico registra automáticamente la fuente de cada visita al menú de tu restaurante. El sistema detecta si el cliente llegó desde Instagram, Facebook, WhatsApp, un código QR, Google o directamente, y te muestra estas métricas en el panel de analytics para que puedas enfocar tus esfuerzos de marketing donde realmente funcionan.',
    features: [
      { title: 'Detección automática de fuente', desc: 'El sistema identifica la fuente en orden de prioridad: parámetro URL, User-Agent (Instagram in-app), Referer header y sin referer (marca como directo).' },
      { title: 'Dashboard de fuentes', desc: 'Visualizá el resumen de visitas por fuente de tráfico con contadores y gráficos.' },
      { title: 'Filtros por período', desc: 'Filtrá por 7, 30 o 90 días para ver tendencias y picos de tráfico.' },
      { title: 'Detalle por fuente', desc: 'Expandí cada fuente para ver las visitas individuales con su origen exacto.' },
      { title: 'Enlaces rastreables', desc: 'Agregá ?source=instagram, ?source=qr, etc. a tu link del menú para trackear campañas específicas.' },
      { title: 'Datos por visita', desc: 'Cada visita guarda: fuente detectada, referrer, path del menú, tipo de dispositivo y timestamp.' },
    ],
    steps: [
      { action: 'Identificá dónde compartís tu menú', detail: 'Pensá en todos los canales: Instagram, Facebook, WhatsApp, códigos QR impresos, Google, etc.' },
      { action: 'Usá los parámetros de fuente', detail: 'Agregá ?source=instagram, ?source=qr, ?source=whatsapp a los links según donde los compartas.' },
      { action: 'Revisá el dashboard de tráfico', detail: 'En Analytics → Tráfico, analizá qué fuentes generan más visitas a tu menú.' },
      { action: 'Optimizá tus campañas', detail: 'Invertí más esfuerzo en las fuentes que mejor funcionan para tu restaurante.' },
    ],
    tips: [
      'Usá códigos QR con ?source=qr en las mesas para medir cuántas visitas genera el material impreso.',
      'En Instagram Stories, usá el link directo con ?source=instagram para diferenciar de otras fuentes.',
      'Si ves muchas visitas "directas", es probable que los clientes estén guardando el link o llegando desde marcadores.',
      'Los datos comienzan a registrarse desde el momento en que activás la funcionalidad — no hay datos históricos previos.',
    ],
  },
  {
    id: 'marketing-qr',
    icon: Gift,
    label: 'Marketing QR',
    color: 'text-rose-600',
    bgColor: 'bg-rose-500/10',
    plan: 'inicial',
    roles: ['admin', 'gerente'],
    objective: 'Crear campañas promocionales activadas por código QR o por fuente de tráfico (Instagram, Facebook, etc.), completamente editables sin reimprimir.',
    description: 'El Marketing QR te permite ofrecer descuentos, mensajes informativos o captación para el Club de Fidelización a través de códigos QR físicos o enlaces compartidos en redes sociales. Cada QR impreso tiene su propia URL fija. El contenido se edita desde el panel y se actualiza al instante, sin necesidad de cambiar el QR ni reimprimirlo.',
    features: [
      { title: 'Múltiples campañas activas simultáneas', desc: 'Cada QR puede mostrar contenido diferente: descuento en takeaway, info sobre la carta del día o registro al Club de Fidelización. Todas las campañas conviven al mismo tiempo.' },
      { title: 'Sources: Instagram, Facebook, QR físico, etc.', desc: 'Cada promo tiene "Sources que la disparan". Configurás qué valores de ?source= activan cada campaña. Ej: source=instagram para el link de tu bio, source=qr-calle para el QR de la vereda, source=qr-caja para el QR del mostrador.' },
      { title: 'Tipos de campaña: Descuento, Informativo o Captación', desc: 'Descuento: ofrece un % OFF en takeaway. Informativo: muestra un mensaje sin descuento. Captación: formulario de registro para sumar miembros al Club de Fidelización.' },
      { title: 'Frecuencia de aparición', desc: 'Elegí cuándo se muestra la promo: Una vez (por dispositivo), Diario (una vez por día) o Siempre (cada visita).' },
      { title: 'Contenido 100% personalizable', desc: 'Título, subtítulo, texto del botón, términos, badge, colores, imagen de banner — todo se edita desde el panel y se actualiza sin reimprimir.' },
      { title: 'Edición sin reimprimir', desc: 'El QR físico tiene una URL fija. Cambiá el descuento, los textos o el tipo de campaña desde el admin y los cambios se ven al instante. No hace falta volver a generar ni imprimir el QR.' },
      { title: 'Analytics de vistas', desc: 'Cada vez que un cliente ve la promo, se registra la visita con la fuente, IP y fecha. Sabrás cuántas personas vieron cada campaña.' },
      { title: 'Estilos globales configurables por Superadmin', desc: 'El color primario, color del botón, fondo, badge color y radio de bordes se configuran globalmente desde el superadmin para mantener consistencia de marca en todos los tenants.' },
    ],
    steps: [
      { action: 'Entrá a Marketing QR en el panel', detail: 'Está en el menú principal de administración. Vas a ver la lista de promociones existentes (si hay alguna) y el botón "Nueva promo QR".' },
      { action: 'Creá una nueva promo', detail: 'Elegí un slug identificador (ej: "instagram", "calle", "caja", "takeaway"). El slug identifica la promo internamente.' },
      { action: 'Configurá los Sources que la disparan', detail: 'En el editor, escribí los sources separados por coma (ej: "instagram" o "qr, instagram"). También podés hacer clic en los botones de sugerencia (qr, instagram, facebook, etc.). El link debe tener ?source= coincidente para que la promo se muestre.' },
      { action: 'Personalizá el contenido', detail: 'Elegí el tipo (descuento, info o captación), ajustá el %, la frecuencia y editá todos los textos. Se ve una vista previa en vivo para que sepas exactamente cómo queda.' },
      { action: 'Activá la promo', detail: 'Usá el toggle para habilitarla. Solo las promos activas se muestran a los clientes.' },
      { action: 'Generá el QR o compartí el link', detail: 'Copiá la URL que genera el panel (ej: /bryant-coffee/menu/{locationId}?source=qr&promo=instagram). Usá un generador de QR online para crear el código físico, o compartí el link directamente en Instagram/Facebook/WhatsApp.' },
      { action: 'Editá sin reimprimir', detail: '¿Cambió el descuento? ¿Querés modificar el texto? Entrá al panel, editá la promo y guardá. El QR impreso sigue funcionando con el nuevo contenido.' },
    ],
    tips: [
      'Usá source=qr&promo=slug en los QRs físicos. El parámetro promo garantiza que se muestre ESA promo específica aunque haya otras activas.',
      'Para Instagram, usá ?source=instagram en el link de tu bio. Configurá "instagram" como sourceTrigger en la promo que querés mostrar en redes.',
      'Si no hay un source específico configurado, se muestra la última promo habilitada como predeterminada. Ideal para tener una campaña general siempre activa.',
      'La frecuencia "Una vez" previene que el mismo cliente vea la promo repetidamente en el mismo dispositivo — evita la fatiga promocional.',
      'Los descuentos solo aplican a takeaway (no a dine-in). El sistema lo verifica en la orden y además muestra un aviso en el banner.',
      'Podés tener una promo informativa en el QR de la entrada y una de descuento en el QR de takeaway, ambas activas al mismo tiempo — cada QR muestra su propio contenido.',
      'Las vistas se registran solo cuando el cliente cierra el banner. Si nunca interactuó, no cuenta como vista.',
      'El descuento se recalcula en el servidor al crear la orden para evitar fraudes. El porcentaje que ves en el admin es el que se aplica realmente.',
    ],
  },
  {
    id: 'tia',
    icon: BrainCircuit,
    label: 'Inteligencia TIA',
    color: 'text-indigo-600',
    bgColor: 'bg-indigo-500/10',
    plan: 'crecimiento',
    roles: ['admin', 'gerente'],
    objective: 'Obtener una visión completa del rendimiento de tu negocio con métricas inteligentes, tendencias, embudo de conversión y benchmarking.',
    description: 'TIA (TakeasyGO Intelligence Analytics) es el centro de inteligencia de tu restaurante. Combina métricas en tiempo real, análisis de tendencias, rendimiento de productos, embudo de conversión, comparación con restaurantes similares e insights generados automáticamente para que tomes decisiones informadas todos los días.',
    features: [
      { title: 'Resumen diario', desc: '6 métricas clave de un vistazo: pedidos hoy, ingresos del día, ticket promedio, nuevos miembros del club, recompensas canjeadas y pedidos pendientes.' },
      { title: 'Hallazgos principales', desc: 'Lo más importante que pasó hoy en tu negocio, generado automáticamente con recomendaciones accionables y nivel de impacto.' },
      { title: 'Oportunidades detectadas', desc: 'Áreas de mejora identificadas por el sistema, con explicación, recomendación y rating de impacto.' },
      { title: 'Top productos', desc: 'Los 5 productos más vendidos en los últimos 30 días, con porcentaje de participación y etiquetas de rendimiento (Estrella, Bueno).' },
      { title: 'Embudo de conversión', desc: 'Analizá paso a paso dónde pierde clientes: Menú abierto → Plato visto → Agregado al carrito → Inició checkout → Orden completada.' },
      { title: 'Tendencias', desc: 'Comparativa de pedidos e ingresos entre los últimos 7 días y los 7 anteriores, con indicador de tendencia (sube/baja/estable).' },
      { title: 'Benchmark vs similares', desc: 'Compará tu rendimiento contra restaurantes similares anónimos: ingresos, ticket promedio, tasa de conversión y más.' },
      { title: 'Prioridades semanales', desc: 'Acciones priorizadas generadas por IA para enfocarte en lo que más impacto tiene esta semana.' },
      { title: 'Crecimiento del Club', desc: 'Evolución de miembros totales, activos, nuevos, puntos emitidos y canjes realizados.' },
      { title: 'Histórico 30 días', desc: 'Gráfico de barras de la evolución diaria de pedidos, ingresos o miembros (seleccionable).' },
      { title: 'Análisis SIL', desc: 'Insights automáticos generados diariamente a las 6:00 AM. Detecta anomalías, tendencias y oportunidades. Exclusivo Premium.' },
      { title: 'Resumen diario Premium', desc: 'Texto listo para copiar y compartir por WhatsApp con el resumen del día. Generado automáticamente. Exclusivo Premium.' },
    ],
    steps: [
      { action: 'Entrá a Inteligencia TIA', detail: 'Está en el menú principal, sección Inteligencia. Vas a ver el dashboard completo con todos los paneles.' },
      { action: 'Revisá el resumen diario', detail: 'Las 6 métricas clave de arriba te dan el pulso del día en segundos.' },
      { action: 'Analizá el embudo de conversión', detail: 'Identificá en qué paso perdés más clientes y trabajá en mejorar ese punto específico.' },
      { action: 'Comparate con otros restaurantes', detail: 'En la sección Benchmark, ves cómo estás vs restaurantes similares. Usalo para identificar áreas de mejora.' },
      { action: 'Generá análisis SIL (Premium)', detail: 'Si estás en plan Premium, los insights se generan automáticamente cada día. También podés tocar "Generar ahora" para forzar un análisis.' },
      { action: 'Compartí el resumen diario (Premium)', detail: 'En "Resumen diario", tocalo para expandirlo y copiá el texto para compartirlo por WhatsApp con tu equipo.' },
    ],
    tips: [
      'Revisá TIA todos los días al abrir el local para arrancar la jornada con datos concretos.',
      'El embudo de conversión es tu mejor herramienta para detectar problemas en la experiencia de compra.',
      'Si ves una anomalía en TIA, entrá al módulo correspondiente (Pedidos, Menú, etc.) para ver el detalle.',
      'Los benchmarks se actualizan con datos agregados de todos los restaurantes en la plataforma.',
      'Compartí el resumen diario con tu equipo de cocina para alinear objetivos.',
    ],
  },
  {
    id: 'promociones',
    icon: Tag,
    label: 'Promociones',
    color: 'text-amber-600',
    bgColor: 'bg-amber-500/10',
    plan: 'inicial',
    roles: ['admin', 'gerente'],
    objective: 'Crear ofertas, anuncios e informativas que se muestren a los clientes en tu menú, con control total sobre qué productos incluir, cómo se personalizan y cuándo se activan.',
    description: 'Las promociones son tarjetas visuales que aparecen en el menú de tu restaurante. Pueden ser ofertas de venta (combos, descuentos), avisos importantes (cambio de horario, evento), informativas (nuevo plato, carta del día) o para el Club de Fidelización. Cada tipo tiene campos específicos y se personaliza desde el panel sin tocar código.',
    features: [
      { title: '4 tipos de promoción', desc: 'Venta (ofertas con precio y slots), Info (informativa sin precio), Anuncio (con botón de acción) y Club (para el programa de fidelización). Cada tipo tiene campos diferentes.' },
      { title: 'Sistema de Slots (solo Venta)', desc: 'Los Slots definen qué productos componen la promo. Ej: Slot 1 = "Hamburguesa" (1 unidad), Slot 2 = "Bebida" (1 unidad). El cliente elige uno de cada slot para armar el combo.' },
      { title: 'Poda de variantes por producto', desc: 'Para cada producto dentro de un Slot, podés ocultar tamaños o variantes específicas. Ej: en la promo "Combo personal", ocultar la opción "XL" para que solo se pueda elegir individual o doble.' },
      { title: 'Modos de personalización', desc: 'Sin personalización (producto tal cual), Solo variante (elegir tamaño, sin extras), o Personalización completa (variantes + todos los grupos de extras). Configurable por promo o por Slot individual.' },
      { title: 'Programación por fecha y horario', desc: 'Definí fecha de inicio y fin, y opcionalmente un horario diario (ej: "Solo de 12:00 a 15:00"). La promo se activa y desactiva automáticamente.' },
      { title: 'Visibilidad por canal', desc: 'Elegí si la promo se muestra en Dine-in, Takeaway o ambos. Ideal para ofertas exclusivas de delivery o para comer en el local.' },
      { title: 'Destacada', desc: 'Marcá una promo como "Destacada" con una estrella. Las destacadas se muestran con prioridad en el menú del cliente.' },
      { title: 'Reordenamiento con drag-and-drop', desc: 'Arrastrá las promociones para cambiar el orden en que aparecen. El orden se persiste automáticamente.' },
      { title: 'Estilos personalizables', desc: 'Colores de fondo, texto y acento, radio de bordes y estilo de tarjeta. Todo configurable desde el editor con vista previa en vivo.' },
      { title: 'Límite de canjes', desc: 'Definí una cantidad máxima de veces que la promo puede canjearse. Ideal para ofertas limitadas ("Solo las primeras 50 personas").' },
      { title: 'Preview en tiempo real', desc: 'Al editar, ves una tarjeta de preview con los estilos aplicados y, para tipo Venta, un picker de productos simulando la experiencia del cliente.' },
      { title: 'Upload de imagen', desc: 'Subí una imagen para la promo. Recomendado: 800x1000px (vertical) o 1000x800px (horizontal). Se muestra en la tarjeta del menú.' },
    ],
    steps: [
      { action: 'Entrá a Promociones en el panel', detail: 'En el menú principal, sección Marketing. Vas a ver la lista de promociones existentes (si hay) y el botón "Nueva promo".' },
      { action: 'Elegí el tipo de promoción', detail: 'Venta (oferta con precio y productos), Info (aviso informativo), Anuncio (con botón de acción) o Club (para fidelización). Los campos cambian según el tipo.' },
      { action: 'Completá los datos básicos', detail: 'Título (obligatorio), descripción, descripción corta, imagen y, para tipo Venta, el precio de la oferta y el precio original (para mostrar el descuento).' },
      { action: 'Configurá los Slots (solo tipo Venta)', detail: 'Un Slot es un grupo de productos. Creá un Slot, asignale categorías o productos específicos del menú, y definí cuántos debe elegir el cliente (ej: 1 hamburguesa + 1 bebida). Podés agregar múltiples Slots.' },
      { action: 'Configurá la poda por producto (opcional)', detail: 'Si necesitás ocultar variantes o extras específicos dentro de un producto de la promo, expandí el producto y desmarcá las opciones que no querés que aparezcan. Ej: ocultar tamaño "XL" en una promo de precio fijo.' },
      { action: 'Elegí el modo de personalización', detail: 'Sin personalización (producto tal cual), Solo variante (solo elegir tamaño) o Personalización completa (variantes + extras). Configurable a nivel de promo o por Slot individual.' },
      { action: 'Programá la vigencia (opcional)', detail: 'Si la promo es temporal, definí fecha de inicio y fin. Para horarios específicos (ej: "happy hour"), usá el horario diario.' },
      { action: 'Configurá la visibilidad', detail: 'Elegí si se muestra en Dine-in, Takeaway o ambos. Los anuncios y promos de Club se muestran en todos los canales.' },
      { action: 'Personalizá los estilos (opcional)', detail: 'Cambiar colores, radio de bordes y estilo de tarjeta. Vista previa en vivo en la parte inferior del editor.' },
      { action: 'Activá la promo', detail: 'Usá el toggle para habilitarla. Solo las promos activas se muestran a los clientes. También podés marcarla como "Destacada" con la estrella.' },
      { action: 'Reordená si es necesario', detail: 'Arrastrá las promociones por el ícono de agarre (izquierda) para cambiar el orden de aparición en el menú.' },
    ],
    tips: [
      'Para combos (ej: "Hamburguesa + Bebida"), usá tipo Venta con 2 Slots: uno para hamburguesas y otro para bebidas.',
      'Si querés ocultar la opción "Grande" en una promo de precio fijo, usá la poda de variantes — no necesitás duplicar el producto en el menú.',
      'Las promos de tipo Info son ideales para avisar cambios de horario, nuevos platos o eventos especiales sin ofrecer descuento.',
      'Las promos de tipo Club se muestran solo a miembros del programa de fidelización. Úsalas para ofrecer beneficios exclusivos.',
      'Usá la programación por horario para ofertas de "almuerzo ejecutivo" (12:00-15:00) o "happy hour" (18:00-20:00).',
      'El límite de canjes es ideal para ofertas de lanzamiento: "Solo las primeras 100 personas". Se actualiza en tiempo real.',
      'La imagen es clave: las promos con imagen tienen mucho más engagement. Usá fotos reales de tus platos.',
      'El orden de las promociones importa: poné las más importantes o temporales primero. Arrastrá para reordenar.',
      'Si una promo no se ve en el menú del cliente, verificá: 1) Está activa, 2) Está dentro del rango de fechas, 3) La visibilidad coincide con el canal (dine-in/takeaway).',
      'El campo "Precio original" es solo para mostrar el descuento visualmente. El precio que cobrás es el que configurás en el Slot o en el menú.',
    ],
  },
  {
    id: 'compliance',
    icon: ShieldCheck,
    label: 'Compliance — Tiempos de entrega',
    color: 'text-red-600',
    bgColor: 'bg-red-500/10',
    plan: 'todos',
    roles: ['admin'],
    objective: 'Recibir alertas cuando un pedido está tardando demasiado en cada estado y bloquear la operación si se acumulan problemas.',
    description: 'El sistema de Compliance monitorea automáticamente cuánto tarda cada pedido en cada estado (pendiente → confirmado → preparando → listo). Si se excede el tiempo configurado, se crean alertas con niveles progresivos: L1 (solo aviso), L2 (notificación al admin), L3 (bloqueo de la operación).',
    features: [
      { title: 'SLA por sede', desc: 'Los tiempos máximos por estado los define la plataforma (superadmin) para cada local. Se usan valores por defecto si no hay config.' },
      { title: 'Alertas progresivas (L1→L2→L3)', desc: 'Nivel 1: aviso silencioso. Nivel 2: notificación visible en el admin. Nivel 3: bloqueo que impide nuevos pedidos.' },
      { title: 'Detección automática', desc: 'Cada cambio de estado reevalúa el SLA. Si el pedido vuelve a demorar, la alerta escala automáticamente.' },
      { title: 'Safety net (cron)', desc: 'Un cron diario revisa pedidos como respaldo por si el evento en tiempo real falla.' },
      { title: 'Modo piloto', desc: 'Solo L1+L2 sin bloqueo L3, para probar con un par de locales antes de activar el bloqueo completo.' },
      { title: 'Confirmación del cliente', desc: 'El cliente puede reportar un pedido demorado desde el tracking, lo que escala la alerta a L2 inmediatamente.' },
    ],
    steps: [
      { action: 'Conocé los SLA activos', detail: 'Los tiempos por defecto son: 3 min pendiente, 3 min confirmado, 15 min preparando, 10 min en ruta. La plataforma puede ajustarlos por sede.' },
      { action: 'Entendé el modo piloto', detail: 'Si está activo, solo ves alertas L1+L2 sin bloquear la operación.' },
      { action: 'Revisá las alertas en el Dashboard', detail: 'Las alertas L2 aparecen como banner en la parte superior del admin.' },
      { action: 'Cuando L3 esté activo', detail: 'El bloqueo L3 impide nuevos pedidos hasta que se resuelva la alerta demorada.' },
    ],
    tips: [
      'Si necesitás ajustar tiempos, pedile a la plataforma — la config de SLA es de superadmin.',
      'El modo piloto es ideal para las primeras 2 semanas: ves las alertas sin impactar la operación.',
      'Las alertas se crean una vez por nivel (dedup). No vas a recibir notificaciones repetidas por el mismo problema.',
    ],
  },
  {
    id: 'nudges',
    icon: Target,
    label: 'Nudges — Sugerencias inteligentes',
    color: 'text-blue-600',
    bgColor: 'bg-blue-500/10',
    plan: 'todos',
    roles: ['admin'],
    objective: 'Recibir sugerencias automáticas para mejorar la configuración de tu restaurante basadas en datos reales.',
    description: 'El motor de Nudges analiza periódicamente la configuración y actividad de tu restaurante y te sugiere acciones concretas. Por ejemplo: si no cargaste horarios de atención, te avisa. Si tu club está inactivo, te recuerda. Si es viernes por la mañana, te envía un briefing del fin de semana.',
    features: [
      { title: 'Feed de sugerencias', desc: 'Cards clickeables en el admin que muestran acciones pendientes con un clic para resolverlas.' },
      { title: 'Evaluación automática', desc: 'El sistema revisa tu configuración cada 6 horas y dispara sugerencias cuando detecta algo pendiente.' },
      { title: 'Briefing del fin de semana', desc: 'Cada viernes por la mañana, un banner te recuerda revisar horarios, platos destacados y stock.' },
      { title: 'Descartar sugerencias', desc: 'Podés descartar cada sugerencia individualmente. No vuelven a aparecer.' },
      { title: 'Frequency cooldown', desc: 'Las sugerencias respetan frecuencias configuradas: una vez, diario, semanal o con cooldown de días.' },
    ],
    steps: [
      { action: 'Revisá el feed de sugerencias', detail: 'Aparece automáticamente en el admin cuando hay sugerencias pendientes.' },
      { action: 'Hacé clic en una sugerencia', detail: 'Te lleva directamente a la sección que necesitás configurar.' },
      { action: 'Descartá las que no apliquen', detail: 'Si una sugerencia no es relevante para tu negocio, descartala y no vuelva a aparecer.' },
    ],
    tips: [
      'Las sugerencias se basan en datos reales: si el sistema te dice que algo falta, es porque realmente no está configurado.',
      'El briefing del fin de semana es una buena rutina: revisá el admin los viernes antes de abrir.',
      'No todas las sugerencias aplican a todos los negocios. Descartá las que no necesités sin guilt.',
    ],
  },
]

// ── Visibility per plan ────────────────────────────────────────────────────────

type SectionVisibility = 'full' | 'hook' | 'hidden'

// 'full'   → show full module documentation
// 'hook'   → show marketing teaser only (gancho de atracción, no detalles internos)
// 'hidden' → don't render at all
const VISIBILITY: Record<string, Record<Plan, SectionVisibility>> = {
  dashboard:    { anfitrion: 'full',   trial: 'full',   try: 'full',   buy: 'full', full: 'full', high: 'full' },
  pedidos:      { anfitrion: 'hook',   trial: 'full',   try: 'full',   buy: 'full', full: 'full', high: 'full' },
  'pedidos-programados': { anfitrion: 'hidden', trial: 'full',   try: 'full',   buy: 'full', full: 'full', high: 'full' },
  menu:         { anfitrion: 'full',   trial: 'full',   try: 'full',   buy: 'full', full: 'full', high: 'full' },
  upselling:    { anfitrion: 'hidden', trial: 'full',   try: 'full',   buy: 'full', full: 'full', high: 'full' },
  usuarios:     { anfitrion: 'hidden', trial: 'hidden', try: 'hidden', buy: 'full', full: 'full', high: 'full' },
  reportes:     { anfitrion: 'hidden', trial: 'hook',   try: 'hook',   buy: 'full', full: 'full', high: 'full' },
  ico:          { anfitrion: 'hidden', trial: 'hidden', try: 'hidden', buy: 'full', full: 'full', high: 'full' },
  reservas:     { anfitrion: 'hidden', trial: 'hidden', try: 'hidden', buy: 'full', full: 'full', high: 'full' },
  impresoras:   { anfitrion: 'hidden', trial: 'full',   try: 'full',   buy: 'full', full: 'full', high: 'full' },
  historial:    { anfitrion: 'hidden', trial: 'full',   try: 'full',   buy: 'full', full: 'full', high: 'full' },
  auditoria:    { anfitrion: 'hidden', trial: 'hidden', try: 'hidden', buy: 'full', full: 'full', high: 'full' },
  configuracion:{ anfitrion: 'full',   trial: 'full',   try: 'full',   buy: 'full', full: 'full', high: 'full' },
  facturacion:  { anfitrion: 'full',   trial: 'full',   try: 'full',   buy: 'full', full: 'full', high: 'full' },
  'integracion-pos': { anfitrion: 'hidden', trial: 'hidden', try: 'hidden', buy: 'full', full: 'full', high: 'full' },
  'club-miembros': { anfitrion: 'hidden', trial: 'full',   try: 'full',  buy: 'full', full: 'full', high: 'full' },
  'go-plus':       { anfitrion: 'hidden', trial: 'hook',   try: 'hook',  buy: 'full', full: 'full', high: 'full' },
  'wallet-digital':{ anfitrion: 'hidden', trial: 'full',   try: 'full',  buy: 'full', full: 'full', high: 'full' },
  tienda:  { anfitrion: 'hidden', trial: 'hidden', try: 'hook',  buy: 'full', full: 'full', high: 'full' },
  trafico: { anfitrion: 'hidden', trial: 'hook',   try: 'hook',  buy: 'full', full: 'full', high: 'full' },
  'marketing-qr': { anfitrion: 'hidden', trial: 'full',   try: 'full',  buy: 'full', full: 'full', high: 'full' },
  promociones:    { anfitrion: 'hidden', trial: 'full',   try: 'full',  buy: 'full', full: 'full', high: 'full' },
  delivery: { anfitrion: 'hidden', trial: 'full',   try: 'hook',  buy: 'hook', full: 'full', high: 'full' },
  demora:   { anfitrion: 'hidden', trial: 'full',   try: 'full', buy: 'full', full: 'full', high: 'full' },
  tia:      { anfitrion: 'hidden', trial: 'hidden', try: 'hook', buy: 'full', full: 'full', high: 'full' },
  compliance: { anfitrion: 'hidden', trial: 'full', try: 'full', buy: 'full', full: 'full', high: 'full' },
  nudges:     { anfitrion: 'hidden', trial: 'full', try: 'full', buy: 'full', full: 'full', high: 'full' },
}

function getVisibility(plan: Plan, sectionId: string): SectionVisibility {
  return VISIBILITY[sectionId]?.[plan] ?? 'full'
}

// ── Hook (marketing teaser) content per section ────────────────────────────────

const HOOK_CONTENT: Record<string, { headline: string; body: string; upgradeLabel: string }> = {
  pedidos: {
    headline: 'Gestión de pedidos en tiempo real',
    body: 'Recibí y gestioná cada pedido online en tiempo real — sin retrasos, sin llamadas. El cliente sigue el estado de su pedido en vivo, y vos controlás la operación desde un panel centralizado. Integrado con MercadoPago para confirmación automática del pago y notificaciones automáticas en cada etapa.',
    upgradeLabel: 'Disponible desde el plan Inicial',
  },
  reportes: {
    headline: 'Reportes de ventas y analytics operativos',
    body: 'Visualizá el revenue del mes, ticket promedio, top 5 productos más vendidos y tasa de cancelación. Exportá en Excel o PDF. Con plan Premium, accedés a KPIs avanzados: tiempo de preparación, tasa de recompra de clientes, distribución horaria, hora pico y analytics de upselling.',
    upgradeLabel: 'Disponible desde el plan Crecimiento',
  },
  'go-plus': {
    headline: 'Sistema de Puntos y Reward Advance',
    body: 'Configurá cómo se acumulan los puntos en tu club y activá el Reward Advance (SOS) para que ningún cliente se quede sin su premio. Incluye calculadora inteligente que te recomienda el límite ideal según el ticket promedio de tu negocio, basada en una matriz de 4 escenarios optimizados.',
    upgradeLabel: 'Disponible desde el plan Crecimiento',
  },
  tienda: {
    headline: 'Tienda de canje con puntos de fidelidad',
    body: 'Creá un catálogo de productos que los miembros del club pueden canjear con sus puntos. Cada canje genera un código único TGO-XXXX-XXXX para validación presencial. Control de stock automático, límites por miembro y sincronización con Google Wallet / Apple Wallet.',
    upgradeLabel: 'Disponible desde el plan Crecimiento',
  },
  trafico: {
    headline: 'Analytics de fuentes de tráfico',
    body: 'Descubrí de dónde vienen tus clientes: Instagram, Facebook, WhatsApp, códigos QR, Google o visitas directas. El sistema detecta automáticamente la fuente y te muestra métricas por período para que optimices tus campañas de marketing.',
    upgradeLabel: 'Disponible desde el plan Crecimiento',
  },
  delivery: {
    headline: 'Delivery con flota propia y zonas tarifadas',
    body: 'Gestioná tus repartidores con links de acceso únicos y configurá zonas de delivery con precios por distancia. Cada repartidor recibe pedidos asignados y marca cada etapa. El cliente ve el costo de envío antes de confirmar la orden.',
    upgradeLabel: 'Disponible desde el plan Crecimiento',
  },
  tia: {
    headline: 'Inteligencia artificial para tu restaurante',
    body: 'Descubrí métricas inteligentes, embudo de conversión, tendencias, top productos, benchmarking contra restaurantes similares e insights automáticos diarios. Todo en un dashboard que te ayuda a tomar mejores decisiones todos los días.',
    upgradeLabel: 'Disponible desde el plan Crecimiento',
  },
}

// ── Plan badges ────────────────────────────────────────────────────────────────

const PLAN_CONFIG: Record<PlanBadge, { label: string; color: string }> = {
  todos:       { label: 'Todos los planes', color: 'bg-zinc-100 text-zinc-600' },
  inicial:     { label: 'Inicial +', color: 'bg-emerald-100 text-emerald-700' },
  crecimiento: { label: 'Crecimiento +', color: 'bg-blue-100 text-blue-700' },
  premium:     { label: 'Solo Premium', color: 'bg-amber-100 text-amber-700' },
}

const ROLE_CONFIG: Record<RoleBadge, { label: string; color: string }> = {
  admin:   { label: 'Admin', color: 'bg-red-50 text-red-600' },
  gerente: { label: 'Gerente', color: 'bg-purple-50 text-purple-600' },
  staff:   { label: 'Staff', color: 'bg-blue-50 text-blue-600' },
  cajero:  { label: 'Cajero', color: 'bg-zinc-50 text-zinc-600' },
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function HelpCenter({ plan }: { plan: Plan }) {
  const [query, setQuery] = useState('')
  const [activeId, setActiveId] = useState('dashboard')
  const [expandedTips, setExpandedTips] = useState<Record<string, boolean>>({})
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({})
  const contentRef = useRef<HTMLDivElement>(null)

  // Sections visible for this plan (full or hook — never hidden)
  const visible = SECTIONS.filter(s => getVisibility(plan, s.id) !== 'hidden')

  // Filter visible sections by search query
  // 06/12/2026: búsqueda compartida (sin tildes, por palabras; errores de tipeo si nada coincide).
  const filtered = filterBySearch(visible, query, s => [s.label, { text: s.description, weight: 0.6 }, ...s.features.flatMap(f => [{ text: f.title, weight: 0.8 }, { text: f.desc, weight: 0.4 }])])

  // Track active section on scroll
  useEffect(() => {
    const container = contentRef.current
    if (!container) return
    function onScroll() {
      const scrollTop = container!.scrollTop + 120
      for (const section of visible) {
        const el = sectionRefs.current[section.id]
        if (el && el.offsetTop <= scrollTop) setActiveId(section.id)
      }
    }
    container.addEventListener('scroll', onScroll, { passive: true })
    return () => container.removeEventListener('scroll', onScroll)
  }, [])

  function scrollTo(id: string) {
    const el = sectionRefs.current[id]
    if (el && contentRef.current) {
      contentRef.current.scrollTo({ top: el.offsetTop - 80, behavior: 'smooth' })
      setActiveId(id)
    }
    setQuery('')
  }

  return (
    <div className="flex flex-col h-[calc(100vh-80px)] -m-6">

      {/* ── Top Header ────────────────────────────────────────────── */}
      <div className="flex-shrink-0 border-b bg-background px-6 py-5">
        <div className="max-w-5xl mx-auto">
          <div className="flex items-start justify-between gap-4 mb-4">
            <div>
              <h1 className="text-2xl font-black tracking-tight flex items-center gap-2.5">
                <BookOpen size={22} className="text-primary" />
                Centro de Ayuda
              </h1>
              <p className="text-sm text-muted-foreground mt-1">
                Guías y documentación de cada módulo del panel de administración.
              </p>
            </div>
            <div className="hidden sm:flex items-center gap-2 text-xs text-muted-foreground bg-muted/50 px-3 py-2 rounded-xl">
              <HelpCircle size={13} />
              {visible.length} módulos disponibles
            </div>
          </div>

          {/* Search bar */}
          <div className="relative">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              placeholder="Buscar módulo, funcionalidad o acción..."
              value={query}
              onChange={e => setQuery(e.target.value)}
              className="w-full pl-9 pr-9 py-2.5 text-sm border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/40"
            />
            {query && (
              <button onClick={() => setQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── Body ──────────────────────────────────────────────────── */}
      <div className="flex flex-1 min-h-0 max-w-5xl mx-auto w-full">

        {/* Sidebar nav */}
        <aside className="hidden md:flex flex-col w-56 flex-shrink-0 border-r py-6 px-3 gap-0.5 overflow-y-auto">
          <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground/50 px-2 mb-2">
            Módulos
          </p>
          {visible.map(s => {
            const Icon = s.icon
            const isActive = activeId === s.id
            const isHook = getVisibility(plan, s.id) === 'hook'
            return (
              <button
                key={s.id}
                onClick={() => scrollTo(s.id)}
                className={cn(
                  'flex items-center gap-2.5 px-2 py-2 rounded-xl text-left text-sm transition-all',
                  isActive
                    ? 'bg-primary/10 text-primary font-semibold'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                )}
              >
                <Icon size={15} className={isActive ? 'text-primary' : ''} />
                <span className="truncate flex-1">{s.label}</span>
                {isHook
                  ? <Lock size={11} className="ml-auto flex-shrink-0 opacity-40" />
                  : isActive && <ChevronRight size={12} className="ml-auto flex-shrink-0" />
                }
              </button>
            )
          })}
        </aside>

        {/* Content */}
        <main
          ref={contentRef}
          className="flex-1 overflow-y-auto py-8 px-6"
          style={{ scrollbarWidth: 'thin' }}
        >
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-24 gap-3 text-center">
              <Search size={32} className="text-muted-foreground/30" />
              <p className="font-bold text-muted-foreground">Sin resultados para «{query}»</p>
              <button onClick={() => setQuery('')} className="text-sm text-primary hover:underline">
                Limpiar búsqueda
              </button>
            </div>
          ) : (
            <div className="space-y-12 max-w-2xl">
              {filtered.map((section) => {
                const vis = getVisibility(plan, section.id)
                if (vis === 'hook') {
                  return (
                    <HookCard
                      key={section.id}
                      section={section}
                      sectionRef={el => { sectionRefs.current[section.id] = el }}
                    />
                  )
                }
                return (
                  <SectionCard
                    key={section.id}
                    section={section}
                    sectionRef={el => { sectionRefs.current[section.id] = el }}
                    tipsExpanded={expandedTips[section.id] ?? false}
                    onToggleTips={() => setExpandedTips(p => ({ ...p, [section.id]: !p[section.id] }))}
                  />
                )
              })}
            </div>
          )}
        </main>
      </div>
    </div>
  )
}

// ── Hook Card (marketing teaser for locked sections) ──────────────────────────

function HookCard({
  section,
  sectionRef,
}: {
  section: Section
  sectionRef: (el: HTMLElement | null) => void
}) {
  const Icon = section.icon
  const hook = HOOK_CONTENT[section.id]
  if (!hook) return null

  return (
    <article ref={sectionRef} id={section.id} className="scroll-mt-6">
      <div className="rounded-2xl border-2 border-dashed border-zinc-200 bg-zinc-50/60 p-6">
        {/* Header */}
        <div className="flex items-start gap-4 mb-4">
          <div className={cn('w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 opacity-50', section.bgColor)}>
            <Icon size={18} className={section.color} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <h2 className="text-lg font-black tracking-tight text-zinc-500">{section.label}</h2>
              <Lock size={14} className="text-zinc-400" />
            </div>
            <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-zinc-200 text-zinc-500">
              {hook.upgradeLabel}
            </span>
          </div>
        </div>

        {/* Teaser content */}
        <div className="pl-14">
          <p className="text-sm font-bold text-zinc-600 mb-1.5">{hook.headline}</p>
          <p className="text-sm text-zinc-500 leading-relaxed">{hook.body}</p>
          <div className="mt-4 flex items-center gap-2 text-xs font-semibold text-zinc-400">
            <Sparkles size={13} />
            <span>Consultá con tu asesor TakeasyGO para conocer más sobre este módulo.</span>
          </div>
        </div>
      </div>
      <div className="mt-10 border-b border-dashed" />
    </article>
  )
}

// ── Section Card ──────────────────────────────────────────────────────────────

function SectionCard({
  section,
  sectionRef,
  tipsExpanded,
  onToggleTips,
}: {
  section: Section
  sectionRef: (el: HTMLElement | null) => void
  tipsExpanded: boolean
  onToggleTips: () => void
}) {
  const Icon = section.icon
  const plan = PLAN_CONFIG[section.plan]

  return (
    <article
      ref={sectionRef}
      id={section.id}
      className="scroll-mt-6"
    >
      {/* Header */}
      <div className="flex items-start gap-4 mb-5">
        <div className={cn('w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0', section.bgColor)}>
          <Icon size={20} className={section.color} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-1.5">
            <h2 className="text-xl font-black tracking-tight">{section.label}</h2>
            <span className={cn('text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full', plan.color)}>
              {plan.label}
            </span>
          </div>
          <div className="flex gap-1.5 flex-wrap">
            {section.roles.map(role => (
              <span key={role} className={cn('text-[10px] font-bold px-2 py-0.5 rounded-full', ROLE_CONFIG[role].color)}>
                {ROLE_CONFIG[role].label}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Objetivo */}
      <div className="flex items-start gap-3 p-4 rounded-2xl bg-primary/5 border border-primary/10 mb-5">
        <Target size={16} className="text-primary flex-shrink-0 mt-0.5" />
        <div>
          <p className="text-[10px] font-black uppercase tracking-wider text-primary mb-0.5">Objetivo</p>
          <p className="text-sm font-medium text-foreground">{section.objective}</p>
        </div>
      </div>

      {/* Descripción */}
      <p className="text-sm text-muted-foreground leading-relaxed mb-6">{section.description}</p>

      {/* Features */}
      <div className="mb-6">
        <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground/60 mb-3">
          Funcionalidades
        </p>
        <div className="space-y-2">
          {section.features.map((f, i) =>
            f.highlight === 'security' ? (
              <div key={i} className="rounded-xl border-2 border-emerald-500/30 bg-emerald-500/5 p-4 space-y-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck size={15} className="text-emerald-600 flex-shrink-0" />
                  <p className="text-sm font-black text-emerald-800 leading-snug">{f.title}</p>
                </div>
                <p className="text-xs text-emerald-700/80 leading-relaxed">{f.desc}</p>
                <div className="pt-1 grid grid-cols-1 sm:grid-cols-3 gap-2 text-[10px] font-bold uppercase tracking-wider">
                  <span className="flex items-center gap-1.5 text-emerald-700/70"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />Algoritmo: AES-256-GCM</span>
                  <span className="flex items-center gap-1.5 text-emerald-700/70"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />Alcance: nombre · teléfono · email</span>
                  <span className="flex items-center gap-1.5 text-emerald-700/70"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />Estándar: banca y pagos internacionales</span>
                </div>
              </div>
            ) : (
              <div key={i} className="flex items-start gap-3 p-3 rounded-xl border bg-card hover:border-primary/20 transition-colors">
                <CheckCircle2 size={15} className="text-primary flex-shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold leading-snug">{f.title}</p>
                  <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{f.desc}</p>
                </div>
              </div>
            )
          )}
        </div>
      </div>

      {/* Steps */}
      {section.steps && section.steps.length > 0 && (
        <div className="mb-6">
          <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground/60 mb-3">
            Cómo usarlo paso a paso
          </p>
          <div className="space-y-2">
            {section.steps.map((step, i) => (
              <div key={i} className="flex items-start gap-3">
                <div className="w-5 h-5 rounded-full bg-primary/10 text-primary flex items-center justify-center text-[10px] font-black flex-shrink-0 mt-0.5">
                  {i + 1}
                </div>
                <div>
                  <p className="text-sm font-semibold">{step.action}</p>
                  {step.detail && (
                    <p className="text-xs text-muted-foreground mt-0.5">{step.detail}</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tips */}
      {section.tips && section.tips.length > 0 && (
        <div>
          <button
            onClick={onToggleTips}
            className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-amber-600 mb-3 hover:text-amber-700 transition-colors"
          >
            <Star size={12} />
            Tips y mejores prácticas
            <ChevronRight
              size={12}
              className={cn('transition-transform', tipsExpanded ? 'rotate-90' : '')}
            />
          </button>
          {tipsExpanded && (
            <div className="space-y-2">
              {section.tips.map((tip, i) => (
                <div key={i} className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-100">
                  <ArrowRight size={13} className="text-amber-500 flex-shrink-0 mt-0.5" />
                  <p className="text-xs text-amber-900 leading-relaxed">{tip}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Divider */}
      <div className="mt-10 border-b border-dashed" />
    </article>
  )
}
