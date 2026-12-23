-- QRcade — Protocolo de ack para comandos de cafetera (dispense, etc.)
-- ─────────────────────────────────────────────────────────────
-- Bug real diagnosticado en "Conci Recambio" (dic/2026): el check-in
-- marcaba un comando como `acknowledged_at` apenas lo seleccionaba para
-- la respuesta — ANTES de saber si esa respuesta siquiera llegaba
-- entera a la placa. Con wifi inestable (el caso puntual de esta placa:
-- varios `wifi_reconnect` de 20-48s por día, a veces en ráfaga), la
-- placa podía perder la respuesta del check-in (timeout leyendo el
-- socket TLS, corte a mitad de lectura — ver RESPUESTA_DEADLINE_MS en
-- el .ino) justo después de que el backend ya había dado el comando por
-- entregado. Resultado: un pago quedaba cobrado por Mercado Pago (eso
-- no depende en nada de la wifi de la placa — lo cobra el celular del
-- cliente contra MP) pero la botonera nunca se habilitaba, sin ningún
-- reintento automático — a diferencia del OTA de firmware, que sí
-- reintenta solo si no ve confirmación (ver resolverFirmwareUpdate en
-- api/device/checkin/route.ts).
--
-- Mismo patrón que ya usa el OTA: en vez de dar un comando por hecho al
-- mandarlo, se manda (`sent_at`) y recién se confirma
-- (`acknowledged_at`) cuando la PLACA avisa en un check-in posterior que
-- ya lo proceso (`p_acked_command_ids`). Si no llega esa confirmación en
-- 30s, el mismo comando se vuelve a mandar en el próximo check-in. El
-- firmware nuevo (qrcade_cafetera_v1.2.0) se protege de duplicar la
-- acción (no tira dos fichas) si le llega el mismo id dos veces — ver
-- NOVEDAD v1.2.0 en el .ino.
--
-- IMPORTANTE — esto NO cambia nada para:
--   a) la garra: sigue con el ack inmediato de siempre, intacto. El
--      protocolo nuevo está gateado por v_device.kind = 'cafetera', pase
--      lo que pase con p_supports_ack.
--   b) una cafetera que todavía no se actualizó por OTA a >=1.2.0: el
--      backend decide esto por el firmware_version que la PROPIA placa
--      reporta en este mismo check-in (ver cafeteraSoportaAckDeComandos
--      en route.ts, calculado ANTES de llamar a este RPC) — mientras no
--      reporte >=1.2.0, sigue recibiendo exactamente el comportamiento
--      viejo (ack inmediato), así que no hace falta coordinar nada: cada
--      placa pasa a usar el protocolo nuevo sola, apenas el OTA termina
--      y reporta su versión nueva en el check-in siguiente.

-- device_commands.sent_at: cuándo se lo mandamos por última vez a la
-- placa en un check-in (NULL = nunca se mandó todavía). Sólo lo usa el
-- protocolo nuevo de abajo — para garra y cafetera vieja queda siempre
-- NULL, sin ningún efecto (nunca se lee en esos casos).
alter table public.device_commands
  add column if not exists sent_at timestamptz;

drop function if exists public.touch_device_checkin(text, text, integer);

create function public.touch_device_checkin(
  p_mac text,
  p_firmware_version text,
  p_wifi_rssi integer,
  -- Ids (device_commands.id, como texto) que la placa ya procesó y
  -- confirma en ESTE check-in — son los que le devolvimos en el
  -- check-in anterior. Una placa vieja (sin este protocolo) nunca manda
  -- nada acá, así que default '{}' es 100% seguro / no-op para ella.
  p_acked_command_ids text[] default '{}'::text[],
  -- true sólo si la PROPIA placa reportó una versión de firmware que ya
  -- sabe hablar este protocolo (ver cafeteraSoportaAckDeComandos en
  -- route.ts). false para garra siempre, y para cafetera vieja también
  -- — en ambos casos el comportamiento es IDÉNTICO al de antes de esta
  -- migración.
  p_supports_ack boolean default false
)
returns table (
  device public.devices,
  previous_last_seen_at timestamptz,
  pending_commands jsonb,
  combos jsonb,
  firmware_pending jsonb,
  cafe_config jsonb
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_previous timestamptz;
  v_device public.devices;
  v_commands jsonb;
  v_combos jsonb;
  v_firmware jsonb;
  v_cafe jsonb;
  -- Ventana antes de volver a mandar el MISMO comando no confirmado —
  -- mismo espíritu que OTA_RETRY_MS del firmware, pero bastante más
  -- corta porque acá el check-in es cada 10s (no tiene sentido esperar
  -- minutos para reintentar un dispense real).
  v_resend_after constant interval := interval '30 seconds';
  v_usar_protocolo_ack boolean;
begin
  select d.last_seen_at into v_previous
  from public.devices d
  where d.mac = p_mac;

  if not found then
    -- Placa que todavía no existe: no devolvemos filas, el backend sigue
    -- con el camino de alta nueva (sí valida factory_key, eso es aparte).
    return;
  end if;

  update public.devices
  set last_seen_at = now(),
      firmware_version = p_firmware_version,
      wifi_rssi = p_wifi_rssi
  where mac = p_mac
  returning public.devices.* into v_device;

  -- Todo lo de abajo sólo importa para una placa 'claimed' — para
  -- revoked/unclaimed el backend corta antes de usarlo (igual que antes).
  if v_device.status = 'claimed' then
    -- El protocolo nuevo sólo aplica a cafetera Y sólo si la placa ya lo
    -- sabe hablar (p_supports_ack) — la garra jamás lo usa, pase lo que
    -- pase con este parámetro.
    v_usar_protocolo_ack := (v_device.kind = 'cafetera') and p_supports_ack;

    if v_usar_protocolo_ack then
      -- 1) Confirmar los ids que la placa avisa que YA procesó (vienen
      --    del check-in anterior) — recién acá se dan por entregados de
      --    verdad.
      if p_acked_command_ids is not null and array_length(p_acked_command_ids, 1) > 0 then
        update public.device_commands
        set acknowledged_at = now()
        where device_id = v_device.id
          and acknowledged_at is null
          and id::text = any(p_acked_command_ids);
      end if;

      -- 2) Mandar (o re-mandar) todo lo que siga sin confirmar: nunca se
      --    mandó (sent_at is null) o se mandó hace rato y no hubo ack
      --    (sent_at viejo) — probablemente se perdió la respuesta del
      --    check-in anterior por el mismo motivo que este bug.
      with pendientes as (
        update public.device_commands
        set sent_at = now()
        where device_id = v_device.id
          and acknowledged_at is null
          and (sent_at is null or sent_at < now() - v_resend_after)
        returning id, command, created_at
      )
      select coalesce(
        jsonb_agg(jsonb_build_object('id', id, 'command', command) order by created_at),
        '[]'::jsonb
      )
      into v_commands
      from pendientes;
    else
      -- Comportamiento de SIEMPRE (garra, o cafetera todavía sin
      -- actualizar): ack inmediato al leer el comando, sin sent_at ni
      -- reintento — exactamente igual que antes de esta migración.
      with acked as (
        update public.device_commands
        set acknowledged_at = now()
        where device_id = v_device.id
          and acknowledged_at is null
        returning id, command, created_at
      )
      select coalesce(
        jsonb_agg(jsonb_build_object('id', id, 'command', command) order by created_at),
        '[]'::jsonb
      )
      into v_commands
      from acked;
    end if;

    if v_device.mode = 'combo' then
      select coalesce(
        jsonb_agg(jsonb_build_object('monto', monto, 'fichas', fichas) order by monto),
        '[]'::jsonb
      )
      into v_combos
      from public.device_ficha_combos
      where device_id = v_device.id;
    else
      v_combos := null;
    end if;

    select jsonb_build_object(
      'status', dfs.status,
      'updated_at', dfs.updated_at,
      'firmware_version_id', dfs.firmware_version_id,
      'version', fv.version,
      'bin_url', fv.bin_url,
      'changelog', fv.changelog,
      'kind', fv.kind
    )
    into v_firmware
    from public.device_firmware_status dfs
    join public.firmware_versions fv on fv.id = dfs.firmware_version_id
    where dfs.device_id = v_device.id
      and dfs.status in ('accepted', 'downloading')
    order by dfs.updated_at desc
    limit 1;

    if v_device.kind = 'cafetera' then
      select jsonb_build_object(
        'mp_access_token', p.mp_access_token,
        'mp_collector_id', p.mp_user_id,
        'mp_external_reference', v_device.cafe_mp_external_reference,
        'pulso_min_us', v_device.cafe_pulso_min_us,
        'off_delay_ms', v_device.cafe_off_delay_ms,
        'clean_pulse_ms', v_device.cafe_clean_pulse_ms,
        'heat_on_min', v_device.cafe_heat_on_min,
        'heat_off_min', v_device.cafe_heat_off_min,
        'clean_every_n_cycles', v_device.cafe_clean_every_n_cycles,
        'bt_reset_cmd', v_device.cafe_bt_reset_cmd,
        'pulso_nivel_high', v_device.cafe_pulso_nivel_high,
        'mp_check_interval_ms', v_device.cafe_mp_check_interval_ms,
        'clean_gap_ms', v_device.cafe_clean_gap_ms
      )
      into v_cafe
      from public.profiles p
      where p.id = v_device.owner_id;
    else
      v_cafe := null;
    end if;
  else
    v_commands := '[]'::jsonb;
    v_combos := null;
    v_firmware := null;
    v_cafe := null;
  end if;

  device := v_device;
  previous_last_seen_at := v_previous;
  pending_commands := v_commands;
  combos := v_combos;
  firmware_pending := v_firmware;
  cafe_config := v_cafe;
  return next;
end;
$$;

comment on function public.touch_device_checkin(text, text, integer, text[], boolean) is
  'Check-in completo de una placa EXISTENTE en un solo viaje: actualiza last_seen_at/firmware_version/wifi_rssi, reconoce comandos pendientes, y trae combos + firmware pendiente + (si es cafetera) su config operativa y credenciales de MP de su dueño. Para cafetera con firmware >= 1.2.0 (p_supports_ack=true) los comandos pendientes usan un protocolo de ack con reintento (sent_at/acknowledged_at, ver migración 0023) en vez de darse por entregados al leerlos; para garra, o cafetera con firmware viejo, el comportamiento es idéntico al de antes de esta migración. No hace nada si la MAC no existe (la placa es nueva).';

revoke all on function public.touch_device_checkin(text, text, integer, text[], boolean) from public, anon, authenticated;
grant execute on function public.touch_device_checkin(text, text, integer, text[], boolean) to service_role;
