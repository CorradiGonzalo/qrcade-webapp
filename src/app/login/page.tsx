import Image from "next/image";
import { LoginForm } from "@/components/LoginForm";

export default function LoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-bg px-4">
      <div className="w-full max-w-[420px] rounded-[20px] border border-line-soft bg-surface p-10 shadow-2xl">
        <div className="mb-2 flex items-center gap-2.5">
          <Image src="/nexoqr-mark.png" alt="" width={34} height={34} />
          <div className="text-xl font-bold tracking-tight text-ink">
            NexoQR
          </div>
        </div>
        <p className="mb-8 text-sm text-ink-muted">
          Panel de administración de máquinas
        </p>

        <LoginForm />
      </div>
    </main>
  );
}
