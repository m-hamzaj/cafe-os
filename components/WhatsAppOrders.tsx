"use client";

import { useCallback, useEffect, useState } from "react";
import type { WhatsAppOrder } from "@/lib/types";

// New WhatsApp orders should show up without anyone refreshing the page.
const REFRESH_MS = 15_000;

function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** The current list, or null if it couldn't be loaded (the last list stays on screen). */
async function fetchOrders(): Promise<WhatsAppOrder[] | null> {
  try {
    const res = await fetch("/api/whatsapp-orders", { cache: "no-store" });
    return res.ok ? ((await res.json()).orders ?? []) : null;
  } catch {
    return null;
  }
}

function minutesAgo(iso: string): number {
  return Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
}

export default function WhatsAppOrders() {
  const [orders, setOrders] = useState<WhatsAppOrder[] | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [confirmCancelId, setConfirmCancelId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const latest = await fetchOrders();
    if (latest) setOrders(latest);
  }, []);

  useEffect(() => {
    let active = true;
    async function refresh() {
      const latest = await fetchOrders();
      if (active && latest) setOrders(latest);
    }
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  async function act(order: WhatsAppOrder, action: "pay" | "cancel", paymentMethod?: "cash" | "card") {
    setBusyId(order.id);
    setError(null);
    try {
      const res = await fetch(`/api/whatsapp-orders/${order.id}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "pay" ? { paymentMethod } : {}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(data.error ?? "Something went wrong. Try again.");
      setConfirmCancelId(null);
      await load();
    } finally {
      setBusyId(null);
    }
  }

  if (orders === null) {
    return <p className="p-6 text-sm text-muted">Loading WhatsApp orders…</p>;
  }

  const open = orders.filter((o) => o.status === "open");
  const closed = orders.filter((o) => o.status !== "open");

  return (
    <div className="mx-auto w-full max-w-3xl p-4 sm:p-6">
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold text-ink">WhatsApp orders</h1>
        <span className="text-sm text-muted">{open.length} waiting</span>
      </div>
      <p className="mb-5 text-sm text-muted">
        Cash on delivery. An order only uses stock and counts as a sale once it&apos;s marked paid.
      </p>
      {error && <p className="mb-4 text-sm font-medium text-warn">{error}</p>}

      {open.length === 0 ? (
        <p className="mb-8 rounded-xl border border-line bg-surface p-6 text-center text-sm text-muted">
          No WhatsApp orders waiting.
        </p>
      ) : (
        <ul className="mb-8 flex flex-col gap-4">
          {open.map((o) => (
            <li key={o.id} className="rounded-xl border border-line bg-surface p-4">
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-semibold text-ink">
                  #{o.id} · {o.customerName}
                </p>
                <p className="text-sm text-muted">
                  {formatTime(o.createdAt)} · {minutesAgo(o.createdAt)} min ago
                </p>
              </div>
              <ul className="mb-3 text-sm text-ink">
                {o.lines.map((l, i) => (
                  <li key={i}>
                    {l.quantity} × {l.name}
                    {l.optionNames.length > 0 && <span className="text-muted"> ({l.optionNames.join(", ")})</span>}
                  </li>
                ))}
              </ul>
              {o.note && (
                <p className="mb-3 rounded-lg bg-bg px-3 py-2 text-sm text-ink">
                  <span className="font-medium">Note:</span> {o.note}
                </p>
              )}
              <p className="text-sm text-muted">{o.deliveryAddress}</p>
              <p className="mb-3 text-sm text-muted">{o.customerPhone.replace(/^sim:/, "demo chat: ")}</p>
              <p className="mb-4 text-sm text-ink">
                Food {formatCents(o.subtotalCents)} + delivery {formatCents(o.deliveryFeeCents)} ={" "}
                <span className="font-semibold">collect {formatCents(o.totalCents)}</span>
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  disabled={busyId === o.id}
                  onClick={() => act(o, "pay", "cash")}
                  className="min-h-10 rounded-lg bg-accent px-4 text-sm font-medium text-accent-ink disabled:opacity-40"
                >
                  Paid · cash
                </button>
                <button
                  disabled={busyId === o.id}
                  onClick={() => act(o, "pay", "card")}
                  className="min-h-10 rounded-lg border border-line px-4 text-sm font-medium text-ink disabled:opacity-40"
                >
                  Paid · card
                </button>
                {confirmCancelId === o.id ? (
                  <button
                    disabled={busyId === o.id}
                    onClick={() => act(o, "cancel")}
                    className="min-h-10 rounded-lg border border-warn px-4 text-sm font-medium text-warn disabled:opacity-40"
                  >
                    Yes, cancel #{o.id}
                  </button>
                ) : (
                  <button
                    disabled={busyId === o.id}
                    onClick={() => setConfirmCancelId(o.id)}
                    className="min-h-10 rounded-lg px-4 text-sm text-muted hover:text-ink disabled:opacity-40"
                  >
                    Cancel order
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {closed.length > 0 && (
        <>
          <h2 className="mb-3 text-sm font-semibold text-muted">Closed today</h2>
          <ul className="flex flex-col gap-2">
            {closed.map((o) => (
              <li key={o.id} className="flex flex-wrap justify-between gap-2 border-b border-line pb-2 text-sm">
                <span className="text-ink">
                  #{o.id} · {o.customerName} · {formatCents(o.totalCents)}
                </span>
                <span className={o.status === "paid" ? "text-good" : "text-muted"}>
                  {o.status === "paid" ? `Paid (${o.paymentMethod})` : "Cancelled"}
                  {o.closedAt && ` · ${formatTime(o.closedAt)}`}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
