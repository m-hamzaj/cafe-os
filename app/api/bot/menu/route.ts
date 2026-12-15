import { NextResponse } from "next/server";
import { isBotRequest } from "@/lib/whatsapp-config";
import { getBotMenu } from "@/lib/queries/whatsapp-orders";

/** The live menu for the WhatsApp bot: available items, in-stock options and
 * delivery rules. Only callable with the bot's key (WHATSAPP_BOT_SECRET). */
export async function GET(request: Request) {
  if (!isBotRequest(request)) {
    return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  }
  return NextResponse.json(await getBotMenu(), { headers: { "Cache-Control": "no-store" } });
}
