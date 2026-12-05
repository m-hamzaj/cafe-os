import { NextResponse } from "next/server";
import { requireSession } from "@/lib/api-auth";
import { getWhatsAppOrders } from "@/lib/queries/whatsapp-orders";

/** Open WhatsApp orders plus today's closed ones, for the staff screen. */
export async function GET() {
  const auth = await requireSession();
  if (auth.response) return auth.response;
  return NextResponse.json({ orders: await getWhatsAppOrders() });
}
