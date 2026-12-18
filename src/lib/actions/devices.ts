"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logDeviceEvent } from "@/lib/device-events";
import { generateDisplayPairingCode } from "@/lib/device-codes";
import type { Device, Profile } from "@/lib/supabase/types";
import {
  MercadoPagoError,
  abrirMontoQR,
  crearOrdenMontoFijo,
  buscarOCrearCaja,
  buscarOCrearTienda,
  externalIdBase,
  obtenerUserId,
  sanitizar,
  soloAlfanumerico,
} from "@/lib/mercadopago";

async function ownedSupabase() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("No autenticado.");
  return { supabase, userId: user.id };
}

// =====================================================================
//                    TOKEN DE CUENTA (a nivel de dueño)
// =====================================================================
export type SaveAccountTokenState = { error?: string; ok?: boolean } | undefined;

export async function saveAccountTokenAction(
  _prevState: SaveAccountTokenState,
  formData: FormData
): Promise<SaveAccountTokenState> {
  const { supabase, userId } = await ownedSupabase();

  const token = String(formData.get("mp_access_token") || "").trim();

  if (!token) {
    const { error } = await supabase
      .from("profiles")
      .update({ mp_access_token: null, mp_user_id: null })
      .eq("id", userId);
    if (error) return { error: "No se pudo guardar." };
    revalidatePath("/dashboard/cuenta");
    return { ok: true };
  }

  let mpUserId: string;
  try {
    mpUserId = await obtenerUserId(token);
  } catch (err) {
    const msg =
      err instanceof MercadoPagoError
        ? err.message
        : "No se pudo validar el token.";
    return { error: `Token inválido: ${msg}` };
  }

  const { error } = await supabase
    .from("profiles")
    .update({ mp_access_token: token, mp_user_id: mpUserId })
    .eq("id", userId);

  if (error) return { error: "No se pudo guardar. Probá de nuevo." };

  revalidatePath("/dashboard/cuenta");
  return { ok: true };
}

// =====================================================================
//              CONFIGURACIÓN DE COBRO POR PLACA (local/caja/modo)
// =====================================================================
export type SaveDeviceBillingState = { error?: string; ok?: boolean } | undefined;

export async function saveDeviceBillingAction(
  _prevState: SaveDeviceBillingState,
  formData: FormData
): Promise<SaveDeviceBillingState> {
  const { supabase, userId } = await ownedSupabase();

  const deviceId = String(formData.get("device_id") || "");
  const mode = String(formData.get("mode") || "fijo") as "fijo" | "combo";
  const localName = String(formData.get("local_name") || "").trim();
  const cajaName = String(formData.get("caja_name") || "").trim();
  const montoRaw = String(formData.get("mp_monto_fijo") || "").trim();
  const monto = montoRaw ? Number(montoRaw) : null;

  if (!deviceId) return { error: "Falta la máquina." };
  if (!localName || !cajaName) {
    return { error: "Completá el nombre del local y de la caja." };
  }
  if (mode === "fijo" && (monto === null || Number.isNaN(monto) || monto <= 0)) {
    return { error: "En modo monto fijo, el monto tiene que ser mayor a 0." };
  }
  if (!["fijo", "combo"].includes(mode)) {
    return { error: "Modo inválido." };
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("mp_access_token, mp_user_id")
    .eq("id", userId)
    .single<Pick<Profile, "mp_access_token" | "mp_user_id">>();

  if (!profile?.mp_access_token || !profile.mp_user_id) {
    return {
      error:
        "Primero cargá el Access Token de tu cuenta de Mercado Pago (Mi cuenta).",
    };
  }

  const { data: device } = await supabase
    .from("devices")
    .select("*")
    .eq("id", deviceId)
    .eq("owner_id", userId)
    .single<Device>();

  if (!device) return { error: "No se encontró la máquina." };

  const token = profile.mp_access_token;
  const mpUserId = profile.mp_user_id;
  const base = externalIdBase(device.id);
  const externalIdTienda = "TIENDA-" + sanitizar(localName) + "-" + base;
  // Para cafetera, el external_id de la caja/orden tiene que ser EXACTO el
  // mismo valor que ya usa el firmware para buscar sus propios pagos por
  // external_reference (devices.cafe_mp_external_reference, migración
  // 0011) — así el pago le sirve tanto al polling de la placa (que
  // dispara el relé) como a este flujo (que lleva la cuenta de ventas y
  // re-arma el QR de monto fijo para la próxima venta, vía el webhook).
  // Para garra, sin cambios: sigue siendo el id derivado del nombre de
  // la caja.
  const externalIdCaja =
    device.kind === "cafetera" && device.cafe_mp_external_reference
      ? device.cafe_mp_external_reference
      : soloAlfanumerico("CAJA" + sanitizar(cajaName) + base);

  let qrData: string;
  try {
    const storeId = await buscarOCrearTienda(token, mpUserId, externalIdTienda, localName);
    qrData = await buscarOCrearCaja(token, storeId, externalIdCaja, cajaName);

    if (mode === "fijo" && monto !== null) {
      await crearOrdenMontoFijo(token, externalIdCaja, cajaName, monto);
    } else {
      await abrirMontoQR(token, mpUserId, externalIdCaja);
    }

    const { error } = await supabase
      .from("devices")
      .update({
        mode,
        local_name: localName,
        caja_name: cajaName,
        mp_monto_fijo: mode === "fijo" ? monto : null,
        store_id: storeId,
        pos_id: externalIdCaja,
        qr_data: qrData,
        provisioned_at: new Date().toISOString(),
      })
      .eq("id", deviceId);

    if (error) return { error: "Se aprovisionó en Mercado Pago pero no se pudo guardar. Probá de nuevo." };
  } catch (err) {
    const msg =
      err instanceof MercadoPagoError
        ? err.message
        : "Error inesperado hablando con Mercado Pago.";
    return { error: msg };
  }

  revalidatePath(`/dashboard/maquinas/${deviceId}`);
  revalidatePath(`/dashboard/maquinas/${deviceId}/cobro`);
  return { ok: true };
}

// =====================================================================
//        "QR DE EMPLEADO" — segundo QR, mismo local, precio propio
// =====================================================================
// Reusa EXACTAMENTE la misma lógica de Mercado Pago que
// saveDeviceBillingAction (Store → Caja → Orden de monto fijo), pero:
//   - Nunca pide (ni acepta) un local nuevo: siempre usa el
//     local_name/store_id que ya tiene guardado el QR PRINCIPAL de la
//     placa. Si el principal todavía no está aprovisionado, no hay
//     local del que partir, así que esto no se puede guardar todavía.
//   - Siempre es monto fijo (no existe modo "combo" para el QR de
//     empleado — el pedido fue sólo "nombre de la caja y el monto").
//   - Escribe únicamente en las columnas empleado_* (migración 0015).
//     Las columnas del QR principal (local_name, caja_name,
//     mp_monto_fijo, store_id, pos_id, qr_data, provisioned_at) jamás
//     se leen para escribir ni se modifican acá.
export type SaveDeviceEmployeeBillingState =
  | { error?: string; ok?: boolean }
  | undefined;

export async function saveDeviceEmployeeBillingAction(
  _prevState: SaveDeviceEmployeeBillingState,
  formData: FormData
): Promise<SaveDeviceEmployeeBillingState> {
  const { supabase, userId } = await ownedSupabase();

  const deviceId = String(formData.get("device_id") || "");
  const cajaName = String(formData.get("empleado_caja_name") || "").trim();
  const pin = String(formData.get("empleado_pin") || "").trim();
  const montoRaw = String(formData.get("empleado_mp_monto_fijo") || "").trim();
  const monto = montoRaw ? Number(montoRaw) : null;

  if (!deviceId) return { error: "Falta la máquina." };
  if (!cajaName) return { error: "Completá el nombre de la caja de empleado." };
  if (monto === null || Number.isNaN(monto) || monto <= 0) {
    return { error: "El monto del QR de empleado tiene que ser mayor a 0." };
  }
  if (!/^\d{4,6}$/.test(pin)) {
    return { error: "El PIN tiene que ser numérico, de 4 a 6 dígitos." };
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("mp_access_token, mp_user_id")
    .eq("id", userId)
    .single<Pick<Profile, "mp_access_token" | "mp_user_id">>();

  if (!profile?.mp_access_token || !profile.mp_user_id) {
    return {
      error:
        "Primero cargá el Access Token de tu cuenta de Mercado Pago (Mi cuenta).",
    };
  }

  const { data: device } = await supabase
    .from("devices")
    .select("*")
    .eq("id", deviceId)
    .eq("owner_id", userId)
    .single<Device>();

  if (!device) return { error: "No se encontró la máquina." };

  // El QR de empleado SIEMPRE cuelga del mismo local que el principal —
  // si éste todavía no tiene store_id/local_name, no hay de dónde partir.
  if (!device.store_id || !device.local_name) {
    return {
      error:
        "Primero configurá y guardá el QR principal de esta máquina (local y caja) — el QR de empleado reusa ese mismo local.",
    };
  }
  if (device.kind !== "cafetera") {
    return { error: "El QR de empleado sólo existe para cafeteras." };
  }
  if (!device.cafe_mp_external_reference_empleado) {
    return { error: "No se pudo calcular el identificador de la caja de empleado." };
  }

  const token = profile.mp_access_token;
  const externalIdCajaEmpleado = device.cafe_mp_external_reference_empleado;

  let qrData: string;
  try {
    // Nunca se vuelve a crear/buscar la tienda: se reusa el storeId que
    // ya quedó guardado al configurar el QR principal.
    qrData = await buscarOCrearCaja(token, device.store_id, externalIdCajaEmpleado, cajaName);
    await crearOrdenMontoFijo(token, externalIdCajaEmpleado, cajaName, monto);

    const { error } = await supabase
      .from("devices")
      .update({
        empleado_caja_name: cajaName,
        empleado_mp_monto_fijo: monto,
        empleado_pin: pin,
        empleado_store_id: device.store_id,
        empleado_pos_id: externalIdCajaEmpleado,
        empleado_qr_data: qrData,
        empleado_provisioned_at: new Date().toISOString(),
      })
      .eq("id", deviceId);

    if (error) {
      return {
        error:
          "Se aprovisionó en Mercado Pago pero no se pudo guardar. Probá de nuevo.",
      };
    }
  } catch (err) {
    const msg =
      err instanceof MercadoPagoError
        ? err.message
        : "Error inesperado hablando con Mercado Pago.";
    return { error: msg };
  }

  revalidatePath(`/dashboard/maquinas/${deviceId}`);
  revalidatePath(`/dashboard/maquinas/${deviceId}/cobro`);
  return { ok: true };
}

// Borra el QR de empleado/oferta de una máquina (no borra la caja del
// lado de Mercado Pago, que no tiene baja limpia por API — si se vuelve
// a guardar más adelante, se reusa la misma vía cafe_mp_external_
// reference_empleado, find-or-create). El QR principal y los botones de
// fichas no se tocan.
export async function quitarDeviceEmployeeBillingAction(deviceId: string) {
  const { supabase, userId } = await ownedSupabase();

  const { data: device } = await supabase
    .from("devices")
    .select("id")
    .eq("id", deviceId)
    .eq("owner_id", userId)
    .single<Pick<Device, "id">>();
  if (!device) throw new Error("No se encontró la máquina.");

  const { error } = await supabase
    .from("devices")
    .update({
      empleado_caja_name: null,
      empleado_mp_monto_fijo: null,
      empleado_pin: null,
      empleado_store_id: null,
      empleado_pos_id: null,
      empleado_qr_data: null,
      empleado_provisioned_at: null,
    })
    .eq("id", deviceId);
  if (error) throw new Error(error.message);

  revalidatePath(`/dashboard/maquinas/${deviceId}`);
  revalidatePath(`/dashboard/maquinas/${deviceId}/cobro`);
}

// =====================================================================
//    "BOTONES DE FICHAS" — hasta 3 QR de precio fijo, uno por botón,
//          para el menú de la pantalla externa (ver migración 0022)
// =====================================================================
// Mismo mecanismo que el "QR de empleado" (Store → Caja → Orden de
// monto fijo de Mercado Pago), repetido en 3 "slots" fijos en vez de
// 1 — NUNCA se crea un local nuevo, siempre se reusa el store_id que
// ya tiene el QR principal de la placa. A diferencia del QR de
// empleado, esto no está limitado a kind='cafetera': hoy sólo se
// ofrece desde el panel para garra, pero la acción en sí no lo exige.
export type SaveBotonFichaState = { error?: string; ok?: boolean } | undefined;

type BotonSlot = 1 | 2 | 3;

function columnasDelSlot(slot: BotonSlot) {
  const p = `boton${slot}` as const;
  return {
    nombre: `${p}_nombre` as const,
    fichas: `${p}_fichas` as const,
    monto: `${p}_monto` as const,
    posId: `${p}_pos_id` as const,
    qrData: `${p}_qr_data` as const,
    provisionedAt: `${p}_provisioned_at` as const,
  };
}

export async function saveBotonFichaAction(
  _prevState: SaveBotonFichaState,
  formData: FormData
): Promise<SaveBotonFichaState> {
  const { supabase, userId } = await ownedSupabase();

  const deviceId = String(formData.get("device_id") || "");
  const slotRaw = Number(formData.get("slot") || 0);
  const nombre = String(formData.get("nombre") || "").trim();
  const fichasRaw = String(formData.get("fichas") || "").trim();
  const montoRaw = String(formData.get("monto") || "").trim();
  const fichas = fichasRaw ? Number(fichasRaw) : null;
  const monto = montoRaw ? Number(montoRaw) : null;

  if (!deviceId) return { error: "Falta la máquina." };
  if (![1, 2, 3].includes(slotRaw)) return { error: "Botón inválido." };
  const slot = slotRaw as BotonSlot;

  if (!nombre) return { error: "Ponele un nombre a este botón (ej. \"1 ficha\")." };
  if (fichas === null || !Number.isInteger(fichas) || fichas <= 0) {
    return { error: "Las fichas tienen que ser un entero mayor a 0." };
  }
  if (monto === null || Number.isNaN(monto) || monto <= 0) {
    return { error: "El monto tiene que ser mayor a 0." };
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("mp_access_token, mp_user_id")
    .eq("id", userId)
    .single<Pick<Profile, "mp_access_token" | "mp_user_id">>();

  if (!profile?.mp_access_token || !profile.mp_user_id) {
    return {
      error:
        "Primero cargá el Access Token de tu cuenta de Mercado Pago (Mi cuenta).",
    };
  }

  const { data: device } = await supabase
    .from("devices")
    .select("*")
    .eq("id", deviceId)
    .eq("owner_id", userId)
    .single<Device>();

  if (!device) return { error: "No se encontró la máquina." };

  // Igual que el QR de empleado: siempre cuelga del mismo local que el
  // QR principal — si éste todavía no tiene store_id, no hay de dónde
  // partir.
  if (!device.store_id) {
    return {
      error:
        "Primero configurá y guardá el QR principal de esta máquina (local y caja) — los botones reusan ese mismo local.",
    };
  }

  const token = profile.mp_access_token;
  // Estable a partir del id de la placa + el slot, NUNCA del nombre —
  // así renombrar un botón no crea una caja nueva en Mercado Pago (se
  // sigue reusando/actualizando la misma vía find-or-create).
  const externalIdBoton = externalIdBase(device.id) + "B" + slot;
  const cols = columnasDelSlot(slot);

  let qrData: string;
  try {
    qrData = await buscarOCrearCaja(token, device.store_id, externalIdBoton, nombre);
    await crearOrdenMontoFijo(token, externalIdBoton, nombre, monto);

    const { error } = await supabase
      .from("devices")
      .update({
        [cols.nombre]: nombre,
        [cols.fichas]: fichas,
        [cols.monto]: monto,
        [cols.posId]: externalIdBoton,
        [cols.qrData]: qrData,
        [cols.provisionedAt]: new Date().toISOString(),
      })
      .eq("id", deviceId);

    if (error) {
      return {
        error:
          "Se aprovisionó en Mercado Pago pero no se pudo guardar. Probá de nuevo.",
      };
    }
  } catch (err) {
    const msg =
      err instanceof MercadoPagoError
        ? err.message
        : "Error inesperado hablando con Mercado Pago.";
    return { error: msg };
  }

  revalidatePath(`/dashboard/maquinas/${deviceId}`);
  revalidatePath(`/dashboard/maquinas/${deviceId}/cobro`);
  return { ok: true };
}

/**
 * Deja de usar un botón (el menú de la pantalla externa deja de
 * mostrarlo). A propósito NO borra la caja del lado de Mercado Pago
 * (la API no ofrece un delete prolijo para esto) — sólo limpia las
 * columnas de este slot. Si más adelante se reconfigura el mismo
 * slot, `saveBotonFichaAction` reusa la MISMA caja (mismo
 * externalIdBoton, determinístico por id+slot).
 */
export async function quitarBotonFichaAction(deviceId: string, slot: BotonSlot) {
  const { supabase, userId } = await ownedSupabase();

  const { data: device } = await supabase
    .from("devices")
    .select("id")
    .eq("id", deviceId)
    .eq("owner_id", userId)
    .single<Pick<Device, "id">>();
  if (!device) throw new Error("No se encontró la máquina.");

  const cols = columnasDelSlot(slot);
  const { error } = await supabase
    .from("devices")
    .update({
      [cols.nombre]: null,
      [cols.fichas]: null,
      [cols.monto]: null,
      [cols.posId]: null,
      [cols.qrData]: null,
      [cols.provisionedAt]: null,
    })
    .eq("id", deviceId);
  if (error) throw new Error(error.message);

  revalidatePath(`/dashboard/maquinas/${deviceId}`);
  revalidatePath(`/dashboard/maquinas/${deviceId}/cobro`);
}

// =====================================================================
//           CONFIG OPERATIVA DE CAFETERA (kind='cafetera')
// =====================================================================
export type SaveCafeteraConfigState = { error?: string; ok?: boolean } | undefined;

/**
 * Guarda la config operativa de una cafetera (pulso/delay/limpieza/
 * calentador/comando de reset BT — ver migración 0011). El Access Token
 * y collector_id de MP NO se tocan acá: se leen de profiles al momento
 * del check-in (ver touch_device_checkin), se cargan una sola vez en
 * "Mi cuenta" y valen para todas las máquinas del dueño.
 */
export async function saveCafeteraConfigAction(
  _prevState: SaveCafeteraConfigState,
  formData: FormData
): Promise<SaveCafeteraConfigState> {
  const { supabase, userId } = await ownedSupabase();

  const deviceId = String(formData.get("device_id") || "");
  if (!deviceId) return { error: "Falta la máquina." };

  const num = (campo: string, min: number, max: number, etiqueta: string) => {
    const raw = String(formData.get(campo) || "").trim();
    const val = Number(raw);
    if (!raw || Number.isNaN(val) || val < min || val > max) {
      throw new Error(`${etiqueta} tiene que ser un número entre ${min} y ${max}.`);
    }
    return Math.round(val);
  };

  let pulsoMinUs: number,
    offDelayMs: number,
    cleanPulseMs: number,
    heatOnMin: number,
    heatOffMin: number,
    cleanEveryNCycles: number;

  try {
    pulsoMinUs = num("cafe_pulso_min_us", 1000, 2_000_000, "El pulso mínimo");
    offDelayMs = num("cafe_off_delay_ms", 0, 60_000, "El retardo de apagado");
    cleanPulseMs = num("cafe_clean_pulse_ms", 100, 60_000, "El pulso de limpieza");
    heatOnMin = num("cafe_heat_on_min", 1, 240, "El tiempo de calentador activo");
    heatOffMin = num("cafe_heat_off_min", 1, 240, "El tiempo de calentador apagado");
    cleanEveryNCycles = num("cafe_clean_every_n_cycles", 1, 10_000, "La cantidad de ciclos entre limpiezas");
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Datos inválidos." };
  }

  const pulsoNivelHigh = formData.get("cafe_pulso_nivel_high") === "on";

  const { data: device } = await supabase
    .from("devices")
    .select("id, kind")
    .eq("id", deviceId)
    .eq("owner_id", userId)
    .single<Pick<Device, "id" | "kind">>();

  if (!device) return { error: "No se encontró la máquina." };
  if (device.kind !== "cafetera") {
    return { error: "Esta máquina no es una cafetera." };
  }

  const { error } = await supabase
    .from("devices")
    .update({
      cafe_pulso_min_us: pulsoMinUs,
      cafe_off_delay_ms: offDelayMs,
      cafe_clean_pulse_ms: cleanPulseMs,
      cafe_heat_on_min: heatOnMin,
      cafe_heat_off_min: heatOffMin,
      cafe_clean_every_n_cycles: cleanEveryNCycles,
      cafe_pulso_nivel_high: pulsoNivelHigh,
    })
    .eq("id", deviceId);

  if (error) return { error: "No se pudo guardar. Probá de nuevo." };

  revalidatePath(`/dashboard/maquinas/${deviceId}`);
  return { ok: true };
}

// =====================================================================
//                    COMBOS DE FICHAS (modo "combo")
// =====================================================================
export async function addComboAction(deviceId: string, fichas: number, monto: number) {
  const { supabase } = await ownedSupabase();

  if (!Number.isInteger(fichas) || fichas <= 0) {
    throw new Error("La cantidad de fichas tiene que ser un entero mayor a 0.");
  }
  if (!(monto > 0)) {
    throw new Error("El monto tiene que ser mayor a 0.");
  }

  const { error } = await supabase
    .from("device_ficha_combos")
    .insert({ device_id: deviceId, fichas, monto });

  if (error) {
    throw new Error(
      error.code === "23505"
        ? "Ya hay un combo con ese monto exacto."
        : "No se pudo guardar el combo."
    );
  }

  revalidatePath(`/dashboard/maquinas/${deviceId}/cobro`);
}

export async function removeComboAction(comboId: string, deviceId: string) {
  const { supabase } = await ownedSupabase();
  const { error } = await supabase
    .from("device_ficha_combos")
    .delete()
    .eq("id", comboId);
  if (error) throw new Error(error.message);
  revalidatePath(`/dashboard/maquinas/${deviceId}/cobro`);
}

/**
 * Renombra el alias de una placa ya vinculada. Antes esto sólo se podía
 * cargar una vez, en el momento de vincular con el código de 6 dígitos
 * (ver claimDeviceAction) — a pedido del dueño, ahora se puede editar
 * en cualquier momento desde el panel de la máquina.
 */
export async function renameDeviceAction(deviceId: string, alias: string) {
  const { supabase, userId } = await ownedSupabase();

  const clean = alias.trim();
  if (!clean) throw new Error("El nombre no puede quedar vacío.");
  if (clean.length > 60) throw new Error("El nombre es demasiado largo.");

  const { error } = await supabase
    .from("devices")
    .update({ alias: clean })
    .eq("id", deviceId)
    .eq("owner_id", userId);

  if (error) throw new Error("No se pudo guardar el nombre.");

  revalidatePath(`/dashboard/maquinas/${deviceId}`);
  revalidatePath("/dashboard");
}

export async function togglePauseAction(deviceId: string, pause: boolean) {
  const { supabase } = await ownedSupabase();
  const { error } = await supabase
    .from("devices")
    .update({ is_paused: pause })
    .eq("id", deviceId);
  if (error) throw new Error(error.message);
  revalidatePath(`/dashboard/maquinas/${deviceId}`);
  revalidatePath("/dashboard");
}

export async function requestRestartAction(deviceId: string) {
  const { supabase, userId } = await ownedSupabase();
  const { error } = await supabase.from("device_commands").insert({
    device_id: deviceId,
    command: "restart",
    created_by: userId,
  });
  if (error) throw new Error(error.message);

  await logDeviceEvent(
    createAdminClient(),
    deviceId,
    "restart_requested",
    "Reinicio solicitado desde el panel."
  );

  revalidatePath(`/dashboard/maquinas/${deviceId}`);
}

/**
 * Dispara el relé una vez, a modo de prueba — reemplaza al viejo comando
 * 'c' que se mandaba por serial desde el Arduino IDE. No suma ninguna
 * venta ni descuenta fichas, sólo confirma que el mecanismo anda.
 */
export async function requestTestDispenseAction(deviceId: string) {
  const { supabase, userId } = await ownedSupabase();
  const { error } = await supabase.from("device_commands").insert({
    device_id: deviceId,
    command: "test_dispense",
    created_by: userId,
  });
  if (error) throw new Error(error.message);

  // device_events sólo lo inserta el backend con el cliente admin (no hay
  // policy de insert para el usuario logueado).
  await logDeviceEvent(
    createAdminClient(),
    deviceId,
    "dispense_test",
    "Tirando ficha (prueba manual desde el panel)."
  );

  revalidatePath(`/dashboard/maquinas/${deviceId}`);
}

/**
 * Sólo para cafeteras: dispara el ciclo de limpieza (2 pulsos de GPIO25
 * separados por 20s, exactamente la misma función que ya usa el
 * firmware cuando se alcanza cafe_clean_every_n_cycles solo) a demanda,
 * sin esperar a que se cumplan los ciclos. Reusa device_commands, igual
 * que test/restart.
 */
export async function requestCleanCycleAction(deviceId: string) {
  const { supabase, userId } = await ownedSupabase();

  const { data: device } = await supabase
    .from("devices")
    .select("id, kind")
    .eq("id", deviceId)
    .eq("owner_id", userId)
    .single<Pick<Device, "id" | "kind">>();

  if (!device) throw new Error("No se encontró la máquina.");
  if (device.kind !== "cafetera") {
    throw new Error("La limpieza manual sólo existe para cafeteras.");
  }

  const { error } = await supabase.from("device_commands").insert({
    device_id: deviceId,
    command: "clean_cycle",
    created_by: userId,
  });
  if (error) throw new Error(error.message);

  await logDeviceEvent(
    createAdminClient(),
    deviceId,
    "clean_cycle",
    "Limpieza disparada a mano desde el panel."
  );

  revalidatePath(`/dashboard/maquinas/${deviceId}`);
}

/**
 * Sólo para cafeteras: genera (o regenera) el código de emparejamiento
 * para una ESP32 "sólo pantalla" sin relé (ver migración 0014 y
 * api/display/[code]/qr). No toca nada de la placa que cobra — es
 * pura lectura del lado de esa segunda placa, nunca al revés.
 */
export async function generateDisplayPairingCodeAction(deviceId: string) {
  const { supabase, userId } = await ownedSupabase();

  const { data: device } = await supabase
    .from("devices")
    .select("id")
    .eq("id", deviceId)
    .eq("owner_id", userId)
    .single<Pick<Device, "id">>();

  if (!device) throw new Error("No se encontró la máquina.");
  // Hasta la migración 0022 esto era sólo para cafetera (segunda ESP32
  // sin relé para mostrar el QR principal/de empleado) — ahora también
  // lo usa garra, para la pantalla con el menú de "botones de fichas".
  // Mismo código, mismo endpoint de sólo lectura para las dos.

  // Reintenta unas pocas veces por si el código al azar choca con uno
  // ya existente (la columna es unique) — con 8 caracteres de un
  // alfabeto de 32 símbolos la chance es mínima, pero el choque hay
  // que manejarlo igual.
  let ultimoError: string | null = null;
  for (let intento = 0; intento < 5; intento++) {
    const code = generateDisplayPairingCode();
    const { error } = await supabase
      .from("devices")
      .update({ display_pairing_code: code })
      .eq("id", deviceId);
    if (!error) {
      revalidatePath(`/dashboard/maquinas/${deviceId}`);
      return { code };
    }
    ultimoError = error.message;
  }
  throw new Error(ultimoError ?? "No se pudo generar el código. Probá de nuevo.");
}

/**
 * Guarda el "logo del cliente" (LOGO1.BIN) de ESTA máquina, ya subido
 * por el dueño a Storage desde el browser (ver LogoClienteUploadForm —
 * mismo patrón que UploadFirmwareForm: la conversión y la subida al
 * bucket pasan en el cliente, acá sólo persistimos la URL resultante).
 * No toca nada de la pantalla del admin (logo NexoQR, ver
 * saveLogoNexoAction) ni ningún otro campo de la máquina.
 */
export async function saveDeviceLogoClienteAction(deviceId: string, url: string) {
  const { supabase, userId } = await ownedSupabase();

  const { data: device } = await supabase
    .from("devices")
    .select("id, kind")
    .eq("id", deviceId)
    .eq("owner_id", userId)
    .single<Pick<Device, "id" | "kind">>();

  if (!device) throw new Error("No se encontró la máquina.");
  if (device.kind !== "cafetera") {
    throw new Error("El logo de pantalla sólo existe para cafeteras.");
  }
  if (!url) throw new Error("Falta la URL del logo subido.");

  const { error } = await supabase
    .from("devices")
    .update({
      display_logo_cliente_url: url,
      display_logo_cliente_version: Date.now(),
    })
    .eq("id", deviceId);
  if (error) throw new Error(error.message);

  revalidatePath(`/dashboard/maquinas/${deviceId}`);
}

export async function respondFirmwareAction(
  deviceId: string,
  firmwareVersionId: string,
  status: "accepted" | "dismissed"
) {
  const { supabase } = await ownedSupabase();
  const { error } = await supabase
    .from("device_firmware_status")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("device_id", deviceId)
    .eq("firmware_version_id", firmwareVersionId);
  if (error) throw new Error(error.message);
  revalidatePath("/dashboard");
  revalidatePath(`/dashboard/maquinas/${deviceId}`);
}

export type ClaimDeviceState = { error?: string; ok?: boolean } | undefined;

export async function claimDeviceAction(
  _prevState: ClaimDeviceState,
  formData: FormData
): Promise<ClaimDeviceState> {
  const { userId } = await ownedSupabase();

  const code = String(formData.get("code") || "")
    .trim()
    .toUpperCase();
  const alias = String(formData.get("alias") || "").trim() || null;

  if (code.length < 4) return { error: "Ingresá el código completo." };

  // Una placa "unclaimed" (owner_id null) no es visible por RLS para un
  // usuario común todavía, así que el match por código se hace con el
  // cliente admin — recién después de validar que el código existe y
  // está libre le asignamos el owner_id de quien está logueado.
  const admin = createAdminClient();

  const { data: device, error: findError } = await admin
    .from("devices")
    .select("id, status")
    .eq("claim_code", code)
    .eq("status", "unclaimed")
    .maybeSingle();

  if (findError) return { error: "No se pudo vincular la máquina." };
  if (!device) {
    return {
      error: "Código inválido o la máquina ya fue vinculada.",
    };
  }

  const { error: updateError } = await admin
    .from("devices")
    .update({
      owner_id: userId,
      status: "claimed",
      claimed_at: new Date().toISOString(),
      claim_code: null,
      alias,
    })
    .eq("id", device.id);

  if (updateError) return { error: "No se pudo vincular la máquina." };

  revalidatePath("/dashboard");
  return { ok: true };
}

// =====================================================================
//   OPERADORES — sub-cuentas atadas a UNA máquina puntual (ver 0020)
// =====================================================================
// El dueño las crea/desactiva desde el panel de SU máquina -- no hace
// falta ningún admin. Todas estas funciones primero confirman "sos
// dueño de esta máquina" con el cliente normal (RLS de devices) y
// recién después usan el cliente admin para las partes que RLS no deja
// (crear un auth.user, leer/actualizar la fila de profiles de OTRA
// persona) -- mismo criterio que ya usa createUserAction en admin.ts,
// sólo que acá el que autoriza es el dueño, no un admin.

async function confirmarDueñoDeMaquina(deviceId: string, userId: string) {
  const admin = createAdminClient();
  const { data } = await admin
    .from("devices")
    .select("id")
    .eq("id", deviceId)
    .eq("owner_id", userId)
    .maybeSingle();
  if (!data) throw new Error("No se encontró la máquina.");
}

export async function listOperadoresAction(deviceId: string) {
  const { userId } = await ownedSupabase();
  await confirmarDueñoDeMaquina(deviceId, userId);

  const admin = createAdminClient();
  const { data } = await admin
    .from("profiles")
    .select("id, username, display_name, operator_active, created_at")
    .eq("operator_device_id", deviceId)
    .order("created_at", { ascending: true })
    .returns<
      Pick<Profile, "id" | "username" | "display_name" | "operator_active" | "created_at">[]
    >();

  return data ?? [];
}

export async function createOperatorAction(
  deviceId: string,
  usernameInput: string,
  displayNameInput: string,
  passwordInput: string
): Promise<{ username: string }> {
  const { userId } = await ownedSupabase();
  await confirmarDueñoDeMaquina(deviceId, userId);

  const username = usernameInput
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "");
  const displayName = displayNameInput.trim();
  const password = passwordInput.trim();

  if (!username || username.length < 3) {
    throw new Error("El usuario tiene que tener al menos 3 caracteres.");
  }
  if (password.length < 6) {
    throw new Error("La clave tiene que tener al menos 6 caracteres.");
  }

  const admin = createAdminClient();
  const internalEmail = `${username}@qrcade.internal`;

  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: internalEmail,
    password,
    email_confirm: true,
  });

  if (createError || !created.user) {
    throw new Error(
      createError?.message === "User already registered"
        ? "Ya existe un usuario con ese nombre."
        : "No se pudo crear el operador."
    );
  }

  // A diferencia de un usuario normal: la clave la elige el DUEÑO acá
  // mismo, así que nunca pasa por /primer-ingreso ni puede cambiarla
  // -- must_change_password queda en false a propósito (el operador no
  // tiene ninguna pantalla desde donde cambiarla igual, pero así
  // tampoco queda "pendiente" en ningún listado de admin).
  const { error: profileError } = await admin.from("profiles").insert({
    id: created.user.id,
    username,
    display_name: displayName || null,
    role: "operador",
    operator_device_id: deviceId,
    operator_active: true,
    must_change_password: false,
  });

  if (profileError) {
    // Rollback del auth.user para no dejar un usuario huérfano.
    await admin.auth.admin.deleteUser(created.user.id);
    throw new Error(
      profileError.code === "23505"
        ? "Ya existe un usuario con ese nombre."
        : "No se pudo crear el operador."
    );
  }

  revalidatePath(`/dashboard/maquinas/${deviceId}`);
  return { username };
}

/**
 * Activa/desactiva un operador existente -- NUNCA lo borra (mismo
 * criterio que revocar una placa en vez de eliminarla): el historial de
 * "quién dio qué ficha" en device_events sigue intacto, y si el dueño
 * se arrepiente puede reactivarlo sin tener que crear la cuenta de
 * nuevo ni avisarle una contraseña distinta.
 */
export async function setOperatorActiveAction(
  profileId: string,
  deviceId: string,
  active: boolean
) {
  const { userId } = await ownedSupabase();
  await confirmarDueñoDeMaquina(deviceId, userId);

  const admin = createAdminClient();
  const { error } = await admin
    .from("profiles")
    .update({ operator_active: active })
    .eq("id", profileId)
    .eq("operator_device_id", deviceId); // doble chequeo: nunca toca un profile que no sea operador DE ESTA máquina

  if (error) throw new Error(error.message);
  revalidatePath(`/dashboard/maquinas/${deviceId}`);
}
