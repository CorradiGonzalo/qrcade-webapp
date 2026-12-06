"use client";

import { useState, useTransition } from "react";
import {
  setMontoSuscripcionAction,
  toggleHabilitadoSuscripcionAction,
  cancelarCobroSuscripcionAction,
} from "@/lib/actions/admin";

const ESTADO_LABELS: Record<string, { texto: string; clase: string }> = {
  sin_configurar: { texto: "Sin configurar", clase: "text-ink-faint" },
  pendiente: { texto: "Esperando que autorice", clase: "text-warn" },
  autorizada: { texto: "Autorizada ✓", clase: "text-ok" },
  pausada: { texto: "Pausada en MP", clase: "text-warn" },
  cancelada: { texto: "Cancelada en MP", clase: "text-danger" },
};

/**
 * Fila de "Suscripción" para un dueño en /admin/usuarios -- ver
 * migración 0021. Dos controles INDEPENDIENTES a propósito:
 *
 * 1. El toggle Habilitar/Deshabilitar es el gate REAL del panel de ese
 *    dueño -- 100% manual, no depende de nada de Mercado Pago.
 * 2. El monto + "Generar link de pago" sólo arma (o re-arma, si lo
 *    editás) la suscripción en Mercado Pago -- el estado que muestra
 *    abajo (estado_pago) es puramente informativo, para que decidas vos
 *    si habilitar/deshabilitar, nunca lo hace solo.
 */
export function SuscripcionUsuarioRow({
  ownerId,
  nombreDueño,
  inicial,
}: {
  ownerId: string;
  nombreDueño: string;
  inicial: {
    habilitado: boolean;
    monto: number | null;
    estado_pago: string;
    mp_preapproval_id?: string | null;
  };
}) {
  const [pending, startTransition] = useTransition();
  const [habilitado, setHabilitado] = useState(inicial.habilitado);
  const [estadoPago, setEstadoPago] = useState(inicial.estado_pago);
  const [preapprovalId, setPreapprovalId] = useState(inicial.mp_preapproval_id ?? null);
  const [monto, setMonto] = useState(inicial.monto ? String(inicial.monto) : "");
  const [error, setError] = useState<string | null>(null);
  const [initPoint, setInitPoint] = useState<string | null>(null);
  const [confirmandoCancelacion, setConfirmandoCancelacion] = useState(false);

  function toggle() {
    setError(null);
    const nuevo = !habilitado;
    startTransition(async () => {
      try {
        await toggleHabilitadoSuscripcionAction(ownerId, nuevo);
        setHabilitado(nuevo);
      } catch (err) {
        setError(err instanceof Error ? err.message : "No se pudo actualizar.");
      }
    });
  }

  function guardarMonto() {
    setError(null);
    setInitPoint(null);
    const num = Number(monto.replace(",", "."));
    if (!Number.isFinite(num) || num <= 0) {
      setError("Ingresá un monto válido.");
      return;
    }
    startTransition(async () => {
      try {
        const { initPoint } = await setMontoSuscripcionAction(ownerId, num, nombreDueño);
        setEstadoPago("pendiente");
        setPreapprovalId(null); // plan nuevo -- recién hay preapproval cuando el dueño autorice de nuevo
        setInitPoint(initPoint);
      } catch (err) {
        setError(err instanceof Error ? err.message : "No se pudo generar el plan.");
      }
    });
  }

  function cancelarCobro() {
    if (!confirmandoCancelacion) {
      setConfirmandoCancelacion(true);
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        await cancelarCobroSuscripcionAction(ownerId);
        setEstadoPago("cancelada");
        setPreapprovalId(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "No se pudo cancelar el cobro.");
      } finally {
        setConfirmandoCancelacion(false);
      }
    });
  }

  const estadoInfo = ESTADO_LABELS[estadoPago] ?? ESTADO_LABELS.sin_configurar;

  return (
    <div className="mt-2 rounded-lg border border-line-soft bg-surface-2 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-ink-muted">
          Suscripción de la app
        </span>
        <button
          disabled={pending}
          onClick={toggle}
          className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50 ${
            habilitado
              ? "border-[#6b2323] bg-danger-bg text-danger"
              : "border-line-soft bg-ok-bg text-ok"
          }`}
        >
          {habilitado ? "Deshabilitar panel" : "Habilitar panel"}
        </button>
      </div>

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div>
          <span className="text-ink-faint">Estado de pago: </span>
          <span className={`font-semibold ${estadoInfo.clase}`}>{estadoInfo.texto}</span>
        </div>
        {preapprovalId && (
          <button
            disabled={pending}
            onClick={cancelarCobro}
            className="rounded-md border border-[#6b2323] bg-danger-bg px-2.5 py-1 text-[11px] font-semibold text-danger disabled:opacity-50"
          >
            {confirmandoCancelacion ? "¿Seguro? Confirmar" : "Cancelar cobro"}
          </button>
        )}
      </div>
      {confirmandoCancelacion && (
        <p className="mb-2 text-[11px] text-ink-faint">
          Esto cancela el cobro recurrente en Mercado Pago para {nombreDueño} (no toca su acceso al panel). Volvé a
          hacer clic para confirmar.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input
          value={monto}
          onChange={(e) => setMonto(e.target.value)}
          placeholder="Monto mensual ($)"
          inputMode="decimal"
          className="w-36 rounded-lg border border-line-soft bg-surface px-2.5 py-1.5 text-xs outline-none focus:border-brand"
        />
        <button
          disabled={pending}
          onClick={guardarMonto}
          className="rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
        >
          {inicial.monto ? "Editar monto" : "Generar link de pago"}
        </button>
      </div>

      {initPoint && (
        <div className="mt-2 rounded-lg border border-info-line bg-info-bg p-2.5 text-[11px]">
          <div className="mb-1 font-semibold text-info">
            Link para que {nombreDueño} autorice el cobro:
          </div>
          <a
            href={initPoint}
            target="_blank"
            rel="noreferrer"
            className="break-all text-info underline"
          >
            {initPoint}
          </a>
        </div>
      )}

      {error && <p className="mt-2 text-[11px] font-medium text-danger">{error}</p>}
    </div>
  );
}
