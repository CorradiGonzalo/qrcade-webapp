"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export interface MiSuscripcion {
  habilitado: boolean;
  monto: number | null;
  estado_pago: string;
}

/**
 * Lo que un DUEÑO ve de su propia suscripción -- ver migración 0021.
 * Usa el cliente admin porque la RLS de app_suscripciones es
 * solo-admin (igual que el patrón de requireOperator con devices), pero
 * acá SIEMPRE filtra por el uid del propio caller, nunca por un id que
 * venga de afuera -- no hay forma de que un dueño vea la fila de otro.
 *
 * Si no hay ninguna fila todavía (Gonzalo nunca tocó nada para este
 * dueño), `habilitado: true` -- ver el comentario en la migración 0021
 * sobre por qué el default es "no bloqueado".
 */
export async function obtenerMiSuscripcionAction(): Promise<MiSuscripcion> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("No autenticado.");

  const admin = createAdminClient();
  const { data } = await admin
    .from("app_suscripciones")
    .select("habilitado, monto, estado_pago")
    .eq("owner_id", user.id)
    .maybeSingle();

  return {
    habilitado: data?.habilitado ?? true,
    monto: data?.monto ?? null,
    estado_pago: data?.estado_pago ?? "sin_configurar",
  };
}
