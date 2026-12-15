import { NextResponse } from "next/server";
import { requireSession } from "@/lib/api-auth";
import { cancelWhatsAppOrder, WhatsAppOrderError } from "@/lib/queries/whatsapp-orders";

/** Cancels an open WhatsApp order. No stock was used, so nothing else changes. Any staff member. */
export async function POST(_request: Request, ctx: RouteContext<"/api/whatsapp-orders/[id]/cancel">) {
  const auth = await requireSession();
  if (auth.response) return auth.response;

  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "Invalid order." }, { status: 400 });
  }
  try {
    const order = await cancelWhatsAppOrder(id, auth.session.staffId);
    return NextResponse.json({ order });
  } catch (error) {
    if (error instanceof WhatsAppOrderError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}
