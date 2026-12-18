import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Device } from "@/lib/supabase/types";

/**
 * Endpoint de SÓLO LECTURA para una ESP32 "sólo pantalla" (sin relé,
 * sin lógica de pago) que convive con una cafetera ya armada con su
 * propia placa de cobro — ver migración 0014.
 *
 * No requiere sesión de usuario ni factory_key: se identifica con el
 * `display_pairing_code` de la máquina (generado desde el panel del
 * dueño, en /dashboard/maquinas/[id]). A propósito NO acepta nada por
 * POST, no inserta `device_commands`, no toca `last_seen_at` ni ningún
 * otro campo — esta placa nunca puede escribir nada sobre la que cobra,
 * sólo leer el QR vigente. La placa que cobra (y su firmware probado)
 * no se entera siquiera de que esto existe.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ code: string }> }
) {
  const { code } = await params;

  if (!code || code.length > 16) {
    return NextResponse.json({ error: "Código inválido." }, { status: 400 });
  }

  const admin = createAdminClient();

  const { data: device } = await admin
    .from("devices")
    .select(
      "qr_data, is_paused, mode, mp_monto_fijo, empleado_pin, empleado_qr_data, empleado_mp_monto_fijo, last_payment_at, is_cleaning, display_logo_cliente_url, display_logo_cliente_version, boton1_nombre, boton1_fichas, boton1_monto, boton1_qr_data, boton2_nombre, boton2_fichas, boton2_monto, boton2_qr_data, boton3_nombre, boton3_fichas, boton3_monto, boton3_qr_data"
    )
    .eq("display_pairing_code", code)
    .single<
      Pick<
        Device,
        | "qr_data"
        | "is_paused"
        | "mode"
        | "mp_monto_fijo"
        | "empleado_pin"
        | "empleado_qr_data"
        | "empleado_mp_monto_fijo"
        | "last_payment_at"
        | "is_cleaning"
        | "display_logo_cliente_url"
        | "display_logo_cliente_version"
        | "boton1_nombre"
        | "boton1_fichas"
        | "boton1_monto"
        | "boton1_qr_data"
        | "boton2_nombre"
        | "boton2_fichas"
        | "boton2_monto"
        | "boton2_qr_data"
        | "boton3_nombre"
        | "boton3_fichas"
        | "boton3_monto"
        | "boton3_qr_data"
      >
    >();

  if (!device) {
    return NextResponse.json({ error: "Código no encontrado." }, { status: 404 });
  }

  // Logo NexoQR — ver migración 0019. Es GLOBAL (no depende de esta
  // máquina ni de su dueño), vive en app_settings en vez de en
  // devices. Si todavía no lo subió ningún admin, estas dos filas
  // simplemente no existen y quedan null — la pantalla no toca nada.
  const { data: settings } = await admin
    .from("app_settings")
    .select("key, value")
    .in("key", ["logo_nexo_url", "logo_nexo_version"]);

  const logoNexoUrl =
    settings?.find((s) => s.key === "logo_nexo_url")?.value ?? null;
  const logoNexoVersionRaw =
    settings?.find((s) => s.key === "logo_nexo_version")?.value ?? null;

  return NextResponse.json({
    qr_data: device.qr_data,
    is_paused: device.is_paused,
    mode: device.mode,
    mp_monto_fijo: device.mp_monto_fijo,
    // QR de empleado — null/vacío si el dueño no lo configuró, en cuyo
    // caso la pantalla simplemente no debe ofrecer la opción de tocar
    // para destaparlo. Ver migración 0015.
    empleado_pin: device.empleado_pin,
    empleado_qr_data: device.empleado_qr_data,
    empleado_mp_monto_fijo: device.empleado_mp_monto_fijo,
    // Ver migración 0016 — la pantalla compara esto contra el valor que
    // tenía en el poll anterior para mostrar "Pago acreditado".
    last_payment_at: device.last_payment_at,
    // Ver migración 0017 — mientras la cafetera está limpiando, la
    // pantalla NO debe mostrar el QR ni aceptar pagos (nadie recibiría
    // su café hasta que termine la limpieza).
    is_cleaning: device.is_cleaning,
    // Ver migración 0019 — logos subidos desde la app. "cliente" es
    // de ESTA máquina (null si el dueño nunca subió nada por la app);
    // "nexo" es global, igual para todas. Firmware de pantalla viejo
    // (anterior a v2.5.0) simplemente ignora estos 4 campos — no rompe
    // nada, no hace falta reflashear para aplicar esta migración.
    //
    // *_version se manda en SEGUNDOS, no en milisegundos (aunque se
    // guarda en milisegundos — Date.now() — tanto en devices como en
    // app_settings). Motivo: esta placa compara la versión con un
    // "long" de 32 bits (max ~2147 millones); un epoch en milisegundos
    // (13 dígitos, ~1.7 billones) se trunca/corrompe ahí y la pantalla
    // nunca detecta el cambio — así quedó el bug original (se subía el
    // logo desde la app pero la placa nunca lo bajaba). En segundos
    // entra cómodo (~1.8 mil millones hoy, contra un máximo de ~2147
    // millones — hasta 2038). Esto es intencionalmente un fix SÓLO
    // del backend: una placa que ya tiene el firmware de pantalla
    // v2.5.0 (con la lógica de descarga, pero recibiendo la versión
    // corrupta) empieza a funcionar sola con este cambio, sin que haga
    // falta reflashear nada.
    logo_cliente_url: device.display_logo_cliente_url,
    logo_cliente_version:
      device.display_logo_cliente_version != null
        ? Math.floor(device.display_logo_cliente_version / 1000)
        : null,
    logo_nexo_url: logoNexoUrl,
    logo_nexo_version: logoNexoVersionRaw
      ? Math.floor(Number(logoNexoVersionRaw) / 1000)
      : null,
    // "Botones de fichas" — ver migración 0022. Hasta 3, cada uno con su
    // propio QR de monto fijo. Un botón sin nombre/monto configurado
    // directamente no entra en el array (la pantalla externa de garra
    // arma el menú con los que vengan, 0 a 3). No tiene nada que ver con
    // el QR de empleado de arriba — son mecanismos independientes, una
    // máquina en teoría podría tener ambos, aunque hoy sólo se ofrecen
    // desde el panel para kinds distintos (empleado: cafetera, botones:
    // garra).
    botones: [
      { n: device.boton1_nombre, f: device.boton1_fichas, m: device.boton1_monto, q: device.boton1_qr_data },
      { n: device.boton2_nombre, f: device.boton2_fichas, m: device.boton2_monto, q: device.boton2_qr_data },
      { n: device.boton3_nombre, f: device.boton3_fichas, m: device.boton3_monto, q: device.boton3_qr_data },
    ]
      .filter((b) => b.n && b.m && b.q)
      .map((b) => ({
        nombre: b.n,
        fichas: b.f,
        monto: b.m,
        qr_data: b.q,
      })),
  });
}
