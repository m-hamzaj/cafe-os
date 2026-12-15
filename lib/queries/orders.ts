import "server-only";
import type postgres from "postgres";
import { sql } from "@/lib/db";
import { CAFE_TIMEZONE } from "@/lib/time";
import { ingredientCostCents } from "@/lib/costs";
import type { OrderLineInput, OrderWithLines, PaymentMethod } from "@/lib/types";

export type Tx = postgres.TransactionSql;

export interface PricedLine {
  menuItemName: string;
  unitPriceCents: number;
  /** The chosen options, with their group names, as they'll be recorded. */
  selected: Array<{ id: number; groupName: string; name: string; priceDeltaCents: number }>;
}

/**
 * Checks a line's options against the menu (each must exist, required groups
 * answered, single-choice groups not over-filled) and prices one unit at the
 * menu's current price plus option deltas. Shared by the counter and WhatsApp
 * orders so both price and validate a line the same way.
 */
export async function priceLine(tx: Tx, line: OrderLineInput): Promise<PricedLine> {
  const [menuItem] = await tx`
    select name, price_cents from menu_items where id = ${line.menuItemId}
  `;
  if (!menuItem) {
    throw new Error(`Menu item ${line.menuItemId} does not exist.`);
  }

  const groups = await tx`
    select id, name, is_required, allows_multiple
    from menu_option_groups
    where menu_item_id = ${line.menuItemId}
  `;
  const options = await tx`
    select o.id, o.group_id, o.name, o.price_delta_cents
    from menu_options o
    join menu_option_groups g on g.id = o.group_id
    where g.menu_item_id = ${line.menuItemId}
    order by g.sort_order, g.id, o.sort_order, o.id
  `;

  const selectedIds = new Set(line.optionIds);
  const selected = options.filter((o) => selectedIds.has(o.id));
  if (selected.length !== selectedIds.size) {
    throw new Error(`An option chosen for ${menuItem.name} is no longer on the menu.`);
  }
  for (const group of groups) {
    const chosenCount = selected.filter((o) => o.group_id === group.id).length;
    if (group.is_required && chosenCount === 0) {
      throw new Error(`${menuItem.name} needs a choice for ${group.name}.`);
    }
    if (!group.allows_multiple && chosenCount > 1) {
      throw new Error(`${menuItem.name} can only have one choice for ${group.name}.`);
    }
  }

  const optionsTotal = selected.reduce((sum, o) => sum + Number(o.price_delta_cents), 0);
  return {
    menuItemName: menuItem.name,
    // A discount option can't push a line below free.
    unitPriceCents: Math.max(0, Number(menuItem.price_cents) + optionsTotal),
    selected: selected.map((o) => ({
      id: o.id,
      groupName: groups.find((g) => g.id === o.group_id)!.name,
      name: o.name,
      priceDeltaCents: Number(o.price_delta_cents),
    })),
  };
}

/** What one unit consumes: the recipe, adjusted by the chosen options. */
export async function ingredientUsage(tx: Tx, menuItemId: number, optionIds: number[]): Promise<Map<number, number>> {
  const usedPerUnit = new Map<number, number>();
  const recipeLines = await tx`
    select inventory_item_id, quantity_used
    from recipe_lines
    where menu_item_id = ${menuItemId}
  `;
  for (const recipeLine of recipeLines) {
    usedPerUnit.set(recipeLine.inventory_item_id, Number(recipeLine.quantity_used));
  }
  if (optionIds.length > 0) {
    const adjustments = await tx`
      select inventory_item_id, quantity_delta
      from option_recipe_adjustments
      where option_id = any(${optionIds})
    `;
    for (const adjustment of adjustments) {
      const current = usedPerUnit.get(adjustment.inventory_item_id) ?? 0;
      usedPerUnit.set(adjustment.inventory_item_id, current + Number(adjustment.quantity_delta));
    }
  }
  return usedPerUnit;
}

/** The ingredient cost of one unit at today's ingredient costs (null if any is uncosted). */
export async function usageCostCents(tx: Tx, usedPerUnit: Map<number, number>): Promise<number | null> {
  const costRows =
    usedPerUnit.size === 0
      ? []
      : await tx`
          select id, unit_cost_cents from inventory_items where id = any(${[...usedPerUnit.keys()]})
        `;
  const costById = new Map<number, number | null>(
    costRows.map((r) => [r.id, r.unit_cost_cents === null ? null : Number(r.unit_cost_cents)])
  );
  return ingredientCostCents(usedPerUnit, costById);
}

/** Adds what one line uses to an order's running total, per ingredient.
 * Scaled by how many were ordered and floored at zero per unit, so an
 * adjustment larger than the recipe can't add stock. */
export function addLineUsage(totals: Map<number, number>, usedPerUnit: Map<number, number>, quantity: number): void {
  for (const [inventoryItemId, perUnit] of usedPerUnit) {
    const used = Math.max(0, perUnit) * quantity;
    if (used > 0) totals.set(inventoryItemId, (totals.get(inventoryItemId) ?? 0) + used);
  }
}

/** Takes a whole order's ingredient usage (from addLineUsage) out of stock,
 * once per ingredient and in id order. Two checkouts at the same moment then
 * lock shared ingredients in the same order and one simply waits, instead of
 * locking them in opposite orders and deadlocking, which makes Postgres cancel
 * one of them and fails that cashier's sale. */
export async function deductStock(tx: Tx, totals: Map<number, number>): Promise<void> {
  for (const [inventoryItemId, totalUsed] of [...totals].sort(([a], [b]) => a - b)) {
    await tx`
      update inventory_items
      set current_stock = current_stock - ${totalUsed}
      where id = ${inventoryItemId}
    `;
  }
}

/** Records the options chosen on a sold line, names and prices as they are now. */
export async function insertLineOptions(tx: Tx, orderLineId: number, selected: PricedLine["selected"]): Promise<void> {
  for (const option of selected) {
    await tx`
      insert into order_line_options (order_line_id, option_id, group_name, option_name, price_delta_cents)
      values (${orderLineId}, ${option.id}, ${option.groupName}, ${option.name}, ${option.priceDeltaCents})
    `;
  }
}

/**
 * Creates and immediately closes a paid order: inserts the order, its
 * lines (at the menu item's *current* price plus any chosen options,
 * captured at sale time so a later price change never rewrites a historical
 * total), and decrements inventory per recipe_lines plus each chosen
 * option's adjustments -- all in one transaction.
 *
 * Deliberately never blocks checkout on an inventory shortfall: a real
 * cafe counter can't refuse to serve a customer because the stock count
 * is off. Stock is allowed to go negative; the inventory/insights views
 * surface that as an urgent restock signal instead. For the same reason an
 * option marked out of stock is still accepted here: the counter stops
 * offering it, but a line already in someone's cart can still be paid for.
 */
export async function createPaidOrder(input: {
  lines: OrderLineInput[];
  paymentMethod: PaymentMethod;
  staffId: number;
}): Promise<{ orderId: number; totalCents: number }> {
  if (input.lines.length === 0) {
    throw new Error("An order needs at least one line.");
  }

  return sql.begin(async (tx) => {
    const [order] = await tx`
      insert into orders (status, payment_method, staff_id, closed_at)
      values ('paid', ${input.paymentMethod}, ${input.staffId}, now())
      returning id
    `;
    const orderId: number = order.id;

    let totalCents = 0;
    const usage = new Map<number, number>();

    for (const line of input.lines) {
      const priced = await priceLine(tx, line);
      totalCents += priced.unitPriceCents * line.quantity;

      const usedPerUnit = await ingredientUsage(tx, line.menuItemId, line.optionIds);
      // Kept on the line so later ingredient price changes don't rewrite this sale's margin.
      const unitCostCents = await usageCostCents(tx, usedPerUnit);

      const [orderLine] = await tx`
        insert into order_lines (order_id, menu_item_id, quantity, unit_price_cents, unit_cost_cents)
        values (${orderId}, ${line.menuItemId}, ${line.quantity}, ${priced.unitPriceCents}, ${unitCostCents})
        returning id
      `;
      await insertLineOptions(tx, orderLine.id, priced.selected);
      addLineUsage(usage, usedPerUnit, line.quantity);
    }
    await deductStock(tx, usage);

    return { orderId, totalCents };
  });
}

export interface PaymentSplit {
  cashCents: number;
  cashOrders: number;
  cardCents: number;
  cardOrders: number;
}

/** Paid sales split by cash and card, for today (on the cafe's calendar) and
 * the last 7 days, so the cash drawer can be checked against the till.
 * Includes delivery fees, since they're collected with the order. */
export async function getPaymentSplits(): Promise<{ today: PaymentSplit; week: PaymentSplit }> {
  const rows = await sql`
    with paid as (
      -- Delivery fees are cash taken too (WhatsApp orders), though not food sales.
      select o.id, o.payment_method, o.created_at,
             sum(ol.quantity * ol.unit_price_cents) + o.delivery_fee_cents as total
      from orders o
      join order_lines ol on ol.order_id = o.id
      where o.status = 'paid' and o.created_at >= now() - interval '7 days'
      group by o.id
    ), today as (
      select * from paid
      where created_at >= date_trunc('day', now() AT TIME ZONE ${CAFE_TIMEZONE}) AT TIME ZONE ${CAFE_TIMEZONE}
    )
    select 'today' as period,
           coalesce(sum(total) filter (where payment_method = 'cash'), 0) as cash_cents,
           count(*) filter (where payment_method = 'cash')::integer as cash_orders,
           coalesce(sum(total) filter (where payment_method = 'card'), 0) as card_cents,
           count(*) filter (where payment_method = 'card')::integer as card_orders
    from today
    union all
    select 'week',
           coalesce(sum(total) filter (where payment_method = 'cash'), 0),
           count(*) filter (where payment_method = 'cash')::integer,
           coalesce(sum(total) filter (where payment_method = 'card'), 0),
           count(*) filter (where payment_method = 'card')::integer
    from paid
  `;
  const toSplit = (r: (typeof rows)[number]): PaymentSplit => ({
    cashCents: Number(r.cash_cents),
    cashOrders: r.cash_orders,
    cardCents: Number(r.card_cents),
    cardOrders: r.card_orders,
  });
  return {
    today: toSplit(rows.find((r) => r.period === "today")!),
    week: toSplit(rows.find((r) => r.period === "week")!),
  };
}

export async function getOrderHistory(params: {
  from?: Date;
  to?: Date;
}): Promise<OrderWithLines[]> {
  const to = params.to ?? new Date();

  // When no explicit `from` is given, "today" is resolved in Postgres
  // against the cafe's fixed timezone -- not Date.setHours(0,0,0,0),
  // which would silently use whatever timezone the Node process happens
  // to be running in (see lib/time.ts).
  const orderRows = await sql`
    select id, status, payment_method, created_at, closed_at
    from orders
    where status = 'paid'
      and created_at >= coalesce(
        ${params.from ?? null}::timestamptz,
        date_trunc('day', now() AT TIME ZONE ${CAFE_TIMEZONE}) AT TIME ZONE ${CAFE_TIMEZONE}
      )
      and created_at <= ${to}
    order by created_at desc
  `;

  if (orderRows.length === 0) return [];

  const orderIds = orderRows.map((r) => r.id);
  const lineRows = await sql`
    select ol.id, ol.order_id, ol.menu_item_id, m.name as menu_item_name, ol.quantity, ol.unit_price_cents
    from order_lines ol
    join menu_items m on m.id = ol.menu_item_id
    where ol.order_id = any(${orderIds})
  `;
  const lineOptionRows = await sql`
    select olo.order_line_id, olo.option_name
    from order_line_options olo
    join order_lines ol on ol.id = olo.order_line_id
    where ol.order_id = any(${orderIds})
    order by olo.id
  `;

  return orderRows.map((o) => {
    const lines = lineRows
      .filter((l) => l.order_id === o.id)
      .map((l) => ({
        menuItemId: l.menu_item_id,
        menuItemName: l.menu_item_name,
        quantity: l.quantity,
        unitPriceCents: l.unit_price_cents,
        optionNames: lineOptionRows.filter((p) => p.order_line_id === l.id).map((p) => p.option_name),
      }));
    const totalCents = lines.reduce((sum, l) => sum + l.unitPriceCents * l.quantity, 0);
    return {
      id: o.id,
      status: o.status,
      paymentMethod: o.payment_method,
      totalCents,
      createdAt: o.created_at,
      closedAt: o.closed_at,
      lines,
    } satisfies OrderWithLines;
  });
}
