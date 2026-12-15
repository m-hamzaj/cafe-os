"use client";

import { useState } from "react";
import { COUNT_REASONS, WASTE_REASONS } from "@/lib/stock-reasons";
import { CAFE_TIMEZONE } from "@/lib/time";
import { formatCostCents, roundCost } from "@/lib/costs";
import { needsReorder, reorderPoint } from "@/lib/reorder";
import {
  defaultInputUnit,
  formatAmount,
  formatSignedAmount,
  formatStock,
  formatUnitCost,
  toInputValue,
  toStoredQuantity,
  unrecordedStock,
} from "@/lib/units";
import type { InventoryActivity, InventoryItem, StockAdjustment } from "@/lib/types";
import UnitSelect from "./UnitSelect";

type PanelKind = "waste" | "count" | "cost" | "reorder";
type Panel = { itemId: number; kind: PanelKind } | null;

// For the cost panel, amount is what was paid in dollars and quantity is how
// much of the ingredient that bought. The reorder panel reuses them for lead
// time and safety stock. inUnit is the unit the quantity (or, for waste and
// counts, the amount) is typed in: ml or L, g or kg.
const EMPTY_FORM = { amount: "", quantity: "", reason: "", note: "", inUnit: "" };

function formatQty(n: number): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function formatWhen(iso: string): string {
  // Fixed timezone so the server render and the browser agree.
  return new Date(iso).toLocaleString("en-US", {
    timeZone: CAFE_TIMEZONE,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function countedLabel(days: number | null): string {
  if (days === null) return "Never counted";
  if (days === 0) return "Counted today";
  if (days === 1) return "Counted yesterday";
  return `Counted ${days} days ago`;
}

export default function InventoryManager({
  initialItems,
  initialActivity,
  initialAdjustments,
  lookbackDays,
  usageRates,
  onOrder,
}: {
  initialItems: InventoryItem[];
  initialActivity: Record<number, InventoryActivity>;
  initialAdjustments: StockAdjustment[];
  lookbackDays: number;
  /** Daily usage per ingredient (sales plus logged waste), as of page load. */
  usageRates: Record<number, number>;
  /** Quantity on open purchase orders per ingredient. */
  onOrder: Record<number, number>;
}) {
  const [items, setItems] = useState(initialItems);
  const [activity, setActivity] = useState(initialActivity);
  const [adjustments, setAdjustments] = useState(initialAdjustments);
  const [restockAmount, setRestockAmount] = useState<Record<number, string>>({});
  const [restockUnit, setRestockUnit] = useState<Record<number, string>>({});
  const [newItem, setNewItem] = useState({ name: "", unit: "", threshold: "" });
  const [panel, setPanel] = useState<Panel>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function restock(item: InventoryItem) {
    const typed = Number(restockAmount[item.id]);
    if (!typed || typed <= 0) return;
    const amount = toStoredQuantity(typed, restockUnit[item.id] ?? defaultInputUnit(item.unit), item.unit);
    setError(null);
    const res = await fetch("/api/inventory/restock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ inventoryItemId: item.id, quantityAdded: amount }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Could not restock.");
      return;
    }
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, currentStock: i.currentStock + amount } : i)));
    setRestockAmount((prev) => ({ ...prev, [item.id]: "" }));
  }

  async function addItem() {
    setError(null);
    const res = await fetch("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: newItem.name,
        unit: newItem.unit,
        lowStockThreshold: Number(newItem.threshold) || 0,
      }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Could not add ingredient.");
      return;
    }
    const body = await res.json();
    setItems((prev) => [...prev, body.item]);
    setActivity((prev) => ({ ...prev, [body.item.id]: { wasted: 0, countVariance: 0, daysSinceCount: null } }));
    setNewItem({ name: "", unit: "", threshold: "" });
  }

  async function saveSettings(
    item: InventoryItem,
    settings: { unitCostCents?: number | null; leadTimeDays?: number | null; safetyStock?: number | null }
  ) {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/inventory/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "Could not save.");
        return;
      }
      setItems((prev) => prev.map((i) => (i.id === body.item.id ? body.item : i)));
      setPanel(null);
      setForm(EMPTY_FORM);
    } catch {
      setError("Could not save. Check the connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  function submitCost(item: InventoryItem) {
    const paid = Number(form.amount);
    const quantity = toStoredQuantity(Number(form.quantity), form.inUnit, item.unit);
    if (form.amount.trim() === "" || !Number.isFinite(paid) || paid < 0) {
      return setError("Enter what you paid, in dollars.");
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return setError(`Enter how much (${form.inUnit}) that bought.`);
    }
    saveSettings(item, { unitCostCents: roundCost((paid * 100) / quantity) });
  }

  // For the reorder panel, amount is the lead time in days and quantity is
  // the safety stock.
  function submitReorder(item: InventoryItem) {
    const lead = Number(form.amount);
    const safety = form.quantity.trim() === "" ? 0 : toStoredQuantity(Number(form.quantity), form.inUnit, item.unit);
    if (form.amount.trim() === "" || !Number.isFinite(lead) || lead < 0) {
      return setError("Enter how many days a delivery takes.");
    }
    if (!Number.isFinite(safety) || safety < 0) {
      return setError(`Enter the safety stock in ${form.inUnit}, or leave it empty for none.`);
    }
    saveSettings(item, { leadTimeDays: lead, safetyStock: safety });
  }

  function openPanel(itemId: number, kind: PanelKind) {
    setError(null);
    const item = items.find((i) => i.id === itemId);
    const unit = item?.unit ?? "";
    // Waste is usually small (a spilled 200 ml), so it's typed in ml/g; the
    // rest default to L/kg.
    const inUnit = kind === "waste" ? unit : defaultInputUnit(unit);
    // The reorder panel starts from the current settings, so a tweak doesn't
    // mean retyping both numbers.
    if (kind === "reorder" && item?.leadTimeDays !== null && item?.leadTimeDays !== undefined) {
      const safety = item.safetyStock ? toInputValue(item.safetyStock, unit) : { value: "", inputUnit: inUnit };
      setForm({ ...EMPTY_FORM, amount: String(item.leadTimeDays), quantity: safety.value, inUnit: safety.inputUnit });
    } else {
      setForm({ ...EMPTY_FORM, inUnit });
    }
    setPanel(panel?.itemId === itemId && panel.kind === kind ? null : { itemId, kind });
  }

  async function saveAdjustment(item: InventoryItem, kind: "waste" | "count") {
    if (form.amount.trim() === "") {
      setError(kind === "waste" ? "Enter how much was wasted." : "Enter what's on the shelf.");
      return;
    }
    const amount = toStoredQuantity(Number(form.amount), form.inUnit, item.unit);
    const payload =
      kind === "waste"
        ? { kind, inventoryItemId: item.id, quantity: amount, reason: form.reason || undefined, note: form.note }
        : { kind, inventoryItemId: item.id, countedStock: amount, reason: form.reason || undefined, note: form.note };

    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/inventory/adjustments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "Could not save.");
        return;
      }
      setItems((prev) => prev.map((i) => (i.id === body.item.id ? body.item : i)));
      setAdjustments((prev) => [body.adjustment, ...prev]);
      setActivity(body.activity);
      setPanel(null);
      setForm(EMPTY_FORM);
    } catch {
      setError("Could not save. Check the connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {error && <p className="text-sm font-medium text-warn">{error}</p>}

      <div className="rounded-2xl border border-line bg-surface p-5">
        <h2 className="mb-3 text-sm font-semibold text-muted">Add ingredient</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <input
            placeholder="Name (e.g. Oat milk)"
            value={newItem.name}
            onChange={(e) => setNewItem((p) => ({ ...p, name: e.target.value }))}
            className="rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink sm:col-span-2"
          />
          <input
            placeholder="Unit (e.g. ml)"
            value={newItem.unit}
            onChange={(e) => setNewItem((p) => ({ ...p, unit: e.target.value }))}
            className="rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink"
          />
          <input
            placeholder="Low-stock at"
            value={newItem.threshold}
            onChange={(e) => setNewItem((p) => ({ ...p, threshold: e.target.value }))}
            className="rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink"
          />
        </div>
        <button onClick={addItem} className="mt-3 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white">
          Add
        </button>
      </div>

      <div className="flex flex-col gap-3">
        {items.map((item) => {
          const low = item.currentStock <= item.lowStockThreshold;
          const stats = activity[item.id] ?? { wasted: 0, countVariance: 0, daysSinceCount: null };
          const open = panel?.itemId === item.id ? panel.kind : null;
          const counted =
            open === "count" && form.amount.trim() !== ""
              ? toStoredQuantity(Number(form.amount), form.inUnit, item.unit)
              : null;
          const difference = counted === null || Number.isNaN(counted) ? null : counted - item.currentStock;
          const showCountReason = difference !== null && Math.abs(difference) > 1e-9;
          const usage = usageRates[item.id] ?? 0;
          const point = reorderPoint(usage, item.leadTimeDays, item.safetyStock);
          const reorderNow = needsReorder(item.currentStock, point);
          const incoming = onOrder[item.id] ?? 0;
          const out = item.currentStock <= 0;
          const unrecorded = unrecordedStock(item.currentStock, item.unit);

          return (
            <div
              key={item.id}
              className={`rounded-2xl border px-4 py-3 ${low ? "border-warn bg-warn/5" : "border-line bg-surface"}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-ink">
                    {item.name}{" "}
                    {out ? (
                      <span className="ml-2 text-xs font-semibold text-warn">Out of stock</span>
                    ) : (
                      low && <span className="ml-2 text-xs font-semibold text-warn">Low stock</span>
                    )}
                    {reorderNow &&
                      (incoming > 0 ? (
                        <span className="ml-2 rounded-full bg-line px-2 py-0.5 text-xs font-semibold text-ink">On order</span>
                      ) : (
                        <span className="ml-2 rounded-full bg-warn px-2 py-0.5 text-xs font-semibold text-white">
                          Reorder now
                        </span>
                      ))}
                  </p>
                  <p className="text-sm text-muted">
                    {formatStock(item.currentStock, item.unit)} on hand · alert below{" "}
                    {formatAmount(item.lowStockThreshold, item.unit)}
                    {incoming > 0 && ` · ${formatAmount(incoming, item.unit)} on order`}
                  </p>
                  {unrecorded && (
                    <p className="text-xs text-warn">
                      {unrecorded} more was used than recorded. Add the restock you missed, or save a stock count.
                    </p>
                  )}
                  <p className="text-xs text-muted">
                    {countedLabel(stats.daysSinceCount)}
                    {stats.wasted > 0 && ` · ${formatAmount(stats.wasted, item.unit)} wasted`}
                    {stats.countVariance !== 0 && (
                      <span className={stats.countVariance < 0 ? "text-warn" : undefined}>
                        {` · counts ${formatSignedAmount(stats.countVariance, item.unit)}`}
                      </span>
                    )}
                    {(stats.wasted > 0 || stats.countVariance !== 0) && ` (${lookbackDays} days)`}
                  </p>
                  <p className="text-xs text-muted">
                    {item.unitCostCents === null ? (
                      <span className="text-warn">No cost set</span>
                    ) : (
                      <>
                        Cost {formatUnitCost(item.unitCostCents, item.unit)}
                        {item.currentStock > 0 &&
                          ` · stock worth ${formatCostCents(item.currentStock * item.unitCostCents)}`}
                      </>
                    )}
                  </p>
                  <p className="text-xs text-muted">
                    {point === null ? (
                      "No reorder point: set a lead time"
                    ) : (
                      <span className={reorderNow ? "text-warn" : undefined}>
                        Reorder at {formatAmount(point, item.unit)} ({formatAmount(usage, item.unit)}/day ×{" "}
                        {formatQty(item.leadTimeDays!)} {item.leadTimeDays === 1 ? "day" : "days"}
                        {item.safetyStock ? ` + ${formatAmount(item.safetyStock, item.unit)} safety` : ""})
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    step="any"
                    placeholder="Add"
                    aria-label={`Restock amount for ${item.name}`}
                    value={restockAmount[item.id] ?? ""}
                    onChange={(e) => setRestockAmount((prev) => ({ ...prev, [item.id]: e.target.value }))}
                    className="w-20 rounded-lg border border-line bg-bg px-2 py-1 text-right text-sm text-ink"
                  />
                  <UnitSelect
                    unit={item.unit}
                    value={restockUnit[item.id] ?? defaultInputUnit(item.unit)}
                    onChange={(u) => setRestockUnit((prev) => ({ ...prev, [item.id]: u }))}
                    label={`Restock unit for ${item.name}`}
                  />
                  <button onClick={() => restock(item)} className="rounded-lg bg-brand px-3 py-1.5 text-sm font-medium text-white">
                    Restock
                  </button>
                  <button
                    onClick={() => openPanel(item.id, "waste")}
                    aria-expanded={open === "waste"}
                    className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
                      open === "waste" ? "border-brand bg-brand/10 text-brand" : "border-line text-ink"
                    }`}
                  >
                    Waste
                  </button>
                  <button
                    onClick={() => openPanel(item.id, "count")}
                    aria-expanded={open === "count"}
                    className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
                      open === "count" ? "border-brand bg-brand/10 text-brand" : "border-line text-ink"
                    }`}
                  >
                    Count
                  </button>
                  <button
                    onClick={() => openPanel(item.id, "cost")}
                    aria-expanded={open === "cost"}
                    className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
                      open === "cost" ? "border-brand bg-brand/10 text-brand" : "border-line text-ink"
                    }`}
                  >
                    Cost
                  </button>
                  <button
                    onClick={() => openPanel(item.id, "reorder")}
                    aria-expanded={open === "reorder"}
                    className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
                      open === "reorder" ? "border-brand bg-brand/10 text-brand" : "border-line text-ink"
                    }`}
                  >
                    Reorder
                  </button>
                </div>
              </div>

              {open === "reorder" && (
                <div className="mt-3 flex flex-col gap-3 border-t border-line pt-3">
                  <p className="text-sm text-muted">
                    Reorder point = daily usage × days a delivery takes + safety stock. Usage is the last {lookbackDays}{" "}
                    days of sales plus logged waste: {formatAmount(usage, item.unit)} a day.
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <label className="flex flex-col gap-1 text-xs text-muted">
                      Delivery takes (days)
                      <input
                        type="number"
                        min={0}
                        step="any"
                        autoFocus
                        value={form.amount}
                        onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
                        className="rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs text-muted">
                      Safety stock (optional)
                      <span className="flex gap-2">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={form.quantity}
                          onChange={(e) => setForm((f) => ({ ...f, quantity: e.target.value }))}
                          className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink"
                        />
                        <UnitSelect
                          unit={item.unit}
                          value={form.inUnit}
                          onChange={(u) => setForm((f) => ({ ...f, inUnit: u }))}
                          label="Safety stock unit"
                        />
                      </span>
                    </label>
                    <p className="self-end pb-2 text-sm text-muted">
                      {form.amount.trim() !== "" && Number(form.amount) >= 0 && Number(form.quantity || 0) >= 0
                        ? `= reorder at ${formatAmount(
                            reorderPoint(
                              usage,
                              Number(form.amount),
                              toStoredQuantity(Number(form.quantity || 0), form.inUnit, item.unit)
                            )!,
                            item.unit
                          )}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => submitReorder(item)}
                      disabled={saving}
                      className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
                    >
                      {saving ? "Saving..." : "Save reorder point"}
                    </button>
                    {item.leadTimeDays !== null && (
                      <button
                        onClick={() => saveSettings(item, { leadTimeDays: null, safetyStock: null })}
                        disabled={saving}
                        className="rounded-lg border border-line px-3 py-2 text-sm text-muted hover:text-ink disabled:opacity-40"
                      >
                        Remove reorder point
                      </button>
                    )}
                    <button onClick={() => setPanel(null)} className="rounded-lg px-3 py-2 text-sm text-muted hover:text-ink">
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {open === "cost" && (
                <div className="mt-3 flex flex-col gap-3 border-t border-line pt-3">
                  <p className="text-sm text-muted">
                    Enter a recent purchase, for example $4.00 for 1 {defaultInputUnit(item.unit)}. Only sales, waste and
                    counts from now on use the new cost.
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <label className="flex flex-col gap-1 text-xs text-muted">
                      Paid ($)
                      <input
                        type="number"
                        min={0}
                        step="any"
                        autoFocus
                        value={form.amount}
                        onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
                        className="rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs text-muted">
                      For how much
                      <span className="flex gap-2">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={form.quantity}
                          onChange={(e) => setForm((f) => ({ ...f, quantity: e.target.value }))}
                          className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink"
                        />
                        <UnitSelect
                          unit={item.unit}
                          value={form.inUnit}
                          onChange={(u) => setForm((f) => ({ ...f, inUnit: u }))}
                          label="Purchase unit"
                        />
                      </span>
                    </label>
                    <p className="self-end pb-2 text-sm text-muted">
                      {Number(form.quantity) > 0 && form.amount.trim() !== "" && Number(form.amount) >= 0
                        ? `= ${formatUnitCost(
                            (Number(form.amount) * 100) / toStoredQuantity(Number(form.quantity), form.inUnit, item.unit),
                            item.unit
                          )}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => submitCost(item)}
                      disabled={saving}
                      className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
                    >
                      {saving ? "Saving..." : "Save cost"}
                    </button>
                    {item.unitCostCents !== null && (
                      <button
                        onClick={() => saveSettings(item, { unitCostCents: null })}
                        disabled={saving}
                        className="rounded-lg border border-line px-3 py-2 text-sm text-muted hover:text-ink disabled:opacity-40"
                      >
                        Clear cost
                      </button>
                    )}
                    <button onClick={() => setPanel(null)} className="rounded-lg px-3 py-2 text-sm text-muted hover:text-ink">
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {(open === "waste" || open === "count") && (
                <div className="mt-3 flex flex-col gap-3 border-t border-line pt-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <label className="flex flex-col gap-1 text-xs text-muted">
                      {open === "waste" ? "Amount wasted" : "On the shelf"}
                      <span className="flex gap-2">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          autoFocus
                          value={form.amount}
                          onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
                          className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink"
                        />
                        <UnitSelect
                          unit={item.unit}
                          value={form.inUnit}
                          onChange={(u) => setForm((f) => ({ ...f, inUnit: u }))}
                          label={open === "waste" ? "Waste unit" : "Count unit"}
                        />
                      </span>
                    </label>
                    {(open === "waste" || showCountReason) && (
                      <label className="flex flex-col gap-1 text-xs text-muted">
                        {open === "waste" ? "Reason" : "Why it's different"}
                        <select
                          value={form.reason}
                          onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
                          className="rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink"
                        >
                          <option value="">Choose…</option>
                          {(open === "waste" ? WASTE_REASONS : COUNT_REASONS).map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label className="flex flex-col gap-1 text-xs text-muted">
                      Note (optional)
                      <input
                        maxLength={200}
                        value={form.note}
                        onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
                        className="rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink"
                      />
                    </label>
                  </div>
                  {open === "count" && (
                    <p className="text-sm text-muted">
                      System expects {formatStock(item.currentStock, item.unit)}
                      {unrecorded && ` (${unrecorded} more was used than recorded)`}.
                      {difference !== null &&
                        (showCountReason ? (
                          <span className={difference < 0 ? "text-warn" : "text-ink"}>
                            {" "}
                            {unrecorded ? (
                              // Stock is below zero but shown as 0: give the difference from the
                              // 0 on screen, then what's actually saved, so the two can't be confused.
                              <>
                                Difference: {formatSignedAmount(counted!, item.unit)} against the 0 shown. With
                                the {unrecorded} used without a recorded restock, this saves as{" "}
                                {formatSignedAmount(difference, item.unit)}.
                              </>
                            ) : (
                              <>Difference: {formatSignedAmount(difference, item.unit)}.</>
                            )}{" "}
                            Stock will be set to what you counted.
                          </span>
                        ) : (
                          <span className="text-good"> Matches.</span>
                        ))}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <button
                      onClick={() => saveAdjustment(item, open)}
                      disabled={saving}
                      className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
                    >
                      {saving ? "Saving..." : open === "waste" ? "Log waste" : "Save count"}
                    </button>
                    <button onClick={() => setPanel(null)} className="rounded-lg px-3 py-2 text-sm text-muted hover:text-ink">
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <section className="rounded-2xl border border-line bg-surface p-5">
        <h2 className="mb-1 text-sm font-semibold text-muted">Waste and count log</h2>
        <p className="mb-3 text-xs text-muted">The most recent 30 entries. Counts keep what the system expected.</p>
        {adjustments.length === 0 ? (
          <p className="text-sm text-muted">Nothing logged yet. Use Waste or Count on an ingredient above.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {adjustments.slice(0, 30).map((a) => (
              <li key={a.id} className="flex flex-col gap-0.5 py-2 text-sm sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                <div className="min-w-0">
                  <span className="font-medium text-ink">{a.inventoryItemName}</span>{" "}
                  {a.kind === "waste" ? (
                    <span className="text-ink">
                      wasted {formatAmount(-a.quantityChange, a.unit)}
                    </span>
                  ) : (
                    <span className="text-ink">
                      counted {formatAmount(a.countedStock ?? 0, a.unit)}, system had{" "}
                      {formatAmount(a.expectedStock, a.unit)}{" "}
                      {a.quantityChange === 0 ? (
                        <span className="text-good">(matched)</span>
                      ) : (
                        <span className={a.quantityChange < 0 ? "text-warn" : undefined}>
                          ({formatSignedAmount(a.quantityChange, a.unit)})
                        </span>
                      )}
                    </span>
                  )}
                  {a.reason && <span className="text-muted"> · {a.reason}</span>}
                  {a.note && <span className="text-muted"> · {a.note}</span>}
                </div>
                <span className="shrink-0 text-xs text-muted">
                  {formatWhen(a.createdAt)}
                  {a.staffName && ` · ${a.staffName}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
