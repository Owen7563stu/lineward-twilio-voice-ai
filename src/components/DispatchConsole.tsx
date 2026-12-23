"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  PhoneCall,
  Square,
  Radio,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  Volume2,
  VolumeX,
  Mic,
  Terminal,
  Activity,
  RotateCcw,
  RefreshCw,
  Send,
  AlertTriangle,
  Lock,
  Cpu,
} from "lucide-react";
import type {
  SessionSnapshot,
  WireFrameRecord,
} from "@/lib/conversation-relay/engine";
import type {
  InboundRelayMessage,
  OutboundRelayMessage,
} from "@/lib/conversation-relay/protocol";
import { GRID_SECTORS } from "@/lib/conversation-relay/dispatch-tools";
import { ArchitectureDiagram } from "./ArchitectureDiagram";

interface PstnStatus {
  pstnConfigured: boolean;
  fromNumberMasked: string;
  allowedPrefixes: string[];
  maxCallSeconds: number;
  passcodeRequired: boolean;
  localWsUrl?: string | null;
  signatureEnforcement: string;
}

interface DisplayWireItem {
  id: string;
  seqLabel: string;
  direction: "inbound" | "outbound";
  offsetMs: number;
  title: string;
  bodyText: string;
  chunkCount?: number;
}

const DTMF_KEYS: Array<{ digit: string; sub: string }> = [
  { digit: "1", sub: "CONFIRM" },
  { digit: "2", sub: "STATUS" },
  { digit: "3", sub: "DEF" },
  { digit: "4", sub: "GHI" },
  { digit: "5", sub: "JKL" },
  { digit: "6", sub: "MNO" },
  { digit: "7", sub: "PQRS" },
  { digit: "8", sub: "TUV" },
  { digit: "9", sub: "CANCEL" },
  { digit: "*", sub: "REPEAT" },
  { digit: "0", sub: "SUPVR" },
  { digit: "#", sub: "POUND" },
];

function randomHex(len: number): string {
  const chars = "0123456789abcdef";
  let out = "";
  for (let i = 0; i < len; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function makeSetupFrame(
  callSid: string,
  sessionId: string,
  reconnectAttempt?: number
): InboundRelayMessage {
  return {
    type: "setup",
    sessionId,
    accountSid: "AC_SANDBOX_DEMO_LINEWARD_0001",
    parentCallSid: "",
    callSid,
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
    ...(reconnectAttempt
      ? { connectionType: "reconnect", reconnectAttempt }
      : { connectionType: "initial" }),
  };
}

function buildDisplayWireItems(
  frames: WireFrameRecord[],
  filter: "all" | "inbound" | "outbound",
  collapseTokens: boolean
): DisplayWireItem[] {
  const filtered = frames.filter((f) =>
    filter === "all" ? true : f.direction === filter
  );

  if (!collapseTokens) {
    return filtered.map((f, idx) => ({
      id: f.id,
      seqLabel: `#${idx + 1}`,
      direction: f.direction,
      offsetMs: f.offsetMs,
      title: `${f.direction === "inbound" ? "TWILIO -> APP" : "APP -> TWILIO"} · ${f.frameType}`,
      bodyText: JSON.stringify(f.payload, null, 2),
    }));
  }

  const grouped: DisplayWireItem[] = [];
  let i = 0;
  let seq = 1;

  while (i < filtered.length) {
    const cur = filtered[i];
    if (
      cur.direction === "outbound" &&
      cur.frameType === "text" &&
      !(cur.payload as { preemptible?: boolean }).preemptible
    ) {
      const startIdx = i;
      let combinedSpeech = "";
      let lastOffset = cur.offsetMs;
      while (
        i < filtered.length &&
        filtered[i].direction === "outbound" &&
        filtered[i].frameType === "text" &&
        !(filtered[i].payload as { preemptible?: boolean }).preemptible
      ) {
        const p = filtered[i].payload as { token: string };
        combinedSpeech += p.token;
        lastOffset = filtered[i].offsetMs;
        i += 1;
      }
      const count = i - startIdx;
      grouped.push({
        id: cur.id,
        seqLabel: `#${seq++}`,
        direction: "outbound",
        offsetMs: lastOffset,
        chunkCount: count,
        title: `APP -> TWILIO · text (${count} streamed tokens, last=true)`,
        bodyText: JSON.stringify({
          type: "text",
          tokens: count,
          speech: combinedSpeech,
          last: true,
        }),
      });
      continue;
    }

    let formattedBody = JSON.stringify(cur.payload);
    if (cur.frameType === "end") {
      const endPayload = cur.payload as { type: "end"; handoffData?: string };
      if (endPayload.handoffData) {
        try {
          formattedBody = JSON.stringify(
            {
              type: "end",
              handoffData: JSON.parse(endPayload.handoffData) as unknown,
            },
            null,
            2
          );
        } catch {
          // keep string
        }
      }
    }

    grouped.push({
      id: cur.id,
      seqLabel: `#${seq++}`,
      direction: cur.direction,
      offsetMs: cur.offsetMs,
      title: `${cur.direction === "inbound" ? "TWILIO -> APP" : "APP -> TWILIO"} · ${cur.frameType}`,
      bodyText: formattedBody,
    });
    i += 1;
  }

  return grouped;
}

export interface DispatchConsoleProps {
  initialSnapshot: SessionSnapshot;
  initialHistory: InboundRelayMessage[];
  initialTwimlXml: string;
}

export function DispatchConsole({
  initialSnapshot,
  initialHistory,
  initialTwimlXml,
}: DispatchConsoleProps) {
  const [snapshot, setSnapshot] = useState<SessionSnapshot>(initialSnapshot);
  const [history, setHistory] = useState<InboundRelayMessage[]>(initialHistory);
  const [twimlXml, setTwimlXml] = useState<string>(initialTwimlXml);
  const [activeDrill, setActiveDrill] = useState<number>(1);

  const [promptInput, setPromptInput] = useState<string>(
    "Inspect Kwun Tong Substation 7B Feeder 704 and stage crew dispatch."
  );
  const [isStreamingTokens, setIsStreamingTokens] = useState<boolean>(false);
  const [streamingBuffer, setStreamingBuffer] = useState<string>("");
  const [activeInspectorTab, setActiveInspectorTab] = useState<
    "frames" | "tools" | "twiml"
  >("frames");
  const [frameFilter, setFrameFilter] = useState<"all" | "inbound" | "outbound">(
    "all"
  );
  const [collapseTokenChunks, setCollapseTokenChunks] = useState<boolean>(true);
  const [audioEnabled, setAudioEnabled] = useState<boolean>(false);
  const [isListeningMic, setIsListeningMic] = useState<boolean>(false);
  const [micNotice, setMicNotice] = useState<string>("");

  // Outbound PSTN panel state
  const [pstnStatus, setPstnStatus] = useState<PstnStatus | null>(null);
  const [dialPhone, setDialPhone] = useState<string>("+14155550142");
  const [dialPasscode, setDialPasscode] = useState<string>("");
  const [dialFeedback, setDialFeedback] = useState<{
    tone: "neutral" | "ok" | "err";
    message: string;
  } | null>(null);
  const [isDialing, setIsDialing] = useState<boolean>(false);
  const [wsConnected, setWsConnected] = useState<boolean>(false);

  const streamAbortRef = useRef<AbortController | null>(null);
  const streamStartMsRef = useRef<number>(0);
  const currentSpokenRef = useRef<string>("");
  const historyRef = useRef<InboundRelayMessage[]>(initialHistory);
  const liveSocketRef = useRef<WebSocket | null>(null);
  const wireListRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/twilio/call")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: PstnStatus | null) => {
        if (!data || cancelled) return;
        setPstnStatus(data);
        if (data.localWsUrl && typeof WebSocket !== "undefined") {
          const sock = new WebSocket(data.localWsUrl);
          liveSocketRef.current = sock;
          sock.onopen = () => {
            if (cancelled) return;
            setWsConnected(true);
            for (const priorFrame of historyRef.current) {
              sock.send(JSON.stringify(priorFrame));
            }
          };
          sock.onclose = () => {
            if (!cancelled) setWsConnected(false);
          };
          sock.onerror = () => {
            if (!cancelled) setWsConnected(false);
          };
        }
      })
      .catch(() => {
        // ignore status fetch error
      });

    fetch("/api/twilio/twiml")
      .then((r) => (r.ok ? r.text() : ""))
      .then((xml) => {
        if (xml && !cancelled) setTwimlXml(xml);
      })
      .catch(() => {
        // ignore twiml preview error
      });

    return () => {
      cancelled = true;
      if (liveSocketRef.current) {
        liveSocketRef.current.close();
        liveSocketRef.current = null;
      }
    };
  }, []);

  // Auto-scroll chronological wire inspector to latest frame on update
  useEffect(() => {
    if (wireListRef.current) {
      wireListRef.current.scrollTop = wireListRef.current.scrollHeight;
    }
  }, [snapshot.wireFrames.length, frameFilter, collapseTokenChunks]);

  const stopBrowserSpeech = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const speakBrowserText = useCallback(
    (text: string) => {
      if (
        !audioEnabled ||
        typeof window === "undefined" ||
        !("speechSynthesis" in window)
      ) {
        return;
      }
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 1.04;
      utter.pitch = 0.96;
      window.speechSynthesis.speak(utter);
    },
    [audioEnabled]
  );

  const playTokensClientSide = useCallback(
    async (
      outboundFrames: OutboundRelayMessage[],
      isEndedAfterTurn: boolean
    ) => {
      if (streamAbortRef.current) {
        streamAbortRef.current.abort();
      }
      const controller = new AbortController();
      streamAbortRef.current = controller;

      const textFrames = outboundFrames.filter(
        (f): f is Extract<OutboundRelayMessage, { type: "text" }> =>
          f.type === "text" && !f.preemptible
      );

      if (textFrames.length === 0) {
        setIsStreamingTokens(false);
        setStreamingBuffer("");
        return;
      }

      const fullLine = textFrames.map((f) => f.token).join("");
      speakBrowserText(fullLine);

      // If the session already emitted `end`, finish immediately without leaving a live stream banner
      if (isEndedAfterTurn) {
        setIsStreamingTokens(false);
        setStreamingBuffer("");
        return;
      }

      setIsStreamingTokens(true);
      setStreamingBuffer("");
      currentSpokenRef.current = "";
      streamStartMsRef.current = Date.now();

      for (const frame of textFrames) {
        if (controller.signal.aborted) {
          return;
        }
        currentSpokenRef.current += frame.token;
        setStreamingBuffer(currentSpokenRef.current);
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 45);
          controller.signal.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              resolve();
            },
            { once: true }
          );
        });
      }

      if (!controller.signal.aborted) {
        setIsStreamingTokens(false);
      }
    },
    [speakBrowserText]
  );

  const dispatchInboundFrame = useCallback(
    async (
      frame: InboundRelayMessage,
      baseHistory?: InboundRelayMessage[],
      skipTokenAnimation?: boolean
    ): Promise<{
      snapshot: SessionSnapshot;
      nextHistory: InboundRelayMessage[];
      outboundFrames: OutboundRelayMessage[];
    } | null> => {
      const prior = baseHistory ?? historyRef.current;
      if (
        liveSocketRef.current &&
        liveSocketRef.current.readyState === WebSocket.OPEN
      ) {
        liveSocketRef.current.send(JSON.stringify(frame));
      }
      const res = await fetch("/api/relay/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          history: prior,
          frame,
        }),
      });

      if (!res.ok) return null;

      const data = (await res.json()) as {
        outboundFrames: OutboundRelayMessage[];
        snapshot: SessionSnapshot;
      };

      const nextHistory = [...prior, frame];
      historyRef.current = nextHistory;
      setHistory(nextHistory);
      setSnapshot(data.snapshot);

      if (!skipTokenAnimation) {
        void playTokensClientSide(
          data.outboundFrames,
          data.snapshot.connectionStatus === "HANDOFF_ENDED"
        );
      }

      return {
        snapshot: data.snapshot,
        nextHistory,
        outboundFrames: data.outboundFrames,
      };
    },
    [playTokensClientSide]
  );

  const handleSendPrompt = async (customText?: string) => {
    const text = (customText ?? promptInput).trim();
    if (!text) return;

    if (snapshot.connectionStatus === "HANDOFF_ENDED") {
      const freshCallSid = `CA${randomHex(32)}`;
      const freshSessionId = `VX${randomHex(32)}`;
      const setup = makeSetupFrame(freshCallSid, freshSessionId);
      const resetRes = await dispatchInboundFrame(setup, [], true);
      const base = resetRes ? resetRes.nextHistory : [setup];
      await dispatchInboundFrame(
        {
          type: "prompt",
          voicePrompt: text,
          lang: "en-US",
          last: true,
          turnState: "end",
        },
        base
      );
      if (!customText) setPromptInput("");
      return;
    }

    await dispatchInboundFrame({
      type: "prompt",
      voicePrompt: text,
      lang: snapshot.activeLanguage,
      last: true,
      turnState: "end",
    });
    if (!customText) setPromptInput("");
  };

  const handleBargeInInterrupt = async (overrideUtterance?: string) => {
    if (streamAbortRef.current) {
      streamAbortRef.current.abort();
    }
    stopBrowserSpeech();
    setIsStreamingTokens(false);

    const elapsedMs =
      streamStartMsRef.current > 0
        ? Math.max(180, Date.now() - streamStartMsRef.current)
        : 520;

    const lastAgentTurn = [...snapshot.transcript]
      .reverse()
      .find((t) => t.role === "agent");
    const fallbackPrefix = lastAgentTurn
      ? lastAgentTurn.text.split(" ").slice(0, 6).join(" ")
      : "Read-back for Ticket";

    const heardText =
      currentSpokenRef.current.trim().length > 0
        ? currentSpokenRef.current.trim()
        : fallbackPrefix;

    const interruptRes = await dispatchInboundFrame(
      {
        type: "interrupt",
        utteranceUntilInterrupt: heardText,
        durationUntilInterruptMs: elapsedMs,
      },
      undefined,
      true
    );

    if (overrideUtterance && interruptRes) {
      await dispatchInboundFrame(
        {
          type: "prompt",
          voicePrompt: overrideUtterance,
          lang: snapshot.activeLanguage,
          last: true,
          turnState: "end",
        },
        interruptRes.nextHistory
      );
    }
  };

  const handleDtmfPress = async (digit: string) => {
    if (snapshot.connectionStatus === "HANDOFF_ENDED") return;
    if (streamAbortRef.current) {
      streamAbortRef.current.abort();
    }
    stopBrowserSpeech();
    setIsStreamingTokens(false);
    setStreamingBuffer("");
    if (digit === "0") {
      setActiveDrill(0);
    }

    await dispatchInboundFrame({
      type: "dtmf",
      digit,
    });
  };

  const handleResetCall = async () => {
    if (streamAbortRef.current) {
      streamAbortRef.current.abort();
    }
    stopBrowserSpeech();
    setIsStreamingTokens(false);
    setStreamingBuffer("");
    setActiveDrill(0);

    const callSid = `CA${randomHex(32)}`;
    const sessionId = `VX${randomHex(32)}`;
    await dispatchInboundFrame(makeSetupFrame(callSid, sessionId), [], true);
  };

  const handleSimulateReconnect = async () => {
    const nextAttempt = snapshot.reconnectCount + 1;
    const sessionId = `VX${randomHex(32)}`;
    await dispatchInboundFrame(
      makeSetupFrame(snapshot.callSid, sessionId, nextAttempt)
    );
  };

  const runBargeInScenario = async () => {
    setActiveDrill(2);
    const callSid = `CA${randomHex(32)}`;
    const sessionId = `VX${randomHex(32)}`;
    const setup = makeSetupFrame(callSid, sessionId);
    const s1 = await dispatchInboundFrame(setup, [], true);
    if (!s1) return;

    const s2 = await dispatchInboundFrame(
      {
        type: "prompt",
        voicePrompt:
          "Badge 419 at Tsing Yi Pier 14 Vault, pressure dropped to 34 PSI, stage dispatch on Valve 18.",
        lang: "en-US",
        last: true,
        turnState: "end",
      },
      s1.nextHistory,
      true
    );
    if (!s2) return;

    const s3 = await dispatchInboundFrame(
      {
        type: "interrupt",
        utteranceUntilInterrupt:
          "Tsing Yi Pier 14 Vault shows 34 PSI. Read-back for Ticket W-409",
        durationUntilInterruptMs: 540,
      },
      s2.nextHistory,
      true
    );
    if (!s3) return;

    await dispatchInboundFrame(
      {
        type: "prompt",
        voicePrompt:
          "Wait, scratch Pier 14, wrong vault! Stage Kwun Tong Substation 7B Feeder 704 instead.",
        lang: "en-US",
        last: true,
        turnState: "end",
      },
      s3.nextHistory,
      true
    );
  };

  const handleMicCapture = () => {
    if (typeof window === "undefined") return;
    const SpeechRec =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;

    if (!SpeechRec) {
      setMicNotice(
        "Browser Web Speech STT unavailable here; type your spoken turn or click a call drill."
      );
      return;
    }

    if (isListeningMic) return;
    setMicNotice("");
    setIsListeningMic(true);

    const recognition = new (SpeechRec as new () => {
      lang: string;
      interimResults: boolean;
      maxAlternatives: number;
      onresult: (ev: {
        results: ArrayLike<ArrayLike<{ transcript: string }>>;
      }) => void;
      onerror: () => void;
      onend: () => void;
      start: () => void;
    })();

    recognition.lang = snapshot.activeLanguage;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      const spoken = event.results?.[0]?.[0]?.transcript || "";
      if (spoken.trim()) {
        void handleSendPrompt(spoken.trim());
      }
    };
    recognition.onerror = () => {
      setIsListeningMic(false);
      setMicNotice("Microphone permission declined; use text turn or call drills.");
    };
    recognition.onend = () => {
      setIsListeningMic(false);
    };
    recognition.start();
  };

  const handleTriggerPstnCall = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsDialing(true);
    setDialFeedback(null);
    try {
      const res = await fetch("/api/twilio/call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: dialPhone.trim(),
          passcode: dialPasscode.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        callSid?: string;
        error?: string;
      };
      if (res.ok && data.ok) {
        setDialFeedback({
          tone: "ok",
          message: `Outbound PSTN call queued (${data.callSid}). Answer your phone to speak with LineWard.`,
        });
      } else {
        setDialFeedback({
          tone: res.status === 503 ? "neutral" : "err",
          message: data.error || "Outbound call request declined.",
        });
      }
    } catch {
      setDialFeedback({
        tone: "err",
        message: "Network error contacting /api/twilio/call.",
      });
    } finally {
      setIsDialing(false);
    }
  };

  const isCallEnded = snapshot.connectionStatus === "HANDOFF_ENDED";

  const latestLatency =
    snapshot.latencyHistory[snapshot.latencyHistory.length - 1] ?? {
      turnNumber: 1,
      sttEndpointingMs: 144,
      guardrailAndToolMs: 33,
      firstTokenMs: 91,
      totalTurnToVoiceMs: 268,
      mode: "deterministic-planner" as const,
    };

  const displayWireItems = useMemo(
    () =>
      buildDisplayWireItems(
        snapshot.wireFrames,
        frameFilter,
        collapseTokenChunks
      ),
    [snapshot.wireFrames, frameFilter, collapseTokenChunks]
  );

  const activePagerDigits =
    snapshot.stagedTicket?.scadaPagerDigits ??
    snapshot.committedTickets[snapshot.committedTickets.length - 1]
      ?.scadaPagerDigits ??
    GRID_SECTORS.find((s) => s.sectorId === snapshot.activeSectorId)
      ?.scadaPagerDigits ??
    "9w404#";

  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-12 pt-5 sm:px-6">
      {/* Header Bar */}
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#283444] bg-[#11161c] px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[#324154] bg-[#161d25] text-[#10b981]">
            <Radio className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base font-semibold tracking-tight text-[#f1f5f9] sm:text-lg">
                LineWard Municipal Dispatch
              </h1>
              <span className="rounded border border-[#10b981]/50 bg-[#10b981]/10 px-2 py-0.5 font-mono text-[11px] font-medium text-[#34d399]">
                Twilio ConversationRelay
              </span>
            </div>
            <p className="text-xs text-[#cbd5e1]">
              Hands-free water, gas &amp; substation hotline with mid-sentence barge-in rollback, two-step read-back locks, and DTMF 0 supervisor bridge.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="call-status-pill"
            title={`Full CallSid: ${snapshot.callSid}`}
            className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 font-mono text-xs font-medium ${
              isCallEnded
                ? "border-[#ef4444]/60 bg-[#ef4444]/15 text-[#fca5a5]"
                : "border-[#10b981]/60 bg-[#10b981]/15 text-[#6ee7b7]"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                isCallEnded ? "bg-[#ef4444]" : "bg-[#10b981]"
              }`}
            />
            {isCallEnded
              ? "SUPERVISOR DIALED (END SENT)"
              : `LIVE · ${snapshot.callSid.slice(0, 10)}…${snapshot.callSid.slice(-4)}`}
          </span>

          <span
            data-testid="transport-mode-pill"
            className="rounded border border-[#2e3c4e] bg-[#161d25] px-2.5 py-1 font-mono text-xs text-[#cbd5e1]"
          >
            {isCallEnded
              ? "Session Handed Off"
              : wsConnected
                ? "WS Live Socket"
                : "HTTP Relay Engine"}{" "}
            · Badge {snapshot.callerBadge} · {snapshot.activeLanguage}
          </span>

          <button
            type="button"
            data-testid="toggle-audio-btn"
            onClick={() => {
              if (audioEnabled) stopBrowserSpeech();
              setAudioEnabled((prev) => !prev);
            }}
            className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium transition ${
              audioEnabled
                ? "border-[#38bdf8] bg-[#38bdf8]/15 text-[#7dd3fc]"
                : "border-[#334155] bg-[#161d25] text-[#cbd5e1] hover:text-[#f1f5f9]"
            }`}
          >
            {audioEnabled ? (
              <>
                <Volume2 className="h-3.5 w-3.5" /> Speaker Audio: On
              </>
            ) : (
              <>
                <VolumeX className="h-3.5 w-3.5" /> Speaker Audio: Off
              </>
            )}
          </button>
        </div>
      </header>

      {/* 1-Click Judge Scenario Bar */}
      <section
        aria-label="Judge test scenarios"
        className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-[#283444] bg-[#11161c] p-3"
      >
        <span className="mr-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-[#cbd5e1]">
          Judge Call Drills:
        </span>

        <button
          type="button"
          data-testid="scenario-stage-pier14"
          onClick={() => {
            setActiveDrill(1);
            void handleSendPrompt(
              "Badge 419 at Tsing Yi Pier 14 Vault, cooling main dropped to 34 PSI, stage dispatch on Valve 18."
            );
          }}
          className={`rounded border px-2.5 py-1.5 text-xs font-medium transition ${
            activeDrill === 1
              ? "border-[#38bdf8] bg-[#38bdf8]/15 text-[#f1f5f9]"
              : "border-[#334155] bg-[#161d25] text-[#cbd5e1] hover:border-[#475569]"
          }`}
        >
          1. Stage Pier 14 Read-Back
        </button>

        <button
          type="button"
          data-testid="scenario-barge-in"
          onClick={() => void runBargeInScenario()}
          className={`rounded border px-2.5 py-1.5 text-xs font-medium transition ${
            activeDrill === 2
              ? "border-[#f59e0b] bg-[#f59e0b]/20 text-[#fde68a]"
              : "border-[#334155] bg-[#161d25] text-[#cbd5e1] hover:border-[#f59e0b]/60"
          }`}
        >
          2. Mid-Sentence Barge-In Override
        </button>

        <button
          type="button"
          data-testid="scenario-confirm-dtmf1"
          disabled={isCallEnded}
          onClick={() => {
            setActiveDrill(3);
            void handleDtmfPress("1");
          }}
          className={`rounded border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-40 ${
            activeDrill === 3
              ? "border-[#10b981] bg-[#10b981]/20 text-[#a7f3d0]"
              : "border-[#334155] bg-[#161d25] text-[#cbd5e1] hover:border-[#10b981]/60"
          }`}
        >
          3. DTMF 1 Confirm + Pager Tone
        </button>

        <button
          type="button"
          data-testid="scenario-hazmat-lock"
          onClick={() => {
            setActiveDrill(4);
            void handleSendPrompt(
              "Hold everything, I smell natural gas inside the Pier 14 vault!"
            );
          }}
          className={`rounded border px-2.5 py-1.5 text-xs font-medium transition ${
            activeDrill === 4
              ? "border-[#ef4444] bg-[#ef4444]/20 text-[#fecaca]"
              : "border-[#334155] bg-[#161d25] text-[#cbd5e1] hover:border-[#ef4444]/60"
          }`}
        >
          4. Gas-Odor Crisis Handoff
        </button>

        <button
          type="button"
          data-testid="scenario-reconnect"
          disabled={isCallEnded}
          onClick={() => void handleSimulateReconnect()}
          className="inline-flex items-center gap-1.5 rounded border border-[#334155] bg-[#161d25] px-2.5 py-1.5 text-xs text-[#cbd5e1] transition hover:text-[#f1f5f9] disabled:opacity-40"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Socket Reconnect
        </button>

        <button
          type="button"
          data-testid="scenario-reset-call"
          onClick={() => void handleResetCall()}
          className="ml-auto inline-flex items-center gap-1.5 rounded border border-[#38bdf8]/60 bg-[#38bdf8]/10 px-2.5 py-1.5 text-xs font-medium text-[#7dd3fc] transition hover:bg-[#38bdf8]/20"
        >
          <RotateCcw className="h-3.5 w-3.5" /> New Call Leg
        </button>
      </section>

      {/* Main 12-Col Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left 5 Columns: Live Call Transcript, Barge-In Controls, DTMF Keypad & PSTN Dialer */}
        <div className="space-y-4 lg:col-span-5">
          {/* Call Transcript & Voice Turn Box */}
          <div className="rounded-lg border border-[#283444] bg-[#11161c] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-[#f1f5f9]">
                <PhoneCall className="h-4 w-4 text-[#10b981]" />
                ConversationRelay Call Leg
              </h2>
              <button
                type="button"
                data-testid="barge-in-btn"
                onClick={() =>
                  void handleBargeInInterrupt(
                    "Scratch that sector, check Quarry Bay Trunk Main instead."
                  )
                }
                disabled={isCallEnded}
                className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 font-mono text-[11px] font-medium transition ${
                  isCallEnded
                    ? "cursor-not-allowed border-[#24303f] bg-[#141b23] text-[#64748b]"
                    : "border-[#f59e0b]/70 bg-[#f59e0b]/15 text-[#fcd34d] hover:bg-[#f59e0b]/25"
                }`}
              >
                <Square className="h-3 w-3 fill-current" />
                {isCallEnded ? "Call Ended" : "Interrupt Speech"}
              </button>
            </div>

            {isStreamingTokens && !isCallEnded && (
              <div
                data-testid="live-token-stream-banner"
                className="mb-3 rounded border border-[#38bdf8]/50 bg-[#38bdf8]/10 px-3 py-2 font-mono text-xs text-[#7dd3fc]"
              >
                <span className="mr-2 inline-block h-2 w-2 animate-pulse rounded-full bg-[#38bdf8]" />
                Outbound token stream: &quot;{streamingBuffer}&quot;
              </div>
            )}

            {/* Transcript Feed */}
            <div
              data-testid="call-transcript-list"
              className="mb-3 max-h-[320px] space-y-2.5 overflow-y-auto rounded border border-[#222d3b] bg-[#0b0e11] p-3"
            >
              {snapshot.transcript.map((item) => (
                <div
                  key={item.id}
                  className={`rounded px-3 py-2 text-xs leading-relaxed ${
                    item.role === "caller"
                      ? "border border-[#324154] bg-[#161d25] text-[#f1f5f9]"
                      : item.role === "agent"
                        ? item.interrupted
                          ? "border border-[#f59e0b]/50 bg-[#f59e0b]/10 text-[#fde68a]"
                          : "border border-[#10b981]/40 bg-[#10b981]/10 text-[#d1fae5]"
                        : "border border-[#24303f] bg-[#11161c] font-mono text-[11px] text-[#cbd5e1]"
                  }`}
                >
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-1 font-mono text-[10px] uppercase tracking-wider text-[#cbd5e1]">
                    <span>
                      {item.role === "caller"
                        ? `Caller (${snapshot.callerFrom})`
                        : item.role === "agent"
                          ? "LineWard Dispatcher"
                          : "Relay Session Event"}
                    </span>
                    {item.interrupted && (
                      <span className="font-semibold text-[#fbbf24]">
                        TRUNCATED AT {item.interruptedAfterMs}ms
                      </span>
                    )}
                  </div>
                  <p className="m-0 break-words">{item.text}</p>
                </div>
              ))}
            </div>

            {/* Spoken / Text Turn Composer */}
            {isCallEnded ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#ef4444]/40 bg-[#ef4444]/10 p-3 text-xs text-[#fecaca]">
                <span>
                  Call transferred to Duty Supervisor via &lt;Dial&gt;. Start a new call leg to send further turns.
                </span>
                <button
                  type="button"
                  onClick={() => void handleResetCall()}
                  className="rounded bg-[#f1f5f9] px-2.5 py-1 font-semibold text-[#0b0e11] hover:bg-white"
                >
                  Start New Call Leg
                </button>
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSendPrompt();
                }}
                className="space-y-2"
              >
                <textarea
                  rows={2}
                  data-testid="caller-prompt-input"
                  value={promptInput}
                  onChange={(e) => setPromptInput(e.target.value)}
                  placeholder="Type or speak caller utterance (for example: Confirm dispatch)..."
                  className="w-full resize-none rounded border border-[#334155] bg-[#0b0e11] px-3 py-2 text-xs leading-relaxed text-[#f1f5f9] placeholder-[#94a3b8] focus:border-[#38bdf8] focus:outline-none"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleMicCapture}
                      className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-xs font-medium transition ${
                        isListeningMic
                          ? "border-[#ef4444] bg-[#ef4444]/20 text-[#fca5a5]"
                          : "border-[#334155] bg-[#161d25] text-[#cbd5e1] hover:text-[#f1f5f9]"
                      }`}
                    >
                      <Mic className="h-3.5 w-3.5" />
                      {isListeningMic ? "Listening..." : "Push-to-Talk"}
                    </button>
                    <button
                      type="button"
                      data-testid="lang-es-btn"
                      onClick={() => void handleSendPrompt("Habla español por favor")}
                      className="rounded border border-[#334155] bg-[#161d25] px-2 py-1.5 font-mono text-[11px] text-[#cbd5e1] hover:text-[#f1f5f9]"
                    >
                      es-US
                    </button>
                    <button
                      type="button"
                      data-testid="lang-en-btn"
                      onClick={() => void handleSendPrompt("Switch to English")}
                      className="rounded border border-[#334155] bg-[#161d25] px-2 py-1.5 font-mono text-[11px] text-[#cbd5e1] hover:text-[#f1f5f9]"
                    >
                      en-US
                    </button>
                  </div>

                  <button
                    type="submit"
                    data-testid="send-prompt-btn"
                    className="inline-flex items-center gap-1.5 rounded bg-[#10b981] px-3.5 py-1.5 text-xs font-semibold text-[#051811] transition hover:bg-[#34d399]"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Send Voice Turn
                  </button>
                </div>
                {micNotice && (
                  <p className="m-0 text-[11px] text-[#fbbf24]">{micNotice}</p>
                )}
              </form>
            )}
          </div>

          {/* 12-Key Telephone DTMF Pad */}
          <div className="rounded-lg border border-[#283444] bg-[#11161c] p-4">
            <div className="mb-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#f1f5f9]">
                  Telephone DTMF Keypad
                </h2>
                <span className="font-mono text-[11px] text-[#94a3b8]">
                  {isCallEnded ? "Locked (handed off)" : "dtmfDetection=true"}
                </span>
              </div>
              <p className="mt-0.5 font-mono text-[11px] text-[#cbd5e1]">
                1 Confirm · 2 Status · 9 Cancel · * Repeat · 0 Supervisor
              </p>
            </div>
            <div
              data-testid="dtmf-keypad"
              className="grid grid-cols-3 gap-2"
            >
              {DTMF_KEYS.map(({ digit, sub }) => {
                const highlight = isCallEnded
                  ? "border-[#222d3b] bg-[#121820] text-[#64748b]"
                  : digit === "0"
                    ? "border-[#ef4444]/60 bg-[#161d25] text-[#fca5a5] hover:border-[#ef4444]"
                    : digit === "1"
                      ? "border-[#10b981]/60 bg-[#161d25] text-[#6ee7b7] hover:border-[#10b981]"
                      : digit === "9"
                        ? "border-[#f59e0b]/60 bg-[#161d25] text-[#fcd34d] hover:border-[#f59e0b]"
                        : "border-[#324154] bg-[#161d25] text-[#f1f5f9] hover:border-[#38bdf8]";
                return (
                  <button
                    key={digit}
                    type="button"
                    disabled={isCallEnded}
                    data-testid={`dtmf-key-${digit === "*" ? "star" : digit === "#" ? "hash" : digit}`}
                    onClick={() => void handleDtmfPress(digit)}
                    className={`flex flex-col items-center justify-center rounded border py-2 transition disabled:cursor-not-allowed ${highlight}`}
                  >
                    <span className="font-mono text-sm font-bold">{digit}</span>
                    <span
                      className={`font-mono text-[10px] tracking-wider ${
                        isCallEnded ? "text-[#475569]" : "text-[#cbd5e1]"
                      }`}
                    >
                      {sub}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Outbound PSTN Call Launcher */}
          <div className="rounded-lg border border-[#283444] bg-[#11161c] p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[#f1f5f9]">
                <Lock className="h-3.5 w-3.5 text-[#38bdf8]" />
                Outbound PSTN Call Trigger
              </h2>
              <span
                className={`rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${
                  pstnStatus?.pstnConfigured
                    ? "border-[#10b981]/50 bg-[#10b981]/10 text-[#6ee7b7]"
                    : "border-[#f59e0b]/50 bg-[#f59e0b]/10 text-[#fcd34d]"
                }`}
              >
                {pstnStatus?.pstnConfigured
                  ? `PSTN Ready (${pstnStatus.fromNumberMasked})`
                  : "PSTN Keys Pending (Simulator Active)"}
              </span>
            </div>
            <p className="mb-3 text-xs leading-relaxed text-[#cbd5e1]">
              When Twilio credentials are loaded, dials your handset and binds{" "}
              <code className="font-mono text-[#f1f5f9]">/api/twilio/twiml</code>.
              Protected by E.164 prefix allowlist (
              <code className="font-mono text-[#f1f5f9]">
                {pstnStatus?.allowedPrefixes.join(", ") || "+1, +852"}
              </code>
              ), <code className="font-mono text-[#f1f5f9]">180s</code> call limit, and IP rate caps.
            </p>
            <form onSubmit={handleTriggerPstnCall} className="space-y-2">
              <div className="flex gap-2">
                <input
                  type="tel"
                  data-testid="pstn-phone-input"
                  value={dialPhone}
                  onChange={(e) => setDialPhone(e.target.value)}
                  placeholder="+14155550142"
                  className="min-w-0 flex-1 rounded border border-[#334155] bg-[#0b0e11] px-3 py-1.5 font-mono text-xs text-[#f1f5f9] focus:border-[#38bdf8] focus:outline-none"
                />
                {pstnStatus?.passcodeRequired && (
                  <input
                    type="password"
                    value={dialPasscode}
                    onChange={(e) => setDialPasscode(e.target.value)}
                    placeholder="Passcode"
                    className="w-24 rounded border border-[#334155] bg-[#0b0e11] px-2.5 py-1.5 font-mono text-xs text-[#f1f5f9]"
                  />
                )}
                <button
                  type="submit"
                  data-testid="pstn-dial-btn"
                  disabled={isDialing}
                  className="shrink-0 rounded border border-[#38bdf8] bg-[#38bdf8]/15 px-3 py-1.5 text-xs font-semibold text-[#7dd3fc] transition hover:bg-[#38bdf8]/25 disabled:opacity-50"
                >
                  {isDialing ? "Dialing..." : "Request PSTN Call"}
                </button>
              </div>
              {dialFeedback && (
                <div
                  data-testid="pstn-dial-feedback"
                  className={`rounded border px-3 py-2 text-xs ${
                    dialFeedback.tone === "ok"
                      ? "border-[#10b981]/50 bg-[#10b981]/10 text-[#a7f3d0]"
                      : dialFeedback.tone === "neutral"
                        ? "border-[#f59e0b]/50 bg-[#f59e0b]/10 text-[#fde68a]"
                        : "border-[#ef4444]/50 bg-[#ef4444]/10 text-[#fecaca]"
                  }`}
                >
                  {dialFeedback.message}
                </div>
              )}
            </form>
          </div>
        </div>

        {/* Right 7 Columns: Guardrail State, Sector Grid, Latency Waterfall & Protocol Inspector */}
        <div className="space-y-4 lg:col-span-7">
          {/* Active Read-Back Lock / Handoff Banner */}
          <div
            data-testid="guardrail-state-card"
            className={`rounded-lg border p-4 ${
              isCallEnded
                ? "border-[#ef4444]/70 bg-[#ef4444]/10"
                : snapshot.stagedTicket
                  ? "border-[#f59e0b]/70 bg-[#f59e0b]/10"
                  : snapshot.committedTickets.length > 0
                    ? "border-[#10b981]/70 bg-[#10b981]/10"
                    : "border-[#283444] bg-[#11161c]"
            }`}
          >
            {isCallEnded && snapshot.handoffResult ? (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-[#fca5a5]">
                    <ShieldAlert className="h-4 w-4 text-[#ef4444]" />
                    SUPERVISOR HANDOFF EMITTED (ConversationRelay end frame)
                  </span>
                  <span className="rounded border border-[#ef4444]/50 bg-[#0b0e11] px-2 py-0.5 font-mono text-[11px] text-[#fca5a5]">
                    {snapshot.handoffResult.reasonCode}
                  </span>
                </div>
                <p className="m-0 text-xs leading-relaxed text-[#f1f5f9]">
                  {snapshot.handoffResult.summary}
                </p>
                <p className="m-0 font-mono text-[11px] text-[#cbd5e1]">
                  Webhook /api/twilio/connect-action parses HandoffData and bridges the caller to the human Duty Supervisor.
                </p>
              </div>
            ) : snapshot.stagedTicket ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-[#fcd34d]">
                    <AlertTriangle className="h-4 w-4 text-[#f59e0b]" />
                    TWO-STEP READ-BACK LOCK ARMED · {snapshot.stagedTicket.ticketId}
                  </span>
                  <span className="font-mono text-[11px] text-[#fde68a]">
                    Unit {snapshot.stagedTicket.crewId} · ETA {snapshot.stagedTicket.crewEtaMinutes} min (HELD)
                  </span>
                </div>
                <p className="m-0 text-xs leading-relaxed text-[#f1f5f9]">
                  {snapshot.stagedTicket.readBackScript}
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    data-testid="quick-confirm-staged-btn"
                    onClick={() => void handleSendPrompt("Confirm dispatch")}
                    className="inline-flex items-center gap-1 rounded bg-[#10b981] px-2.5 py-1 text-xs font-semibold text-[#051811] hover:bg-[#34d399]"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Voice &quot;Confirm&quot;
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDtmfPress("9")}
                    className="inline-flex items-center gap-1 rounded border border-[#f59e0b]/60 bg-[#0b0e11] px-2.5 py-1 text-xs font-medium text-[#fcd34d]"
                  >
                    <XCircle className="h-3.5 w-3.5" /> DTMF 9 Cancel
                  </button>
                </div>
              </div>
            ) : snapshot.committedTickets.length > 0 ? (
              <div className="space-y-1.5">
                {(() => {
                  const latest =
                    snapshot.committedTickets[snapshot.committedTickets.length - 1];
                  return (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-[#6ee7b7]">
                          <CheckCircle2 className="h-4 w-4 text-[#10b981]" />
                          DISPATCH COMMITTED · {latest.ticketId} ({latest.confirmationMethod})
                        </span>
                        <span className="font-mono text-[11px] text-[#a7f3d0]">
                          SCADA sendDigits: {latest.scadaPagerDigits}
                        </span>
                      </div>
                      <p className="m-0 text-xs text-[#f1f5f9]">
                        {latest.crewId} rolling to {latest.sectorName} ({latest.assetId}), ETA {latest.crewEtaMinutes} min.
                      </p>
                      <p className="m-0 truncate font-mono text-[11px] text-[#cbd5e1]">
                        SHA-256 receipt: {latest.receiptSha256}
                      </p>
                    </>
                  );
                })()}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#cbd5e1]">
                <span>
                  Read-back guardrail idle. No field unit moves without explicit caller confirmation.
                </span>
                <span className="font-mono text-[11px] text-[#6ee7b7]">
                  0 unconfirmed dispatches
                </span>
              </div>
            )}
          </div>

          {/* 4 Municipal Grid Telemetry Cards (live ticket state reflected per sector!) */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {GRID_SECTORS.map((sec) => {
              const isSelected = snapshot.activeSectorId === sec.sectorId;
              const committedForSec = [...snapshot.committedTickets]
                .reverse()
                .find((t) => t.sectorId === sec.sectorId);
              const stagedForSec =
                snapshot.stagedTicket?.sectorId === sec.sectorId
                  ? snapshot.stagedTicket
                  : null;
              const cancelledForSec = [...(snapshot.cancelledTickets || [])]
                .reverse()
                .find((t) => t.sectorId === sec.sectorId);

              let statusLabel: string = sec.anomalyStatus;
              let statusClass =
                "border-[#475569] bg-[#161d25] text-[#cbd5e1]";
              if (committedForSec) {
                statusLabel = `DISPATCHED · ${committedForSec.ticketId}`;
                statusClass =
                  "border-[#10b981]/60 bg-[#10b981]/15 text-[#6ee7b7]";
              } else if (stagedForSec) {
                statusLabel = `STAGED · ${stagedForSec.ticketId}`;
                statusClass =
                  "border-[#f59e0b]/60 bg-[#f59e0b]/15 text-[#fcd34d]";
              } else if (cancelledForSec) {
                statusLabel = `ROLLED BACK · ${cancelledForSec.ticketId}`;
                statusClass =
                  "border-[#64748b] bg-[#1e293b] text-[#cbd5e1]";
              }

              return (
                <button
                  key={sec.sectorId}
                  type="button"
                  disabled={isCallEnded}
                  onClick={() =>
                    void handleSendPrompt(
                      `Inspect ${sec.shortName} and stage crew dispatch.`
                    )
                  }
                  className={`rounded-lg border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-60 ${
                    isSelected
                      ? "border-[#38bdf8] bg-[#161d25]"
                      : "border-[#283444] bg-[#11161c] hover:border-[#3b4c63]"
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[#94a3b8]">
                      {sec.sectorId}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${statusClass}`}
                    >
                      {statusLabel}
                    </span>
                  </div>
                  <div className="mb-1 text-xs font-semibold text-[#f1f5f9]">
                    {sec.shortName}
                  </div>
                  <div className="mb-1 font-mono text-[11px] text-[#7dd3fc]">
                    Asset {sec.primaryAssetId} · {sec.pressureOrLoad}
                  </div>
                  <div className="text-[11px] text-[#cbd5e1]">
                    Crew {sec.nearestCrewId} ({sec.crewEtaMinutes} min ETA) · DTMF pager{" "}
                    <code className="font-mono text-[#f1f5f9]">
                      {sec.scadaPagerDigits}
                    </code>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Calibrated 500ms Turn-to-Voice Latency Waterfall */}
          <div className="rounded-lg border border-[#283444] bg-[#11161c] p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[#f1f5f9]">
                <Activity className="h-4 w-4 text-[#38bdf8]" />
                Turn-to-Voice Latency Budget (0 to 500ms ceiling)
              </h2>
              <span className="font-mono text-xs font-semibold text-[#6ee7b7]">
                {latestLatency.totalTurnToVoiceMs}ms / 500ms ({Math.round((latestLatency.totalTurnToVoiceMs / 500) * 100)}% of budget)
              </span>
            </div>

            {/* Proportional 500ms bar */}
            <div className="relative mb-1.5 flex h-3.5 w-full overflow-hidden rounded border border-[#263241] bg-[#0b0e11]">
              <div
                style={{
                  width: `${Math.min(100, (latestLatency.sttEndpointingMs / 500) * 100)}%`,
                }}
                className="bg-[#38bdf8]"
              />
              <div
                style={{
                  width: `${Math.min(100, (latestLatency.guardrailAndToolMs / 500) * 100)}%`,
                }}
                className="bg-[#f59e0b]"
              />
              <div
                style={{
                  width: `${Math.min(100, (latestLatency.firstTokenMs / 500) * 100)}%`,
                }}
                className="bg-[#10b981]"
              />
            </div>

            {/* Scale ticks */}
            <div className="mb-2 flex justify-between font-mono text-[10px] text-[#94a3b8]">
              <span>0ms</span>
              <span>125ms</span>
              <span>250ms</span>
              <span>375ms</span>
              <span>500ms SLA</span>
            </div>

            <div className="flex flex-wrap gap-4 font-mono text-[11px] text-[#cbd5e1]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#38bdf8]" />
                Deepgram STT: {latestLatency.sttEndpointingMs}ms
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#f59e0b]" />
                Guardrail + tool: {latestLatency.guardrailAndToolMs}ms
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#10b981]" />
                First outbound token: {latestLatency.firstTokenMs}ms
              </span>
            </div>
          </div>

          {/* Tabbed Wire Frame, Tool Audit & TwiML Inspector */}
          <div className="rounded-lg border border-[#283444] bg-[#11161c] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#283444] pb-2.5">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  data-testid="tab-wire-frames"
                  onClick={() => setActiveInspectorTab("frames")}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-mono text-xs transition ${
                    activeInspectorTab === "frames"
                      ? "bg-[#161d25] font-semibold text-[#7dd3fc]"
                      : "text-[#cbd5e1] hover:text-[#f1f5f9]"
                  }`}
                >
                  <Terminal className="h-3.5 w-3.5" />
                  WS JSON Frames ({snapshot.wireFrames.length})
                </button>
                <button
                  type="button"
                  data-testid="tab-tool-audit"
                  onClick={() => setActiveInspectorTab("tools")}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-mono text-xs transition ${
                    activeInspectorTab === "tools"
                      ? "bg-[#161d25] font-semibold text-[#fcd34d]"
                      : "text-[#cbd5e1] hover:text-[#f1f5f9]"
                  }`}
                >
                  <Cpu className="h-3.5 w-3.5" />
                  Tool &amp; Safety Log ({snapshot.toolAuditLog.length})
                </button>
                <button
                  type="button"
                  data-testid="tab-twiml-xml"
                  onClick={() => setActiveInspectorTab("twiml")}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-mono text-xs transition ${
                    activeInspectorTab === "twiml"
                      ? "bg-[#161d25] font-semibold text-[#6ee7b7]"
                      : "text-[#cbd5e1] hover:text-[#f1f5f9]"
                  }`}
                >
                  TwiML &amp; Signature
                </button>
              </div>

              {activeInspectorTab === "frames" && (
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                  <button
                    type="button"
                    onClick={() => setCollapseTokenChunks((p) => !p)}
                    className={`rounded border px-2 py-0.5 ${
                      collapseTokenChunks
                        ? "border-[#10b981]/60 text-[#6ee7b7]"
                        : "border-[#334155] text-[#cbd5e1]"
                    }`}
                  >
                    {collapseTokenChunks ? "Grouped TTS" : "Raw Chunks"}
                  </button>
                  {(["all", "inbound", "outbound"] as const).map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      onClick={() => setFrameFilter(dir)}
                      className={`rounded border px-2 py-0.5 uppercase ${
                        frameFilter === dir
                          ? "border-[#38bdf8] text-[#7dd3fc]"
                          : "border-[#334155] text-[#cbd5e1]"
                      }`}
                    >
                      {dir}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {activeInspectorTab === "frames" && (
              <div>
                <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] text-[#94a3b8]">
                  <span>Chronological wire trace (#1 oldest to latest)</span>
                  <span>Showing {displayWireItems.length} protocol events</span>
                </div>
                <div
                  ref={wireListRef}
                  data-testid="wire-frame-inspector"
                  className="max-h-[410px] space-y-1.5 overflow-y-auto pr-1 font-mono text-[11px]"
                >
                  {displayWireItems.map((item) => (
                    <div
                      key={item.id}
                      className="rounded border border-[#24303f] bg-[#0b0e11] p-2.5"
                    >
                      <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
                        <span
                          className={
                            item.direction === "inbound"
                              ? "font-semibold text-[#7dd3fc]"
                              : "font-semibold text-[#6ee7b7]"
                          }
                        >
                          {item.seqLabel} {item.title}
                        </span>
                        <span className="text-[#94a3b8]">
                          +{item.offsetMs}ms
                        </span>
                      </div>
                      <pre className="m-0 overflow-x-auto whitespace-pre-wrap break-words text-[#e2e8f0]">
                        {item.bodyText}
                      </pre>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeInspectorTab === "tools" && (
              <div
                data-testid="tool-audit-inspector"
                className="max-h-[310px] space-y-2 overflow-y-auto pr-1 font-mono text-[11px]"
              >
                {snapshot.toolAuditLog.map((entry, idx) => (
                  <div
                    key={entry.id}
                    className="rounded border border-[#24303f] bg-[#0b0e11] p-2.5"
                  >
                    <div className="mb-1 flex items-center justify-between text-[#fcd34d]">
                      <span>
                        #{idx + 1} {entry.toolName}
                      </span>
                      <span className="text-[#cbd5e1]">{entry.durationMs}ms</span>
                    </div>
                    {entry.guardrailNote && (
                      <p className="mb-1 text-[#6ee7b7]">{entry.guardrailNote}</p>
                    )}
                    <pre className="m-0 overflow-x-auto whitespace-pre-wrap break-words text-[#e2e8f0]">
                      {JSON.stringify(
                        {
                          input: entry.input,
                          output: entry.output,
                        },
                        null,
                        2
                      )}
                    </pre>
                  </div>
                ))}
              </div>
            )}

            {activeInspectorTab === "twiml" && (
              <div
                data-testid="twiml-xml-inspector"
                className="space-y-2 font-mono text-[11px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[#cbd5e1]">
                  <span>POST /api/twilio/twiml (Content-Type: text/xml)</span>
                  <span className="text-[#6ee7b7]">
                    X-Twilio-Signature HMAC-SHA1: {pstnStatus?.signatureEnforcement ?? "enabled"}
                  </span>
                </div>
                <pre className="m-0 max-h-[260px] overflow-auto rounded border border-[#24303f] bg-[#0b0e11] p-3 text-[#e2e8f0]">
                  {twimlXml}
                </pre>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Architecture Diagram */}
      <div className="mt-4">
        <ArchitectureDiagram activePagerDigits={activePagerDigits} />
      </div>

      <footer className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#1e293b] py-4 font-mono text-[11px] text-[#94a3b8]">
        <span>LineWard v1.0 · MIT License · Twilio Voice AI Hackathon (Track 1)</span>
        <span>ConversationRelay WSS + TwiML Signature Verified</span>
      </footer>
    </div>
  );
}
