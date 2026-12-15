import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import OwnerLogoutButton from "@/components/OwnerLogoutButton";
import OwnerNav from "@/components/OwnerNav";
import { RustWordmark } from "@/components/RustBrand";

export default async function OwnerLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.role !== "owner") redirect("/counter");

  return (
    <div className="rust-wash flex min-h-full flex-1 flex-col">
      <header className="sticky top-0 z-[var(--z-sticky-nav)] flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-line bg-bg/80 px-4 py-3 backdrop-blur-md sm:px-6">
        <div className="flex flex-wrap items-center gap-x-8 gap-y-2">
          <RustWordmark />
          <OwnerNav />
        </div>
        <div className="flex shrink-0 items-center gap-3 text-sm text-muted">
          <span className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-clay/50 font-display font-semibold text-brand">
              {session.name.charAt(0).toUpperCase()}
            </span>
            {session.name}
          </span>
          <OwnerLogoutButton />
        </div>
      </header>
      <main className="flex-1 px-6 py-8">{children}</main>
    </div>
  );
}
