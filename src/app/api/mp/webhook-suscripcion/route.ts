import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { obtenerPreapproval } from "@/lib/mercadopago-suscripcion";

/**
 * Webhook de la suscripción que QRcade le cobra a cada DUEÑO (ver
 * migración 0021) -- TOTALMENTE separado de /api/mp/webhook (ese es
 * el de los pagos de los CLIENTES de cada dueño, con el Mercado Pago
 * de cada uno). Acá la cuenta de Mercado Pago es la de Gonzalo, y hay
 * que cargar ESTA url (no la otra) en Tus integraciones → la app de
 * Gonzalo → Webhooks, evento "Suscripciones" (subscription_preapproval).
 *
 * MUY IMPORTANTE -- esto es 100% INFORMATIVO: lo único que hace es
 * mantener actualizada app_suscripciones.estado_pago para que Gonzalo
 * lo vea como referencia en /admin/usuarios. Pedido explícito: el gate
 * real de acceso al panel (columna `habilitado`) es manual, Gonzalo lo
 * prende/apaga a mano -- este webhook JAMÁS lo toca, ni para bien ni
 * para mal. Si falla o nunca se configura, lo único que pasa es que el
 * estado que ve Gonzalo en el panel queda desactualizado; nadie se
 * queda afuera ni adentro por eso.
 *
 * OJO validación de firma: el manifest de abajo (`id:...;request-id:
 * ...;ts:...;`) sigue el formato que documentan los SDKs oficiales de
 * Mercado Pago (PHP/Node) para `x-signature`, pero no se pudo confirmar
 * letra por letra contra la documentación en texto plano al escribir
 * esto -- si el primer webhook real no valida, revisar esto primero
 * (y mientras tanto, como de nuevo esto no gatea nada, el peor caso es
 * que el estado informativo no se actualice, no que alguien se cuele).
 */
export async function POST(request: Request) {
  const url = new URL(request.url);
  const dataId = url.searchParams.get("data.id") ?? url.searchParams.get("id");
  const bodyText = await request.text();
  const body = bodyText ? JSON.parse(bodyText) : null;
  const topic = body?.type ?? body?.topic ?? url.searchParams.get("type");

  if (topic !== "subscription_preapproval") {
    return NextResponse.json({ ok: true, ignored: true });
  }

  if (!dataId) {
    console.warn("Webhook de suscripción: sin data.id.");
    return NextResponse.json({ ok: true, ignored: true });
  }

  const secret = process.env.MERCADOPAGO_SUSCRIPCION_WEBHOOK_SECRET;
  if (secret) {
    const xSignature = request.headers.get("x-signature");
    const xRequestId = request.headers.get("x-request-id");
    const valido = await validarFirma(xSignature, xRequestId, dataId, secret);
    if (!valido) {
      console.error("Webhook de suscripción: firma inválida, se ignora.");
      // Devolvemos 200 igual -- esto es informativo, no queremos que MP
      // reintente para siempre un webhook con un problema de firma que
      // no se va a resolver solo.
      return NextResponse.json({ ok: true, ignored: true, firma_invalida: true });
    }
  } else {
    console.warn(
      "Webhook de suscripción: MERCADOPAGO_SUSCRIPCION_WEBHOOK_SECRET no configurado -- aceptando sin validar firma (sólo actualiza un estado informativo, no gatea acceso)."
    );
  }

  let preapproval;
  try {
    preapproval = await obtenerPreapproval(dataId);
  } catch (err) {
    console.error("Webhook de suscripción: no se pudo consultar la preapproval " + dataId, err);
    return NextResponse.json({ ok: true, error: "no se pudo consultar" });
  }

  const estado = mapearEstado(preapproval.status);
  const admin = createAdminClient();

  // Primero probamos matchear por mp_preapproval_id (ya lo vinculamos
  // en una notificación anterior). Si es la primera notificación de
  // esta suscripción, matcheamos por el plan.
  const { data: porPreapproval } = await admin
    .from("app_suscripciones")
    .select("id")
    .eq("mp_preapproval_id", dataId)
    .maybeSingle();

  let filaId = porPreapproval?.id ?? null;

  if (!filaId && preapproval.planId) {
    const { data: porPlan } = await admin
      .from("app_suscripciones")
      .select("id")
      .eq("mp_plan_id", preapproval.planId)
      .maybeSingle();
    filaId = porPlan?.id ?? null;
  }

  if (!filaId) {
    console.warn(
      `Webhook de suscripción: preapproval ${dataId} (plan ${preapproval.planId}) sin ningún dueño que matchee -- se ignora.`
    );
    return NextResponse.json({ ok: true, ignored: true });
  }

  const { error } = await admin
    .from("app_suscripciones")
    .update({
      mp_preapproval_id: dataId,
      estado_pago: estado,
      updated_at: new Date().toISOString(),
    })
    .eq("id", filaId);

  if (error) {
    console.error("Webhook de suscripción: no se pudo actualizar la fila " + filaId, error);
  }

  return NextResponse.json({ ok: true });
}

function mapearEstado(mpStatus: string): string {
  switch (mpStatus) {
    case "authorized":
      return "autorizada";
    case "paused":
      return "pausada";
    case "cancelled":
      return "cancelada";
    case "pending":
    default:
      return "pendiente";
  }
}

/**
 * Valida `x-signature` (formato `ts=...,v1=...`) con HMAC-SHA256 sobre
 * el manifest `id:{dataId};request-id:{xRequestId};ts:{ts};` (id en
 * minúsculas). Ver nota grande arriba del todo del archivo sobre el
 * nivel de confianza de este formato.
 */
async function validarFirma(
  xSignature: string | null,
  xRequestId: string | null,
  dataId: string,
  secret: string
): Promise<boolean> {
  if (!xSignature) return false;

  const partes = Object.fromEntries(
    xSignature.split(",").map((p) => {
      const [k, v] = p.split("=");
      return [k?.trim(), v?.trim()];
    })
  );
  const ts = partes.ts;
  const v1 = partes.v1;
  if (!ts || !v1) return false;

  const manifest = `id:${dataId.toLowerCase()};request-id:${xRequestId ?? ""};ts:${ts};`;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const firma = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(manifest));
  const firmaHex = Array.from(new Uint8Array(firma))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  return firmaHex === v1.toLowerCase();
}
