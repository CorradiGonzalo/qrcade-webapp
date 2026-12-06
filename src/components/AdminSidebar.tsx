"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { logoutAction } from "@/lib/actions/auth";

const LINKS = [
  { href: "/admin/equipos", label: "Equipos", icon: "🔒" },
  { href: "/admin/firmware", label: "Firmware", icon: "📦" },
  { href: "/admin/usuarios", label: "Usuarios", icon: "👥" },
];

export function AdminSidebar({
  displayName,
}: {
  displayName: string;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  // Cerrar el drawer mobile al cambiar de página.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  return (
    <>
      {/* Barra superior — sólo en mobile, reemplaza al sidebar fijo */}
      <div className="flex items-center justify-between border-b border-line bg-sidebar px-4 py-3 md:hidden">
        <div className="flex items-center gap-2.5">
          <Image src="/nexoqr-mark.png" alt="" width={26} height={26} />
          <div className="text-[15px] font-bold tracking-tight">NexoQR</div>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Abrir menú"
          className="rounded-lg border border-line-soft bg-surface-2 px-3 py-2 text-sm text-ink"
        >
          ☰
        </button>
      </div>

      {open && (
        <div
          className="fixed inset-0 z-40 bg-black/60 md:hidden"
          onClick={() => setOpen(false)}
        />
      )}

      <div
        className={`fixed inset-y-0 left-0 z-50 flex w-[236px] shrink-0 -translate-x-full flex-col border-r border-line bg-sidebar p-[18px] pt-6 transition-transform duration-200 md:relative md:z-auto md:translate-x-0 ${
          open ? "translate-x-0" : ""
        }`}
      >
        <div className="mb-9 flex items-center gap-2.5 px-1.5">
          <Image src="/nexoqr-mark.png" alt="" width={30} height={30} />
          <div className="text-[17px] font-bold tracking-tight">NexoQR</div>
        </div>

        <div className="mb-2 px-2.5 text-[11px] font-bold tracking-wide text-ink-faint">
          CONTROL
        </div>
        <nav className="mb-5 space-y-1">
          {LINKS.map((link) => {
            const active = pathname.startsWith(link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                className={`block rounded-lg px-3 py-2.5 text-[13px] font-semibold transition ${
                  active
                    ? "bg-brand-soft text-ink"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                {link.icon} {link.label}
              </Link>
            );
          })}
        </nav>

        <div className="mt-auto rounded-[10px] border border-line-soft bg-surface-2 p-3">
          <div className="text-xs font-semibold text-ink">{displayName}</div>
          <div className="mb-2 text-[11px] text-ink-faint">Administrador</div>
          <form action={logoutAction}>
            <button
              type="submit"
              className="text-[11px] font-semibold text-ink-faint hover:text-ink"
            >
              Cerrar sesión
            </button>
          </form>
        </div>
      </div>
    </>
  );
}
