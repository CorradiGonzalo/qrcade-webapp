import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { MercadoPagoError, crearOrdenMontoFijo, obtenerOrden } from "@/lib/mercadopago";
import { logDeviceEvent } from "@/lib/device-events";
import type { Device, Profile } from "@/lib/supabase/types";

/**
 * Reintenta una llamada a Mercado Pago ante una falla TRANSITORIA (sin
 * respuesta/timeout, o un 5xx de MP) — nunca ante un error de los
 * nuestros (4xx: token inválido, dato mal armado, etc.), porque eso no
 * se arregla reintentando. Ver nota más abajo sobre por qué esto vive
 * ACÁ (dentro del webhook) y no en mpFetch/crearOrdenMontoFijo en
 * general: ese cambio quedaría mejor en una segunda pasada, esto es la
 * corrección mínima para el bug puntual reportado.
 */
async function conReintentos<T>(fn: () => Promise<T>, intentos = 3): Promise<T> {
  let ultimoError: unknown;
  for (let intento = 1; intento <= intentos; intento++) {
    try {
      return await fn();
    } catch (err) {
      ultimoError = err;
      const esTransitorio =
        !(err instanceof MercadoPagoError) ||
        err.status === undefined ||
        err.status >= 500;
      if (!esTransitorio || intento === intentos) break;
      await new Promise((resolve) => setTimeout(resolve, 400 * intento));
    }
  }
  throw ultimoError;
}

/**
 * Webhook de Mercado Pago. Cada dueño tiene que cargar ESTA MISMA url en
 * su propia cuenta de MP — pero OJO, desde la migración a la Orders API
 * (ver mercadopago.ts) esto ya NO se hace por-orden con un campo
 * `notification_url` como antes: hay que entrar a Tus integraciones →
 * la app del dueño → Webhooks → Configurar notificaciones, pegar esta
 * URL y tildar el evento "Order (Mercado Pago)". Sin ese paso manual,
 * MP nunca llama acá — no hay forma de hacerlo por código.
 *
 * Como el token de cada uno es distinto, usamos el `user_id` que MP
 * manda en la notificación para saber de qué dueño es la orden y con
 * qué token consultarla.
 *
 * OJO formato del payload: esto está basado en la documentación de MP
 * para el evento "order" de la nueva Orders API (no se pudo verificar
 * contra un webhook real todavía — el primero que llegue de verdad hay
 * que revisarlo). Por eso logueamos el body completo de cualquier
 * notificación con un `type` que no sea "order", para poder ajustar
 * rápido si el nombre real del topic o la forma del payload es distinta.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);

  const topic = body?.type ?? body?.topic;
  const orderId = body?.data?.id ?? null;
  const mpUserId = body?.user_id ? String(body.user_id) : null;

  // Siempre 200 salvo error nuestro: MP reintenta agresivamente si no.
  if (topic !== "order") {
    if (topic) {
      console.warn(
        `Webhook de MP: topic "${topic}" no reconocido (se esperaba "order"). Body completo:`,
        JSON.stringify(body)
      );
    }
    return NextResponse.json({ ok: true, ignored: true });
  }

  if (!orderId) {
    console.warn("Webhook de MP: evento 'order' sin data.id. Body completo:", JSON.stringify(body));
    return NextResponse.json({ ok: true, ignored: true });
  }

  const admin = createAdminClient();

  if (!mpUserId) {
    console.warn("Webhook de MP sin user_id, no se puede identificar al dueño.", body);
    return NextResponse.json({ ok: true, ignored: true });
  }

  const { data: profile } = await admin
    .from("profiles")
    .select("id, mp_access_token, mp_user_id")
    .eq("mp_user_id", mpUserId)
    .maybeSingle<Pick<Profile, "id" | "mp_access_token" | "mp_user_id">>();

  if (!profile?.mp_access_token) {
    console.warn("Webhook de MP: no hay dueño con mp_user_id=" + mpUserId);
    return NextResponse.json({ ok: true, ignored: true });
  }

  // Guardado en una variable aparte (en vez de usar profile.mp_access_token
  // directo) a propósito: TypeScript angosta el `!profile?.mp_access_token`
  // de arriba para accesos directos, pero esa angostura NO se mantiene
  // dentro de una función flecha (closure) como las que le pasamos a
  // conReintentos() más abajo — con una const así, sí.
  const mpToken = profile.mp_access_token;

  let orden;
  try {
    // Con reintentos: una falla transitoria acá (timeout, 5xx de MP) no
    // tiene que perder la notificación entera. Antes de esta llamada
    // todavía no se guardó nada en nuestra base (ni mp_payments ni
    // device_commands), así que reintentar es 100% seguro.
    orden = await conReintentos(() => obtenerOrden(mpToken, String(orderId)));
  } catch (err) {
    const msg = err instanceof MercadoPagoError ? err.message : "error desconocido";
    console.error("Webhook de MP: no se pudo consultar la orden " + orderId + ": " + msg);
    // OJO status != 200: si devolviéramos ok:true acá, Mercado Pago da
    // por entregada la notificación y NUNCA la reintenta solo — con un
    // 502 sí reintenta agresivamente (ver comentario arriba del todo de
    // este archivo), y como todavía no persistimos nada, un reintento
    // de MP más adelante es exactamente lo que hace falta.
    return NextResponse.json(
      { ok: false, error: "no se pudo consultar la orden" },
      { status: 502 }
    );
  }

  // "processed" = orden pagada con éxito. Cualquier otro estado (created,
  // canceled, expired, refunded) no acredita nada.
  if (orden.status !== "processed" || !orden.externalReference) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  // Dedupe: MP puede reenviar la misma notificación varias veces — a
  // veces casi en simultáneo (dos requests concurrentes para el MISMO
  // pago). Usamos el id del pago interno de la orden (o, si no vino, el
  // id de la orden) como clave — mismo campo/columna que antes
  // (mp_payments.mp_payment_id).
  //
  // IMPORTANTE (corrige bug reportado dic/2026 — "se activó la botonera
  // sola", visto primero en Cafe07): esta reserva se hace ACÁ, ANTES de
  // tocar cualquier placa o mandar ningún comando. Antes se hacía con un
  // SELECT acá y recién se guardaba la fila real al final de la función,
  // después de ya haber creado el device_commands de dispense. Esa
  // ventana entre el SELECT y el INSERT final permitía que dos
  // notificaciones casi simultáneas del mismo pago pasaran LAS DOS el
  // chequeo (ninguna había alcanzado a guardar todavía) y terminaran
  // mandando DOS comandos de dispense para un solo pago real. Haciendo
  // el INSERT acá, con mp_payment_id UNIQUE (ver migración 0004), sólo
  // una de las dos notificaciones puede ganar la carrera — la otra corta
  // inmediato, sin llegar nunca a crear ningún comando. Las columnas que
  // todavía no sabemos (device_id, fichas_dispensed, status final) se
  // completan más abajo con UPDATE sobre esta misma fila, nunca con otro
  // insert.
  const dedupeId = orden.paymentId ?? orden.id;

  const { error: reservaError } = await admin.from("mp_payments").insert({
    device_id: null,
    mp_payment_id: dedupeId,
    amount: orden.totalAmount,
    fichas_dispensed: 0,
    status: "procesando",
  });

  if (reservaError) {
    // 23505 = unique_violation: otra notificación de este mismo pago ya
    // ganó la carrera (o ya se había procesado antes) — cortamos acá,
    // antes de mandar ningún comando a ninguna placa.
    if (reservaError.code === "23505") {
      return NextResponse.json({ ok: true, already_processed: true });
    }
    console.error(
      "Webhook de MP: no se pudo reservar mp_payments para " + dedupeId + ": " + reservaError.message
    );
    // Todavía no tocamos ninguna placa, así que un 502 (MP reintenta) es
    // seguro acá — mismo criterio que el error de obtenerOrden de arriba.
    return NextResponse.json(
      { ok: false, error: "no se pudo registrar el pago" },
      { status: 502 }
    );
  }

  // A partir de acá YA existe la fila de "procesando" en mp_payments. Si
  // algo de lo que sigue tira una excepción inesperada ANTES de mandar
  // el comando de dispense, liberamos la reserva (borramos la fila) para
  // que un reintento de MP pueda procesar el pago de cero sin quedar
  // trabado para siempre en "procesando". Si la excepción pasa DESPUÉS
  // de ya haber mandado el comando, en cambio, dejamos la fila (marcada
  // como error) — ya se le avisó a la placa, borrar la reserva ahí
  // arriesgaría un reintento que mande un SEGUNDO dispense para el mismo
  // pago real, que es exactamente el bug que estamos arreglando.
  let comandoEnviado = false;

  try {
    // Primero probamos contra el QR PRINCIPAL (pos_id) — sin cambios. Si
    // no matchea ninguna placa por ahí, probamos contra el QR DE EMPLEADO
    // (empleado_pos_id, ver migración 0015), y por último contra alguno de
    // los 3 "botones de fichas" de la pantalla externa de garra
    // (boton1/2/3_pos_id, ver migración 0022) antes de darnos por
    // vencidos. El QR de empleado y los botones son siempre monto fijo
    // (no hay combos para ninguno de los dos).
    const { data: deviceCliente } = await admin
      .from("devices")
      .select("*")
      .eq("owner_id", profile.id)
      .eq("pos_id", orden.externalReference)
      .maybeSingle<Device>();

    let device: Device | null = deviceCliente ?? null;
    let esPagoDeEmpleado = false;
    let slotBoton: 1 | 2 | 3 | null = null;

    if (!device) {
      const { data: deviceEmpleado } = await admin
        .from("devices")
        .select("*")
        .eq("owner_id", profile.id)
        .eq("empleado_pos_id", orden.externalReference)
        .maybeSingle<Device>();
      if (deviceEmpleado) {
        device = deviceEmpleado;
        esPagoDeEmpleado = true;
      }
    }

    if (!device) {
      const { data: deviceBoton } = await admin
        .from("devices")
        .select("*")
        .eq("owner_id", profile.id)
        .or(
          `boton1_pos_id.eq.${orden.externalReference},boton2_pos_id.eq.${orden.externalReference},boton3_pos_id.eq.${orden.externalReference}`
        )
        .maybeSingle<Device>();
      if (deviceBoton) {
        device = deviceBoton;
        if (deviceBoton.boton1_pos_id === orden.externalReference) slotBoton = 1;
        else if (deviceBoton.boton2_pos_id === orden.externalReference) slotBoton = 2;
        else slotBoton = 3;
      }
    }

    if (!device) {
      console.warn(
        "Webhook de MP: orden pagada sin placa que matchee pos_id/empleado_pos_id/boton1-3_pos_id=" +
          orden.externalReference
      );
      // UPDATE sobre la fila que ya reservamos arriba — no un insert
      // nuevo (ver comentario de la reserva, más arriba).
      await admin
        .from("mp_payments")
        .update({ status: "sin_placa" })
        .eq("mp_payment_id", dedupeId);
      return NextResponse.json({ ok: true, ignored: true });
    }

    let fichas = 0;

    if (slotBoton) {
      // Igual que el QR de empleado: la orden de este botón se crea
      // siempre con su propio monto fijo, debería coincidir siempre —
      // igual lo confirmamos antes de tirar. Acredita las fichas
      // propias de ESE botón puntual (boton1_fichas, etc.), nunca las
      // de otro.
      const montoBoton = device[`boton${slotBoton}_monto`];
      const fichasBoton = device[`boton${slotBoton}_fichas`];
      if (montoBoton && orden.totalAmount === Number(montoBoton)) {
        fichas = fichasBoton ?? 0;
      }
    } else if (esPagoDeEmpleado) {
      // La orden de empleado se crea siempre con empleado_mp_monto_fijo —
      // debería coincidir siempre, igual lo confirmamos antes de tirar.
      if (
        device.empleado_mp_monto_fijo &&
        orden.totalAmount === Number(device.empleado_mp_monto_fijo)
      ) {
        fichas = 1;
      }
    } else if (device.mode === "fijo") {
      // La orden se creó con el monto fijo, así que debería coincidir
      // siempre — igual lo confirmamos antes de tirar la ficha.
      if (device.mp_monto_fijo && orden.totalAmount === Number(device.mp_monto_fijo)) {
        fichas = 1;
      }
    } else {
      const { data: combo } = await admin
        .from("device_ficha_combos")
        .select("fichas")
        .eq("device_id", device.id)
        .eq("monto", orden.totalAmount)
        .maybeSingle();
      fichas = combo?.fichas ?? 0;
    }

    if (fichas > 0) {
      await admin.from("device_commands").insert({
        device_id: device.id,
        command: `dispense:${fichas}`,
      });
      // A partir de acá YA le avisamos a la placa — si algo más abajo
      // falla, el catch de abajo NO tiene que borrar la reserva (ver
      // comentario de arriba).
      comandoEnviado = true;
      await logDeviceEvent(
        admin,
        device.id,
        "dispense_payment",
        slotBoton
          ? `Pago acreditado de $${orden.totalAmount} (botón "${device[`boton${slotBoton}_nombre`] ?? slotBoton}") — tirando ${fichas} ficha(s).`
          : esPagoDeEmpleado
          ? `Pago de EMPLEADO acreditado de $${orden.totalAmount} — tirando ${fichas} ficha(s).`
          : `Pago acreditado de $${orden.totalAmount} — tirando ${fichas} ficha(s).`
      );
      // Sólo para que la pantalla externa (sin relé, ver api/display/
      // [code]/qr) pueda detectar "hubo un pago nuevo" comparando este
      // valor entre polls y mostrar un aviso de "Pago acreditado" — no
      // afecta nada de la lógica de dispensado, que ya corrió arriba.
      await admin
        .from("devices")
        .update({ last_payment_at: new Date().toISOString() })
        .eq("id", device.id);
    } else {
      console.warn(
        `Webhook de MP: pago de $${orden.totalAmount} en placa ${device.id} (${
          slotBoton ? `botón ${slotBoton}` : esPagoDeEmpleado ? "empleado" : "cliente"
        }) sin combo que coincida — no se acredita nada.`
      );
    }

    // UPDATE sobre la fila que ya reservamos arriba — no un insert nuevo
    // (ver comentario de la reserva, más arriba en este archivo).
    await admin
      .from("mp_payments")
      .update({
        device_id: device.id,
        fichas_dispensed: fichas,
        status: fichas > 0 ? "acreditado" : "sin_match",
      })
      .eq("mp_payment_id", dedupeId);

    // En modo fijo, creamos una orden nueva para la próxima venta — cada
    // orden de la Orders API se consume con el pago, no queda "reusable"
    // como el viejo bloqueo por PUT. El QR de empleado es siempre monto
    // fijo, así que se re-arma con la misma lógica, contra su propia
    // caja (empleado_pos_id), sin tocar la orden del QR principal.
    //
    // OJO con reintentos (bug reportado nov/dic 2026 — "cada tanto" el QR
    // quedaba mostrando 'Esperando al cajero' hasta que el dueño entraba
    // al panel y apretaba Guardar de nuevo): a esta altura mp_payments YA
    // tiene la fila de este pago (ver la reserva más arriba), así que si
    // esto falla y devolviéramos un status de error, Mercado Pago
    // reintentaría el webhook entero — pero el dedupe de ahí arriba (la
    // fila ya reservada, por mp_payment_id UNIQUE) cortaría ese
    // reintento altiro, sin volver a pasar por acá. O sea: un reintento
    // de MP NO sirve para este paso puntual, por eso el reintento tiene
    // que ser nuestro, ACÁ, antes de rendirnos. Si aun así las 3 veces
    // fallan (corte largo del lado de Mercado Pago), queda igual que
    // antes: el dueño re-guarda el precio a mano y vuelve a andar — pero
    // ahora eso va a hacer falta muchísimo menos seguido.
    if (slotBoton) {
      // Mismo mecanismo que el QR de empleado, contra la caja propia de
      // ESTE botón (boton{N}_pos_id) — nunca toca los otros 2 botones ni
      // el QR principal.
      const posIdBoton = device[`boton${slotBoton}_pos_id`];
      const montoBoton = device[`boton${slotBoton}_monto`];
      const nombreBoton = device[`boton${slotBoton}_nombre`];
      if (posIdBoton && montoBoton) {
        try {
          await conReintentos(() =>
            crearOrdenMontoFijo(mpToken, posIdBoton, nombreBoton ?? "NexoQR", Number(montoBoton))
          );
        } catch (err) {
          console.error(`No se pudo re-armar la orden del botón ${slotBoton} tras el pago:`, err);
        }
      }
    } else if (esPagoDeEmpleado) {
      if (device.empleado_mp_monto_fijo && device.empleado_pos_id) {
        try {
          await conReintentos(() =>
            crearOrdenMontoFijo(
              mpToken,
              device.empleado_pos_id!,
              device.empleado_caja_name ?? "NexoQR-Empleado",
              Number(device.empleado_mp_monto_fijo)
            )
          );
        } catch (err) {
          console.error("No se pudo re-armar la orden de empleado tras el pago:", err);
        }
      }
    } else if (device.mode === "fijo" && device.mp_monto_fijo && device.pos_id) {
      try {
        await conReintentos(() =>
          crearOrdenMontoFijo(
            mpToken,
            device.pos_id!,
            device.caja_name ?? "NexoQR",
            Number(device.mp_monto_fijo)
          )
        );
      } catch (err) {
        console.error("No se pudo re-armar la orden de monto fijo tras el pago:", err);
      }
    }

    return NextResponse.json({ ok: true, fichas_dispensed: fichas });
  } catch (err) {
    console.error(
      `Webhook de MP: error inesperado procesando el pago ${dedupeId}` +
        (comandoEnviado ? " (el comando de dispense YA se había mandado)" : "") +
        ":",
      err
    );
    if (comandoEnviado) {
      // Ya le avisamos a la placa — dejamos la fila (no la borramos, para
      // no abrir la puerta a un reintento que mande un segundo dispense)
      // pero marcada para que quede claro en mp_payments que algo falló
      // después de dispensar, y cortamos los reintentos de MP (no sirven
      // para arreglar esto, y además mp_payment_id ya existe, así que un
      // reintento de MP no va a volver a mandar otro dispense igual).
      await admin
        .from("mp_payments")
        .update({ status: "error_post_dispense" })
        .eq("mp_payment_id", dedupeId)
        .eq("status", "procesando");
      return NextResponse.json({ ok: true, fichas_dispensed: 0 });
    }
    // Todavía no se mandó nada a ninguna placa — liberamos la reserva
    // para que el reintento de MP pueda procesar este pago de cero, en
    // vez de quedar trabado en "procesando" para siempre.
    await admin
      .from("mp_payments")
      .delete()
      .eq("mp_payment_id", dedupeId)
      .eq("status", "procesando");
    return NextResponse.json(
      { ok: false, error: "error inesperado procesando el pago" },
      { status: 502 }
    );
  }
}
