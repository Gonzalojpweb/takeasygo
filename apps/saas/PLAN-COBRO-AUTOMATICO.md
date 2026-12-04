# Cobro automático — investigación y plan (rama `automatico`)

> 03/12/2026 · Estado: **investigación, sin código**. Cada etapa se implementa con OK previo.
> Objetivo: que el superadmin no tenga que pedirle a ningún comercio que pague.

Alcance pedido:

1. **Comisiones de transferencia** (el saldo semanal): cobrarlas solas de la cuenta del comercio, con autorización previa.
2. **Suscripción mensual**: renovación con cobro automático.
3. Si un comercio tiene **más de una cuenta de Mercado Pago**, se validan **todas**.
4. **Aviso 24 h antes** de cada fecha de cobro.
5. **Fecha de cobro mensual por comercio**, que define el superadmin a mano. Más adelante se unifica en una sola fecha.
6. El **bloqueo de transferencias** con más de $15.000 vencidos **se mantiene** (tope subido de $5.000 a $15.000 el 04/12/2026).
7. Si **no se pudo debitar la suscripción**, la tienda se **pausa**, con una pantalla que explica qué pasó e invita a pagar para seguir. Vale para comercios con solo SaaS y con SaaS + POS.

---

## 1. Cómo está hoy (código en `main` 3cd04948)

### Suscripción
- `app/api/[tenant]/billing/subscribe` crea una suscripción de Mercado Pago (`preapproval`) **con la cuenta de TakeasyGO** (`lib/mp-platform`):
  - mensual, monto fijo según `lib/billing-config.ts`: Inicial $45.000, Crecimiento $60.000, Premium $80.000;
  - la arranca el **admin del comercio** desde `/admin/billing`;
  - **no tiene día de cobro**: Mercado Pago cobra cuando el comercio autoriza y después cada mes desde ese día.
- `app/api/webhooks/mp-subscription` solo escucha `subscription_preapproval`, o sea los cambios de estado de la suscripción.
  - **No escucha los cobros de cada mes** (`subscription_authorized_payment`): hoy no sabemos si un cobro mensual se rechazó.
  - Cuando la suscripción se cancela, baja el plan a `try` sin avisar a nadie.
- Élite (`high`), Anfitriones y el POS **no tienen precio en `BILLING_CONFIG`**. Tampoco hay forma de cobrar un precio especial por comercio.
- `tenant.subscription` guarda `preapprovalId`, `status`, `plan` y `nextBillingDate`. No hay historial de cobros ni facturas.

### Comisiones de transferencia
- Saldo semanal en `lib/commission-weeks.ts`:
  - la semana cierra el lunes 00:00;
  - el **lunes** es el día de pago;
  - si no se pagó, queda **vencida el martes 00:00** (cambio de main `25e957b9`).
- Pago manual: `/admin/commissions` → «Pagar con Mercado Pago» (`commissions/pay` + webhook `mercadopago/commission`), con la cuenta de TakeasyGO.
- Bloqueo: con más de **$15.000 vencidos** (antes $5.000) se apaga la transferencia. Se calcula en vivo, sin guardar ningún indicador. **No se toca.**

### Cuentas de Mercado Pago del comercio
- `tenant.mpAccounts[]` puede tener varias cuentas, y en modo `perLocation` cada sede usa la suya.
- Cada cuenta tiene su propio permiso del split (`oauthAccessToken`, `oauthIsConnected`, `oauthRevokedAt`).
- `lib/mp-split-guard` + cron `mp-split-health` (diario) ya prueban cada conexión del split y pausan Mercado Pago si una se cae.
- **Ese permiso del split sirve para cobrar *a nombre del comercio*, no para sacar plata de su cuenta.** Mercado Pago no tiene una API pública para hacer transferencias salientes con ese permiso.

### Pausa de una tienda
- Superadmin → `tenants/[id]/pause` pone `status = 'paused'`.
- `app/[tenant]/layout.tsx` redirige **todo** `/{tienda}` a `/{tienda}/paused`, **incluido `/admin`**. Con la pausa de hoy, **el admin ni siquiera puede entrar a pagar.**
- La página `/paused` solo muestra los WhatsApp de soporte y de comercial.
- El **POS sigue andando**: `lib/pos-online/tenantContext` filtra por `isActive`, y la pausa deja `isActive = true`. El POS sin conexión (Sync en EC2) tampoco se entera.

### Avisos disponibles
- Anuncio en el panel (`SystemAnnouncement`), mail (`lib/email.ts`), WhatsApp (`lib/whatsapp.ts`, WHAPI), push al admin (`notifyPlanChange`).
- Crons en `apps/saas/vercel.json`. Ya existe uno cada 15 minutos (`apply-scheduled-prices`), así que se puede tener precisión horaria.

---

## 2. Qué ofrece Mercado Pago (investigado el 03/12/2026)

| Herramienta | Para qué sirve | Monto | Autorización | Notas |
|---|---|---|---|---|
| **Suscripciones** (`preapproval`) | Cobro mensual | Fijo; se puede **cambiar** con `PUT /preapproval/{id}` (`auto_recurring.transaction_amount`) | El comercio autoriza una vez (tarjeta o dinero en cuenta) | Si se rechaza un cobro: **hasta 4 reintentos en 10 días**; **con 3 cuotas rechazadas la suscripción se da de baja sola**. Cada cobro avisa por `subscription_authorized_payment` → `GET /authorized_payments/{id}`. |
| **Día de cobro fijo** (`billing_day` 1–28, `billing_day_proportional`) | Elegir qué día del mes se cobra | — | — | Documentado para **planes** (`preapproval_plan`). En suscripciones sin plan, la documentación no muestra cómo cambiar la fecha: **hay que probarlo en el entorno de pruebas**. |
| **Wallet Connect** | Debitar de la **billetera de Mercado Pago del comercio** sin que él esté presente, con autorización previa | **Variable** (se cobra lo que corresponda en cada momento) | Vinculación única (`agreement` → `payer_token`); el comercio la puede revocar | Es lo más parecido a «cobrar de su cuenta previa autorización». Se cobra con Orders API (`/v1/orders`). **No figura cómo habilitarlo: probablemente requiere alta comercial con Mercado Pago.** |
| **Compensación en el split** (lo que ya tenemos) | Sumar lo adeudado al `marketplace_fee` de las próximas ventas con Mercado Pago del comercio | Variable | El comercio ya autorizó el split. Hay que sumar la **aceptación expresa** de la compensación (términos + registro) | Sin trámite con Mercado Pago. Depende de que el comercio venda con Mercado Pago. Mercado Pago descuenta primero su comisión y después la del marketplace. **No está documentado si el fee puede ser igual al total del pago**, por eso conviene poner un tope por venta. |
| **Tarjeta guardada** (Customers/Cards) | — | — | — | La documentación **pide el código de seguridad en cada pago**. No sirve para cobrar sin el comercio. **Descartada.** |

Fuentes:
- [Gestión de suscripciones](https://www.mercadopago.com.ar/developers/es/docs/subscriptions/subscription-management)
- [Actualizar suscripción (PUT /preapproval/{id})](https://www.mercadopago.com.ar/developers/en/reference/online-payments/subscriptions/update-preapproval/put)
- [Suscripciones con pago autorizado: reintentos y webhook](https://www.mercadopago.com.ar/developers/es/docs/subscriptions/integration-configuration/subscription-no-associated-plan/authorized-payments)
- [Monto proporcional / billing_day](https://www.mercadopago.com.ar/developers/en/docs/subscriptions/integration-customization/payment-methods/proportional-amount)
- [Suscripciones con plan asociado](https://www.mercadopago.com.br/developers/en/docs/subscriptions/integration-configuration/subscription-associated-plan)
- [Wallet Connect: resumen](https://www.mercadopago.com.ar/developers/es/docs/wallet-connect/overview)
- [Wallet Connect: vinculación](https://www.mercadopago.com.ar/developers/es/docs/wallet-connect/account-linking-flow/create-payer-token)
- [Wallet Connect: procesar pagos](https://www.mercadopago.com.br/developers/es/docs/wallet-connect/process-payments)
- [Split: integrar el checkout](https://www.mercadopago.com.ar/developers/en/docs/split-payments/split-1-1/integration-configuration/integrate-marketplace)
- [Tarjetas guardadas](https://www.mercadopago.com.ar/developers/es/docs/checkout-pro-orders/saved-cards)

---

## 3. Propuesta

### 3.1 Datos nuevos
- `tenant.billing` (lo edita **solo el superadmin**):
  - `chargeDay`: día del mes, 1–28;
  - `monthlyAmountCents`: monto mensual. Arranca con el precio del plan y se puede cambiar para precios especiales, Élite o POS;
  - `autoCharge`: on/off;
  - `graceHours`: horas de gracia antes de pausar;
  - `hold`: si la tienda está pausada por falta de pago y desde cuándo.
- Colección **`BillingCharge`**: una por comercio y por ciclo.
  - Ciclo, monto, `dueAt` (día de cobro 00:00 hora de Argentina), estado (`scheduled` · `reminded` · `processing` · `approved` · `rejected` · `recycling` · `failed` · `paid_manual`), intentos, pagos de Mercado Pago, `reminderSentAt`.
  - Es el historial que hoy no existe y la base para los avisos y la pausa.

### 3.2 Suscripción mensual con el día que fija el superadmin
1. El superadmin elige día y monto en el comercio.
2. El comercio vuelve a autorizar la suscripción **una sola vez**: tarjeta o dinero en cuenta, link desde `/admin/billing`.
   - La suscripción se crea con el **primer cobro en ese día** (`start_date` = próximo día elegido) y frecuencia mensual. Si el entorno de pruebas confirma `billing_day`, se usa eso.
   - Cambiar el monto no pide reautorizar (`PUT`).
   - Cambiar el día probablemente obligue a **recrear** la suscripción. Para «unificar en una sola fecha» habría una acción masiva del superadmin que les pide a los comercios reautorizar.
3. El webhook suma `subscription_authorized_payment`: cada cobro aprobado, rechazado o en reintento queda en `BillingCharge`.
4. Si la suscripción se cancela, **deja de bajar el plan sola**: pasa a la regla de pausa (3.5) y le avisa al superadmin.

### 3.3 Validar **todas** las cuentas de Mercado Pago del comercio
Antes de cada cobro y en el cron diario que ya existe (`mp-split-health`, que se amplía), para **cada** cuenta de `mpAccounts`:
- el split está conectado, no venció y no fue revocado;
- es de la misma cuenta (`oauthMpUserId`);
- si en la sede se usa Wallet Connect, la vinculación sigue viva.

En el superadmin se ve un **semáforo por cuenta**. Si una falla, el comercio queda «cobro automático en riesgo» y se les avisa al comercio y al superadmin. Así, la compensación de comisiones (3.4) nunca depende de una cuenta caída.

> **A confirmar:** entiendo «se validen todas las cuentas» como esto: que ninguna de las cuentas del comercio quede sin validar ni afuera del cobro. Si querías otra cosa (por ejemplo, intentar el cobro en una cuenta y, si falla, en la siguiente), lo ajusto.

### 3.4 Cobro automático de las comisiones de transferencia
Recomendación en dos capas:
1. **Wallet Connect** (si Mercado Pago lo habilita): el **lunes** (día de pago) a la mañana se debita de la billetera del comercio el saldo de la semana cerrada, con la vinculación que autorizó una vez. Es el «cobro de su cuenta, previa autorización» literal.
2. **Compensación en el split** (lo podemos hacer ya, sin trámite): desde el lunes, lo que siga impago se suma al `marketplace_fee` de sus ventas con Mercado Pago, con un **tope por venta** (sugerido 30 %; **definido 20 %** el 04/12/2026), hasta saldar. Se usa siempre una cuenta validada en 3.3.
   - Requiere que el comercio **acepte** la compensación (aceptación con fecha y usuario, como «autorización previa»).
   - Cada pedido registra cuánto compensó, para el ticket semanal y para devoluciones.

El **bloqueo de transferencias** con más de $15.000 vencidos queda igual: si a pesar de esto queda deuda vencida el martes 00:00, se bloquea como hoy.

> Alternativa si no hay Wallet Connect: una segunda suscripción **semanal** (`frequency: 7, frequency_type: days`) a la que se le cambia el monto cada lunes. No está documentado que se use así y hay semanas en $0, así que la dejo como plan C, a probar en el entorno de pruebas.

### 3.5 Aviso 24 h antes
Un cron **cada hora** busca los `BillingCharge` con `dueAt` dentro de las próximas 23–25 h y sin aviso enviado. Manda:
- anuncio en el panel;
- mail a los admins;
- push;
- WhatsApp, opcional.

Texto sugerido: «Mañana [fecha] se debitan $X de tu plan. Revisá que tu medio de pago tenga saldo.»

Lo mismo para el débito de comisiones del lunes si se usa Wallet Connect. Queda registrado para no repetir el aviso.

### 3.6 Pausa por suscripción impaga (SaaS solo y SaaS + POS)
Una pausa **nueva y separada** de la manual (`billing.hold`), que se activa sola si el cobro del ciclo no se aprobó al terminar la gracia. Mercado Pago reintenta durante 10 días; sugiero **72 h**, configurable.

| Quién | Qué ve |
|---|---|
| **Cliente final** (carta, checkout, explore, API de pedidos) | Tienda cerrada con un mensaje neutro: «Este local no está tomando pedidos en este momento». No se cuenta el motivo. |
| **Admin** | **Puede entrar.** Cualquier pantalla lo lleva a **«Reactivá tu cuenta»**: qué pasó, monto, botón **Pagar ahora** (Mercado Pago) y **Actualizar medio de pago** (vuelve a autorizar la suscripción). El resto queda bloqueado. Distinto de la pausa manual de hoy, que lo deja afuera. |
| **POS** (si tiene) | Pantalla de bloqueo con el mismo mensaje y acceso al pago desde el panel. Hay que cortarlo en `resolvePosContext`, en la app del POS y en Sync (EC2) para los equipos sin conexión. |
| **Superadmin** | Lista de comercios pausados por falta de pago, con botón «marcar cobrado» o «dar prórroga». |

Al aprobarse el pago (webhook), la tienda se **reactiva sola** y se avisa.

> **A confirmar (POS):** cortar el POS en medio de un servicio con mesas abiertas es delicado. Sugiero bloquear **al próximo cierre de caja o a una hora fija (06:00)**, nunca con mesas abiertas.

---

## 4. Plan por etapas (cada una con OK)

| Etapa | Qué | Depende de |
|---|---|---|
| **0** | Consultas a Mercado Pago (Wallet Connect: habilitación y costo; `billing_day` en suscripciones sin plan; si cambiar el monto pide aviso o reautorización) + pruebas con credenciales de prueba | — |
| **1** | Superadmin: día de cobro, monto y cobro automático por comercio + `BillingCharge` + **aviso 24 h** (todavía sin cobrar) | — |
| **2** | Suscripción con el día elegido + webhook de cobros + historial en superadmin y en `/admin/billing` | 0 (fecha) y 1 |
| **3** | **Pausa por falta de pago**: tienda, admin («Reactivá tu cuenta») y POS, con reactivación automática | 2 |
| **4** | Validación de **todas** las cuentas de Mercado Pago + semáforo en superadmin | — |
| **5** | Cobro automático de comisiones: compensación en el split (5a) y Wallet Connect (5b, si Mercado Pago lo habilita) | 4 y 0 |

## 5. Decisiones del dueño (03/12/2026)

1. **Validar todas las cuentas = cobro en cascada.** Si un comercio tiene, por ejemplo, 4 cuentas de Mercado Pago y en una no hay saldo, se intenta con la siguiente, hasta cobrar de cualquiera de las activas.
   - Con débito directo, **solo Wallet Connect** lo permite: una vinculación por cuenta y se intenta en orden. Una suscripción de Mercado Pago se cobra a un único medio de pago.
   - **Sin trámite con Mercado Pago (lo que se hace primero):** si la suscripción no se pudo cobrar, durante la gracia lo adeudado se **compensa en las ventas con Mercado Pago de cualquiera de sus cuentas activas** (y el admin tiene «Pagar ahora»). Si se salda, no se pausa.
   - Wallet Connect (débito en cascada de verdad) queda como etapa aparte, para cuando se pueda hacer el alta. **No es bloqueante.**
2. **Gracia antes de pausar: 48 h.**
3. **Compensación (descuento de deudas en las ventas con Mercado Pago):**
   - **Tope: 20 % de cada venta** (04/12/2026; antes se había confirmado 30 %). De una venta de $10.000, como máximo $2.000 van a la deuda y el comercio cobra el resto.
   - **Se activa por comercio con un interruptor del superadmin.** Viene **apagado**: sin el interruptor encendido no se descuenta nada, ni comisiones ni suscripción. El porcentaje también queda editable ahí.
   - Al encenderlo, el admin del comercio recibe aviso (panel + mail) y ve la sección explicativa (5.c).
4. **Monto mensual y día de cobro: los carga el superadmin por comercio.**
5. **POS: se bloquea en el próximo cierre de caja, nunca con mesas abiertas**, y se avisa **por mail al admin del comercio**.
6. **Comercios actuales:** a medida que el superadmin les fija el día, él mismo los acompaña a reautorizar. No hay reautorización masiva.
7. **Consulta a Mercado Pago: no hace falta para empezar.** Lo del día de cobro (`billing_day` / `start_date`) se valida con credenciales de prueba. Solo Wallet Connect requiere el alta.

### Etapas ajustadas (reemplazan la tabla de la sección 4)
| Etapa | Qué |
|---|---|
| 0 | Pruebas con credenciales de prueba: día de cobro en suscripción sin plan, cambio de monto, webhook de cobros |
| 1 | Superadmin: día, monto, tope de compensación y cobro automático por comercio + `BillingCharge` + aviso 24 h (mail, panel, push) |
| 2 | Suscripción con el día elegido + webhook `subscription_authorized_payment` + historial |
| 3 | Si falla el cobro: compensación en las ventas de **todas** las cuentas activas durante 48 h → si no se salda, **pausa** (tienda cerrada, admin en «Reactivá tu cuenta», POS al próximo cierre de caja + mail al admin) → se reactiva sola al pagar |
| 4 | Validación de todas las cuentas de Mercado Pago (split vigente, misma cuenta) + semáforo en el superadmin |
| 5 | Comisiones de transferencia por compensación en el split (tope por venta) |
| 6 | *(Cuando haya alta con Mercado Pago)* Wallet Connect: débito en cascada entre cuentas, para suscripción y comisiones |

## 5.d Resultados de la etapa 0 (03/12/2026, entorno de prueba)

Probado contra la API real de Mercado Pago con un **vendedor de prueba** (hace de TakeasyGO) y un **comprador de prueba** (hace de comercio):

| Prueba | Resultado |
|---|---|
| Las dos puntas tienen que ser de prueba | Sí: con las credenciales de prueba de la cuenta real falla con «Both payer and collector must be real or test users». Para probar hace falta el vendedor de prueba. |
| Suscripción **pendiente** con día de inicio (el comercio autoriza en el link de Mercado Pago, con saldo o tarjeta) | ✅ Se crea con `init_point`. Con `start_date` = día 10 a las 12:00 ART, el primer cobro queda el **día 10**. Hasta ese día Mercado Pago pone un período sin cargo solo. |
| Suscripción **autorizada con tarjeta** (`card_token_id`, sin link) | ✅ Queda `authorized` directo. Requiere tomar los datos de la tarjeta con el formulario seguro de Mercado Pago. |
| Hora del cobro | Mercado Pago cobra **durante el día elegido** (a la hora en que se creó la suscripción), no a las 00:00. Usa la zona -04:00, por eso el `start_date` va a las **12:00 ART**: así el día es el mismo en las dos zonas. |
| Cambiar el **monto** (`PUT`) | ✅ Sin reautorizar (`version` sube a 2). |
| Cambiar el **día** (`PUT start_date`) | ❌ Lo ignora. **Cambiar el día = cancelar y crear otra suscripción** (el comercio vuelve a autorizar). Coincide con la decisión 6. |
| Plan con `billing_day` | ✅ Funciona, pero el monto vive en el plan: haría falta un plan por cada combinación de día y monto. **Se descarta**: sin plan, con `start_date`, alcanza. |
| Cobro **rechazado** | No se puede simular en el momento: Mercado Pago valida la tarjeta al crear (una tarjeta de prueba «rechazada» ni siquiera deja crear la suscripción) y los cobros mensuales ocurren recién el día del cobro. Se prueba con el webhook en la etapa 2, con una suscripción que arranque ese mismo día. |

**Decisión técnica para la etapa 2:** suscripción **sin plan, pendiente**:
- el comercio autoriza en el link de Mercado Pago, con saldo de su cuenta o con tarjeta, y no manejamos datos de tarjeta;
- `start_date` = día elegido a las 12:00 ART y monto = el que cargó el superadmin;
- cambiar el monto: `PUT`; cambiar el día: nueva autorización.
- El `dueAt` de `BillingCharge` sigue siendo el día a las 00:00 (para el aviso de 24 h). La gracia de 48 h se cuenta desde que Mercado Pago informa el rechazo (o desde el fin del día de cobro si no hubo cobro).

## 5.c Sección «Descuentos en tus ventas» en Comisiones (admin del comercio)

Se ve solo si el superadmin encendió la compensación para ese comercio. Texto simple, sin palabras técnicas (nada de «split», «marketplace_fee» ni «preapproval»), con números claros:

- **Qué está pasando:** «Tenés $X pendientes con TakeasyGO (comisiones de transferencia y/o tu plan mensual). Para que no tengas que hacer el pago a mano, lo vamos descontando de a poco de tus ventas con Mercado Pago.»
- **Por qué:** «Así tu tienda sigue funcionando sin cortes y no tenés que acordarte de pagar.»
- **Cuánto por venta:** «De cada venta con Mercado Pago descontamos como máximo el 20 %. Ejemplo: en una venta de $10.000, hasta $2.000 van a la deuda y $8.000 te llegan a vos.»
- **Tu cuenta, en números:**
  - Deuda al empezar: $X
  - Ya descontado: $Y (en N ventas)
  - Te falta: $Z
  - Barra de avance.
- **Detalle venta por venta:** fecha, pedido, total de la venta, cuánto se descontó para la deuda y cuánto te llegó.
- **Si querés terminar antes:** botón «Pagar el resto ahora» (Mercado Pago). Al pagar, se dejan de hacer descuentos.
- **Qué pasa si no alcanza:** cuando corresponda, en lenguaje claro (comisiones: bloqueo de transferencias con más de $15.000 vencidos; plan mensual: pausa a las 48 h del cobro fallido).

## 5.b Preguntas originales (ya respondidas arriba)

1. **«Validar todas las cuentas»**: ¿es como lo entendí en 3.3?
2. **Gracia antes de pausar**: ¿72 h está bien?
3. **Comisiones**: ¿arranco por la compensación en el split (no depende de Mercado Pago) y pedimos Wallet Connect en paralelo? ¿El tope del 30 % por venta te parece bien?
4. **Monto mensual**: ¿el superadmin lo carga por comercio (plan + POS + precios especiales) o sale siempre del plan?
5. **POS**: ¿bloqueo al próximo cierre de caja o a una hora fija?
6. **Comercios actuales**: hoy pagan sin suscripción o con suscripción sin día fijo. ¿Les pedimos reautorizar a todos de una vez o a medida que el superadmin les fija el día?

## 6. Riesgos
- Mercado Pago da de baja la suscripción sola con **3 cuotas rechazadas**: hay que detectarlo (webhook) y pasar a la pausa, no al plan `try`.
- Compensación: si un pedido que compensó deuda se devuelve, la deuda tiene que **reaparecer**.
- Pausar el POS sin conexión depende de que Sync (EC2) reciba el estado: requiere deploy en EC2.
- No tocar el webhook de pagos de pedidos ni las credenciales que ya funcionan. Todo lo nuevo va con la cuenta de TakeasyGO o con webhooks separados.
