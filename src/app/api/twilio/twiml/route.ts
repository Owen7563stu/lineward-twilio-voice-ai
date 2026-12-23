import { NextRequest, NextResponse } from "next/server";
import { buildConversationRelayTwiml } from "@/lib/conversation-relay/twiml";
import { validateTwilioRequest } from "@/lib/conversation-relay/signature";

function resolveConfiguredUrls(req: NextRequest): {
  wsUrl: string;
  connectActionUrl: string;
  webhookUrl: string;
} {
  const proto = req.headers.get("x-forwarded-proto") || "https";
  const host =
    req.headers.get("x-forwarded-host") ||
    req.headers.get("host") ||
    "localhost:3510";
  const baseAppUrl = (
    process.env.PUBLIC_APP_URL || `${proto}://${host}`
  ).replace(/\/$/, "");
  const wsUrl =
    process.env.PUBLIC_WSS_URL ||
    `wss://${host.replace(/^http(s)?:\/\//, "")}/ws/relay`;

  return {
    wsUrl,
    connectActionUrl: `${baseAppUrl}/api/twilio/connect-action`,
    webhookUrl: `${baseAppUrl}${req.nextUrl.pathname}${req.nextUrl.search}`,
  };
}

function shouldEnforceSignature(): { enforce: boolean; authToken: string } {
  const authToken = process.env.TWILIO_AUTH_TOKEN || "";
  const isPlaceholder =
    !authToken || authToken === "replace_with_twilio_primary_auth_token";
  const flag = process.env.TWILIO_VALIDATE_SIGNATURE;

  if (flag === "false") {
    return { enforce: false, authToken };
  }
  if (flag === "true" && !isPlaceholder) {
    return { enforce: true, authToken };
  }
  return {
    enforce: process.env.NODE_ENV === "production" && !isPlaceholder,
    authToken,
  };
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const { wsUrl, connectActionUrl } = resolveConfiguredUrls(req);
  const normalizedWs = wsUrl.startsWith("ws://")
    ? wsUrl.replace(/^ws:\/\//, "wss://")
    : wsUrl;

  const xml = buildConversationRelayTwiml({
    wsUrl: normalizedWs,
    connectActionUrl,
    customParameters: {
      desk: "municipal-grid-dispatch",
      mode: "preview",
    },
  });

  return new NextResponse(xml, {
    status: 200,
    headers: {
      "Content-Type": "text/xml; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const rawBody = await req.text();
  const searchParams = new URLSearchParams(rawBody);
  const params: Record<string, string> = {};
  for (const [k, v] of searchParams.entries()) {
    params[k] = v;
  }

  const { wsUrl, connectActionUrl, webhookUrl } = resolveConfiguredUrls(req);
  const { enforce, authToken } = shouldEnforceSignature();

  if (enforce) {
    const signature = req.headers.get("x-twilio-signature");
    const valid =
      validateTwilioRequest({
        authToken,
        signature,
        url: webhookUrl,
        params,
      }) ||
      validateTwilioRequest({
        authToken,
        signature,
        url: req.url,
        params,
      });

    if (!valid) {
      return NextResponse.json(
        {
          error: "Forbidden: invalid or missing X-Twilio-Signature header",
        },
        { status: 403 }
      );
    }
  }

  const allowLocalWs = process.env.NODE_ENV !== "production";
  const effectiveWsUrl =
    !allowLocalWs && wsUrl.startsWith("ws://")
      ? wsUrl.replace(/^ws:\/\//, "wss://")
      : wsUrl;

  const xml = buildConversationRelayTwiml({
    wsUrl: effectiveWsUrl,
    connectActionUrl,
    allowInsecureLocalWs: allowLocalWs,
    customParameters: {
      desk: "municipal-grid-dispatch",
      callerFrom: params.From || "unknown",
      direction: params.Direction || "inbound",
    },
  });

  return new NextResponse(xml, {
    status: 200,
    headers: {
      "Content-Type": "text/xml; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
