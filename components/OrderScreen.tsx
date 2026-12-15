"use client";

import { useEffect, useMemo, useState } from "react";
import OptionPicker from "@/components/OptionPicker";
import { categoryColors } from "@/lib/category-colors";
import type { MenuItemWithOptions, MenuOption } from "@/lib/types";

interface CartLine {
  // The same item with different options is a separate line.
  key: string;
  menuItemId: number;
  optionIds: number[];
  optionNames: string[];
  name: string;
  priceCents: number;
  quantity: number;
}

// How quickly an open counter notices the owner changing the menu, such as
// marking an option out of stock.
const MENU_REFRESH_MS = 30_000;

function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export default function OrderScreen() {
  const [menu, setMenu] = useState<MenuItemWithOptions[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  // An id, not the item, so an open picker sees stock changes as they arrive.
  const [pickingId, setPickingId] = useState<number | null>(null);
  const picking = menu.find((m) => m.id === pickingId);
  const [category, setCategory] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastOrderTotal, setLastOrderTotal] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    async function loadMenu() {
      try {
        const res = await fetch("/api/menu");
        if (!res.ok) return;
        const data = await res.json();
        if (active) setMenu(data.items ?? []);
      } catch {
        // Keep showing the last menu; a failed refresh shouldn't empty the
        // screen mid-shift. The next interval tries again.
      }
    }
    loadMenu();
    const timer = setInterval(loadMenu, MENU_REFRESH_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  const categories = useMemo(() => Array.from(new Set(menu.map((m) => m.category))), [menu]);
  const colors = useMemo(() => categoryColors(categories), [categories]);
  const visibleItems = useMemo(
    () => menu.filter((m) => (category ? m.category === category : true)),
    [menu, category]
  );
  const totalCents = cart.reduce((sum, l) => sum + l.priceCents * l.quantity, 0);

  function addToCart(item: MenuItemWithOptions, selected: MenuOption[]) {
    setLastOrderTotal(null);
    const optionIds = selected.map((o) => o.id).sort((a, b) => a - b);
    const key = `${item.id}:${optionIds.join(",")}`;
    setCart((prev) => {
      const existing = prev.find((l) => l.key === key);
      if (existing) {
        return prev.map((l) => (l.key === key ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [
        ...prev,
        {
          key,
          menuItemId: item.id,
          optionIds,
          optionNames: selected.map((o) => o.name),
          name: item.name,
          priceCents: Math.max(0, selected.reduce((sum, o) => sum + o.priceDeltaCents, item.priceCents)),
          quantity: 1,
        },
      ];
    });
  }

  function tapItem(item: MenuItemWithOptions) {
    if (item.optionGroups.length > 0) setPickingId(item.id);
    else addToCart(item, []);
  }

  async function setOptionStock(optionId: number, isAvailable: boolean, acrossMenu: boolean): Promise<boolean> {
    let changedIds: Set<number>;
    try {
      const res = await fetch(`/api/menu/options/${optionId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isAvailable, acrossMenu }),
      });
      if (!res.ok) return false;
      const body: { optionIds: number[] } = await res.json();
      changedIds = new Set(body.optionIds);
    } catch {
      return false;
    }
    setMenu((prev) =>
      prev.map((item) => ({
        ...item,
        optionGroups: item.optionGroups.map((group) => ({
          ...group,
          options: group.options.map((o) => (changedIds.has(o.id) ? { ...o, isAvailable } : o)),
        })),
      }))
    );
    return true;
  }

  function changeQuantity(key: string, delta: number) {
    setCart((prev) =>
      prev
        .map((l) => (l.key === key ? { ...l, quantity: l.quantity + delta } : l))
        .filter((l) => l.quantity > 0)
    );
  }

  async function submit(paymentMethod: "cash" | "card") {
    if (cart.length === 0) return;
    setSubmitting(true);
    setError(null);
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lines: cart.map((l) => ({ menuItemId: l.menuItemId, quantity: l.quantity, optionIds: l.optionIds })),
        paymentMethod,
      }),
    });
    setSubmitting(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Could not complete the order.");
      return;
    }
    const body = await res.json();
    setLastOrderTotal(body.totalCents);
    setCart([]);
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden lg:flex-row">
      {/* Menu grid */}
      <div className="flex flex-1 flex-col overflow-hidden">
        <div className="flex gap-2 overflow-x-auto border-b border-line px-4 py-3">
          <button
            onClick={() => setCategory(null)}
            className={`shrink-0 rounded-full px-4 py-2 text-sm font-medium ${
              category === null ? "bg-accent text-accent-ink" : "bg-surface text-muted"
            }`}
          >
            All
          </button>
          {categories.map((c) => (
            <button
              key={c}
              onClick={() => setCategory(c)}
              className={`flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-sm font-medium ${
                category === c ? "bg-accent text-accent-ink" : "bg-surface text-muted"
              }`}
            >
              <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: colors.get(c) }} />
              {c}
            </button>
          ))}
        </div>

        <div className="grid flex-1 auto-rows-max grid-cols-2 gap-3 overflow-y-auto p-4 sm:grid-cols-3 lg:grid-cols-4">
          {visibleItems.map((item) => {
            const color = colors.get(item.category);
            return (
              <button
                key={item.id}
                onClick={() => tapItem(item)}
                style={{
                  backgroundColor: `color-mix(in srgb, ${color} 26%, var(--surface))`,
                  borderColor: `color-mix(in srgb, ${color} 60%, var(--line))`,
                }}
                className="relative flex flex-col items-start gap-1 overflow-hidden rounded-[1.5rem] border p-4 text-left transition-transform active:scale-95"
              >
                <svg aria-hidden viewBox="0 0 40 40" className="pointer-events-none absolute -top-2 -right-2 h-14 w-14 opacity-40">
                  <path d="M6 40V20a14 14 0 0 1 28 0v20" fill="none" stroke={color} strokeWidth="3" />
                  <circle cx="20" cy="22" r="6" fill={color} />
                </svg>
                <span aria-hidden className="mb-1 h-1 w-8 rounded-full" style={{ backgroundColor: color }} />
                <span className="font-display text-lg font-medium text-ink">{item.name}</span>
                <span className="text-sm text-muted">
                  {formatCents(item.priceCents)}
                  {item.optionGroups.length > 0 && " · options"}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Cart */}
      <div className="flex w-full shrink-0 flex-col border-t border-line bg-surface lg:w-80 lg:border-t-0 lg:border-l">
        <div className="max-h-48 overflow-y-auto p-4 lg:max-h-none lg:flex-1">
          {cart.length === 0 ? (
            <p className="text-sm text-muted">Tap a menu item to start an order.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {cart.map((l) => (
                <li key={l.key} className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">{l.name}</p>
                    {l.optionNames.length > 0 && <p className="text-xs text-ink">{l.optionNames.join(", ")}</p>}
                    <p className="text-xs text-muted">{formatCents(l.priceCents)} each</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      onClick={() => changeQuantity(l.key, -1)}
                      className="h-7 w-7 rounded-full border border-line text-ink"
                    >
                      −
                    </button>
                    <span className="w-4 text-center text-sm text-ink">{l.quantity}</span>
                    <button
                      onClick={() => changeQuantity(l.key, 1)}
                      className="h-7 w-7 rounded-full border border-line text-ink"
                    >
                      +
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="border-t border-line p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-sm text-muted">Total</span>
            <span className="font-display text-2xl font-semibold text-ink">{formatCents(totalCents)}</span>
          </div>

          {error && <p className="mb-2 text-sm font-medium text-warn">{error}</p>}
          {lastOrderTotal !== null && (
            <p className="mb-2 text-sm font-medium text-good">Order complete: {formatCents(lastOrderTotal)}</p>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => submit("cash")}
              disabled={cart.length === 0 || submitting}
              className="rounded-xl bg-accent py-3 font-medium text-accent-ink disabled:opacity-40"
            >
              Cash
            </button>
            <button
              onClick={() => submit("card")}
              disabled={cart.length === 0 || submitting}
              className="rounded-xl border border-accent py-3 font-medium text-accent disabled:opacity-40"
            >
              Card
            </button>
          </div>
        </div>
      </div>

      {picking && (
        <OptionPicker
          key={picking.id}
          item={picking}
          menu={menu}
          onAdd={(selected) => {
            addToCart(picking, selected);
            setPickingId(null);
          }}
          onClose={() => setPickingId(null)}
          onSetStock={setOptionStock}
        />
      )}
    </div>
  );
}
