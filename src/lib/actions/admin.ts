"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateTemporaryPassword, generateClaimCode } from "@/lib/device-codes";
import { crearPlanSuscripcion, cancelarPreapproval } from "@/lib/mercadopago-suscripcion";
import type { DeviceKind } from "@/lib/supabase/types";

async function requireAdminSession() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("No autenticado.");

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (profile?.role !== "admin") throw new Error("No autorizado.");
  return user;
}

export type CreateUserState =
  | { error?: string; ok?: true; username?: string; tempPassword?: string }
  | undefined;

export async function createUserAction(
  _prevState: CreateUserState,
  formData: FormData
): Promise<CreateUserState> {
  await requireAdminSession();

  const username = String(formData.get("username") || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "");
  const displayName = String(formData.get("display_name") || "").trim();

  if (!username || username.length < 3) {
    return { error: "El usuario tiene que tener al menos 3 caracteres." };
  }

  const admin = createAdminClient();
  const tempPassword = generateTemporaryPassword();
  const internalEmail = `${username}@qrcade.internal`;

  const { data: created, error: createError } =
    await admin.auth.admin.createUser({
      email: internalEmail,
      password: tempPassword,
      email_confirm: true,
    });

  if (createError || !created.user) {
    return {
      error:
        createError?.message === "User already registered"
          ? "Ya existe un usuario con ese nombre."
          : "No se pudo crear el usuario.",
    };
  }

  const { error: profileError } = await admin.from("profiles").insert({
    id: created.user.id,
    username,
    display_name: displayName || null,
    role: "usuario",
    must_change_password: true,
  });

  if (profileError) {
    // Rollback del auth.user para no dejar un usuario huérfano
    await admin.auth.admin.deleteUser(created.user.id);
    return { error: "No se pudo crear el usuario." };
  }

  revalidatePath("/admin/usuarios");
  return { ok: true, username, tempPassword };
}

export async function revokeDeviceAction(deviceId: string) {
  await requireAdminSession();
  const admin = createAdminClient();
  const { error } = await admin
    .from("devices")
    .update({ status: "revoked", revoked_at: new Date().toISOString() })
    .eq("id", deviceId);
  if (error) throw new Error(error.message);
  revalidatePath("/admin/equipos");
}

export async function reactivateDeviceAction(deviceId: string) {
  await requireAdminSession();
  const admin = createAdminClient();
  const { data: device } = await admin
    .from("devices")
    .select("owner_id")
    .eq("id", deviceId)
    .single();

  const { error } = await admin
    .from("devices")
    .update({
      status: device?.owner_id ? "claimed" : "unclaimed",
      revoked_at: null,
    })
    .eq("id", deviceId);
  if (error) throw new Error(error.message);
  revalidatePath("/admin/equipos");
}

/**
 * Cambia el "kind" (garra/cafetera) de una placa. No existía forma de
 * setear esto desde ningún lado después del alta inicial — las placas
 * nuevas quedan con el default de la base (garra) hasta que un admin las
 * marca a mano acá. Sólo toca la columna `kind`; no borra ni toca ninguna
 * config de cobro existente (si alguien cambia el tipo de una placa que ya
 * tenía combos/billing de garra o cafe_config de cafetera, esos datos
 * quedan ahí sin usarse, no se pierden — por si el cambio fue sin querer).
 */
export async function setDeviceKindAction(deviceId: string, kind: DeviceKind) {
  await requireAdminSession();
  const admin = createAdminClient();
  const { error } = await admin
    .from("devices")
    .update({ kind })
    .eq("id", deviceId);
  if (error) throw new Error(error.message);
  revalidatePath("/admin/equipos");
}

/**
 * Genera un código nuevo para una placa. Sirve tanto para "perdí el
 * código y no llegué a dárselo a nadie" (placa sin reclamar) como para
 * el caso de reventa: alguien le vende la máquina a otra persona, y esa
 * persona la tiene que dar de alta a su nombre. En ese segundo caso hay
 * que soltar al dueño anterior y borrar su configuración de cobro —
 * si no, la placa seguiría cobrando a la cuenta de MP de otro.
 */
export async function regenerateDeviceCodeAction(deviceId: string) {
  await requireAdminSession();
  const admin = createAdminClient();

  // Se suelta la configuración de cobro entera: la placa vuelve a
  // "cobro sin configurar" hasta que el nuevo dueño la configure con SU
  // propia cuenta de MP. Los combos viejos también se borran (quedarían
  // huérfanos si no).
  await admin.from("device_ficha_combos").delete().eq("device_id", deviceId);

  const { error } = await admin
    .from("devices")
    .update({
      status: "unclaimed",
      claim_code: generateClaimCode(),
      owner_id: null,
      alias: null,
      claimed_at: null,
      is_paused: false,
      mode: "fijo",
      local_name: null,
      caja_name: null,
      mp_monto_fijo: null,
      store_id: null,
      pos_id: null,
      qr_data: null,
      provisioned_at: null,
    })
    .eq("id", deviceId);

  if (error) throw new Error(error.message);
  revalidatePath("/admin/equipos");
}

/**
 * Cancela una actualización de firmware que quedó pegada en 'accepted' o
 * 'downloading' — pasa a 'dismissed' para que el checkin dejar de
 * remandarla cada OTA_RETRY_MS. Hace falta cuando el string de versión
 * publicado no coincide EXACTO con lo que la placa se auto-reporta (ver
 * normalizarVersion() en /api/device/checkin): la placa ya se actualizó
 * bien, pero el backend nunca se entera y la resinstala sola para
 * siempre. Esto no toca la placa physicamente — sólo le dice al backend
 * "dejá de insistir con esto".
 */
export async function cancelarActualizacionPendienteAction(
  deviceId: string,
  firmwareVersionId: string
) {
  await requireAdminSession();
  const admin = createAdminClient();
  const { error } = await admin
    .from("device_firmware_status")
    .update({ status: "dismissed", updated_at: new Date().toISOString() })
    .eq("device_id", deviceId)
    .eq("firmware_version_id", firmwareVersionId)
    .in("status", ["accepted", "downloading"]);
  if (error) throw new Error(error.message);
  revalidatePath("/admin/firmware");
}

/**
 * Guarda el "logo NexoQR" (LOGO2.BIN) GLOBAL — uno solo para toda la
 * plataforma, sin importar el dueño de cada máquina. Vive en
 * app_settings (no en devices) porque no es por-máquina: ver
 * migración 0019. Igual que el logo del cliente, la conversión y la
 * subida a Storage ya pasaron en el browser (UploadLogoNexoForm) —
 * acá sólo persistimos la URL + un nuevo "version" para que todas las
 * pantallas detecten el cambio en su próximo poll.
 */
export async function saveLogoNexoAction(url: string) {
  await requireAdminSession();
  if (!url) throw new Error("Falta la URL del logo subido.");

  const admin = createAdminClient();
  const version = String(Date.now());
  const now = new Date().toISOString();

  const { error } = await admin.from("app_settings").upsert([
    { key: "logo_nexo_url", value: url, updated_at: now },
    { key: "logo_nexo_version", value: version, updated_at: now },
  ]);
  if (error) throw new Error(error.message);

  revalidatePath("/admin/firmware");
}

export type UploadFirmwareState = { error?: string; ok?: boolean } | undefined;

export async function uploadFirmwareAction(
  _prevState: UploadFirmwareState,
  formData: FormData
): Promise<UploadFirmwareState> {
  const user = await requireAdminSession();

  const version = String(formData.get("version") || "").trim();
  const binUrl = String(formData.get("bin_url") || "").trim();
  const changelog = String(formData.get("changelog") || "").trim();
  const kind = formData.get("kind") === "cafetera" ? "cafetera" : "garra";

  if (!version || !binUrl) {
    return { error: "Faltan la versión o el archivo .bin." };
  }

  const admin = createAdminClient();

  const { data: firmware, error } = await admin
    .from("firmware_versions")
    .insert({
      version,
      bin_url: binUrl,
      changelog: changelog || null,
      kind,
      created_by: user.id,
    })
    .select("id")
    .single();

  if (error) {
    return {
      error:
        error.code === "23505"
          ? "Ya existe una versión con ese nombre."
          : "No se pudo registrar la versión.",
    };
  }

  // Notificamos SOLO a las máquinas reclamadas del MISMO kind que esta
  // versión — nunca a las del otro tipo. Esta es la barrera real contra
  // mandarle un firmware de garra a una cafetera (o viceversa): ni
  // siquiera se le llega a ofrecer en su panel.
  const { data: devices } = await admin
    .from("devices")
    .select("id")
    .eq("status", "claimed")
    .eq("kind", kind);

  if (devices?.length) {
    await admin.from("device_firmware_status").insert(
      devices.map((d) => ({
        device_id: d.id,
        firmware_version_id: firmware.id,
        status: "notified" as const,
      }))
    );
  }

  revalidatePath("/admin/firmware");
  return { ok: true };
}

// ============================================================================
//   SUSCRIPCIÓN DE LA APP (lo que QRcade/Gonzalo le cobra a cada dueño)
// ============================================================================
// Ver migración 0021 y mercadopago-suscripcion.ts -- TOTALMENTE separado
// del Mercado Pago de cada dueño (ese cobra a SUS clientes, este le
// cobra al dueño por usar la app). El gate de acceso al panel es 100%
// MANUAL (columna habilitado): nada de lo de acá abajo bloquea ni
// desbloquea a nadie por sí solo, eso lo decide Gonzalo a mano desde
// /admin/usuarios.

export interface EstadoSuscripcion {
  habilitado: boolean;
  monto: number | null;
  estado_pago: string;
  mp_plan_id: string | null;
  mp_preapproval_id: string | null;
  init_point: string | null;
}

/** Trae (o crea en blanco) la fila de suscripción de un dueño. */
export async function obtenerSuscripcionAction(ownerId: string): Promise<EstadoSuscripcion> {
  await requireAdminSession();
  const admin = createAdminClient();

  const { data } = await admin
    .from("app_suscripciones")
    .select("habilitado, monto, estado_pago, mp_plan_id, mp_preapproval_id")
    .eq("owner_id", ownerId)
    .maybeSingle();

  return {
    habilitado: data?.habilitado ?? false,
    monto: data?.monto ?? null,
    estado_pago: data?.estado_pago ?? "sin_configurar",
    mp_plan_id: data?.mp_plan_id ?? null,
    mp_preapproval_id: data?.mp_preapproval_id ?? null,
    init_point: null,
  };
}

/**
 * Prende/apaga el acceso al panel de ESTE dueño -- a mano, sin
 * importar nada de lo que diga Mercado Pago. Crea la fila si todavía no
 * existe (dueño nunca tuvo suscripción configurada).
 */
export async function toggleHabilitadoSuscripcionAction(
  ownerId: string,
  habilitado: boolean
): Promise<void> {
  await requireAdminSession();
  const admin = createAdminClient();

  const { error } = await admin
    .from("app_suscripciones")
    .upsert(
      { owner_id: ownerId, habilitado, updated_at: new Date().toISOString() },
      { onConflict: "owner_id" }
    );

  if (error) throw new Error(error.message);
  revalidatePath("/admin/usuarios");
}

/**
 * Setea o edita el monto mensual de un dueño -- SIEMPRE crea un plan
 * NUEVO en Mercado Pago (los preapproval_plan no se editan in-place) y
 * devuelve el link de pago (init_point) para que Gonzalo se lo pase al
 * dueño. El plan viejo (si había) queda huérfano en MP, inofensivo.
 *
 * A propósito esto NO toca la columna `habilitado` -- setear un monto y
 * habilitar el panel son dos decisiones independientes (ver los dos
 * botones separados en /admin/usuarios).
 */
export async function setMontoSuscripcionAction(
  ownerId: string,
  montoMensual: number,
  nombreDueño: string
): Promise<{ initPoint: string | null }> {
  await requireAdminSession();

  if (!Number.isFinite(montoMensual) || montoMensual <= 0) {
    throw new Error("El monto tiene que ser mayor a 0.");
  }

  const admin = createAdminClient();
  const hdrs = await headers();
  const host = hdrs.get("host");
  // No hay una página /dashboard/suscripcion separada a propósito (ver
  // layout del dashboard: el bloqueo está embebido ahí mismo, sin rutas
  // nuevas, para no abrir la puerta a un loop de redirects). El dueño
  // vuelve simplemente al dashboard después de autorizar en MP.
  const backUrl = host ? `https://${host}/dashboard` : "https://qrcade.dev/dashboard";

  const plan = await crearPlanSuscripcion(
    `QRcade — suscripción mensual de ${nombreDueño}`,
    montoMensual,
    backUrl
  );

  const { error } = await admin.from("app_suscripciones").upsert(
    {
      owner_id: ownerId,
      monto: montoMensual,
      mp_plan_id: plan.id,
      mp_preapproval_id: null, // plan nuevo -- hasta que el dueño lo autorice, no hay preapproval propia todavía
      estado_pago: "pendiente",
      updated_at: new Date().toISOString(),
    },
    { onConflict: "owner_id" }
  );

  if (error) throw new Error(error.message);
  revalidatePath("/admin/usuarios");
  return { initPoint: plan.initPoint };
}

/**
 * Cancela el COBRO en Mercado Pago (no el acceso al panel) -- para
 * cuando un dueño le pide a Gonzalo darse de baja. Llama a la API de MP
 * para cancelar la preapproval autorizada y deja estado_pago en
 * "cancelada" como referencia. A propósito NO toca `habilitado`: si
 * Gonzalo también quiere cortarle el panel, lo hace aparte con el otro
 * botón -- son dos decisiones independientes, igual que siempre en esta
 * pantalla.
 */
export async function cancelarCobroSuscripcionAction(ownerId: string): Promise<void> {
  await requireAdminSession();
  const admin = createAdminClient();

  const { data, error: readError } = await admin
    .from("app_suscripciones")
    .select("mp_preapproval_id")
    .eq("owner_id", ownerId)
    .maybeSingle();

  if (readError) throw new Error(readError.message);
  if (!data?.mp_preapproval_id) {
    throw new Error("Este dueño todavía no autorizó ningún cobro en Mercado Pago -- no hay nada que cancelar ahí.");
  }

  await cancelarPreapproval(data.mp_preapproval_id);

  const { error } = await admin
    .from("app_suscripciones")
    .update({ estado_pago: "cancelada", updated_at: new Date().toISOString() })
    .eq("owner_id", ownerId);

  if (error) throw new Error(error.message);
  revalidatePath("/admin/usuarios");
}
