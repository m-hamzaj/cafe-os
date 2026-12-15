import "server-only";
import { sql } from "@/lib/db";
import { CAFE_TIMEZONE } from "@/lib/time";
import { deliveryFeeFor, deliveryRules, type DeliveryRules } from "@/lib/whatsapp-config";
import { getAvailableMenuItems, getOptionGroups } from "@/lib/queries/menu";
import {
  addLineUsage,
  deductStock,
  ingredientUsage,
  insertLineOptions,
  priceLine,
  usageCostCents,
} from "@/lib/queries/orders";
import type { OrderLineInput, PaymentMethod, WhatsAppOrder } from "@/lib/types";

/**
 * Orders from the WhatsApp ordering bot. They are cash on delivery, so they're
 * created 'open': priced and validated exactly like a counter sale
 * (priceLine), but no stock is used and nothing counts as a sale yet. Staff then
 * mark one paid, which deducts stock and records ingredient cost through the
 * same helpers as createPaidOrder, or cancel it, which touches nothing.
 */

export class WhatsAppOrderError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

export interface BotMenuItem {
  id: number;
  name: string;
  category: string;
  priceCents: number;
  optionGroups: Array<{
    id: number;
    name: string;
    isRequired: boolean;
    allowsMultiple: boolean;
    options: Array<{ id: number; name: string; priceDeltaCents: number }>;
  }>;
}

/**
 * What the bot may offer: available items and in-stock options only. A group
 * with nothing in stock is left out; an item whose *required* group has nothing
 * in stock is left out entirely, since it can't be ordered. Ingredient
 * adjustments stay private to the cafe.
 */
export async function getBotMenu(): Promise<{ items: BotMenuItem[]; delivery: DeliveryRules }> {
  const items = await getAvailableMenuItems();
  const groupsById = await getOptionGroups(items.map((i) => i.id));
  const menu: BotMenuItem[] = [];
  for (const item of items) {
    const groups = (groupsById.get(item.id) ?? []).map((g) => ({
      id: g.id,
      name: g.name,
      isRequired: g.isRequired,
      allowsMultiple: g.allowsMultiple,
      options: g.options
        .filter((o) => o.isAvailable)
        .map((o) => ({ id: o.id, name: o.name, priceDeltaCents: o.priceDeltaCents })),
    }));
    if (groups.some((g) => g.isRequired && g.options.length === 0)) continue;
    menu.push({
      id: item.id,
      name: item.name,
      category: item.category,
      priceCents: item.priceCents,
      optionGroups: groups.filter((g) => g.options.length > 0),
    });
  }
  return { items: menu, delivery: deliveryRules() };
}

export interface CreateWhatsAppOrderInput {
  externalRef: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  note?: string;
  lines: OrderLineInput[];
}

/** Creates an open WhatsApp order and returns it. Sending the same externalRef
 * again returns the order already created instead of a second one. */
export async function createWhatsAppOrder(input: CreateWhatsAppOrderInput): Promise<WhatsAppOrder> {
  const orderId = await sql.begin(async (tx) => {
    const [existing] = await tx`select id from orders where external_ref = ${input.externalRef}`;
    if (existing) return existing.id as number;

    const [order] = await tx`
      insert into orders (status, source, external_ref, customer_name, customer_phone, delivery_address, customer_note)
      values ('open', 'whatsapp', ${input.externalRef}, ${input.customerName}, ${input.customerPhone},
              ${input.deliveryAddress}, ${input.note ?? null})
      on conflict (external_ref) do nothing
      returning id
    `;
    if (!order) {
      // Another request with the same ref won the race; return that order.
      const [winner] = await tx`select id from orders where external_ref = ${input.externalRef}`;
      return winner.id as number;
    }

    let subtotalCents = 0;
    for (const line of input.lines) {
      const priced = await priceLine(tx, line);
      subtotalCents += priced.unitPriceCents * line.quantity;
      // Ingredient cost is recorded when it's paid, like stock: that's when it's sold.
      const [orderLine] = await tx`
        insert into order_lines (order_id, menu_item_id, quantity, unit_price_cents)
        values (${order.id}, ${line.menuItemId}, ${line.quantity}, ${priced.unitPriceCents})
        returning id
      `;
      await insertLineOptions(tx, orderLine.id, priced.selected);
    }
    await tx`update orders set delivery_fee_cents = ${deliveryFeeFor(subtotalCents)} where id = ${order.id}`;
    return order.id as number;
  });
  return (await getWhatsAppOrdersById([orderId]))[0];
}

/** Marks an open WhatsApp order paid: deducts stock and records each line's
 * ingredient cost now, exactly as a counter sale does at checkout. */
export async function payWhatsAppOrder(orderId: number, paymentMethod: PaymentMethod, staffId: number): Promise<WhatsAppOrder> {
  await sql.begin(async (tx) => {
    const [order] = await tx`
      select status from orders where id = ${orderId} and source = 'whatsapp' for update
    `;
    if (!order) throw new WhatsAppOrderError("WhatsApp order not found.", 404);
    if (order.status !== "open") throw new WhatsAppOrderError(`This order is already ${order.status}.`, 409);

    const lines = await tx`select id, menu_item_id, quantity from order_lines where order_id = ${orderId}`;
    const chosen = await tx`
      select olo.order_line_id, olo.option_id
      from order_line_options olo
      join order_lines ol on ol.id = olo.order_line_id
      where ol.order_id = ${orderId} and olo.option_id is not null
    `;
    const usage = new Map<number, number>();
    for (const line of lines) {
      const optionIds = chosen.filter((c) => c.order_line_id === line.id).map((c) => c.option_id as number);
      const usedPerUnit = await ingredientUsage(tx, line.menu_item_id, optionIds);
      const unitCostCents = await usageCostCents(tx, usedPerUnit);
      await tx`update order_lines set unit_cost_cents = ${unitCostCents} where id = ${line.id}`;
      addLineUsage(usage, usedPerUnit, line.quantity);
    }
    await deductStock(tx, usage);
    await tx`
      update orders
      set status = 'paid', payment_method = ${paymentMethod}, staff_id = ${staffId}, closed_at = now()
      where id = ${orderId}
    `;
  });
  return (await getWhatsAppOrdersById([orderId]))[0];
}

/** Cancels an open WhatsApp order. No stock was used, so nothing else changes. */
export async function cancelWhatsAppOrder(orderId: number, staffId: number): Promise<WhatsAppOrder> {
  const [row] = await sql`
    update orders set status = 'cancelled', staff_id = ${staffId}, closed_at = now()
    where id = ${orderId} and source = 'whatsapp' and status = 'open'
    returning id
  `;
  if (!row) {
    const [order] = await sql`select status from orders where id = ${orderId} and source = 'whatsapp'`;
    if (!order) throw new WhatsAppOrderError("WhatsApp order not found.", 404);
    throw new WhatsAppOrderError(`This order is already ${order.status}.`, 409);
  }
  return (await getWhatsAppOrdersById([orderId]))[0];
}

/** Open WhatsApp orders (oldest first, so the longest-waiting is on top), then
 * the ones closed today on the cafe's calendar (newest first). */
export async function getWhatsAppOrders(): Promise<WhatsAppOrder[]> {
  const rows = await sql`
    select id from orders
    where source = 'whatsapp'
      and (status = 'open'
           or closed_at >= date_trunc('day', now() AT TIME ZONE ${CAFE_TIMEZONE}) AT TIME ZONE ${CAFE_TIMEZONE})
    order by status = 'open' desc,
             case when status = 'open' then created_at end asc,
             closed_at desc
    limit 200
  `;
  return getWhatsAppOrdersById(rows.map((r) => r.id));
}

async function getWhatsAppOrdersById(ids: number[]): Promise<WhatsAppOrder[]> {
  if (ids.length === 0) return [];
  const orders = await sql`
    select id, status, payment_method, customer_name, customer_phone, delivery_address, customer_note,
           delivery_fee_cents, created_at, closed_at
    from orders where id = any(${ids})
  `;
  const lines = await sql`
    select ol.id, ol.order_id, m.name, ol.quantity, ol.unit_price_cents
    from order_lines ol join menu_items m on m.id = ol.menu_item_id
    where ol.order_id = any(${ids})
    order by ol.id
  `;
  const options = await sql`
    select olo.order_line_id, olo.option_name
    from order_line_options olo join order_lines ol on ol.id = olo.order_line_id
    where ol.order_id = any(${ids})
    order by olo.id
  `;
  const byId = new Map(
    orders.map((o) => {
      const orderLines = lines
        .filter((l) => l.order_id === o.id)
        .map((l) => ({
          name: l.name as string,
          quantity: l.quantity as number,
          unitPriceCents: l.unit_price_cents as number,
          optionNames: options.filter((p) => p.order_line_id === l.id).map((p) => p.option_name as string),
        }));
      const subtotalCents = orderLines.reduce((sum, l) => sum + l.unitPriceCents * l.quantity, 0);
      const order: WhatsAppOrder = {
        id: o.id,
        status: o.status,
        paymentMethod: o.payment_method,
        customerName: o.customer_name,
        customerPhone: o.customer_phone,
        deliveryAddress: o.delivery_address,
        note: o.customer_note,
        subtotalCents,
        deliveryFeeCents: o.delivery_fee_cents,
        totalCents: subtotalCents + o.delivery_fee_cents,
        createdAt: new Date(o.created_at).toISOString(),
        closedAt: o.closed_at ? new Date(o.closed_at).toISOString() : null,
        lines: orderLines,
      };
      return [o.id as number, order];
    })
  );
  return ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
}
