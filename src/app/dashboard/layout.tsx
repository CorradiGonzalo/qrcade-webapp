import { redirect } from "next/navigation";
import { requireActiveUser } from "@/lib/supabase/auth";
import { obtenerMiSuscripcionAction } from "@/lib/actions/suscripcion";
import { logoutAction } from "@/lib/actions/auth";
import { UserSidebar } from "@/components/UserSidebar";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { profile } = await requireActiveUser();

  if (profile.role === "admin") redirect("/admin/equipos");
  if (profile.role === "operador") redirect("/operador");

  // Suscripción de la app (lo que QRcade le cobra al DUEÑO) — ver
  // migración 0021. A propósito el bloqueo se renderiza ACÁ DENTRO del
  // layout (en vez de un redirect a una página aparte) para no abrir la
  // puerta a un loop de redirects: esta misma ruta es la única que
  // envuelve TODO /dashboard/*, así que no hay ningún otro lugar al que
  // mandarlo que no termine pasando por acá de nuevo. Es 100% manual:
  // Gonzalo lo prende/apaga a mano desde /admin/usuarios, nunca
  // depende de si Mercado Pago dice que el pago falló o no.
  const suscripcion = await obtenerMiSuscripcionAction();

  if (!suscripcion.habilitado) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg px-4">
        <div className="w-full max-w-[420px] rounded-2xl border border-line bg-surface p-6 text-center">
          <h1 className="mb-2 text-lg font-bold">Acceso al panel desactivado</h1>
          <p className="text-sm text-ink-muted">
            Tu acceso al panel de QRcade está desactivado temporalmente.
            Tus máquinas siguen funcionando con total normalidad — esto
            sólo afecta a este panel. Contactanos para reactivarlo.
          </p>
          <form action={logoutAction} className="mt-6">
            <button className="text-xs text-ink-faint hover:text-ink hover:underline">
              Cerrar sesión
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-bg md:flex-row">
      <UserSidebar displayName={profile.display_name ?? profile.username} />
      <div className="min-w-0 flex-1 overflow-x-hidden px-4 py-5 sm:px-6 md:px-10 md:py-8">
        {children}
      </div>
    </div>
  );
}
