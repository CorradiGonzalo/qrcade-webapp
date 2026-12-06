import "server-only";

/**
 * Cliente de Mercado Pago para la suscripción que QRcade (Gonzalo) le
 * cobra a cada DUEÑO por el uso de la app -- ARCHIVO SEPARADO a
 * propósito de `mercadopago.ts` (el que usa el token de CADA DUEÑO para
 * cobrarles a SUS clientes). Acá el token es el de Gonzalo
 * (MERCADOPAGO_SUSCRIPCION_ACCESS_TOKEN, variable de entorno nueva,
 * nunca viene de la tabla profiles de ningún dueño) y la API es la de
 * "Suscripciones" (preapproval_plan / preapproval), no la de Orders que
 * usa el QR de las máquinas -- son productos de Mercado Pago distintos.
 *
 * Confirmado contra la referencia oficial de la API de Suscripciones
 * (POST /preapproval_plan): requiere `reason`, `back_url` y
 * `auto_recurring` (frequency/frequency_type/transaction_amount/
 * currency_id). La respuesta trae `id` (esto es lo que se guarda como
 * app_suscripciones.mp_plan_id) y un `init_point` con la URL de
 * checkout que el DUEÑO tiene que abrir para autorizar el cobro
 * recurrente -- esta API no permite cobrarle a una cuenta "a la fuerza"
 * sin que el pagador pase por ese link una vez, por diseño de Mercado
 * Pago (igual que cualquier suscripción con tarjeta).
 */

const MP_BASE = "https://api.mercadopago.com";
const TIMEOUT_MS = 8000;

export class MercadoPagoSuscripcionError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "MercadoPagoSuscripcionError";
    this.status = status;
  }
}

function token(): string {
  const t = process.env.MERCADOPAGO_SUSCRIPCION_ACCESS_TOKEN;
  if (!t) {
    throw new MercadoPagoSuscripcionError(
      "Falta configurar MERCADOPAGO_SUSCRIPCION_ACCESS_TOKEN (la cuenta de Mercado Pago de QRcade para cobrar la suscripción)."
    );
  }
  return t;
}

async function mpFetch(
  path: string,
  init: { method?: string; body?: unknown } = {}
): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const res = await fetch(`${MP_BASE}${path}`, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${token()}`,
        "Content-Type": "application/json",
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
    });

    const text = await res.text();
    const data = text ? JSON.parse(text) : null;

    if (!res.ok) {
      const errObj = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
      const msg =
        (errObj && "message" in errObj ? String(errObj.message) : null) ??
        `Mercado Pago respondió ${res.status}`;
      throw new MercadoPagoSuscripcionError(msg, res.status);
    }

    return data;
  } catch (err) {
    if (err instanceof MercadoPagoSuscripcionError) throw err;
    if (err instanceof Error && err.name === "AbortError") {
      throw new MercadoPagoSuscripcionError("Mercado Pago no respondió a tiempo.");
    }
    throw new MercadoPagoSuscripcionError(
      err instanceof Error ? err.message : "Error desconocido llamando a Mercado Pago."
    );
  } finally {
    clearTimeout(timeout);
  }
}

export interface PlanCreado {
  id: string;
  initPoint: string | null;
}

/**
 * Crea un preapproval_plan nuevo para un dueño puntual, a un monto fijo
 * mensual. Se llama tanto al habilitar la suscripción por primera vez
 * como al EDITAR el monto -- los planes de Mercado Pago no se editan
 * in-place, así que "editar el monto" es siempre "crear un plan nuevo"
 * (el viejo queda huérfano en MP, inofensivo, nadie más lo usa).
 *
 * `reason` es el texto que el dueño ve en el checkout de MP y en sus
 * resúmenes de tarjeta -- tiene que ser clarísimo de qué se trata.
 */
export async function crearPlanSuscripcion(
  reason: string,
  montoMensual: number,
  backUrl: string
): Promise<PlanCreado> {
  const data = (await mpFetch("/preapproval_plan", {
    method: "POST",
    body: {
      reason,
      back_url: backUrl,
      auto_recurring: {
        frequency: 1,
        frequency_type: "months",
        transaction_amount: Number(montoMensual.toFixed(2)),
        currency_id: "ARS",
      },
    },
  })) as { id?: string; init_point?: string };

  if (!data?.id) {
    throw new MercadoPagoSuscripcionError("Mercado Pago no devolvió un id de plan.");
  }

  return { id: data.id, initPoint: data.init_point ?? null };
}

export interface PreapprovalInfo {
  id: string;
  status: string; // "pending" | "authorized" | "paused" | "cancelled"
  planId: string | null;
}

/** Trae el estado actual de una suscripción (preapproval) puntual. */
export async function obtenerPreapproval(preapprovalId: string): Promise<PreapprovalInfo> {
  const data = (await mpFetch(`/preapproval/${preapprovalId}`)) as {
    id: string;
    status: string;
    preapproval_plan_id?: string | null;
  };
  return { id: data.id, status: data.status, planId: data.preapproval_plan_id ?? null };
}

/**
 * Cancela una suscripción (preapproval) YA AUTORIZADA en Mercado Pago --
 * a partir de acá MP deja de cobrarle al dueño. Es lo que usa el botón
 * "Cancelar cobro" de /admin/usuarios, para cuando un dueño pide dar de
 * baja. A propósito esto es independiente del gate `habilitado`: cancelar
 * el cobro no le saca el acceso al panel a nadie, eso lo decide Gonzalo
 * aparte con el otro botón.
 */
export async function cancelarPreapproval(preapprovalId: string): Promise<void> {
  await mpFetch(`/preapproval/${preapprovalId}`, {
    method: "PUT",
    body: { status: "cancelled" },
  });
}

/**
 * Busca TODAS las preapproval (suscripciones autorizadas o pendientes)
 * que apunten a un plan dado -- se usa en el webhook para encontrar a
 * qué dueño corresponde una notificación cuando todavía no guardamos el
 * mp_preapproval_id (primera vez que el dueño autoriza).
 */
export async function buscarPreapprovalsDePlan(planId: string): Promise<PreapprovalInfo[]> {
  const data = (await mpFetch(
    `/preapproval/search?preapproval_plan_id=${encodeURIComponent(planId)}`
  )) as { results?: Array<{ id: string; status: string; preapproval_plan_id?: string | null }> };

  return (data.results ?? []).map((r) => ({
    id: r.id,
    status: r.status,
    planId: r.preapproval_plan_id ?? null,
  }));
}
