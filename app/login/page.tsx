"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { RustPoster, RustWordmark, BeanSprig } from "@/components/RustBrand";

interface StaffSummary {
  id: number;
  name: string;
  role: "owner" | "cashier";
}

export default function LoginPage() {
  const router = useRouter();
  const [staff, setStaff] = useState<StaffSummary[]>([]);
  const [selected, setSelected] = useState<StaffSummary | null>(null);
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    fetch("/api/auth/staff")
      .then((r) => r.json())
      .then((data) => setStaff(data.staff ?? []));
  }, []);

  function pressDigit(d: string) {
    setError(null);
    setPin((p) => (p.length < 4 ? p + d : p));
  }

  async function submit() {
    if (!selected || pin.length < 4) return;
    setSubmitting(true);
    setError(null);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ staffId: selected.id, pin }),
    });
    setSubmitting(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Incorrect PIN.");
      setPin("");
      return;
    }
    const body = await res.json();
    router.push(body.role === "owner" ? "/owner" : "/counter");
  }

  if (!selected) {
    return (
      <LoginShell>
        <div className="flex flex-col items-center gap-2 text-center">
          <p className="font-display text-sm italic text-accent">Good to see you</p>
          <h1 className="font-display mx-auto text-4xl font-semibold text-ink">Who&apos;s working?</h1>
          <BeanSprig className="mt-2 h-5 w-28" />
        </div>
        <div className="grid w-full max-w-md grid-cols-2 gap-4">
          {staff.map((s) => (
            <button
              key={s.id}
              onClick={() => setSelected(s)}
              className="group flex flex-col items-center gap-3 rounded-[1.75rem] border border-line bg-surface px-4 py-6 text-center transition-all hover:-translate-y-1 hover:border-accent"
            >
              <span className="flex h-14 w-14 items-center justify-center rounded-t-full rounded-b-xl bg-brand font-display text-2xl font-semibold text-accent-ink transition-colors group-hover:bg-accent">
                {s.name.charAt(0).toUpperCase()}
              </span>
              <span className="text-lg font-medium text-ink">{s.name}</span>
              {s.name.toLowerCase() !== s.role && (
                <span className="text-xs uppercase tracking-[0.14em] text-muted">{s.role}</span>
              )}
            </button>
          ))}
        </div>
      </LoginShell>
    );
  }

  return (
    <LoginShell>
      <button onClick={() => { setSelected(null); setPin(""); setError(null); }} className="text-sm text-muted hover:text-ink">
        &larr; Not {selected.name}?
      </button>
      <h1 className="font-display mx-auto text-center text-3xl font-semibold text-ink">
        Enter PIN for <span className="italic text-brand">{selected.name}</span>
      </h1>

      <div className="flex gap-3">
        {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
          <div
            key={i}
            className={`h-4 w-4 rounded-full border-2 border-brand ${i < pin.length ? "bg-brand" : "bg-transparent"}`}
          />
        ))}
      </div>

      {error && <p className="text-sm font-medium text-warn">{error}</p>}

      <div className="grid grid-cols-3 gap-3">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"].map((d, i) =>
          d === "" ? (
            <div key={i} />
          ) : (
            <button
              key={i}
              onClick={() => (d === "⌫" ? setPin((p) => p.slice(0, -1)) : pressDigit(d))}
              className="h-16 w-16 rounded-full border border-line bg-surface font-display text-2xl font-medium text-ink transition-colors hover:border-accent hover:bg-clay/30 active:scale-95"
            >
              {d}
            </button>
          )
        )}
      </div>

      <button
        onClick={submit}
        disabled={pin.length < 4 || submitting}
        className="mt-2 rounded-full bg-brand px-12 py-3 font-medium text-accent-ink transition-all hover:bg-accent disabled:opacity-40"
      >
        {submitting ? "Checking..." : "Log in"}
      </button>
    </LoginShell>
  );
}

/** Split screen: the RUST poster on the left (wide screens), the form on the right. */
function LoginShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="rust-wash flex min-h-full flex-1">
      <aside className="relative hidden w-[42%] max-w-xl overflow-hidden lg:block">
        <RustPoster className="absolute inset-0 h-full w-full" />
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#2e1b17]/70 to-transparent p-10 pt-24">
          <p className="font-display text-5xl font-bold tracking-[0.2em] text-[#fbf6ee]">RUST</p>
          <p className="font-display mt-1 text-lg italic text-[#f1e6d6]">coffee shop &middot; slow roasted, warmly poured</p>
        </div>
      </aside>
      <div className="flex flex-1 flex-col items-center justify-center gap-6 px-6 py-12">
        <div className="mb-4 lg:hidden">
          <RustWordmark size={44} />
        </div>
        {children}
      </div>
    </main>
  );
}
