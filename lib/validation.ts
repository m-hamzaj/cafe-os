import { z } from "zod";
import { COUNT_REASONS, WASTE_REASONS } from "@/lib/stock-reasons";

export const loginSchema = z.object({
  staffId: z.number().int().positive(),
  pin: z.string().min(4).max(8),
});

export const orderLineSchema = z.object({
  menuItemId: z.number().int().positive(),
  quantity: z.number().int().positive().max(50),
  optionIds: z.array(z.number().int().positive()).max(50).default([]),
});

export const createOrderSchema = z.object({
  lines: z.array(orderLineSchema).min(1),
  paymentMethod: z.enum(["cash", "card"]),
});

// An order sent by the WhatsApp bot. Prices aren't accepted from the bot:
// cafe-os prices every line itself.
export const whatsAppOrderSchema = z.object({
  externalRef: z.string().trim().min(8).max(80),
  customerName: z.string().trim().min(1).max(60),
  customerPhone: z.string().trim().regex(/^\+?[0-9A-Za-z:_-]{4,40}$/, "Invalid phone."),
  deliveryAddress: z.string().trim().min(5).max(200),
  note: z
    .string()
    .trim()
    .max(300)
    .optional()
    .transform((t) => t || undefined),
  lines: z.array(orderLineSchema).min(1).max(30),
});

export const payWhatsAppOrderSchema = z.object({
  paymentMethod: z.enum(["cash", "card"]),
});

export const menuItemSchema = z.object({
  name: z.string().trim().min(1).max(80),
  category: z.string().trim().min(1).max(40),
  priceCents: z.number().int().min(0).max(10_000_00), // sanity ceiling, not a real price limit
  isAvailable: z.boolean(),
});

export const recipeLineSchema = z.object({
  inventoryItemId: z.number().int().positive(),
  quantityUsed: z.number().positive(),
});

const optionAdjustmentSchema = z.object({
  inventoryItemId: z.number().int().positive(),
  quantityDelta: z.number().refine((n) => n !== 0, "An ingredient adjustment can't be zero."),
});

const menuOptionSchema = z.object({
  id: z.number().int().positive().optional(),
  name: z.string().trim().min(1, "Every option needs a name.").max(60),
  priceDeltaCents: z.number().int().min(-10_000_00).max(10_000_00),
  // Left out when the owner didn't change it, so saving the editor can't undo
  // a switch a cashier flipped while it was open.
  isAvailable: z.boolean().optional(),
  adjustments: z
    .array(optionAdjustmentSchema)
    .refine(
      (lines) => new Set(lines.map((l) => l.inventoryItemId)).size === lines.length,
      "An option can only adjust each ingredient once."
    ),
});

export const optionAvailabilitySchema = z.object({
  isAvailable: z.boolean(),
  acrossMenu: z.boolean().default(false),
});

export const optionGroupSchema = z.object({
  id: z.number().int().positive().optional(),
  name: z.string().trim().min(1, "Every option group needs a name.").max(60),
  isRequired: z.boolean(),
  allowsMultiple: z.boolean(),
  options: z.array(menuOptionSchema).min(1, "Every option group needs at least one option."),
});

export const inventoryItemSchema = z.object({
  name: z.string().trim().min(1).max(80),
  unit: z.string().trim().min(1).max(20),
  lowStockThreshold: z.number().min(0),
});

export const addStockSchema = z.object({
  inventoryItemId: z.number().int().positive(),
  quantityAdded: z.number().positive(),
});

// Cost and reorder settings for one ingredient. Only the fields sent change;
// null clears one. Ceilings are sanity checks, not real limits.
export const inventorySettingsSchema = z
  .object({
    // Cents per one unit ($10,000 ceiling).
    unitCostCents: z.number().min(0, "A cost can't be negative.").max(1_000_000).nullable().optional(),
    leadTimeDays: z.number().min(0, "Lead time can't be negative.").max(365, "Lead time can't be over a year.").nullable().optional(),
    safetyStock: z.number().min(0, "Safety stock can't be negative.").max(10_000_000).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to change.");

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((t) => t || undefined);

export const createPurchaseOrderSchema = z.object({
  supplier: z.string().trim().min(1, "Enter the supplier.").max(80),
  note: optionalText(200),
  lines: z
    .array(
      z.object({
        inventoryItemId: z.number().int().positive(),
        quantity: z.number().positive("Each line needs a quantity above zero.").max(10_000_000),
        // Expected price per unit, in cents; optional.
        unitCostCents: z.number().min(0).max(1_000_000).nullable().optional(),
      })
    )
    .min(1, "Add at least one ingredient.")
    .max(100)
    .refine(
      (lines) => new Set(lines.map((l) => l.inventoryItemId)).size === lines.length,
      "Each ingredient can only be on an order once."
    ),
});

export const receivePurchaseOrderSchema = z.object({
  lines: z
    .array(
      z.object({
        lineId: z.number().int().positive(),
        quantityReceived: z.number().min(0, "Received can't be below zero.").max(10_000_000),
        // Price actually paid per unit, in cents; null if unknown.
        unitCostCents: z.number().min(0).max(1_000_000).nullable(),
        note: optionalText(200),
      })
    )
    .min(1)
    .refine((lines) => new Set(lines.map((l) => l.lineId)).size === lines.length, "A line was listed twice."),
});

// Blank notes become undefined rather than an empty string in the database.
const adjustmentNote = z
  .string()
  .trim()
  .max(200)
  .optional()
  .transform((note) => note || undefined);

export const stockAdjustmentSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("waste"),
    inventoryItemId: z.number().int().positive(),
    quantity: z.number().positive("Enter how much was wasted.").max(10_000_000),
    reason: z.enum(WASTE_REASONS, "Pick a reason for the waste."),
    note: adjustmentNote,
  }),
  z.object({
    kind: z.literal("count"),
    inventoryItemId: z.number().int().positive(),
    countedStock: z.number().min(0, "A count can't be below zero.").max(10_000_000),
    // Only needed when the count doesn't match; the server checks that, since
    // only it knows the stock level at the moment the count is saved.
    reason: z.enum(COUNT_REASONS).optional(),
    note: adjustmentNote,
  }),
]);

export const EXPENSE_FREQUENCIES = ["once", "weekly", "monthly"] as const;

export const createExpenseSchema = z.object({
  name: z.string().trim().min(1, "Enter what the expense is for.").max(80),
  amountCents: z.number().int().positive("Enter an amount above zero.").max(100_000_000),
  frequency: z.enum(EXPENSE_FREQUENCIES),
  startsOn: z.iso.date("Enter a valid date."),
});
