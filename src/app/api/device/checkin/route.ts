import { NextResponse } from "next/server";
import { createHash } from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateClaimCode } from "@/lib/device-codes";
import { logDeviceEvent } from "@/lib/device-events";

// Si pasó más que esto desde el check-in anterior, lo tratamos como que la
// placa se había desconectado y volvió — el check-in normal es cada 5s
// (CHECKIN_INTERVAL_MS en el firmware), así que un hueco de 20s+ ya es un
// reinicio o corte de WiFi real, no jitter de red.
const RECONNECT_GAP_MS = 20000;

// Cuánto esperamos con una versión en "downloading" antes de volver a
// mandarle la URL del .bin a la placa. Cubre el caso de que la descarga
// haya fallado (WiFi débil, corte de luz a mitad de la descarga, etc.) sin
// mandarle la misma URL en CADA check-in mientras tanto (eso sí sería un
// martilleo inútil de la red y del backend cada 5s).
const OTA_RETRY_MS = 10 * 60 * 1000; // 10 min

// NOVEDAD — protocolo de ack para comandos de cafetera (dispense, etc.),
// ver migración 0023_device_commands_ack_protocol.sql. Antes, el backend
// daba un comando por "entregado" apenas lo mandaba, sin esperar
// confirmación de la placa — con wifi inestable (el caso de "Conci
// Recambio", dic/2026) eso podía perder un pago YA cobrado por Mercado
// Pago sin nunca habilitar la botonera, sin ningún reintento. Ahora,
// para una cafetera que reporte firmware >= 1.2.0 (que ya sabe hablar
// este protocolo), el comando se re-manda mientras no llegue su
// confirmación (acked_command_ids) en un check-in posterior.
//
// Esto se decide acá, por el firmware_version que la PROPIA placa
// reporta en este mismo request — no hace falta saber el `kind` de la
// placa todavía (recién lo sabemos después del RPC), porque sólo el
// firmware de cafetera usa el prefijo "cafe-" en FIRMWARE_VERSION. El
// RPC igual vuelve a chequear kind='cafetera' del lado del server, como
// cinturón y tiradores — así que aunque este chequeo se equivocara, la
// garra nunca podría terminar usando el protocolo nuevo.
//
// IMPORTANTE: esto es puramente ADITIVO. Una garra, o una cafetera que
// todavía no se actualizó por OTA, reporta una versión que no matchea
// este patrón -> sigue recibiendo EXACTAMENTE el comportamiento de
// siempre (ack inmediato, "commands" como array de strings), sin ningún
// cambio de comportamiento ni de riesgo.
function cafeteraSoportaAckDeComandos(firmwareVersion: unknown): boolean {
  if (typeof firmwareVersion !== "string") return false;
  const match = firmwareVersion.trim().toLowerCase().match(/^cafe-(\d+)\.(\d+)\.(\d+)$/);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  // Sólo importan major/minor acá (>= 1.2.0) — el patch no cambia si
  // soporta o no el protocolo de ack.
  return major > 1 || (major === 1 && minor >= 2);
}

/**
 * Check-in periódico de la ESP32. No requiere sesión de usuario: se
 * autentica con la "clave de fábrica" embebida en el firmware que
 * compila el admin. Body esperado:
 *
 *   { mac, factory_key, firmware_version?, wifi_rssi?, kind?, acked_command_ids? }
 *
 * `acked_command_ids` (sólo cafetera >= 1.2.0): ids de device_commands
 * que la placa ya procesó en el check-in anterior y confirma en éste —
 * ver cafeteraSoportaAckDeComandos más arriba y la migración 0023.
 *
 * `kind` ('garra' | 'cafetera') sólo se usa al dar de alta una placa
 * NUEVA — define para siempre qué tipo de firmware le corresponde (ver
 * resolverFirmwareUpdate, que nunca le ofrece a una placa un .bin de
 * otro kind). Si no viene (firmware de garra viejo, que no conoce este
 * campo), default 'garra'. Una placa ya existente nunca cambia de kind
 * por check-in — eso sería una forma fácil de romper la protección.
 *
 * - Si la MAC no existe todavía: la crea como "unclaimed" (sólo si la
 *   factory_key es válida) y le devuelve un claim_code para mostrar en
 *   pantalla.
 * - Si ya existe: actualiza last_seen_at/firmware/rssi y devuelve su
 *   estado actual (claimed/revoked/unclaimed) más si hay firmware nuevo
 *   disponible para que la ESP se lo pueda avisar al dueño... aunque en
 *   este diseño el aviso vive en la app, no en la ESP.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);

  if (!body?.mac || !body?.factory_key) {
    return NextResponse.json(
      { error: "Faltan campos: mac y factory_key son obligatorios." },
      { status: 400 }
    );
  }

  const mac = String(body.mac).toUpperCase();
  const admin = createAdminClient();

  const nowFields = {
    last_seen_at: new Date().toISOString(),
    firmware_version: body.firmware_version ?? null,
    wifi_rssi: typeof body.wifi_rssi === "number" ? body.wifi_rssi : null,
  };

  // Sólo lo manda una cafetera >= 1.2.0 (ver NOVEDAD arriba) — una placa
  // vieja o una garra nunca mandan este campo, así que esto da [] y es
  // un no-op para ellas.
  const ackedCommandIds: string[] = Array.isArray(body.acked_command_ids)
    ? body.acked_command_ids.filter((id: unknown): id is string => typeof id === "string")
    : [];
  const supportsCommandAck = cafeteraSoportaAckDeComandos(nowFields.firmware_version);

  // Camino rápido (99%+ de los check-ins: la placa ya está dada de alta).
  // Un solo viaje a Supabase que trae TODO lo que hace falta — placa
  // actualizada, comandos pendientes (ya reconocidos, o en el nuevo
  // protocolo de ack: mandados-pero-pendientes-de-confirmar), combos y
  // firmware pendiente — en vez de hasta 4 viajes separados de antes.
  // Ver migración 0010_checkin_full_rpc.sql (que a su vez terminó lo que
  // había arrancado 0007_checkin_touch_rpc.sql) y 0023 (protocolo de
  // ack). La factory_key NO se valida acá: nunca hizo falta para una
  // placa ya existente, sólo protege el alta de una nueva más abajo.
  const { data: touchResult, error: touchError } = await admin.rpc(
    "touch_device_checkin",
    {
      p_mac: mac,
      p_firmware_version: nowFields.firmware_version,
      p_wifi_rssi: nowFields.wifi_rssi,
      p_acked_command_ids: ackedCommandIds,
      p_supports_ack: supportsCommandAck,
    }
  );

  if (touchError) {
    return NextResponse.json({ error: touchError.message }, { status: 500 });
  }

  const touchRow = Array.isArray(touchResult) ? touchResult[0] : touchResult;

  let device = touchRow?.device ?? null;

  if (!device) {
    // Placa nueva: no estaba en la tabla, así que acá sí hace falta
    // validar la clave de fábrica antes de darla de alta.
    const { data: setting } = await admin
      .from("app_settings")
      .select("value")
      .eq("key", "factory_key_hash")
      .single();

    const providedHash = createHash("sha256")
      .update(String(body.factory_key))
      .digest("hex");

    const isValidKey = setting?.value && setting.value === providedHash;

    if (!isValidKey) {
      await admin.from("device_registration_attempts").insert({
        mac,
        accepted: false,
        reason: "factory_key inválida",
      });
      return NextResponse.json(
        { error: "No autorizada." },
        { status: 403 }
      );
    }

    const claimCode = generateClaimCode();
    const kind = body.kind === "cafetera" ? "cafetera" : "garra";
    const { data: created, error } = await admin
      .from("devices")
      .insert({ mac, claim_code: claimCode, status: "unclaimed", kind, ...nowFields })
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    await admin.from("device_registration_attempts").insert({
      mac,
      accepted: true,
      reason: "alta nueva",
    });

    device = created;
  } else {
    const previousLastSeenAt = touchRow.previous_last_seen_at;
    const gapMs = previousLastSeenAt
      ? Date.now() - new Date(previousLastSeenAt).getTime()
      : null;

    if (gapMs !== null && gapMs >= RECONNECT_GAP_MS && device.status === "claimed") {
      const segundos = Math.round(gapMs / 1000);
      const rssi = nowFields.wifi_rssi !== null ? ` (${nowFields.wifi_rssi} dBm)` : "";
      await logDeviceEvent(
        admin,
        device.id,
        "wifi_reconnect",
        `Reconectada al WiFi tras ${segundos}s sin check-in${rssi}.`
      );
    }
  }

  // Campos sólo-cafetera que la placa reporta SOBRE SÍ MISMA (al revés del
  // resto del check-in, que es backend -> placa): si está limpiando ahora
  // mismo (para que la pantalla externa oculte el QR, ver api/display/
  // [code]/qr) y, sólo en el primer check-in después de bootear, por qué
  // se reinició la última vez (diagnóstico remoto, ver migración 0017).
  // Ninguno de los dos existe en el firmware de garra, así que para esas
  // placas body.is_cleaning/body.restart_reason vienen undefined y no se
  // hace nada acá — cero riesgo para el camino de garra.
  if (device.kind === "cafetera") {
    if (typeof body.is_cleaning === "boolean" && body.is_cleaning !== device.is_cleaning) {
      await admin
        .from("devices")
        .update({ is_cleaning: body.is_cleaning })
        .eq("id", device.id);
      device.is_cleaning = body.is_cleaning;
    }

    if (typeof body.restart_reason === "string" && body.restart_reason.trim().length > 0) {
      await logDeviceEvent(
        admin,
        device.id,
        "restart_reason",
        `Último reinicio: ${body.restart_reason.trim()}.`
      );
    }
  }

  if (device.status === "revoked") {
    return NextResponse.json({ status: "revoked" });
  }

  if (device.status === "unclaimed") {
    return NextResponse.json({
      status: "unclaimed",
      claim_code: device.claim_code,
    });
  }

  // claimed: comandos pendientes, combos y firmware pendiente ya vinieron
  // en el mismo RPC de arriba (touch_device_checkin) — acá sólo
  // resolvemos la lógica de negocio del firmware (que sí puede implicar
  // una escritura aparte, pero sólo durante la ventana real de un OTA en
  // curso, no en cada check-in de rutina).
  const pendingCommands: { id: string; command: string }[] =
    touchRow?.pending_commands ?? [];

  const firmwareUpdate = await resolverFirmwareUpdate(
    admin,
    device,
    nowFields.firmware_version,
    touchRow?.firmware_pending ?? null
  );

  // En modo "combo" (monto abierto), la ESP necesita saber qué opciones
  // mostrar junto al QR — si no, el cliente escanea y no tiene forma de
  // saber qué monto pagar para qué cantidad de fichas.
  const combos: { monto: number; fichas: number }[] | null =
    touchRow?.combos ?? null;

  // Sólo para kind='cafetera': config operativa (pulso/delay/limpieza/
  // calentador) + Access Token y collector_id de la cuenta de MP del
  // dueño (reusados de profiles, no hace falta cargarlos de nuevo por
  // placa). La ESP lo cachea en su NVS — ver cargarConfiguracionRemota()
  // en el firmware. No se envía token "solo una vez": va en cada
  // check-in, así un cambio hecho en el panel (ej. rotar el token, bajar
  // el delay) se aplica solo en el próximo check-in sin tocar la placa.
  const cafeConfig = touchRow?.cafe_config ?? null;

  return NextResponse.json({
    status: "claimed",
    is_paused: device.is_paused,
    mode: device.mode,
    // Payload del QR dinámico de MP, cacheado la última vez que el dueño
    // guardó su configuración de cobro (ver saveDeviceBillingAction). Si
    // todavía no configuró nada, viene null y la ESP muestra "cobro sin
    // configurar".
    qr_data: device.qr_data,
    // Sólo presente en modo "combo" — lista de opciones monto->fichas
    // para que la ESP las dibuje junto al QR (ver dibujarQRConCombos).
    ...(combos ? { combos } : {}),
    // Cafetera >= 1.2.0: {id, command} para que la placa pueda confirmar
    // por id en el próximo check-in (acked_command_ids). Cualquier otra
    // placa (garra, o cafetera vieja) sigue recibiendo exactamente lo de
    // siempre: un array plano de strings, sin id.
    commands: supportsCommandAck
      ? (pendingCommands ?? []).map((c) => ({ id: c.id, command: c.command }))
      : (pendingCommands ?? []).map((c) => c.command),
    // Sólo presente cuando hay una versión aceptada por el dueño para
    // instalar (o cuyo intento anterior de descarga se dio por perdido).
    // La ESP la descarga con HTTPUpdate y se reinicia sola si sale bien —
    // ver ejecutarActualizacionFirmware() en el .ino.
    ...(firmwareUpdate ? { firmware_update: firmwareUpdate } : {}),
    ...(cafeConfig ? { cafe_config: cafeConfig } : {}),
  });
}

/**
 * Resuelve si hay una actualización de firmware para mandarle a la placa
 * en este check-in, y lleva la máquina de estados de
 * device_firmware_status ('accepted' -> 'downloading' -> 'updated').
 *
 *  - El dueño acepta una versión desde el panel -> queda en 'accepted'.
 *  - Primer check-in tras aceptar: se la mandamos y pasa a 'downloading'.
 *  - Si sigue en 'downloading' más de OTA_RETRY_MS (la descarga anterior
 *    se debe haber perdido: corte de luz, WiFi débil, etc.), se la
 *    volvemos a mandar.
 *  - Cuando la placa reporta en un check-in la MISMA versión que estaba
 *    'downloading' (o sea: ya se flasheó y reinició sola), la marcamos
 *    'updated' y lo logueamos en device_events.
 */
/** Normaliza un string de versión de firmware para comparar sin que
 * importen mayúsculas, espacios de más, o un prefijo "v" opcional
 * ("v2.0.1" vs "2.0.1" vs " V2.0.1 " son todas la misma versión). */
function normalizarVersion(v: string): string {
  return v.trim().toLowerCase().replace(/^v/, "");
}

type FirmwarePendingRow = {
  status: "accepted" | "downloading";
  updated_at: string;
  firmware_version_id: string;
  version: string;
  bin_url: string;
  changelog: string | null;
  kind: string;
};

async function resolverFirmwareUpdate(
  admin: ReturnType<typeof createAdminClient>,
  device: { id: string; kind: string },
  reportedFirmwareVersion: string | null,
  pendiente: FirmwarePendingRow | null
) {
  // `pendiente` ya viene resuelto desde touch_device_checkin (RPC) — acá
  // sólo aplicamos la lógica de negocio, que a veces implica una
  // escritura aparte (dismiss / downloading / updated), pero eso sólo
  // pasa durante una actualización real en curso, no en cada check-in.
  if (!pendiente) return null;

  const fv = pendiente;

  // Cinturón y tiradores: aunque uploadFirmwareAction ya filtra por kind
  // al notificar, nunca mandamos un .bin que no sea del mismo tipo que
  // la placa. Si por lo que sea aparece un cruce, lo descartamos del
  // todo (dismissed) en vez de arriesgarnos a instalarlo — es
  // preferible que quede sin actualizar a que se le suba el firmware
  // equivocado a una cafetera (o a una garra) en producción.
  if (fv.kind !== device.kind) {
    await admin
      .from("device_firmware_status")
      .update({ status: "dismissed", updated_at: new Date().toISOString() })
      .eq("device_id", device.id)
      .eq("firmware_version_id", pendiente.firmware_version_id);

    await logDeviceEvent(
      admin,
      device.id,
      "firmware_update",
      `Descartado ${fv.version}: es firmware de "${fv.kind}" y esta placa es "${device.kind}".`
    );

    return null;
  }

  // La placa ya reportó la versión que estábamos esperando -> ya se
  // actualizó sola y reinició. Cerramos el ciclo.
  //
  // OJO (bug real, sept. 2026): esto comparaba el string CRUDO tal cual
  // lo tipeó el admin al publicar ("v2.0.1", con "v") contra el que la
  // ESP se auto-reporta desde la constante FIRMWARE_VERSION del .ino
  // ("2.0.1", sin "v") — nunca iban a coincidir. La placa se actualizaba
  // perfecto y quedaba resinstalándose sola cada OTA_RETRY_MS para
  // siempre porque el backend nunca se enteraba de que ya había
  // terminado. Normalizamos los dos lados (sin espacios, sin "v" inicial,
  // case-insensitive) antes de comparar para que esto no dependa de que
  // el admin tipee la versión exactamente igual a como está en el .ino.
  if (
    pendiente.status === "downloading" &&
    reportedFirmwareVersion &&
    normalizarVersion(reportedFirmwareVersion) === normalizarVersion(fv.version)
  ) {
    await admin
      .from("device_firmware_status")
      .update({ status: "updated", updated_at: new Date().toISOString() })
      .eq("device_id", device.id)
      .eq("firmware_version_id", pendiente.firmware_version_id);

    await logDeviceEvent(
      admin,
      device.id,
      "firmware_update",
      `Actualizada a ${fv.version}.`
    );

    return null;
  }

  const debeMandarla =
    pendiente.status === "accepted" ||
    (pendiente.status === "downloading" &&
      Date.now() - new Date(pendiente.updated_at).getTime() > OTA_RETRY_MS);

  if (!debeMandarla) return null;

  const yaEstabaDescargando = pendiente.status === "downloading";

  await admin
    .from("device_firmware_status")
    .update({ status: "downloading", updated_at: new Date().toISOString() })
    .eq("device_id", device.id)
    .eq("firmware_version_id", pendiente.firmware_version_id);

  await logDeviceEvent(
    admin,
    device.id,
    "firmware_update",
    yaEstabaDescargando
      ? `Reintentando descarga de ${fv.version} (no se vio confirmación de la anterior).`
      : `Descargando ${fv.version}...`
  );

  return { version: fv.version, bin_url: fv.bin_url };
}
