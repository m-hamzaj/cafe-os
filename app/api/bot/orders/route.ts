import { NextResponse } from "next/server";
import { isBotRequest } from "@/lib/whatsapp-config";
import { whatsAppOrderSchema } from "@/lib/validation";
import { createWhatsAppOrder } from "@/lib/queries/whatsapp-orders";

/** The WhatsApp bot places a customer's order here. It arrives open (cash on
 * delivery) for staff to see; cafe-os prices it, the bot never does. */
export async function POST(request: Request) {
  if (!isBotRequest(request)) {
    return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  }
  const body = await request.json().catch(() => null);
  const parsed = whatsAppOrderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid order." }, { status: 400 });
  }
  try {
    const order = await createWhatsAppOrder(parsed.data);
    return NextResponse.json({ order });
  } catch (error) {
    // An item or option removed since the bot loaded the menu, a missing
    // required choice: the bot tells the customer and lets them try again.
    const message = error instanceof Error ? error.message : "Could not place the order.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
