import { NextRequest, NextResponse } from "next/server";
import { buildConnectActionTwiml } from "@/lib/conversation-relay/twiml";
import { validateTwilioRequest } from "@/lib/conversation-relay/signature";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const rawBody = await req.text();
  const form = new URLSearchParams(rawBody);
  const params: Record<string, string> = {};
  for (const [k, v] of form.entries()) {
    params[k] = v;
  }

  const authToken = process.env.TWILIO_AUTH_TOKEN || "";
  const hasRealToken =
    Boolean(authToken) &&
    authToken !== "replace_with_twilio_primary_auth_token";
  const enforce =
    process.env.TWILIO_VALIDATE_SIGNATURE !== "false" &&
    (process.env.TWILIO_VALIDATE_SIGNATURE === "true" ||
      process.env.NODE_ENV === "production") &&
    hasRealToken;

  const proto = req.headers.get("x-forwarded-proto") || "https";
  const host =
    req.headers.get("x-forwarded-host") ||
    req.headers.get("host") ||
    "localhost:3510";
  const baseAppUrl = (
    process.env.PUBLIC_APP_URL || `${proto}://${host}`
  ).replace(/\/$/, "");
  const webhookUrl = `${baseAppUrl}${req.nextUrl.pathname}${req.nextUrl.search}`;

  if (enforce) {
    const signature = req.headers.get("x-twilio-signature");
    const valid =
      validateTwilioRequest({ authToken, signature, url: webhookUrl, params }) ||
      validateTwilioRequest({ authToken, signature, url: req.url, params });

    if (!valid) {
      return NextResponse.json(
        { error: "Forbidden: invalid X-Twilio-Signature" },
        { status: 403 }
      );
    }
  }

  const wsUrl =
    process.env.PUBLIC_WSS_URL ||
    `wss://${host.replace(/^http(s)?:\/\//, "")}/ws/relay`;

  const xml = buildConnectActionTwiml({
    handoffDataRaw: params.HandoffData ?? null,
    callStatus: params.CallStatus ?? null,
    supervisorNumber: process.env.TWILIO_SUPERVISOR_NUMBER || "+18005550100",
    callerIdNumber: process.env.TWILIO_PHONE_NUMBER || undefined,
    reconnectWsUrl: wsUrl,
    connectActionUrl: `${baseAppUrl}/api/twilio/connect-action`,
    allowInsecureLocalWs: process.env.NODE_ENV !== "production",
  });

  return new NextResponse(xml, {
    status: 200,
    headers: {
      "Content-Type": "text/xml; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
