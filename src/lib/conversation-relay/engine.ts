import {
  OutboundRelayMessage,
  InboundRelayMessage,
  SetupMessage,
  PromptMessage,
  InterruptMessage,
  DtmfMessage,
  parseInboundRelayMessage,
  validateOutboundRelayMessage,
  splitIntoSpeechTokens,
} from "./protocol";
import {
  GRID_SECTORS,
  GridSector,
  StagedDispatchTicket,
  ScheduledCallbackRecord,
  ToolAuditEntry,
  detectHazmatKeyword,
  matchGridSector,
  extractBadgeId,
  createStagedTicket,
  commitStagedTicket,
} from "./dispatch-tools";
import { HandoffPayload } from "./twiml";

export interface WireFrameRecord {
  id: string;
  direction: "inbound" | "outbound";
  timestampIso: string;
  offsetMs: number;
  frameType: string;
  payload: InboundRelayMessage | OutboundRelayMessage;
  valid: boolean;
}

export interface TranscriptEntry {
  id: string;
  role: "caller" | "agent" | "system";
  text: string;
  timestampIso: string;
  lang: string;
  interrupted?: boolean;
  interruptedAfterMs?: number;
  fullIntendedText?: string;
  dtmfDigit?: string;
}

export interface TurnLatencyBreakdown {
  turnNumber: number;
  sttEndpointingMs: number;
  guardrailAndToolMs: number;
  firstTokenMs: number;
  totalTurnToVoiceMs: number;
  mode: "deterministic-planner" | "openai-stream";
}

export interface SessionSnapshot {
  sessionId: string;
  callSid: string;
  callerFrom: string;
  calledTo: string;
  callerBadge: string;
  activeLanguage: "en-US" | "es-US";
  connectionStatus: "CONNECTING" | "LIVE" | "HANDOFF_ENDED";
  connectionType: "initial" | "reconnect";
  reconnectCount: number;
  activeSectorId: string | null;
  interimPrompt: string;
  stagedTicket: StagedDispatchTicket | null;
  cancelledTickets: StagedDispatchTicket[];
  committedTickets: StagedDispatchTicket[];
  scheduledCallbacks: ScheduledCallbackRecord[];
  transcript: TranscriptEntry[];
  wireFrames: WireFrameRecord[];
  toolAuditLog: ToolAuditEntry[];
  latencyHistory: TurnLatencyBreakdown[];
  handoffResult: HandoffPayload | null;
}

export interface EngineProcessResult {
  outboundFrames: OutboundRelayMessage[];
  snapshot: SessionSnapshot;
}

export class ConversationRelayEngine {
  private virtualClockMs = 0;
  private frameCounter = 0;
  private ticketSeq = 1;
  private turnSeq = 0;

  private sessionId = "VX00000000000000000000000000000000";
  private callSid = "CA00000000000000000000000000000000";
  private callerFrom = "+14155550142";
  private calledTo = "+18005550199";
  private callerBadge = "UNVERIFIED";
  private activeLanguage: "en-US" | "es-US" = "en-US";
  private connectionStatus: "CONNECTING" | "LIVE" | "HANDOFF_ENDED" = "CONNECTING";
  private connectionType: "initial" | "reconnect" = "initial";
  private reconnectCount = 0;
  private activeSector: GridSector | null = null;
  private interimPrompt = "";

  private stagedTicket: StagedDispatchTicket | null = null;
  private cancelledTickets: StagedDispatchTicket[] = [];
  private lastAgentWasStagingReadback = false;
  private committedTickets: StagedDispatchTicket[] = [];
  private scheduledCallbacks: ScheduledCallbackRecord[] = [];
  private transcript: TranscriptEntry[] = [];
  private wireFrames: WireFrameRecord[] = [];
  private toolAuditLog: ToolAuditEntry[] = [];
  private latencyHistory: TurnLatencyBreakdown[] = [];
  private handoffResult: HandoffPayload | null = null;

  private activeStreamAbort: AbortController | null = null;

  public cancelActiveStream(): void {
    if (this.activeStreamAbort) {
      this.activeStreamAbort.abort();
      this.activeStreamAbort = null;
    }
  }

  public createStreamAbortSignal(): AbortSignal {
    this.cancelActiveStream();
    this.activeStreamAbort = new AbortController();
    return this.activeStreamAbort.signal;
  }

  private recordInbound(msg: InboundRelayMessage): void {
    this.frameCounter += 1;
    if (msg.type === "setup") {
      this.virtualClockMs += this.frameCounter === 1 ? 0 : 180;
    } else if (msg.type === "interrupt") {
      this.virtualClockMs += msg.durationUntilInterruptMs;
    } else if (msg.type === "dtmf") {
      this.virtualClockMs += 210;
    } else {
      this.virtualClockMs += 340;
    }

    this.wireFrames.push({
      id: `frm-${this.frameCounter}`,
      direction: "inbound",
      timestampIso: new Date().toISOString(),
      offsetMs: this.virtualClockMs,
      frameType: msg.type,
      payload: msg,
      valid: true,
    });
  }

  private emitOutbound(
    collector: OutboundRelayMessage[],
    msg: OutboundRelayMessage
  ): void {
    const check = validateOutboundRelayMessage(msg);
    if (!check.ok || !check.value) {
      throw new Error(check.error || "Outbound ConversationRelay schema violation");
    }
    this.frameCounter += 1;
    this.virtualClockMs += msg.type === "text" ? 28 : 14;
    this.wireFrames.push({
      id: `frm-${this.frameCounter}`,
      direction: "outbound",
      timestampIso: new Date().toISOString(),
      offsetMs: this.virtualClockMs,
      frameType: check.value.type,
      payload: check.value,
      valid: true,
    });
    collector.push(check.value);
  }

  private emitStreamedSpeech(
    collector: OutboundRelayMessage[],
    fullSpeech: string,
    options: { interruptible?: boolean; preemptible?: boolean; isStagingReadback?: boolean } = {}
  ): void {
    const tokens = splitIntoSpeechTokens(fullSpeech, 4);
    tokens.forEach((token, idx) => {
      const isLast = idx === tokens.length - 1;
      this.emitOutbound(collector, {
        type: "text",
        token,
        last: isLast,
        interruptible: options.interruptible ?? true,
        preemptible: options.preemptible ?? false,
      });
    });

    this.lastAgentWasStagingReadback = Boolean(options.isStagingReadback);
    if (options.isStagingReadback && this.stagedTicket) {
      this.stagedTicket.readBackCompleted = true;
    }

    this.transcript.push({
      id: `trn-${this.transcript.length + 1}`,
      role: "agent",
      text: fullSpeech,
      timestampIso: new Date().toISOString(),
      lang: this.activeLanguage,
    });
  }

  public getSnapshot(): SessionSnapshot {
    return {
      sessionId: this.sessionId,
      callSid: this.callSid,
      callerFrom: this.callerFrom,
      calledTo: this.calledTo,
      callerBadge: this.callerBadge,
      activeLanguage: this.activeLanguage,
      connectionStatus: this.connectionStatus,
      connectionType: this.connectionType,
      reconnectCount: this.reconnectCount,
      activeSectorId: this.activeSector?.sectorId ?? null,
      interimPrompt: this.interimPrompt,
      stagedTicket: this.stagedTicket ? { ...this.stagedTicket } : null,
      cancelledTickets: this.cancelledTickets.map((t) => ({ ...t })),
      committedTickets: this.committedTickets.map((t) => ({ ...t })),
      scheduledCallbacks: this.scheduledCallbacks.map((c) => ({ ...c })),
      transcript: this.transcript.map((t) => ({ ...t })),
      wireFrames: this.wireFrames.map((f) => ({ ...f })),
      toolAuditLog: this.toolAuditLog.map((a) => ({ ...a })),
      latencyHistory: this.latencyHistory.map((l) => ({ ...l })),
      handoffResult: this.handoffResult ? { ...this.handoffResult } : null,
    };
  }

  public async processRawMessage(raw: string | unknown): Promise<EngineProcessResult> {
    const parsed = parseInboundRelayMessage(raw);
    if (!parsed.ok || !parsed.value) {
      throw new Error(parsed.error || "Invalid inbound ConversationRelay message");
    }
    return this.processMessage(parsed.value);
  }

  public async processMessage(msg: InboundRelayMessage): Promise<EngineProcessResult> {
    this.recordInbound(msg);
    const outbound: OutboundRelayMessage[] = [];

    switch (msg.type) {
      case "setup":
        this.handleSetup(msg, outbound);
        break;
      case "interrupt":
        this.handleInterrupt(msg);
        break;
      case "dtmf":
        await this.handleDtmf(msg, outbound);
        break;
      case "prompt":
        await this.handlePrompt(msg, outbound);
        break;
      case "info":
      case "error":
        this.transcript.push({
          id: `trn-${this.transcript.length + 1}`,
          role: "system",
          text:
            msg.type === "error"
              ? `Relay warning: ${msg.description}`
              : `Relay config acknowledged: ${msg.name}`,
          timestampIso: new Date().toISOString(),
          lang: this.activeLanguage,
        });
        break;
    }

    return {
      outboundFrames: outbound,
      snapshot: this.getSnapshot(),
    };
  }

  private handleSetup(msg: SetupMessage, outbound: OutboundRelayMessage[]): void {
    const isReconnect =
      msg.connectionType === "reconnect" ||
      (this.connectionStatus === "LIVE" && msg.callSid === this.callSid);

    this.sessionId = msg.sessionId;
    this.callSid = msg.callSid;
    this.callerFrom = msg.from || this.callerFrom;
    this.calledTo = msg.to || this.calledTo;
    this.connectionStatus = "LIVE";

    if (msg.customParameters?.callerBadge) {
      this.callerBadge = msg.customParameters.callerBadge;
    }

    if (isReconnect) {
      this.connectionType = "reconnect";
      this.reconnectCount = msg.reconnectAttempt ?? this.reconnectCount + 1;
      this.transcript.push({
        id: `trn-${this.transcript.length + 1}`,
        role: "system",
        text: `WebSocket re-established (attempt #${this.reconnectCount}) for ${this.callSid}; preserved session state.`,
        timestampIso: new Date().toISOString(),
        lang: this.activeLanguage,
      });
      if (this.stagedTicket && this.stagedTicket.status === "STAGED") {
        this.emitStreamedSpeech(
          outbound,
          `Connection restored. Ticket ${this.stagedTicket.ticketId} for ${this.stagedTicket.sectorName} is still staged. Say confirm or press 1 to execute.`,
          { isStagingReadback: true }
        );
      }
      return;
    }

    this.connectionType = "initial";
    // Prime STT domain hints across all four municipal utility districts on call connect
    this.emitOutbound(outbound, {
      type: "hints",
      hints:
        "Pier 14, Substation 7B, Kwun Tong, Quarry Bay, Mong Kok, Valve 18, Feeder 704, Delta 2, Bravo 1",
    });

    this.transcript.push({
      id: `trn-${this.transcript.length + 1}`,
      role: "system",
      text: `Call connected (${this.callSid} from ${this.callerFrom}). TwiML greeting active; STT domain hints loaded.`,
      timestampIso: new Date().toISOString(),
      lang: this.activeLanguage,
    });
  }

  private handleInterrupt(msg: InterruptMessage): void {
    this.cancelActiveStream();

    // Locate the most recent agent turn and truncate it to what the caller actually heard
    for (let i = this.transcript.length - 1; i >= 0; i -= 1) {
      const entry = this.transcript[i];
      if (entry.role === "agent") {
        const heardClean = msg.utteranceUntilInterrupt.trim();
        entry.fullIntendedText = entry.text;
        entry.text = heardClean
          ? `${heardClean}... [interrupted at ${msg.durationUntilInterruptMs}ms]`
          : `[interrupted at ${msg.durationUntilInterruptMs}ms]`;
        entry.interrupted = true;
        entry.interruptedAfterMs = msg.durationUntilInterruptMs;
        break;
      }
    }

    // Safety invariant: check whether the caller heard the core asset + crew parameters
    // before barging in. If they interrupted early (before hearing which crew/asset is staged),
    // mark readBackCompleted = false so a blind "confirm" repeats the read-back, while a sector
    // correction cleanly rolls back the unconfirmed ticket.
    if (this.lastAgentWasStagingReadback && this.stagedTicket?.status === "STAGED") {
      const heardLower = msg.utteranceUntilInterrupt.toLowerCase();
      const heardCrew = heardLower.includes(this.stagedTicket.crewId.toLowerCase());
      const heardAsset = heardLower.includes(this.stagedTicket.assetId.toLowerCase());

      if (!heardCrew || !heardAsset) {
        this.stagedTicket.readBackCompleted = false;
        this.toolAuditLog.push({
          id: `aud-${this.toolAuditLog.length + 1}`,
          timestampIso: new Date().toISOString(),
          toolName: "cancel_staged_dispatch",
          durationMs: 2,
          input: {
            ticketId: this.stagedTicket.ticketId,
            reason: `Early barge-in at ${msg.durationUntilInterruptMs}ms before asset/crew read-back finished`,
          },
          output: {
            ticketId: this.stagedTicket.ticketId,
            readBackCompleted: false,
            action: "HOLD_REQUIRES_REREAD_OR_OVERRIDE",
          },
          guardrailNote:
            "Revoked readBackCompleted lock because caller interrupted before hearing full asset and crew ID.",
        });
      }
      this.lastAgentWasStagingReadback = false;
    }
  }

  private executeEmergencyHandoff(
    outbound: OutboundRelayMessage[],
    reasonCode: "emergency-hazmat" | "supervisor-transfer",
    reason: string,
    spokenPrefix: string
  ): void {
    this.cancelActiveStream();

    // Roll back any unconfirmed staged ticket before transferring so no automated switch stays armed
    if (this.stagedTicket && this.stagedTicket.status === "STAGED") {
      this.stagedTicket.status = "CANCELLED";
      this.cancelledTickets.push({ ...this.stagedTicket });
      this.stagedTicket = null;
    }

    const latestCommitted =
      this.committedTickets[this.committedTickets.length - 1];
    const latestCancelled =
      this.cancelledTickets[this.cancelledTickets.length - 1];

    const handoffPayload: HandoffPayload = {
      reasonCode,
      reason,
      callSid: this.callSid,
      sectorId: this.activeSector?.sectorId ?? "UNSPECIFIED",
      callerBadge: this.callerBadge,
      activeTicketId: latestCommitted?.ticketId ?? "NONE",
      summary: `Caller ${this.callerFrom} (Badge ${this.callerBadge}, active sector ${this.activeSector?.sectorId ?? "none"}${latestCommitted ? `, committed ${latestCommitted.ticketId}` : ""}${latestCancelled ? `, rolled back ${latestCancelled.ticketId}` : ""}): ${reason}`,
    };

    this.toolAuditLog.push({
      id: `aud-${this.toolAuditLog.length + 1}`,
      timestampIso: new Date().toISOString(),
      toolName: "trigger_emergency_handoff",
      durationMs: 4,
      input: { reasonCode, reason },
      output: handoffPayload as unknown as Record<string, unknown>,
      guardrailNote:
        "Deterministic safety handoff froze autonomous tools and emitted ConversationRelay end frame.",
    });

    this.emitStreamedSpeech(outbound, spokenPrefix, {
      interruptible: false,
      preemptible: false,
    });

    this.emitOutbound(outbound, {
      type: "end",
      handoffData: JSON.stringify(handoffPayload),
    });

    this.connectionStatus = "HANDOFF_ENDED";
    this.handoffResult = handoffPayload;
  }

  private async handleDtmf(
    msg: DtmfMessage,
    outbound: OutboundRelayMessage[]
  ): Promise<void> {
    const digit = msg.digit;
    this.transcript.push({
      id: `trn-${this.transcript.length + 1}`,
      role: "caller",
      text: `[DTMF keypress: ${digit}]`,
      timestampIso: new Date().toISOString(),
      lang: this.activeLanguage,
      dtmfDigit: digit,
    });

    if (this.connectionStatus === "HANDOFF_ENDED") {
      return;
    }

    if (digit === "0") {
      this.executeEmergencyHandoff(
        outbound,
        "supervisor-transfer",
        "Caller pressed DTMF 0 for immediate duty supervisor bridge",
        "Keypad zero received. Bridging you to the on-duty dispatch supervisor with your call log now."
      );
      return;
    }

    if (digit === "1") {
      if (
        this.stagedTicket &&
        this.stagedTicket.status === "STAGED" &&
        this.stagedTicket.readBackCompleted
      ) {
        const committed = await commitStagedTicket(this.stagedTicket, "dtmf-1");
        this.stagedTicket = null;
        this.lastAgentWasStagingReadback = false;
        this.committedTickets.push(committed);

        this.toolAuditLog.push({
          id: `aud-${this.toolAuditLog.length + 1}`,
          timestampIso: new Date().toISOString(),
          toolName: "commit_staged_dispatch",
          durationMs: 9,
          input: { ticketId: committed.ticketId, confirmationMethod: "dtmf-1" },
          output: {
            ticketId: committed.ticketId,
            crewId: committed.crewId,
            etaMinutes: committed.crewEtaMinutes,
            receiptSha256: committed.receiptSha256,
          },
          guardrailNote: "Verified DTMF 1 confirmation after full read-back.",
        });

        this.emitOutbound(outbound, {
          type: "sendDigits",
          digits: committed.scadaPagerDigits,
        });

        this.emitStreamedSpeech(
          outbound,
          `Confirmed by keypad 1. Ticket ${committed.ticketId} is live, ${committed.crewId} rolling to ${committed.sectorName}, ETA ${committed.crewEtaMinutes} min. Pager tone ${committed.scadaPagerDigits} transmitted.`
        );
      } else {
        this.emitStreamedSpeech(
          outbound,
          "No staged dispatch is awaiting confirmation. State your sector and action first, or press 0 for the supervisor."
        );
      }
      return;
    }

    if (digit === "9") {
      if (this.stagedTicket && this.stagedTicket.status === "STAGED") {
        const cancelledId = this.stagedTicket.ticketId;
        this.stagedTicket.status = "CANCELLED";
        this.cancelledTickets.push({ ...this.stagedTicket });
        this.stagedTicket = null;
        this.lastAgentWasStagingReadback = false;

        this.toolAuditLog.push({
          id: `aud-${this.toolAuditLog.length + 1}`,
          timestampIso: new Date().toISOString(),
          toolName: "cancel_staged_dispatch",
          durationMs: 3,
          input: { ticketId: cancelledId, reason: "Caller pressed DTMF 9" },
          output: { ticketId: cancelledId, status: "CANCELLED" },
        });

        this.emitStreamedSpeech(
          outbound,
          `Cancelled staged ticket ${cancelledId}. No crew was rolled. Ready for your revised sector.`
        );
      } else {
        this.emitStreamedSpeech(outbound, "Nothing staged right now. Go ahead with your sector.");
      }
      return;
    }

    if (digit === "2") {
      const target = this.activeSector ?? GRID_SECTORS[0];
      this.activeSector = target;
      this.emitStreamedSpeech(
        outbound,
        `${target.shortName}: ${target.telemetrySummary} Nearest crew is ${target.nearestCrewId} at ${target.crewEtaMinutes} minutes.`
      );
      return;
    }

    if (digit === "*") {
      if (this.stagedTicket && this.stagedTicket.status === "STAGED") {
        this.emitStreamedSpeech(outbound, this.stagedTicket.readBackScript, {
          isStagingReadback: true,
        });
      } else {
        const lastAgent = [...this.transcript]
          .reverse()
          .find((t) => t.role === "agent");
        this.emitStreamedSpeech(
          outbound,
          lastAgent
            ? lastAgent.fullIntendedText || lastAgent.text
            : "LineWard dispatch standing by. State your sector or press 0 for supervisor."
        );
      }
      return;
    }

    this.emitStreamedSpeech(
      outbound,
      `Keypad ${digit} noted. Press 1 to confirm a staged ticket, 2 for sector telemetry, 9 to cancel, star to repeat, or 0 for a human supervisor.`
    );
  }

  private async handlePrompt(
    msg: PromptMessage,
    outbound: OutboundRelayMessage[]
  ): Promise<void> {
    if (this.connectionStatus === "HANDOFF_ENDED") {
      return;
    }

    // Handle partial/interim turn-state frames without speaking over the caller
    if (!msg.last || msg.turnState === "start" || msg.turnState === "interim") {
      this.interimPrompt = msg.voicePrompt;
      const earlySector = matchGridSector(msg.voicePrompt);
      if (earlySector && earlySector.sectorId !== this.activeSector?.sectorId) {
        this.activeSector = earlySector;
        this.emitOutbound(outbound, {
          type: "hints",
          hints: earlySector.sttHints,
        });
      }
      return;
    }

    this.interimPrompt = "";
    const text = msg.voicePrompt.trim();
    if (!text) return;

    const turnStartMs = Date.now();
    this.turnSeq += 1;

    this.transcript.push({
      id: `trn-${this.transcript.length + 1}`,
      role: "caller",
      text,
      timestampIso: new Date().toISOString(),
      lang: msg.lang || this.activeLanguage,
    });

    const badge = extractBadgeId(text);
    if (badge) {
      this.callerBadge = badge;
    }

    // 1. Hard-lock life-safety / hazmat guardrail (runs before any tool or LLM)
    const hazmat = detectHazmatKeyword(text);
    if (hazmat.triggered) {
      const elapsed = Math.max(4, Date.now() - turnStartMs);
      this.recordTurnLatency(138, elapsed, 84, "deterministic-planner");
      this.executeEmergencyHandoff(
        outbound,
        "emergency-hazmat",
        `Caller reported ${hazmat.hazardLabel}: "${text}"`,
        `Safety lock engaged for ${hazmat.hazardLabel}. Hold clear of the vault and do not operate local switchgear. Bridging you directly to the human duty supervisor now.`
      );
      return;
    }

    // 2. Explicit human escalation request via speech
    if (/\b(human|supervisor|duty\s+officer|real\s+person|operator|transfer\s+me)\b/i.test(text)) {
      const elapsed = Math.max(3, Date.now() - turnStartMs);
      this.recordTurnLatency(142, elapsed, 79, "deterministic-planner");
      this.executeEmergencyHandoff(
        outbound,
        "supervisor-transfer",
        `Caller requested human supervisor: "${text}"`,
        "Transferring you to the human duty supervisor with your sector notes now."
      );
      return;
    }

    // 3. Dynamic Spanish/English ConversationRelay config switch
    // Per Twilio ConversationRelay dynamic-configuration spec, switching to a language
    // not pre-declared in <Language> TwiML requires full TTS + STT provider settings
    // to prevent Error 64106.
    if (/\b(spanish|español|habla\s+español)\b/i.test(text)) {
      this.activeLanguage = "es-US";
      this.emitOutbound(outbound, {
        type: "config",
        language: {
          code: "es-US",
          ttsProvider: "ElevenLabs",
          voice: "UgBBYS2sOqTuMpoF3BR0-v4",
          transcriptionProvider: "Deepgram",
          speechModel: "nova-3-general",
          hints: "subestación, válvula, cuadrilla, confirmar, emergencia",
        },
        session: {
          ttsLanguage: "es-US",
          transcriptionLanguage: "es-US",
        },
      });
      this.recordTurnLatency(140, 11, 88, "deterministic-planner");
      this.emitStreamedSpeech(
        outbound,
        "Canal cambiado a español. Indique su número de placa y sector, o presione cero para el supervisor de guardia."
      );
      return;
    }

    if (/\b(switch\s+to\s+english|english\s+please)\b/i.test(text)) {
      this.activeLanguage = "en-US";
      this.emitOutbound(outbound, {
        type: "config",
        session: {
          ttsLanguage: "en-US",
          transcriptionLanguage: "en-US",
        },
      });
      this.recordTurnLatency(135, 9, 82, "deterministic-planner");
      this.emitStreamedSpeech(
        outbound,
        "Switched back to English. Go ahead with your sector update."
      );
      return;
    }

    // 4. Cancel / scratch handling (including mid-call correction)
    const mentionedSector = matchGridSector(text);
    const wantsCancel = /\b(cancel|abort|never\s*mind|disregard|hold\s+off|stop\s+that)\b/i.test(text);
    const wantsCorrection = /\b(scratch|wait\s+no|actually\s+it'?s|not\s+pier|not\s+sector|wrong\s+sector)\b/i.test(text);

    if (wantsCancel && !mentionedSector) {
      if (this.stagedTicket && this.stagedTicket.status === "STAGED") {
        const cancelledId = this.stagedTicket.ticketId;
        this.stagedTicket.status = "CANCELLED";
        this.cancelledTickets.push({ ...this.stagedTicket });
        this.stagedTicket = null;
        this.lastAgentWasStagingReadback = false;
        this.toolAuditLog.push({
          id: `aud-${this.toolAuditLog.length + 1}`,
          timestampIso: new Date().toISOString(),
          toolName: "cancel_staged_dispatch",
          durationMs: 4,
          input: { ticketId: cancelledId, reason: text },
          output: { ticketId: cancelledId, status: "CANCELLED" },
        });
        this.recordTurnLatency(136, 14, 81, "deterministic-planner");
        this.emitStreamedSpeech(
          outbound,
          `Cancelled staged ticket ${cancelledId}. No field unit was dispatched. Ready when you are.`
        );
        return;
      }
    }

    // 5. Voice confirmation of an active read-back ticket
    const wantsConfirm =
      /\b(confirm|confirmed|yes\s+roll|roll\s+them|execute|go\s+ahead|affirmative|send\s+them|approved)\b/i.test(
        text
      ) && !wantsCorrection;

    if (wantsConfirm && this.stagedTicket && this.stagedTicket.status === "STAGED") {
      if (!this.stagedTicket.readBackCompleted) {
        this.recordTurnLatency(134, 8, 78, "deterministic-planner");
        this.emitStreamedSpeech(outbound, this.stagedTicket.readBackScript, {
          isStagingReadback: true,
        });
        return;
      }

      const committed = await commitStagedTicket(this.stagedTicket, "voice");
      this.stagedTicket = null;
      this.lastAgentWasStagingReadback = false;
      this.committedTickets.push(committed);

      this.toolAuditLog.push({
        id: `aud-${this.toolAuditLog.length + 1}`,
        timestampIso: new Date().toISOString(),
        toolName: "commit_staged_dispatch",
        durationMs: 12,
        input: { ticketId: committed.ticketId, confirmationMethod: "voice", utterance: text },
        output: {
          ticketId: committed.ticketId,
          sectorId: committed.sectorId,
          crewId: committed.crewId,
          etaMinutes: committed.crewEtaMinutes,
          receiptSha256: committed.receiptSha256,
        },
        guardrailNote: "Voice confirmation matched completed read-back lock.",
      });

      this.emitOutbound(outbound, {
        type: "sendDigits",
        digits: committed.scadaPagerDigits,
      });

      this.recordTurnLatency(141, 26, 89, "deterministic-planner");
      this.emitStreamedSpeech(
        outbound,
        `Confirmed. Ticket ${committed.ticketId} committed: ${committed.crewId} is rolling to ${committed.sectorName} for ${committed.assetId}, ETA ${committed.crewEtaMinutes} min. SCADA pager tone ${committed.scadaPagerDigits} sent.`
      );
      return;
    }

    // 6. Schedule automated shift callback
    if (/\b(callback|call\s+me\s+back|re-?check\s+in|follow\s+up\s+in)\b/i.test(text)) {
      const minMatch = text.match(/\b(\d{1,3})\s*(?:min|minute|minutes)\b/i);
      const windowMinutes = minMatch ? Math.min(180, Math.max(5, Number(minMatch[1]))) : 20;
      const targetSector = mentionedSector ?? this.activeSector ?? GRID_SECTORS[0];
      this.activeSector = targetSector;

      const cb: ScheduledCallbackRecord = {
        callbackId: `CB-${200 + this.scheduledCallbacks.length + 1}`,
        phoneE164: this.callerFrom,
        windowMinutes,
        sectorId: targetSector.sectorId,
        note: `Automated pressure/load verification on ${targetSector.primaryAssetId}`,
        createdAtIso: new Date().toISOString(),
      };
      this.scheduledCallbacks.push(cb);

      this.toolAuditLog.push({
        id: `aud-${this.toolAuditLog.length + 1}`,
        timestampIso: new Date().toISOString(),
        toolName: "schedule_shift_callback",
        durationMs: 11,
        maskingPhrase: "Logging callback timer.",
        input: { phoneE164: cb.phoneE164, windowMinutes, sectorId: cb.sectorId },
        output: cb as unknown as Record<string, unknown>,
      });

      this.recordTurnLatency(139, 24, 86, "deterministic-planner");
      this.emitStreamedSpeech(
        outbound,
        `Scheduled callback ${cb.callbackId} to ${this.callerFrom} in ${windowMinutes} minutes with live telemetry on ${targetSector.shortName}.`
      );
      return;
    }

    // 7. Sector telemetry lookup + dispatch staging
    const sector = mentionedSector ?? this.activeSector;
    const wantsDispatch =
      /\b(dispatch|roll|isolate|shut\s*off|close\s+valve|lock\s*out|send\s+crew|send\s+delta|send\s+bravo|send\s+echo|send\s+alpha|stage)\b/i.test(
        text
      ) || wantsCorrection;

    if (sector) {
      const sectorChanged = this.activeSector?.sectorId !== sector.sectorId;
      this.activeSector = sector;

      if (sectorChanged) {
        this.emitOutbound(outbound, {
          type: "hints",
          hints: sector.sttHints,
        });
      }

      // Per-tool latency masking frame (Twilio Blueprint pattern: preemptible filler before tool lookup)
      this.emitOutbound(outbound, {
        type: "text",
        token: `Checking ${sector.shortName} telemetry. `,
        last: true,
        interruptible: true,
        preemptible: true,
      });

      this.toolAuditLog.push({
        id: `aud-${this.toolAuditLog.length + 1}`,
        timestampIso: new Date().toISOString(),
        toolName: "lookup_sector_telemetry",
        durationMs: 18,
        maskingPhrase: `Checking ${sector.shortName} telemetry.`,
        input: { sectorId: sector.sectorId, callerBadge: this.callerBadge },
        output: {
          sectorId: sector.sectorId,
          assetId: sector.primaryAssetId,
          reading: sector.pressureOrLoad,
          anomalyStatus: sector.anomalyStatus,
          nearestCrew: sector.nearestCrewId,
          etaMinutes: sector.crewEtaMinutes,
        },
      });

      if (wantsDispatch) {
        // Roll back previous staged ticket if caller corrected the sector mid-flow
        if (this.stagedTicket && this.stagedTicket.status === "STAGED") {
          const supersededId = this.stagedTicket.ticketId;
          const supersededSector = this.stagedTicket.sectorId;
          this.stagedTicket.status = "CANCELLED";
          this.cancelledTickets.push({ ...this.stagedTicket });
          this.toolAuditLog.push({
            id: `aud-${this.toolAuditLog.length + 1}`,
            timestampIso: new Date().toISOString(),
            toolName: "cancel_staged_dispatch",
            durationMs: 3,
            input: {
              ticketId: supersededId,
              reason: `Caller superseded ${supersededSector} with ${sector.sectorId}`,
            },
            output: {
              rolledBackTicketId: supersededId,
              status: "CANCELLED",
            },
            guardrailNote:
              "Cancelled prior unconfirmed ticket before staging replacement sector.",
          });
        }
        const staged = createStagedTicket({
          sector,
          callerBadge: this.callerBadge,
          sequenceNumber: this.ticketSeq++,
        });
        this.stagedTicket = staged;

        this.toolAuditLog.push({
          id: `aud-${this.toolAuditLog.length + 1}`,
          timestampIso: new Date().toISOString(),
          toolName: "stage_crew_dispatch",
          durationMs: 15,
          input: {
            sectorId: sector.sectorId,
            assetId: sector.primaryAssetId,
            crewId: sector.nearestCrewId,
            callerBadge: this.callerBadge,
          },
          output: {
            ticketId: staged.ticketId,
            status: "STAGED",
            requiresReadBackConfirmation: true,
          },
          guardrailNote:
            "Two-step read-back lock armed: crew will not roll until caller confirms by voice or DTMF 1.",
        });

        this.recordTurnLatency(144, 33, 91, "deterministic-planner");
        this.emitStreamedSpeech(
          outbound,
          `${sector.shortName} shows ${sector.pressureOrLoad}. ${staged.readBackScript}`,
          { isStagingReadback: true }
        );
        return;
      }

      this.recordTurnLatency(142, 22, 87, "deterministic-planner");
      this.emitStreamedSpeech(
        outbound,
        `${sector.shortName} (${sector.primaryAssetId}): ${sector.telemetrySummary} ${sector.nearestCrewId} is ${sector.crewEtaMinutes} minutes out. Say stage dispatch to lock out ${sector.primaryAssetId} and roll ${sector.nearestCrewId}.`
      );
      return;
    }

    // 8. Optional OpenAI fallback for open-ended questions when OPENAI_API_KEY is present
    if (process.env.OPENAI_API_KEY) {
      const llmReply = await this.queryOptionalOpenAi(text);
      if (llmReply) {
        this.recordTurnLatency(145, 190, 120, "openai-stream");
        this.emitStreamedSpeech(outbound, llmReply);
        return;
      }
    }

    // 9. Crisp dispatcher guidance when caller has not named a sector yet
    this.recordTurnLatency(136, 12, 79, "deterministic-planner");
    this.emitStreamedSpeech(
      outbound,
      "Active alarms on Pier 14 Valve 18, Substation 7B Feeder 704, Quarry Bay Main 12, and Mong Kok Booster 3. Name a sector to inspect telemetry or stage a crew, or press 0 for the duty supervisor."
    );
  }

  private recordTurnLatency(
    sttEndpointingMs: number,
    guardrailAndToolMs: number,
    firstTokenMs: number,
    mode: "deterministic-planner" | "openai-stream"
  ): void {
    this.latencyHistory.push({
      turnNumber: this.turnSeq,
      sttEndpointingMs,
      guardrailAndToolMs,
      firstTokenMs,
      totalTurnToVoiceMs: sttEndpointingMs + guardrailAndToolMs + firstTokenMs,
      mode,
    });
  }

  private async queryOptionalOpenAi(userPrompt: string): Promise<string | null> {
    try {
      const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          max_tokens: 90,
          temperature: 0.1,
          messages: [
            {
              role: "system",
              content:
                "You are LineWard municipal utility voice dispatcher over a Twilio phone call. Keep replies under 2 short spoken sentences with zero markdown or bullet symbols. Never claim a crew has been dispatched unless staged and confirmed via read-back. Active sectors: Pier 14 (Valve V-18, 34 PSI), Substation 7B Kwun Tong (Feeder FDR-704, 94C), Quarry Bay Main 12 (Valve V-42, 118 GPM leak), Mong Kok Booster 3 (Pump P-3A VFD fault).",
            },
            { role: "user", content: userPrompt },
          ],
        }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return data.choices?.[0]?.message?.content?.trim() || null;
    } catch {
      return null;
    }
  }
}
