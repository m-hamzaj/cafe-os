import Link from "next/link";
import { formatCostCents } from "@/lib/costs";
import type { CostSummary } from "@/lib/types";

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Cost of goods sold and related figures. Profit and food cost % only use
 * sales whose ingredient cost was known, and say so, rather than mixing in
 * sales with no cost as if they were free. */
export default function CostsCard({ costs }: { costs: CostSummary }) {
  const hasCostedSales = costs.costedSalesCents > 0;
  const grossProfit = costs.costedSalesCents - costs.cogsCents;
  const foodCostPct = hasCostedSales ? Math.round((costs.cogsCents / costs.costedSalesCents) * 100) : null;
  const allCosted = costs.uncostedLines === 0;
  // Waste is a loss and a negative count difference is missing stock (a
  // positive one, stock found, adds back). Expenses are rent, wages and bills.
  const netProfit = grossProfit - costs.wasteCostCents + costs.countDifferenceCents - costs.expensesCents;
  // Known when every sale had a cost, or when there were no sales at all (then
  // it's just expenses and waste). A loss is shown as a loss, never as $0.
  const netKnown = hasCostedSales || costs.salesCents === 0;
  const loss = netKnown && netProfit < 0;
  const lossReason =
    costs.salesCents === 0
      ? "no sales in this period, but expenses still count"
      : costs.expensesCents > grossProfit
        ? "expenses were more than gross profit"
        : "after waste, missing stock and expenses";

  const rows: Array<{ label: string; value: string; note?: string; warn?: boolean }> = [
    { label: "Sales", value: formatCostCents(costs.salesCents) },
    {
      label: "Cost of goods sold",
      value: hasCostedSales ? formatCostCents(costs.cogsCents) : "—",
      note: allCosted ? undefined : `on ${formatCostCents(costs.costedSalesCents)} of costed sales`,
    },
    {
      label: "Gross profit",
      value: hasCostedSales ? formatCostCents(grossProfit) : "—",
      note: foodCostPct === null ? undefined : `food cost ${foodCostPct}% of sales`,
    },
    {
      label: "Waste",
      value: formatCostCents(costs.wasteCostCents),
      note: costs.uncostedWasteEntries > 0 ? `+ ${plural(costs.uncostedWasteEntries, "entry", "entries")} with no cost` : undefined,
    },
    {
      label: "Count differences",
      value: formatCostCents(costs.countDifferenceCents),
      note:
        costs.countDifferenceCents < 0
          ? "stock missing"
          : costs.uncostedCounts > 0
            ? `${plural(costs.uncostedCounts, "count", "counts")} with no cost`
            : undefined,
      warn: costs.countDifferenceCents < 0,
    },
    {
      label: "Expenses",
      value: formatCostCents(costs.expensesCents),
      note: costs.expensesCents === 0 ? "none entered" : "rent, wages, bills",
    },
    {
      label: loss ? "Net loss" : "Net profit",
      value: netKnown ? formatCostCents(Math.abs(netProfit)) : "—",
      note: loss ? lossReason : "after waste, missing stock and expenses",
      warn: loss,
    },
    {
      label: "Spent on stock",
      value: formatCostCents(costs.stockPurchasesCents),
      note: [
        costs.receivedPurchaseOrders === 0
          ? "no purchase orders received"
          : `${plural(costs.receivedPurchaseOrders, "delivery", "deliveries")} received`,
        costs.unpricedPurchaseLines > 0 && `${plural(costs.unpricedPurchaseLines, "line", "lines")} with no price`,
        costs.manualRestocks > 0 && `${plural(costs.manualRestocks, "restock", "restocks")} with no price`,
      ]
        .filter(Boolean)
        .join(" · "),
    },
    {
      label: "Stock on hand",
      value: formatCostCents(costs.stockValueCents),
      note:
        costs.ingredientsWithoutCost > 0
          ? `${plural(costs.ingredientsWithoutCost, "ingredient", "ingredients")} not valued`
          : "value now",
    },
  ];

  return (
    <div className="rounded-2xl border border-line bg-surface p-5">
      <p className="mb-3 text-sm font-semibold text-muted">Costs, last {costs.days} days</p>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
        {rows.map((r) => (
          <div key={r.label}>
            <dt className="text-xs text-muted">{r.label}</dt>
            <dd className={`font-display text-lg font-semibold ${r.warn ? "text-warn" : "text-ink"}`}>{r.value}</dd>
            {r.note && <dd className="text-xs text-muted">{r.note}</dd>}
          </div>
        ))}
      </dl>
      <p className="mt-4 text-xs text-muted">
        Net profit = gross profit − waste − missing stock − expenses. Below zero, it shows as a net loss. Spent on
        stock is money paid to suppliers (from received{" "}
        <Link href="/owner/purchasing" className="text-brand underline">
          purchase orders
        </Link>
        ); it isn&apos;t taken off profit again, because ingredients already count as they&apos;re sold.{" "}
        <Link href="/owner/expenses" className="text-brand underline">
          {costs.expensesCents === 0 ? "Add rent, wages and bills" : "See expenses"}
        </Link>
        .
      </p>
      {!allCosted && (
        <p className="mt-4 text-xs text-muted">
          {plural(costs.uncostedLines, "sale line has", "sale lines have")} no cost, because an ingredient had no cost
          set when it was sold. Set ingredient costs on the Inventory page; earlier sales stay uncosted.
        </p>
      )}
    </div>
  );
}
