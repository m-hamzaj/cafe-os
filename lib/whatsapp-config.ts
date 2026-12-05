import "server-only";
import { timingSafeEqual } from "node:crypto";

/**
 * Settings for orders from the WhatsApp ordering bot, read from the
 * environment so each cafe sets its own:
 *
 *   WHATSAPP_BOT_SECRET                 shared key the bot sends; unset = bot API off
 *   WHATSAPP_DELIVERY_FEE_CENTS         flat delivery charge (default 0)
 *   WHATSAPP_FREE_DELIVERY_ABOVE_CENTS  food total at or above which delivery is free (optional)
 *
 * The fee is worked out here, never by the bot, so the customer, the staff
 * screen and the cash taken always agree.
 */
export interface DeliveryRules {
  feeCents: number;
  freeAboveCents: number | null;
}

function centsFromEnv(name: string): number | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

export function deliveryRules(): DeliveryRules {
  return {
    feeCents: centsFromEnv("WHATSAPP_DELIVERY_FEE_CENTS") ?? 0,
    freeAboveCents: centsFromEnv("WHATSAPP_FREE_DELIVERY_ABOVE_CENTS"),
  };
}

export function deliveryFeeFor(subtotalCents: number, rules: DeliveryRules = deliveryRules()): number {
  if (rules.freeAboveCents !== null && subtotalCents >= rules.freeAboveCents) return 0;
  return rules.feeCents;
}

/** Whether a request carries the bot's key. Constant-time, and always false
 * when no key is configured, so the bot API is off by default. */
export function isBotRequest(request: Request): boolean {
  const secret = process.env.WHATSAPP_BOT_SECRET;
  const header = request.headers.get("authorization") ?? "";
  if (!secret || !header.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice("Bearer ".length));
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
