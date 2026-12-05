-- cafe-os v1 schema -- single cafe, no tenant scoping yet (see plan Section 8 for v2 multi-tenancy).

create table if not exists staff (
  id            serial primary key,
  name          text not null,
  role          text not null check (role in ('owner', 'cashier')),
  pin_hash      text not null,   -- scrypt hash of a numeric PIN, see lib/auth.ts
  created_at    timestamptz not null default now()
);

create table if not exists menu_items (
  id            serial primary key,
  name          text not null,
  category      text not null,
  price_cents   integer not null check (price_cents >= 0),
  is_available  boolean not null default true,
  created_at    timestamptz not null default now()
);

create table if not exists inventory_items (
  id                  serial primary key,
  name                text not null,
  unit                text not null,                -- e.g. "g", "ml", "each"
  current_stock       numeric not null default 0,
  low_stock_threshold numeric not null default 0,
  created_at          timestamptz not null default now()
);

-- What one order of a menu item actually consumes. This is what makes
-- inventory decrement real rather than cosmetic -- selling a latte
-- decrements milk + coffee beans, not a generic "stock count" on the
-- menu item itself.
create table if not exists recipe_lines (
  menu_item_id      integer not null references menu_items(id) on delete cascade,
  inventory_item_id integer not null references inventory_items(id) on delete cascade,
  quantity_used     numeric not null check (quantity_used > 0),
  primary key (menu_item_id, inventory_item_id)
);

-- Choices a cashier makes when selling a menu item (Milk: Whole/Oat,
-- Extras: Extra shot). Groups belong to one menu item rather than being
-- shared, because the ingredient effect depends on the item: oat milk
-- replaces 200 ml in a latte but 150 ml in a cappuccino.
create table if not exists menu_option_groups (
  id              serial primary key,
  menu_item_id    integer not null references menu_items(id) on delete cascade,
  name            text not null,
  is_required     boolean not null default false,
  allows_multiple boolean not null default false,
  sort_order      integer not null default 0
);

create table if not exists menu_options (
  id                serial primary key,
  group_id          integer not null references menu_option_groups(id) on delete cascade,
  name              text not null,
  price_delta_cents integer not null default 0,
  sort_order        integer not null default 0
);

-- A switch any staff member can flip when an option runs out. It only stops the option
-- being offered at the counter; see createPaidOrder for why it never blocks a
-- sale. Separate from the create above so existing databases pick it up.
alter table menu_options add column if not exists is_available boolean not null default true;

-- How choosing an option changes what one unit consumes, relative to the
-- item's recipe_lines. Signed: oat milk is Milk -200, Oat milk +200.
create table if not exists option_recipe_adjustments (
  option_id         integer not null references menu_options(id) on delete cascade,
  inventory_item_id integer not null references inventory_items(id) on delete cascade,
  quantity_delta    numeric not null check (quantity_delta <> 0),
  primary key (option_id, inventory_item_id)
);

create table if not exists orders (
  id              serial primary key,
  status          text not null default 'open' check (status in ('open', 'paid', 'cancelled')),
  payment_method  text check (payment_method in ('cash', 'card')),
  staff_id        integer references staff(id),
  created_at      timestamptz not null default now(),
  closed_at       timestamptz
);

create table if not exists order_lines (
  id                serial primary key,
  order_id          integer not null references orders(id) on delete cascade,
  menu_item_id      integer not null references menu_items(id),
  quantity          integer not null check (quantity > 0),
  -- Price is captured at sale time, not looked up live from menu_items,
  -- so a later price change never rewrites historical order totals.
  unit_price_cents  integer not null
);

-- The options chosen on a sold line. Names and price are captured at sale
-- time, like order_lines.unit_price_cents, so editing or deleting an option
-- never rewrites order history. unit_price_cents already includes the deltas.
create table if not exists order_line_options (
  id                serial primary key,
  order_line_id     integer not null references order_lines(id) on delete cascade,
  option_id         integer references menu_options(id) on delete set null,
  group_name        text not null,
  option_name       text not null,
  price_delta_cents integer not null
);

-- Manual restock entries -- a log of stock-in events, kept separate from
-- a bare UPDATE on inventory_items.current_stock so there's an audit
-- trail of when and how much was restocked.
create table if not exists stock_entries (
  id                  serial primary key,
  inventory_item_id   integer not null references inventory_items(id),
  quantity_added      numeric not null check (quantity_added > 0),
  created_at          timestamptz not null default now()
);

-- Every stock change that isn't a sale or a restock, with the reason, so a
-- correction never silently overwrites the number. Waste subtracts what was
-- thrown away. A count sets stock to what's on the shelf and keeps what the
-- system expected, so the difference (count variance) can be reviewed later.
create table if not exists stock_adjustments (
  id                serial primary key,
  inventory_item_id integer not null references inventory_items(id),
  kind              text not null check (kind in ('waste', 'count')),
  quantity_change   numeric not null,   -- signed: waste is negative, a count is counted minus expected
  expected_stock    numeric not null,   -- current_stock just before this entry
  counted_stock     numeric,            -- what was on the shelf; counts only
  reason            text,               -- required for waste and for a count that doesn't match
  note              text,
  staff_id          integer references staff(id),
  created_at        timestamptz not null default now(),
  check ((kind = 'count') = (counted_stock is not null)),
  check (kind <> 'waste' or (quantity_change < 0 and reason is not null)),
  check (kind <> 'count' or quantity_change = 0 or reason is not null)
);

-- Orders placed with a supplier. Stock only changes when an order is
-- received, and then by what actually arrived, not what was ordered.
create table if not exists purchase_orders (
  id            serial primary key,
  supplier      text not null,
  status        text not null default 'open' check (status in ('open', 'received', 'cancelled')),
  note          text,
  created_by    integer references staff(id),
  created_at    timestamptz not null default now(),
  closed_by     integer references staff(id),
  closed_at     timestamptz
);

create table if not exists purchase_order_lines (
  id                 serial primary key,
  purchase_order_id  integer not null references purchase_orders(id) on delete cascade,
  inventory_item_id  integer not null references inventory_items(id),
  quantity_ordered   numeric not null check (quantity_ordered > 0),
  -- Expected price per unit when ordering, replaced by the price actually
  -- paid on receipt. Null when no price was given.
  unit_cost_cents    numeric check (unit_cost_cents >= 0),
  quantity_received  numeric check (quantity_received >= 0),
  receive_note       text,
  unique (purchase_order_id, inventory_item_id)
);

-- Which purchase order line a restock came from; null for manual restocks.
alter table stock_entries add column if not exists purchase_order_line_id integer references purchase_order_lines(id);

-- Costs, in cents per one unit of an ingredient (fractions allowed: milk at
-- $1.20 a litre is 0.12 per ml). Null means the owner hasn't set a cost, and
-- anything that depends on it is reported as "not costed", never guessed.
alter table inventory_items add column if not exists unit_cost_cents numeric check (unit_cost_cents >= 0);
-- What one unit of a sold line cost in ingredients when it was sold, options
-- included, so a later price change never rewrites past margins. Null when
-- any ingredient it used had no cost set at the time.
alter table order_lines add column if not exists unit_cost_cents numeric;
-- The ingredient's cost per unit when waste or a count was recorded.
alter table stock_adjustments add column if not exists unit_cost_cents numeric;

-- Reorder settings. The reorder point itself isn't stored: it's worked out
-- as daily usage × lead time + safety stock, because usage keeps changing.
-- Null lead time means no reorder point; null safety stock counts as zero.
alter table inventory_items add column if not exists lead_time_days numeric check (lead_time_days >= 0);
alter table inventory_items add column if not exists safety_stock numeric check (safety_stock >= 0);

-- The latest AI summary, so reopening the dashboard doesn't call the model
-- again. Only ever one row: there's one cafe and only the latest summary matters.
create table if not exists insight_summary_cache (
  id            integer primary key default 1 check (id = 1),
  summary       text not null,
  generated_at  timestamptz not null default now()
);

-- Running costs that aren't ingredients (rent, wages, bills), for net profit.
-- 'once' is a single payment on starts_on; 'weekly' and 'monthly' are spread
-- evenly over the days they cover, from starts_on until ends_on (null means
-- still running), so any date range gets its share.
create table if not exists expenses (
  id            serial primary key,
  name          text not null,
  amount_cents  integer not null check (amount_cents > 0),
  frequency     text not null check (frequency in ('once', 'weekly', 'monthly')),
  starts_on     date not null,
  ends_on       date check (ends_on is null or ends_on >= starts_on),
  created_by    integer references staff(id),
  created_at    timestamptz not null default now()
);

-- Orders that come from outside the counter: the WhatsApp ordering bot. A counter
-- sale is paid on the spot. A WhatsApp order is cash on delivery, so it waits as
-- 'open' (no stock used, not in sales) until staff mark it paid, which deducts
-- stock through recipe_lines like a counter sale, or cancel it.
alter table orders add column if not exists source text not null default 'counter'
  check (source in ('counter', 'whatsapp'));
alter table orders add column if not exists customer_name text;
alter table orders add column if not exists customer_phone text;
alter table orders add column if not exists delivery_address text;
-- "Less sugar, extra hot": shown to staff, never changes price or stock.
alter table orders add column if not exists customer_note text;
-- Kept off order_lines so sales, margins and COGS stay about food and drink;
-- included in the cash taken (payment splits).
alter table orders add column if not exists delivery_fee_cents integer not null default 0
  check (delivery_fee_cents >= 0);
-- The bot's own id for the order, so a retried request can't create it twice.
alter table orders add column if not exists external_ref text unique;

create index if not exists idx_orders_source_status on orders(source, status);
create index if not exists idx_order_lines_order_id on order_lines(order_id);
create index if not exists idx_order_lines_menu_item_id on order_lines(menu_item_id);
create index if not exists idx_orders_created_at on orders(created_at);
create index if not exists idx_stock_entries_inventory_item_id on stock_entries(inventory_item_id);
create index if not exists idx_menu_option_groups_menu_item_id on menu_option_groups(menu_item_id);
create index if not exists idx_menu_options_group_id on menu_options(group_id);
create index if not exists idx_order_line_options_order_line_id on order_line_options(order_line_id);
create index if not exists idx_order_line_options_option_id on order_line_options(option_id);
create index if not exists idx_stock_adjustments_item_created on stock_adjustments(inventory_item_id, created_at);
create index if not exists idx_purchase_orders_status on purchase_orders(status);
create index if not exists idx_purchase_order_lines_order on purchase_order_lines(purchase_order_id);
