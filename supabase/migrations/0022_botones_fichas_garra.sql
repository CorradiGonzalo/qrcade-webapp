-- NexoQR — "Botones de fichas" para la pantalla externa de garra
-- ─────────────────────────────────────────────────────────────
-- Pedido: una garra (peluchera) con pantalla externa (ver migración
-- 0014, hasta ahora sólo usada por cafetera) va a mostrar un MENÚ de
-- hasta 3 botones fijos ("1 ficha", "5 fichas", "10 fichas" — nombres
-- y cantidades a elección del dueño), cada uno con su propio precio.
-- Tocás un botón y te muestra el QR de ESE precio puntual.
--
-- Esto NO es lo mismo que el modo "combo" (monto abierto) que ya
-- existe: ahí hay un único QR compartido y el cliente escribe el
-- monto a mano en su app de Mercado Pago. Acá cada botón es su propio
-- QR de monto fijo, ya armado de antemano — mismo mecanismo que el
-- "QR de empleado" de cafetera (migración 0015: Store → Caja → Orden
-- de monto fijo de Mercado Pago), repetido 3 veces en vez de 1.
--
-- Decisiones clave (pedido explícito del dueño):
--   - Fijo en 3 botones, no una cantidad arbitraria (a diferencia de
--     los combos de monto abierto, que sí son N).
--   - Cada botón es independiente: nombre libre, cantidad de fichas,
--     monto, y los datos de Mercado Pago una vez aprovisionado
--     (pos_id + qr_data). null en mp_monto_fijo = ese botón todavía
--     no está configurado, y el menú de la pantalla no lo muestra.
--   - Igual que el QR principal y el de empleado: SIEMPRE usa el
--     mismo local/store_id que ya tiene la máquina (nunca se crea un
--     local nuevo ni se toca local_name/store_id).
--   - No es exclusivo de garra a nivel de columnas (viven en la misma
--     tabla devices, sin chequeo de kind acá) pero en la práctica hoy
--     sólo se ofrece desde el panel para garra — cafetera sigue
--     usando el flujo de QR principal + QR de empleado de siempre.
--
-- Esto es ADITIVO: ninguna columna ni lógica de QR principal, QR de
-- empleado o combos de monto abierto se toca ni se renombra.
alter table public.devices
  add column if not exists boton1_nombre text,
  add column if not exists boton1_fichas integer,
  add column if not exists boton1_monto numeric,
  add column if not exists boton1_pos_id text,
  add column if not exists boton1_qr_data text,
  add column if not exists boton1_provisioned_at timestamptz,
  add column if not exists boton2_nombre text,
  add column if not exists boton2_fichas integer,
  add column if not exists boton2_monto numeric,
  add column if not exists boton2_pos_id text,
  add column if not exists boton2_qr_data text,
  add column if not exists boton2_provisioned_at timestamptz,
  add column if not exists boton3_nombre text,
  add column if not exists boton3_fichas integer,
  add column if not exists boton3_monto numeric,
  add column if not exists boton3_pos_id text,
  add column if not exists boton3_qr_data text,
  add column if not exists boton3_provisioned_at timestamptz;

comment on column public.devices.boton1_nombre is 'Nombre libre del botón 1 en el menú de la pantalla externa (ej. "1 ficha"). Null junto con boton1_monto = botón no configurado, no aparece en el menú.';
comment on column public.devices.boton1_fichas is 'Cuántas fichas tira un pago acreditado de este botón.';
comment on column public.devices.boton1_monto is 'Monto fijo de este botón. Null = botón no configurado.';
comment on column public.devices.boton1_pos_id is 'external_id de la caja de Mercado Pago de este botón (find-or-create, misma tienda que el QR principal). Es contra lo que matchea el webhook para saber qué botón se pagó.';
comment on column public.devices.boton1_qr_data is 'QR estático (EMV) de este botón, el que la pantalla externa dibuja cuando lo tocás.';
comment on column public.devices.boton1_provisioned_at is 'Último momento en que se aprovisionó/re-armó este botón en Mercado Pago.';

comment on column public.devices.boton2_nombre is 'Ver boton1_nombre — mismo patrón, botón 2.';
comment on column public.devices.boton2_fichas is 'Ver boton1_fichas — mismo patrón, botón 2.';
comment on column public.devices.boton2_monto is 'Ver boton1_monto — mismo patrón, botón 2.';
comment on column public.devices.boton2_pos_id is 'Ver boton1_pos_id — mismo patrón, botón 2.';
comment on column public.devices.boton2_qr_data is 'Ver boton1_qr_data — mismo patrón, botón 2.';
comment on column public.devices.boton2_provisioned_at is 'Ver boton1_provisioned_at — mismo patrón, botón 2.';

comment on column public.devices.boton3_nombre is 'Ver boton1_nombre — mismo patrón, botón 3.';
comment on column public.devices.boton3_fichas is 'Ver boton1_fichas — mismo patrón, botón 3.';
comment on column public.devices.boton3_monto is 'Ver boton1_monto — mismo patrón, botón 3.';
comment on column public.devices.boton3_pos_id is 'Ver boton1_pos_id — mismo patrón, botón 3.';
comment on column public.devices.boton3_qr_data is 'Ver boton1_qr_data — mismo patrón, botón 3.';
comment on column public.devices.boton3_provisioned_at is 'Ver boton1_provisioned_at — mismo patrón, botón 3.';
