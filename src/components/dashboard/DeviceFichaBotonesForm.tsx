"use client";

import { useActionState, useTransition } from "react";
import {
  saveBotonFichaAction,
  quitarBotonFichaAction,
} from "@/lib/actions/devices";
import type { Device } from "@/lib/supabase/types";

type Slot = 1 | 2 | 3;

/**
 * "Botones de fichas" — hasta 3 QR de precio fijo, uno por botón, para
 * el menú de la pantalla externa de garra (ver migración 0022 y el
 * mockup aprobado). Mismo mecanismo que el QR oferta de cafetera (Store
 * → Caja → Orden de monto fijo), repetido en 3 slots fijos — a
 * diferencia de ese, acá NO hay PIN: los 3 botones son públicos, los ve
 * cualquiera que use la pantalla.
 *
 * Fijo en 3 a pedido explícito del dueño (no es una lista abierta como
 * los combos de monto abierto) — cada slot es su propio formulario
 * independiente para poder guardar/regenerar uno sin tocar los otros
 * dos.
 */
export function DeviceFichaBotonesForm({ device }: { device: Device }) {
  const localListo = Boolean(device.store_id && device.local_name);

  return (
    <div className="rounded-2xl border border-line bg-surface p-6">
      <div className="mb-1 text-sm font-bold">Botones de fichas (pantalla externa)</div>
      <p className="mb-4 text-xs text-ink-muted">
        Hasta 3 botones para el menú de la pantalla inalámbrica — cada
        uno con su propio precio. El cliente toca uno y le aparece el QR
        de ESE precio. Usan el mismo local que el QR principal (
        {device.local_name ?? "—"}).
      </p>

      {!localListo && (
        <div className="mb-4 rounded-lg border border-warn bg-warn-bg px-4 py-3 text-xs text-warn">
          ⚠ Primero guardá el QR principal (local y caja) más arriba —
          los botones reusan ese mismo local y todavía no está
          configurado.
        </div>
      )}

      <div className="space-y-4">
        <BotonRow slot={1} device={device} localListo={localListo} />
        <BotonRow slot={2} device={device} localListo={localListo} />
        <BotonRow slot={3} device={device} localListo={localListo} />
      </div>
    </div>
  );
}

function BotonRow({
  slot,
  device,
  localListo,
}: {
  slot: Slot;
  device: Device;
  localListo: boolean;
}) {
  const [state, formAction, pending] = useActionState(
    saveBotonFichaAction,
    undefined
  );
  const [quitando, startQuitar] = useTransition();

  const nombre = device[`boton${slot}_nombre`];
  const fichas = device[`boton${slot}_fichas`];
  const monto = device[`boton${slot}_monto`];
  const configurado = Boolean(nombre && monto);

  return (
    <div className="rounded-xl border border-line-soft bg-surface-2 p-4">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-xs font-bold text-ink-muted">Botón {slot}</span>
        {configurado && (
          <span className="text-[11px] font-semibold text-ok">
            QR armado ✓
          </span>
        )}
      </div>

      <form action={formAction} className="space-y-3">
        <input type="hidden" name="device_id" value={device.id} />
        <input type="hidden" name="slot" value={slot} />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="sm:col-span-1">
            <label className="mb-1.5 block text-[11px] font-semibold text-ink-muted">
              Nombre (en la pantalla)
            </label>
            <input
              name="nombre"
              defaultValue={nombre ?? ""}
              placeholder="ej: 1 ficha"
              disabled={!localListo}
              className="w-full rounded-lg border border-line-soft bg-surface px-3 py-2.5 text-sm text-ink outline-none focus:border-brand disabled:opacity-50"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-[11px] font-semibold text-ink-muted">
              Fichas
            </label>
            <input
              name="fichas"
              type="number"
              min="1"
              step="1"
              defaultValue={fichas ?? ""}
              placeholder="1"
              disabled={!localListo}
              className="w-full rounded-lg border border-line-soft bg-surface px-3 py-2.5 text-sm text-ink outline-none focus:border-brand disabled:opacity-50"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-[11px] font-semibold text-ink-muted">
              Monto
            </label>
            <div className="flex items-center rounded-lg border border-line-soft bg-surface px-3 py-2.5">
              <span className="mr-1 text-sm text-info">$</span>
              <input
                name="monto"
                type="number"
                step="0.01"
                min="0"
                defaultValue={monto ?? ""}
                placeholder="500"
                disabled={!localListo}
                className="w-full bg-transparent text-sm font-semibold text-ink outline-none disabled:opacity-50"
              />
            </div>
          </div>
        </div>

        {state?.error && (
          <p className="text-xs font-medium text-danger">{state.error}</p>
        )}
        {state?.ok && (
          <p className="text-xs font-medium text-ok">Guardado y aprovisionado ✓</p>
        )}

        <div className="flex gap-2">
          <button
            type="submit"
            disabled={pending || !localListo}
            className="flex-1 rounded-lg bg-brand py-2.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-60"
          >
            {pending
              ? "Aprovisionando…"
              : configurado
              ? "Guardar cambios"
              : "Guardar y generar QR"}
          </button>
          {configurado && (
            <button
              type="button"
              disabled={quitando}
              onClick={() => startQuitar(() => quitarBotonFichaAction(device.id, slot))}
              className="rounded-lg border border-line-soft px-4 py-2.5 text-xs font-semibold text-ink-muted disabled:opacity-50"
            >
              {quitando ? "Quitando…" : "Quitar"}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
