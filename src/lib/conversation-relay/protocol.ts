export type RelayTurnState = "start" | "interim" | "end";

export interface SetupMessage {
  type: "setup";
  sessionId: string;
  accountSid: string;
  parentCallSid?: string;
  callSid: string;
  from: string;
  to: string;
  forwardedFrom?: string;
  callType?: string;
  callerName?: string;
  direction?: string;
  callStatus?: string;
  customParameters?: Record<string, string>;
  connectionType?: "initial" | "reconnect";
  reconnectAttempt?: number;
}

export interface PromptMessage {
  type: "prompt";
  voicePrompt: string;
  lang?: string;
  last: boolean;
  turnState?: RelayTurnState;
}

export interface InterruptMessage {
  type: "interrupt";
  utteranceUntilInterrupt: string;
  durationUntilInterruptMs: number;
}

export interface DtmfMessage {
  type: "dtmf";
  digit: string;
}

export interface InfoMessage {
  type: "info";
  name: string;
  value?: Record<string, unknown>;
}

export interface ErrorMessage {
  type: "error";
  description: string;
}

export type InboundRelayMessage =
  | SetupMessage
  | PromptMessage
  | InterruptMessage
  | DtmfMessage
  | InfoMessage
  | ErrorMessage;

export interface TextTokenMessage {
  type: "text";
  token: string;
  last?: boolean;
  lang?: string;
  interruptible?: boolean;
  preemptible?: boolean;
}

export interface PlayMediaMessage {
  type: "play";
  source: string;
  loop?: number;
  preemptible?: boolean;
  interruptible?: boolean;
}

export interface SendDigitsMessage {
  type: "sendDigits";
  digits: string;
}

export interface LanguageSwitchMessage {
  type: "language";
  ttsLanguage?: string;
  transcriptionLanguage?: string;
  hints?: string;
  ttsProvider?: string;
  voice?: string;
  transcriptionProvider?: string;
  speechModel?: string;
}

export interface ConfigLanguageEntry {
  code?: string;
  ttsProvider?: string;
  voice?: string;
  transcriptionProvider?: string;
  speechModel?: string;
  hints?: string;
}

export interface ConfigSessionEntry {
  ttsLanguage?: string;
  transcriptionLanguage?: string;
  dtmfDetection?: boolean;
  interruptible?: "none" | "dtmf" | "speech" | "any" | boolean;
  preemptible?: boolean;
  partialPrompts?: boolean;
  speechTimeout?: "auto" | number;
  echoPromptFiltering?: boolean;
  turnDetection?: boolean;
}

export interface ConfigUpdateMessage {
  type: "config";
  language?: ConfigLanguageEntry | ConfigLanguageEntry[];
  session?: ConfigSessionEntry;
}

export interface HintsUpdateMessage {
  type: "hints";
  hints: string;
}

export interface EndSessionMessage {
  type: "end";
  handoffData?: string;
}

export type OutboundRelayMessage =
  | TextTokenMessage
  | PlayMediaMessage
  | SendDigitsMessage
  | LanguageSwitchMessage
  | ConfigUpdateMessage
  | HintsUpdateMessage
  | EndSessionMessage;

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  errorCode?: 64101 | 64106 | 64107;
  error?: string;
}

const VALID_DTMF_INBOUND = new Set([
  "0",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "*",
  "#",
  "A",
  "B",
  "C",
  "D",
]);

const IMMUTABLE_SESSION_KEYS = new Set([
  "url",
  "welcomeGreeting",
  "events",
  "intelligenceService",
  "conversationConfiguration",
  "applicationReconnect",
  "partialPromptOnHangup",
]);

export function parseInboundRelayMessage(
  raw: string | unknown
): ValidationResult<InboundRelayMessage> {
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {
        ok: false,
        errorCode: 64107,
        error: "Malformed JSON payload on ConversationRelay socket",
      };
    }
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      errorCode: 64107,
      error: "Inbound ConversationRelay message must be a JSON object",
    };
  }

  const obj = parsed as Record<string, unknown>;
  const type = obj.type;

  switch (type) {
    case "setup": {
      if (typeof obj.sessionId !== "string" || typeof obj.callSid !== "string") {
        return {
          ok: false,
          errorCode: 64107,
          error: "setup message requires string sessionId and callSid",
        };
      }
      return {
        ok: true,
        value: {
          type: "setup",
          sessionId: obj.sessionId,
          accountSid: typeof obj.accountSid === "string" ? obj.accountSid : "AC_SANDBOX",
          parentCallSid: typeof obj.parentCallSid === "string" ? obj.parentCallSid : "",
          callSid: obj.callSid,
          from: typeof obj.from === "string" ? obj.from : "+14155550142",
          to: typeof obj.to === "string" ? obj.to : "+18005550199",
          forwardedFrom: typeof obj.forwardedFrom === "string" ? obj.forwardedFrom : "",
          callType: typeof obj.callType === "string" ? obj.callType : "PSTN",
          callerName: typeof obj.callerName === "string" ? obj.callerName : "",
          direction: typeof obj.direction === "string" ? obj.direction : "inbound",
          callStatus: typeof obj.callStatus === "string" ? obj.callStatus : "IN-PROGRESS",
          customParameters:
            obj.customParameters && typeof obj.customParameters === "object"
              ? (obj.customParameters as Record<string, string>)
              : {},
          connectionType:
            obj.connectionType === "reconnect" || obj.connectionType === "initial"
              ? obj.connectionType
              : undefined,
          reconnectAttempt:
            typeof obj.reconnectAttempt === "number" ? obj.reconnectAttempt : undefined,
        },
      };
    }

    case "prompt": {
      if (typeof obj.voicePrompt !== "string") {
        return {
          ok: false,
          errorCode: 64107,
          error: "prompt message requires string voicePrompt",
        };
      }
      const last = typeof obj.last === "boolean" ? obj.last : true;
      const turnState =
        obj.turnState === "start" || obj.turnState === "interim" || obj.turnState === "end"
          ? obj.turnState
          : undefined;
      return {
        ok: true,
        value: {
          type: "prompt",
          voicePrompt: obj.voicePrompt,
          lang: typeof obj.lang === "string" ? obj.lang : "en-US",
          last,
          turnState,
        },
      };
    }

    case "interrupt": {
      if (
        typeof obj.utteranceUntilInterrupt !== "string" ||
        typeof obj.durationUntilInterruptMs !== "number"
      ) {
        return {
          ok: false,
          errorCode: 64107,
          error:
            "interrupt message requires string utteranceUntilInterrupt and numeric durationUntilInterruptMs",
        };
      }
      return {
        ok: true,
        value: {
          type: "interrupt",
          utteranceUntilInterrupt: obj.utteranceUntilInterrupt,
          durationUntilInterruptMs: Math.max(0, Math.round(obj.durationUntilInterruptMs)),
        },
      };
    }

    case "dtmf": {
      if (typeof obj.digit !== "string" || !VALID_DTMF_INBOUND.has(obj.digit)) {
        return {
          ok: false,
          errorCode: 64107,
          error: "dtmf message requires a single valid DTMF digit",
        };
      }
      return {
        ok: true,
        value: {
          type: "dtmf",
          digit: obj.digit,
        },
      };
    }

    case "info": {
      if (typeof obj.name !== "string") {
        return {
          ok: false,
          errorCode: 64107,
          error: "info message requires string name",
        };
      }
      return {
        ok: true,
        value: {
          type: "info",
          name: obj.name,
          value:
            obj.value && typeof obj.value === "object"
              ? (obj.value as Record<string, unknown>)
              : undefined,
        },
      };
    }

    case "error": {
      if (typeof obj.description !== "string") {
        return {
          ok: false,
          errorCode: 64107,
          error: "error message requires string description",
        };
      }
      return {
        ok: true,
        value: {
          type: "error",
          description: obj.description,
        },
      };
    }

    default:
      return {
        ok: false,
        errorCode: 64107,
        error: `Unsupported inbound ConversationRelay message type: ${String(type)}`,
      };
  }
}

function checkAllowedKeys(
  obj: Record<string, unknown>,
  allowed: string[],
  context: string
): ValidationResult<never> | null {
  const allowedSet = new Set(allowed);
  const unexpected = Object.keys(obj).filter((k) => !allowedSet.has(k));
  if (unexpected.length > 0) {
    return {
      ok: false,
      errorCode: 64107,
      error: `Invalid message, code: 64107, type: ${context}, error: Unexpected fields: [${unexpected.join(", ")}]`,
    };
  }
  return null;
}

export function validateOutboundRelayMessage(
  msg: unknown
): ValidationResult<OutboundRelayMessage> {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
    return {
      ok: false,
      errorCode: 64107,
      error: "Outbound message must be a JSON object",
    };
  }

  const obj = msg as Record<string, unknown>;
  switch (obj.type) {
    case "text": {
      const extra = checkAllowedKeys(
        obj,
        ["type", "token", "last", "lang", "interruptible", "preemptible"],
        "text"
      );
      if (extra) return extra;
      if (typeof obj.token !== "string") {
        return {
          ok: false,
          errorCode: 64107,
          error: "text message requires non-null string token",
        };
      }
      if (obj.last !== undefined && typeof obj.last !== "boolean") {
        return { ok: false, errorCode: 64107, error: "text.last must be boolean" };
      }
      if (obj.interruptible !== undefined && typeof obj.interruptible !== "boolean") {
        return {
          ok: false,
          errorCode: 64101,
          error: "text.interruptible must be boolean",
        };
      }
      if (obj.preemptible !== undefined && typeof obj.preemptible !== "boolean") {
        return {
          ok: false,
          errorCode: 64101,
          error: "text.preemptible must be boolean",
        };
      }
      return { ok: true, value: obj as unknown as TextTokenMessage };
    }

    case "play": {
      const extra = checkAllowedKeys(
        obj,
        ["type", "source", "loop", "interruptible", "preemptible"],
        "play"
      );
      if (extra) return extra;
      if (typeof obj.source !== "string" || !/^https?:\/\//.test(obj.source)) {
        return {
          ok: false,
          errorCode: 64107,
          error: "play.source must be a valid http/https URL",
        };
      }
      return { ok: true, value: obj as unknown as PlayMediaMessage };
    }

    case "sendDigits": {
      const extra = checkAllowedKeys(obj, ["type", "digits"], "sendDigits");
      if (extra) return extra;
      if (
        typeof obj.digits !== "string" ||
        obj.digits.length === 0 ||
        !/^[0-9w#*]+$/.test(obj.digits)
      ) {
        return {
          ok: false,
          errorCode: 64107,
          error: "sendDigits.digits must be non-empty and contain only 0-9, w, #, and *",
        };
      }
      return { ok: true, value: obj as unknown as SendDigitsMessage };
    }

    case "hints": {
      const extra = checkAllowedKeys(obj, ["type", "hints"], "hints");
      if (extra) return extra;
      if (typeof obj.hints !== "string") {
        return { ok: false, errorCode: 64107, error: "hints.hints must be a string" };
      }
      return { ok: true, value: obj as unknown as HintsUpdateMessage };
    }

    case "language": {
      const extra = checkAllowedKeys(
        obj,
        [
          "type",
          "ttsLanguage",
          "transcriptionLanguage",
          "hints",
          "ttsProvider",
          "voice",
          "transcriptionProvider",
          "speechModel",
        ],
        "language"
      );
      if (extra) return extra;
      if (!obj.ttsLanguage && !obj.transcriptionLanguage) {
        return {
          ok: false,
          errorCode: 64107,
          error: "language message requires ttsLanguage or transcriptionLanguage",
        };
      }
      return { ok: true, value: obj as unknown as LanguageSwitchMessage };
    }

    case "config": {
      const extra = checkAllowedKeys(obj, ["type", "language", "session"], "config");
      if (extra) return extra;
      if (!obj.language && !obj.session) {
        return {
          ok: false,
          errorCode: 64107,
          error: "config message requires at least one setting in language or session",
        };
      }
      if (obj.session && typeof obj.session === "object") {
        const sessionObj = obj.session as Record<string, unknown>;
        for (const k of Object.keys(sessionObj)) {
          if (IMMUTABLE_SESSION_KEYS.has(k)) {
            return {
              ok: false,
              errorCode: 64107,
              error: `Session attribute '${k}' cannot be modified mid-call via config`,
            };
          }
        }
      }
      return { ok: true, value: obj as unknown as ConfigUpdateMessage };
    }

    case "end": {
      const extra = checkAllowedKeys(obj, ["type", "handoffData"], "end");
      if (extra) return extra;
      if (obj.handoffData !== undefined && typeof obj.handoffData !== "string") {
        return {
          ok: false,
          errorCode: 64107,
          error: "end.handoffData must be a serialized string",
        };
      }
      return { ok: true, value: obj as unknown as EndSessionMessage };
    }

    default:
      return {
        ok: false,
        errorCode: 64107,
        error: `Unsupported outbound ConversationRelay message type: ${String(obj.type)}`,
      };
  }
}

/**
 * Normalizes text for natural telephone TTS playback:
 * strips markdown punctuation and expands technical telemetry units cleanly.
 */
export function normalizeForTtsSpeech(raw: string): string {
  return raw
    .replace(/[*_`~#>]/g, "")
    .replace(/°C\b/g, " degrees Celsius")
    .replace(/\bPSI\b/g, "P S I")
    .replace(/\bkV\b/g, "kilovolt")
    .replace(/\bGPM\b/g, "gallons per minute")
    .replace(/\bVFD\b/g, "V F D")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Splits spoken output into phrase-level streaming tokens while preserving
 * exact inter-word spaces required by Twilio ConversationRelay TTS.
 */
export function splitIntoSpeechTokens(text: string, wordsPerChunk = 4): string[] {
  const normalized = normalizeForTtsSpeech(text);
  if (!normalized) return [""];

  const words = normalized.split(" ");
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += wordsPerChunk) {
    const slice = words.slice(i, i + wordsPerChunk).join(" ");
    const isLast = i + wordsPerChunk >= words.length;
    chunks.push(isLast ? slice : `${slice} `);
  }
  return chunks;
}
