import { NextRequest, NextResponse } from "next/server";
import { ConversationRelayEngine } from "@/lib/conversation-relay/engine";
import {
  InboundRelayMessage,
  parseInboundRelayMessage,
} from "@/lib/conversation-relay/protocol";

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: {
    history?: unknown[];
    frame?: unknown;
  };

  try {
    body = (await req.json()) as { history?: unknown[]; frame?: unknown };
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON" },
      { status: 400 }
    );
  }

  const historyRaw = Array.isArray(body.history) ? body.history : [];
  if (!body.frame) {
    return NextResponse.json(
      { error: "Missing inbound ConversationRelay frame" },
      { status: 400 }
    );
  }

  const engine = new ConversationRelayEngine();

  // Deterministically replay prior inbound frames so serverless instances never lose session state
  for (const item of historyRaw) {
    const check = parseInboundRelayMessage(item);
    if (!check.ok || !check.value) {
      return NextResponse.json(
        { error: check.error, code: check.errorCode },
        { status: 400 }
      );
    }
    await engine.processMessage(check.value as InboundRelayMessage);
  }

  const nextCheck = parseInboundRelayMessage(body.frame);
  if (!nextCheck.ok || !nextCheck.value) {
    return NextResponse.json(
      { error: nextCheck.error, code: nextCheck.errorCode },
      { status: 400 }
    );
  }

  const result = await engine.processMessage(nextCheck.value);
  return NextResponse.json({
    ok: true,
    outboundFrames: result.outboundFrames,
    snapshot: result.snapshot,
  });
}
