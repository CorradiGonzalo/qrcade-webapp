"use client";

import { useRouter, useSearchParams, usePathname } from "next/navigation";

/**
 * Filtro por monto para la sección de Ventas del detalle de una máquina.
 * A propósito NO son botones fijos: `montos` viene calculado en la
 * página a partir de lo que ESA máquina puntual tiene configurado (ver
 * dashboard/maquinas/[id]/page.tsx) — una cafetera típicamente tiene
 * hasta 2 (QR principal + QR de empleado) y una peluchera en modo combo
 * puede tener varios (uno por cada combo cargado). Si una máquina no
 * tiene ningún monto fijo configurado (p.ej. combos sin cargar todavía),
 * este filtro no se muestra.
 *
 * Igual que SalesPeriodFilter, el estado vive en la URL (?monto=...) y
 * se combina con el período sin pisarlo.
 */
export function SalesAmountFilter({
  montos,
  montoActivo,
}: {
  montos: number[];
  montoActivo: number | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  if (montos.length === 0) return null;

  function ir(monto: number | null) {
    const params = new URLSearchParams(searchParams.toString());
    if (monto === null) params.delete("monto");
    else params.set("monto", String(monto));
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
  }

  return (
    <div className="mb-4 flex flex-wrap items-center gap-1.5">
      <span className="text-[11px] text-ink-faint">Monto:</span>
      <button
        type="button"
        onClick={() => ir(null)}
        className={`rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
          montoActivo === null
            ? "bg-brand text-white"
            : "border border-line-soft bg-surface-2 text-ink-muted hover:text-ink"
        }`}
      >
        Todos
      </button>
      {montos.map((m) => (
        <button
          key={m}
          type="button"
          onClick={() => ir(m)}
          className={`rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
            montoActivo === m
              ? "bg-brand text-white"
              : "border border-line-soft bg-surface-2 text-ink-muted hover:text-ink"
          }`}
        >
          ${m}
        </button>
      ))}
    </div>
  );
}
