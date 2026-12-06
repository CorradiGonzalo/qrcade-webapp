-- Suscripción que le cobra GONZALO (el dueño de QRcade/NexoQR como
-- negocio) a cada DUEÑO de máquinas (ej. Víctor) por el uso de la app --
-- NADA que ver con el Mercado Pago que cada dueño ya carga para
-- cobrarles a SUS clientes (profiles.mp_access_token / mp_user_id,
-- migración inicial). Esta usa la cuenta de Mercado Pago PROPIA de
-- Gonzalo (variables de entorno nuevas MERCADOPAGO_SUSCRIPCION_*, no
-- datos de ningún dueño).
--
-- IMPORTANTE (pedido explícito, nov/dic 2026): por ahora el gate del
-- panel es 100% MANUAL -- "habilitado" lo prende/apaga Gonzalo a mano
-- desde /admin, nunca se bloquea solo aunque Mercado Pago le avise que
-- el pago falló o la suscripción se canceló. Esta tabla igual guarda el
-- estado que informa el webhook de Mercado Pago (estado_pago) para que
-- Gonzalo lo vea como referencia en el panel de admin al decidir si
-- deshabilita a mano -- pero esa columna nunca se lee para cortar el
-- acceso de nadie. Si en el futuro se quiere automatizar el corte, el
-- lugar para hacerlo es ahí (requireActiveUser/dashboard layout), sin
-- tocar esta tabla.
create table public.app_suscripciones (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references public.profiles(id) on delete cascade,

  -- EL gate real. Lo toca únicamente Gonzalo desde /admin/usuarios.
  -- Default TRUE a propósito: un dueño que ya está usando la app hoy
  -- (ej. Víctor) nunca tiene que quedar bloqueado solo porque se creó
  -- esta tabla o porque Gonzalo le generó un link de pago -- el panel
  -- sigue andando igual que siempre hasta que Gonzalo decida apagarlo
  -- a mano con el toggle "Deshabilitar panel".
  habilitado boolean not null default true,

  -- Monto que Gonzalo le definió a este dueño. Null = todavía no le
  -- configuró ningún monto (no existe plan en Mercado Pago todavía).
  monto numeric(10, 2),

  -- id del preapproval_plan vigente en Mercado Pago para el MONTO
  -- actual -- cambia cada vez que Gonzalo edita el monto (un plan no se
  -- edita in-place, se crea uno nuevo; ver mercadopago-suscripcion.ts).
  mp_plan_id text,

  -- id de la suscripción (preapproval) concreta UNA VEZ que el dueño
  -- entra al init_point del plan y autoriza el cobro recurrente en
  -- Mercado Pago. Null hasta que eso pase -- lo completa el webhook.
  mp_preapproval_id text,

  -- Puramente informativo para el panel de admin (ver nota de arriba):
  -- nunca se usa para bloquear nada.
  estado_pago text not null default 'sin_configurar'
    check (estado_pago in (
      'sin_configurar',   -- Gonzalo todavía no le seteó ningún monto
      'pendiente',        -- hay plan y link, pero el dueño no autorizó todavía
      'autorizada',       -- el dueño autorizó el cobro recurrente en MP
      'pausada',          -- el dueño o Gonzalo la pausó en MP
      'cancelada'         -- cancelada en MP
    )),

  last_payment_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.app_suscripciones is
  'Suscripción que QRcade (Gonzalo) le cobra a cada dueño por el uso de la app -- separada por completo del Mercado Pago de cada dueño para cobrarle a SUS clientes. El gate de acceso al panel es manual (columna habilitado), no depende de estado_pago.';

alter table public.app_suscripciones enable row level security;

-- Sólo admin puede leer/escribir esta tabla directamente -- el dueño ve
-- su propio estado a través de una server action que usa el cliente
-- admin (mismo patrón que operadores, ver migración 0020), nunca lee
-- esta tabla con su propia sesión.
create policy "app_suscripciones: solo admin"
  on public.app_suscripciones
  for all
  using (public.current_role_is_admin())
  with check (public.current_role_is_admin());

create index app_suscripciones_owner_id_idx on public.app_suscripciones(owner_id);
