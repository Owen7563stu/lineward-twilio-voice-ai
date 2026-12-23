import { describe, expect, it } from "vitest";
import WebSocket from "ws";
import { NextRequest } from "next/server";
import {
  computeTwilioSignature,
  validateTwilioBodyRequest,
  validateTwilioRequest,
  validateTwilioWsHandshake,
} from "@/lib/conversation-relay/signature";
import {
  buildConnectActionTwiml,
  buildConversationRelayTwiml,
} from "@/lib/conversation-relay/twiml";
import {
  OutboundRelayMessage,
  parseInboundRelayMessage,
  splitIntoSpeechTokens,
  validateOutboundRelayMessage,
} from "@/lib/conversation-relay/protocol";
import { ConversationRelayEngine } from "@/lib/conversation-relay/engine";
import { startRelayWsServer } from "../server/ws-server";
import { POST as postTwiml } from "@/app/api/twilio/twiml/route";
import { POST as postConnectAction } from "@/app/api/twilio/connect-action/route";
import { POST as postOutboundCall } from "@/app/api/twilio/call/route";

describe("Twilio X-Twilio-Signature HMAC-SHA1 verification", () => {
  it("matches Twilio official documentation HMAC-SHA1 test vector byte-for-byte", () => {
    const url = "https://example.com/myapp.php?foo=1&bar=2";
    const params = {
      Digits: "1234",
      To: "+18005551212",
      From: "+14158675310",
      Caller: "+14158675310",
      CallSid: "CA1234567890ABCDE",
    };
    const sig = computeTwilioSignature("12345", url, params);
    expect(sig).toBe("L/OH5YylLD5NRKLltdqwSvS0BnU=");
    expect(
      validateTwilioRequest({
        authToken: "12345",
        signature: "L/OH5YylLD5NRKLltdqwSvS0BnU=",
        url,
        params,
      })
    ).toBe(true);
    expect(
      validateTwilioRequest({
        authToken: "12345",
        signature: "tamperedSignatureValue000000=",
        url,
        params,
      })
    ).toBe(false);
  });

  it("handles Voice HTTPS port stripping and WSS trailing-slash normalization", () => {
    const token = "live_secret_token_9981";
    const strippedSig = computeTwilioSignature(
      token,
      "https://dispatch.example.com/api/twilio/twiml",
      { CallSid: "CA999" }
    );
    expect(
      validateTwilioRequest({
        authToken: token,
        signature: strippedSig,
        url: "https://dispatch.example.com:443/api/twilio/twiml",
        params: { CallSid: "CA999" },
      })
    ).toBe(true);

    const wssWithSlashSig = computeTwilioSignature(
      token,
      "wss://relay.example.com/ws/relay/",
      {}
    );
    expect(
      validateTwilioWsHandshake({
        authToken: token,
        signature: wssWithSlashSig,
        wsUrl: "wss://relay.example.com/ws/relay",
      })
    ).toBe(true);
  });

  it("validates application/json bodySHA256 webhooks", () => {
    const rawBody = '{"CallSid":"CA1234567890ABCDE","Caller":"+12349013030"}';
    const url =
      "https://example.com/myapp?bodySHA256=5ccde7145dfb8f56479710896586cb9d5911809d83afbe34627818790db0aec9";
    const token = "json_webhook_secret";
    const sig = computeTwilioSignature(token, url, {});

    expect(
      validateTwilioBodyRequest({
        authToken: token,
        signature: sig,
        url,
        rawBody,
      })
    ).toBe(true);

    expect(
      validateTwilioBodyRequest({
        authToken: token,
        signature: sig,
        url,
        rawBody: '{"CallSid":"TAMPERED"}',
      })
    ).toBe(false);
  });
});

describe("TwiML <Connect><ConversationRelay> & <Connect action> schema", () => {
  it("builds valid ConversationRelay XML with May-2025 reportInputDuringAgentSpeech and strips PCI keys", () => {
    const xml = buildConversationRelayTwiml({
      wsUrl: "wss://relay.example.com/ws/relay",
      connectActionUrl: "https://app.example.com/api/twilio/connect-action",
      customParameters: {
        desk: "grid-ops",
        callerNote: 'Vault "A" & <Pier 14>',
        cardNumber: "4111222233334444",
      },
    });

    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain(
      '<Connect action="https://app.example.com/api/twilio/connect-action">'
    );
    expect(xml).toContain('url="wss://relay.example.com/ws/relay"');
    expect(xml).toContain('dtmfDetection="true"');
    expect(xml).toContain('interruptible="any"');
    expect(xml).toContain('reportInputDuringAgentSpeech="any"');
    expect(xml).toContain('echoPromptFiltering="true"');
    expect(xml).toContain('applicationReconnect="true"');
    expect(xml).toContain(
      '<Parameter name="callerNote" value="Vault &quot;A&quot; &amp; &lt;Pier 14&gt;" />'
    );
    expect(xml).not.toContain("cardNumber");
    expect(xml).not.toContain("4111222233334444");
  });

  it("rejects insecure ws:// URLs unless local dev flag is explicitly enabled", () => {
    expect(() =>
      buildConversationRelayTwiml({ wsUrl: "ws://127.0.0.1:8787/ws/relay" })
    ).toThrow(/wss:\/\//);

    expect(
      buildConversationRelayTwiml({
        wsUrl: "ws://127.0.0.1:8787/ws/relay",
        allowInsecureLocalWs: true,
      })
    ).toContain('url="ws://127.0.0.1:8787/ws/relay"');
  });

  it("generates <Dial> transfer on handoffData and reconnect TwiML on unexpected drop", () => {
    const dialXml = buildConnectActionTwiml({
      handoffDataRaw: JSON.stringify({
        reasonCode: "emergency-hazmat",
        reason: "Gas odor in Pier 14",
      }),
      supervisorNumber: "+18005550100",
      callerIdNumber: "+18005550199",
    });
    expect(dialXml).toContain("<Dial");
    expect(dialXml).toContain("+18005550100</Dial>");

    const reconnectXml = buildConnectActionTwiml({
      handoffDataRaw: null,
      callStatus: "in-progress",
      reconnectWsUrl: "wss://relay.example.com/ws/relay",
    });
    expect(reconnectXml).toContain("<ConversationRelay");
    expect(reconnectXml).toContain('name="recoveredSession" value="true"');
  });
});

describe("ConversationRelay WebSocket JSON message validator", () => {
  it("validates inbound setup, prompt, interrupt, dtmf and blocks 64107/64101 outbound errors", () => {
    expect(
      parseInboundRelayMessage({
        type: "interrupt",
        utteranceUntilInterrupt: "Checking Pier 14",
        durationUntilInterruptMs: 460,
      }).ok
    ).toBe(true);

    expect(
      validateOutboundRelayMessage({
        type: "text",
        token: "Hello ",
        last: false,
        unexpectedField: 123,
      })
    ).toMatchObject({ ok: false, errorCode: 64107 });

    expect(
      validateOutboundRelayMessage({
        type: "text",
        token: "Hello",
        interruptible: "speech",
      })
    ).toMatchObject({ ok: false, errorCode: 64101 });

    expect(
      validateOutboundRelayMessage({
        type: "sendDigits",
        digits: "9www404#INVALID",
      })
    ).toMatchObject({ ok: false, errorCode: 64107 });

    expect(
      validateOutboundRelayMessage({
        type: "config",
        session: { welcomeGreeting: "illegal mid-call change" },
      })
    ).toMatchObject({ ok: false, errorCode: 64107 });

    const chunks = splitIntoSpeechTokens("Pressure at 34 PSI on Valve 18.", 3);
    expect(chunks.join("")).toBe("Pressure at 34 P S I on Valve 18.");
  });
});

describe("ConversationRelayEngine state machine, barge-in rollback & safety guardrails", () => {
  it("enforces two-step read-back lock before committing dispatch and emits SCADA sendDigits", async () => {
    const engine = new ConversationRelayEngine();
    await engine.processMessage({
      type: "setup",
      sessionId: "VX1",
      accountSid: "AC1",
      callSid: "CA1",
      from: "+14155550142",
      to: "+18005550199",
    });

    const stageTurn = await engine.processMessage({
      type: "prompt",
      voicePrompt: "Badge 419 at Pier 14, stage crew dispatch on Valve 18.",
      lang: "en-US",
      last: true,
    });

    expect(stageTurn.snapshot.stagedTicket?.ticketId).toBe("W-409");
    expect(stageTurn.snapshot.committedTickets).toHaveLength(0);

    const confirmTurn = await engine.processMessage({
      type: "dtmf",
      digit: "1",
    });

    expect(confirmTurn.snapshot.stagedTicket).toBeNull();
    expect(confirmTurn.snapshot.committedTickets).toHaveLength(1);
    expect(confirmTurn.snapshot.committedTickets[0].receiptSha256).toMatch(
      /^[a-f0-9]{64}$/
    );
    expect(
      confirmTurn.outboundFrames.some(
        (f) => f.type === "sendDigits" && f.digits === "9w404#"
      )
    ).toBe(true);
  });

  it("revokes read-back completion on early mid-sentence barge-in and cleanly swaps sectors", async () => {
    const engine = new ConversationRelayEngine();
    await engine.processMessage({
      type: "setup",
      sessionId: "VX2",
      accountSid: "AC1",
      callSid: "CA2",
      from: "+14155550142",
      to: "+18005550199",
    });

    await engine.processMessage({
      type: "prompt",
      voicePrompt: "Stage dispatch on Pier 14 Valve 18.",
      last: true,
    });

    // Caller interrupts at 420ms before hearing Valve V-18 or Delta-2
    const interrupted = await engine.processMessage({
      type: "interrupt",
      utteranceUntilInterrupt: "Tsing Yi Pier 14 Vault shows 34 P S I",
      durationUntilInterruptMs: 420,
    });

    expect(interrupted.snapshot.stagedTicket?.readBackCompleted).toBe(false);
    const lastAgent = [...interrupted.snapshot.transcript]
      .reverse()
      .find((t) => t.role === "agent");
    expect(lastAgent?.interrupted).toBe(true);
    expect(lastAgent?.text).toContain("interrupted at 420ms");

    // Premature "Confirm" after incomplete read-back must NOT commit blindly
    const blindConfirm = await engine.processMessage({
      type: "prompt",
      voicePrompt: "Confirm",
      last: true,
    });
    expect(blindConfirm.snapshot.committedTickets).toHaveLength(0);
    expect(blindConfirm.snapshot.stagedTicket?.readBackCompleted).toBe(true);

    // Caller overrides to Substation 7B instead -> rolls back W-409 and stages W-410
    const overrideTurn = await engine.processMessage({
      type: "prompt",
      voicePrompt: "Wait, scratch Pier 14, stage Substation 7B Kwun Tong instead.",
      last: true,
    });
    expect(overrideTurn.snapshot.stagedTicket?.sectorId).toBe("SEC-07");
    expect(overrideTurn.snapshot.stagedTicket?.ticketId).toBe("W-410");
  });

  it("triggers deterministic hazmat hard-lock and emits ConversationRelay end frame with handoffData", async () => {
    const engine = new ConversationRelayEngine();
    await engine.processMessage({
      type: "setup",
      sessionId: "VX3",
      accountSid: "AC1",
      callSid: "CA3",
      from: "+14155550142",
      to: "+18005550199",
    });
    await engine.processMessage({
      type: "prompt",
      voicePrompt: "Stage Pier 14 Valve 18.",
      last: true,
    });

    const hazmatTurn = await engine.processMessage({
      type: "prompt",
      voicePrompt: "Stop! I smell natural gas in the vault!",
      last: true,
    });

    expect(hazmatTurn.snapshot.connectionStatus).toBe("HANDOFF_ENDED");
    expect(hazmatTurn.snapshot.stagedTicket).toBeNull();
    const endFrame = hazmatTurn.outboundFrames.find((f) => f.type === "end");
    expect(endFrame?.type).toBe("end");
    if (endFrame?.type === "end") {
      const handoff = JSON.parse(endFrame.handoffData || "{}");
      expect(handoff.reasonCode).toBe("emergency-hazmat");
    }
  });

  it("emits full TTS + STT provider fields when switching to es-US via config to avoid Error 64106", async () => {
    const engine = new ConversationRelayEngine();
    await engine.processMessage({
      type: "setup",
      sessionId: "VX4",
      accountSid: "AC1",
      callSid: "CA4",
      from: "+14155550142",
      to: "+18005550199",
    });

    const esTurn = await engine.processMessage({
      type: "prompt",
      voicePrompt: "Habla español por favor",
      last: true,
    });

    const cfgFrame = esTurn.outboundFrames.find((f) => f.type === "config");
    expect(cfgFrame).toBeDefined();
    if (cfgFrame?.type === "config" && !Array.isArray(cfgFrame.language)) {
      expect(cfgFrame.language?.ttsProvider).toBe("ElevenLabs");
      expect(cfgFrame.language?.transcriptionProvider).toBe("Deepgram");
    }
  });
});

describe("Standalone RFC 6455 ConversationRelay WebSocket server", () => {
  it("enforces X-Twilio-Signature on WebSocket handshake when enabled", async () => {
    const authToken = "ws_test_secret_token";
    const srv = await startRelayWsServer({
      port: 0,
      authToken,
      requireSignature: true,
      tokenStreamDelayMs: 0,
    });

    try {
      // 1. Unsigned connection must be rejected with HTTP 403
      await expect(
        new Promise<void>((resolve, reject) => {
          const badWs = new WebSocket(srv.wsUrl);
          badWs.once("open", () => resolve());
          badWs.once("unexpected-response", (_req, res) => {
            reject(new Error(`HTTP_${res.statusCode}`));
          });
          badWs.once("error", reject);
        })
      ).rejects.toThrow(/HTTP_403/);

      // 2. Properly signed X-Twilio-Signature handshake succeeds and streams tokens
      const validSig = computeTwilioSignature(authToken, srv.wsUrl, {});
      const received: OutboundRelayMessage[] = [];

      await new Promise<void>((resolve, reject) => {
        const goodWs = new WebSocket(srv.wsUrl, {
          headers: { "X-Twilio-Signature": validSig },
        });
        goodWs.once("error", reject);
        goodWs.on("message", (data) => {
          const parsed = JSON.parse(data.toString()) as OutboundRelayMessage;
          received.push(parsed);
          if (parsed.type === "hints") {
            goodWs.close();
            resolve();
          }
        });
        goodWs.once("open", () => {
          goodWs.send(
            JSON.stringify({
              type: "setup",
              sessionId: "VX_LIVE_1",
              accountSid: "AC123",
              callSid: "CA_LIVE_1",
              from: "+14155550142",
              to: "+18005550199",
            })
          );
        });
      });

      expect(received.some((f) => f.type === "hints")).toBe(true);
    } finally {
      await srv.close();
    }
  });

  it("cancels in-flight token streaming on mid-sentence interrupt and preserves state on reconnect", async () => {
    const srv = await startRelayWsServer({
      port: 0,
      requireSignature: false,
      tokenStreamDelayMs: 45,
    });

    try {
      const tokensBeforeInterrupt: string[] = [];

      await new Promise<void>((resolve, reject) => {
        const ws1 = new WebSocket(srv.wsUrl);
        ws1.once("error", reject);
        ws1.on("message", (raw) => {
          const msg = JSON.parse(raw.toString()) as OutboundRelayMessage;
          if (msg.type === "text" && !msg.preemptible) {
            tokensBeforeInterrupt.push(msg.token);
            if (tokensBeforeInterrupt.length === 2) {
              // Fire interrupt mid-stream while remaining tokens are still queued!
              ws1.send(
                JSON.stringify({
                  type: "interrupt",
                  utteranceUntilInterrupt: tokensBeforeInterrupt.join(""),
                  durationUntilInterruptMs: 95,
                })
              );
              setTimeout(() => {
                ws1.close();
                resolve();
              }, 160);
            }
          }
        });
        ws1.once("open", () => {
          ws1.send(
            JSON.stringify({
              type: "setup",
              sessionId: "VX_STREAM_1",
              accountSid: "AC123",
              callSid: "CA_RECONNECT_TEST",
              from: "+14155550142",
              to: "+18005550199",
            })
          );
          ws1.send(
            JSON.stringify({
              type: "prompt",
              voicePrompt: "Stage Pier 14 Valve 18 dispatch.",
              last: true,
            })
          );
        });
      });

      // Full response has > 8 tokens; aborting after token #2 halts remaining tokens in flight
      expect(tokensBeforeInterrupt.length).toBeLessThanOrEqual(3);

      // Reconnect on a second WebSocket with the same CallSid and verify session continuity
      const reconnectFrames: OutboundRelayMessage[] = [];
      await new Promise<void>((resolve, reject) => {
        const ws2 = new WebSocket(srv.wsUrl);
        ws2.once("error", reject);
        ws2.on("message", (raw) => {
          const msg = JSON.parse(raw.toString()) as OutboundRelayMessage;
          reconnectFrames.push(msg);
          if (msg.type === "text" && msg.last) {
            ws2.close();
            resolve();
          }
        });
        ws2.once("open", () => {
          ws2.send(
            JSON.stringify({
              type: "setup",
              sessionId: "VX_STREAM_2",
              accountSid: "AC123",
              callSid: "CA_RECONNECT_TEST",
              from: "+14155550142",
              to: "+18005550199",
              connectionType: "reconnect",
              reconnectAttempt: 1,
            })
          );
        });
      });

      const combined = reconnectFrames
        .filter((f): f is Extract<OutboundRelayMessage, { type: "text" }> => f.type === "text")
        .map((f) => f.token)
        .join("");
      expect(combined).toContain("W-409");
    } finally {
      await srv.close();
    }
  });
});

describe("Next.js Twilio webhook & outbound anti-toll-fraud routes", () => {
  it("enforces X-Twilio-Signature on POST /api/twilio/twiml and /api/twilio/connect-action", async () => {
    const prevToken = process.env.TWILIO_AUTH_TOKEN;
    const prevValidate = process.env.TWILIO_VALIDATE_SIGNATURE;
    const prevAppUrl = process.env.PUBLIC_APP_URL;

    process.env.TWILIO_AUTH_TOKEN = "webhook_route_secret";
    process.env.TWILIO_VALIDATE_SIGNATURE = "true";
    process.env.PUBLIC_APP_URL = "https://lineward.example.com";

    try {
      const targetUrl = "https://lineward.example.com/api/twilio/twiml";
      const formParams = { CallSid: "CA777", From: "+14155550142" };
      const bodyStr = new URLSearchParams(formParams).toString();

      const unsignedReq = new NextRequest(targetUrl, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: bodyStr,
      });
      const unsignedRes = await postTwiml(unsignedReq);
      expect(unsignedRes.status).toBe(403);

      const validSig = computeTwilioSignature(
        "webhook_route_secret",
        targetUrl,
        formParams
      );
      const signedReq = new NextRequest(targetUrl, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-twilio-signature": validSig,
        },
        body: bodyStr,
      });
      const signedRes = await postTwiml(signedReq);
      expect(signedRes.status).toBe(200);
      const xml = await signedRes.text();
      expect(xml).toContain("<ConversationRelay");

      const actionUrl = "https://lineward.example.com/api/twilio/connect-action";
      const actionParams = {
        CallSid: "CA777",
        HandoffData: JSON.stringify({
          reasonCode: "supervisor-transfer",
          reason: "DTMF 0",
        }),
      };
      const actionSig = computeTwilioSignature(
        "webhook_route_secret",
        actionUrl,
        actionParams
      );
      const actionReq = new NextRequest(actionUrl, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-twilio-signature": actionSig,
        },
        body: new URLSearchParams(actionParams).toString(),
      });
      const actionRes = await postConnectAction(actionReq);
      expect(actionRes.status).toBe(200);
      expect(await actionRes.text()).toContain("<Dial");
    } finally {
      process.env.TWILIO_AUTH_TOKEN = prevToken;
      process.env.TWILIO_VALIDATE_SIGNATURE = prevValidate;
      process.env.PUBLIC_APP_URL = prevAppUrl;
    }
  });

  it("blocks non-allowlisted international prefixes on POST /api/twilio/call (anti-toll-fraud)", async () => {
    const blockedReq = new NextRequest("http://localhost:3510/api/twilio/call", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ to: "+442079460999" }),
    });
    const blockedRes = await postOutboundCall(blockedReq);
    expect(blockedRes.status).toBe(403);

    const badFormatReq = new NextRequest("http://localhost:3510/api/twilio/call", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ to: "555-0142" }),
    });
    const badFormatRes = await postOutboundCall(badFormatReq);
    expect(badFormatRes.status).toBe(400);
  });
});
