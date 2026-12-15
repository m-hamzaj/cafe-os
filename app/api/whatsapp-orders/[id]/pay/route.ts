import { NextResponse } from "next/server";
import { requireSession } from "@/lib/api-auth";
import { payWhatsAppOrderSchema } from "@/lib/validation";
import { payWhatsAppOrder, WhatsAppOrderError } from "@/lib/queries/whatsapp-orders";

/** Marks a WhatsApp order paid on delivery: it becomes a sale and uses stock. Any staff member. */
export async function POST(request: Request, ctx: RouteContext<"/api/whatsapp-orders/[id]/pay">) {
  const auth = await requireSession();
  if (auth.response) return auth.response;

  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "Invalid order." }, { status: 400 });
  }
  const parsed = payWhatsAppOrderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Choose cash or card." }, { status: 400 });
  }
  try {
    const order = await payWhatsAppOrder(id, parsed.data.paymentMethod, auth.session.staffId);
    return NextResponse.json({ order });
  } catch (error) {
    if (error instanceof WhatsAppOrderError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}
