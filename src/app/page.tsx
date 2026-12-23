import React from "react";
import { ConversationRelayEngine } from "@/lib/conversation-relay/engine";
import { InboundRelayMessage } from "@/lib/conversation-relay/protocol";
import { buildConversationRelayTwiml } from "@/lib/conversation-relay/twiml";
import { DispatchConsole } from "@/components/DispatchConsole";

export const dynamic = "force-dynamic";

async function buildInitialHydratedSession() {
  const engine = new ConversationRelayEngine();
  const setupFrame: InboundRelayMessage = {
    type: "setup",
    sessionId: "VX94a10f28b7724109c3e500a182d7104e",
    accountSid: "AC_SANDBOX_DEMO_LINEWARD_0001",
    parentCallSid: "",
    callSid: "CA83d92014c8f1476e9a0422b19c5371b2",
    from: "+14155550142",
    to: "+18005550199",
    forwardedFrom: "",
    callType: "PSTN",
    callerName: "FIELD_LINEMAN_419",
    direction: "inbound",
    callStatus: "IN-PROGRESS",
    customParameters: {
      desk: "municipal-grid-dispatch",
      callerBadge: "419",
    },
    connectionType: "initial",
  };

  const firstPrompt: InboundRelayMessage = {
    type: "prompt",
    voicePrompt:
      "Badge 419 at Tsing Yi Pier 14 Vault, cooling main pressure dropped to 34 PSI, stage crew dispatch on Valve 18.",
    lang: "en-US",
    last: true,
    turnState: "end",
  };

  await engine.processMessage(setupFrame);
  await engine.processMessage(firstPrompt);

  const sampleTwiml = buildConversationRelayTwiml({
    wsUrl:
      process.env.PUBLIC_WSS_URL ||
      "wss://lineward-relay.example.com/ws/relay",
    connectActionUrl:
      (process.env.PUBLIC_APP_URL || "https://lineward-dispatch.vercel.app") +
      "/api/twilio/connect-action",
    customParameters: {
      desk: "municipal-grid-dispatch",
      callerFrom: "+14155550142",
      direction: "inbound",
    },
  });

  return {
    initialSnapshot: engine.getSnapshot(),
    initialHistory: [setupFrame, firstPrompt],
    initialTwimlXml: sampleTwiml,
  };
}

export default async function HomePage() {
  const { initialSnapshot, initialHistory, initialTwimlXml } =
    await buildInitialHydratedSession();

  return (
    <main className="min-h-screen">
      <DispatchConsole
        initialSnapshot={initialSnapshot}
        initialHistory={initialHistory}
        initialTwimlXml={initialTwimlXml}
      />
    </main>
  );
}
