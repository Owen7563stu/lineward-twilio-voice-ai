import { NextRequest, NextResponse } from "next/server";

const E164_REGEX = /^\+[1-9]\d{7,14}$/;
const WINDOW_MS = 10 * 60 * 1000;
const MAX_CALLS_PER_WINDOW = 3;
const dialAttemptsByIp = new Map<string, number[]>();

function getAllowedPrefixes(): string[] {
  const raw = process.env.TWILIO_ALLOWED_DIAL_PREFIXES || "+1,+852";
  return raw
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
}

function hasLiveTwilioCredentials(): {
  ready: boolean;
  accountSid: string;
  authToken: string;
  fromNumber: string;
} {
  const accountSid = process.env.TWILIO_ACCOUNT_SID || "";
  const authToken = process.env.TWILIO_AUTH_TOKEN || "";
  const fromNumber = process.env.TWILIO_PHONE_NUMBER || "";

  const ready =
    accountSid.startsWith("AC") &&
    accountSid !== "AC00000000000000000000000000000000" &&
    Boolean(authToken) &&
    authToken !== "replace_with_twilio_primary_auth_token" &&
    E164_REGEX.test(fromNumber) &&
    fromNumber !== "+18005550199";

  return { ready, accountSid, authToken, fromNumber };
}

export async function GET(): Promise<NextResponse> {
  const creds = hasLiveTwilioCredentials();
  const allowedPrefixes = getAllowedPrefixes();
  const maxCallSeconds = Number(process.env.TWILIO_MAX_CALL_SECONDS || 180);
  const passcodeRequired = Boolean(process.env.TWILIO_DEMO_DIAL_PASSCODE);

  let localWsUrl: string | null = process.env.NEXT_PUBLIC_RELAY_WS_URL || null;
  if (!localWsUrl && process.env.NODE_ENV !== "production") {
    const wsPort = Number(process.env.RELAY_WS_PORT || 8787);
    try {
      const probe = await fetch(`http://127.0.0.1:${wsPort}/healthz`, {
        signal: AbortSignal.timeout(250),
      });
      if (probe.ok) {
        localWsUrl = `ws://127.0.0.1:${wsPort}/ws/relay?client=simulator`;
      }
    } catch {
      localWsUrl = null;
    }
  }

  return NextResponse.json({
    pstnConfigured: creds.ready,
    fromNumberMasked: creds.ready
      ? `${creds.fromNumber.slice(0, 4)}****${creds.fromNumber.slice(-2)}`
      : "Awaiting Jan 4 $25 promo activation",
    allowedPrefixes,
    maxCallSeconds,
    passcodeRequired,
    localWsUrl,
    signatureEnforcement:
      process.env.TWILIO_VALIDATE_SIGNATURE !== "false" ? "enabled" : "dev-bypass",
  });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: { to?: string; passcode?: string; callerBadge?: string };
  try {
    body = (await req.json()) as {
      to?: string;
      passcode?: string;
      callerBadge?: string;
    };
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON" },
      { status: 400 }
    );
  }

  const to = (body.to || "").trim();
  if (!E164_REGEX.test(to)) {
    return NextResponse.json(
      {
        error:
          "Phone number must be E.164 formatted (for example +14155550142 or +85291234567).",
      },
      { status: 400 }
    );
  }

  const allowedPrefixes = getAllowedPrefixes();
  if (!allowedPrefixes.some((prefix) => to.startsWith(prefix))) {
    return NextResponse.json(
      {
        error: `Anti-toll-fraud guard: destination prefix not in allowlist (${allowedPrefixes.join(", ")}).`,
      },
      { status: 403 }
    );
  }

  const requiredPasscode = process.env.TWILIO_DEMO_DIAL_PASSCODE;
  if (requiredPasscode && body.passcode !== requiredPasscode) {
    return NextResponse.json(
      { error: "Valid demo dial passcode required to place PSTN calls." },
      { status: 403 }
    );
  }

  const clientIp =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const now = Date.now();
  const recent = (dialAttemptsByIp.get(clientIp) || []).filter(
    (ts) => now - ts < WINDOW_MS
  );
  if (recent.length >= MAX_CALLS_PER_WINDOW) {
    return NextResponse.json(
      {
        error:
          "Outbound rate limit reached (max 3 PSTN calls per 10 minutes per IP) to protect hackathon voice credits.",
      },
      { status: 429 }
    );
  }

  const creds = hasLiveTwilioCredentials();
  if (!creds.ready) {
    return NextResponse.json(
      {
        error:
          "Twilio PSTN credentials are not populated yet (Twilio $25 promo fulfillment reopens Jan 4, 2027). Use the interactive ConversationRelay simulator on this page right now with zero credentials.",
        code: "TWILIO_CREDENTIALS_PENDING",
      },
      { status: 503 }
    );
  }

  recent.push(now);
  dialAttemptsByIp.set(clientIp, recent);

  const proto = req.headers.get("x-forwarded-proto") || "https";
  const host =
    req.headers.get("x-forwarded-host") ||
    req.headers.get("host") ||
    "localhost:3510";
  const baseAppUrl = (
    process.env.PUBLIC_APP_URL || `${proto}://${host}`
  ).replace(/\/$/, "");
  const twimlUrl = `${baseAppUrl}/api/twilio/twiml`;
  const maxCallSeconds = Math.min(
    600,
    Math.max(30, Number(process.env.TWILIO_MAX_CALL_SECONDS || 180))
  );

  const formBody = new URLSearchParams({
    To: to,
    From: creds.fromNumber,
    Url: twimlUrl,
    Method: "POST",
    TimeLimit: String(maxCallSeconds),
  });

  const authHeader = Buffer.from(
    `${creds.accountSid}:${creds.authToken}`,
    "utf8"
  ).toString("base64");

  const twilioRes = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(creds.accountSid)}/Calls.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${authHeader}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: formBody.toString(),
    }
  );

  const twilioJson = (await twilioRes.json()) as {
    sid?: string;
    status?: string;
    message?: string;
  };

  if (!twilioRes.ok) {
    return NextResponse.json(
      {
        error: twilioJson.message || "Twilio Calls API rejected the request",
      },
      { status: twilioRes.status }
    );
  }

  return NextResponse.json({
    ok: true,
    callSid: twilioJson.sid,
    status: twilioJson.status || "queued",
    twimlUrl,
    maxCallSeconds,
  });
}
