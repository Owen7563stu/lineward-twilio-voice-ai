export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const PROHIBITED_PCI_PARAM_PATTERN =
  /(card|cvv|cvc|pan|ssn|password|secret|authtoken|apikey)/i;

export interface ConversationRelayTwimlOptions {
  wsUrl: string;
  connectActionUrl?: string;
  welcomeGreeting?: string;
  language?: string;
  ttsProvider?: "ElevenLabs" | "Google" | "Amazon";
  voice?: string;
  transcriptionProvider?: "Deepgram" | "Google";
  speechModel?: string;
  dtmfDetection?: boolean;
  interruptible?: "none" | "dtmf" | "speech" | "any";
  reportInputDuringAgentSpeech?: "none" | "dtmf" | "speech" | "any";
  interruptSensitivity?: "high" | "medium" | "low";
  echoPromptFiltering?: boolean;
  turnDetection?: boolean;
  includeInPrompt?: "turn-state";
  partialPrompts?: boolean;
  applicationReconnect?: boolean;
  customParameters?: Record<string, string>;
  allowInsecureLocalWs?: boolean;
}

export function buildConversationRelayTwiml(
  options: ConversationRelayTwimlOptions
): string {
  const {
    wsUrl,
    connectActionUrl,
    welcomeGreeting = "LineWard municipal dispatch. State your badge and sector, or press 0 for the duty supervisor.",
    language = "en-US",
    ttsProvider = "ElevenLabs",
    voice,
    transcriptionProvider = "Deepgram",
    speechModel = "nova-3-general",
    dtmfDetection = true,
    interruptible = "any",
    reportInputDuringAgentSpeech = "any",
    interruptSensitivity = "high",
    echoPromptFiltering = true,
    turnDetection = true,
    includeInPrompt = "turn-state",
    partialPrompts = true,
    applicationReconnect = true,
    customParameters = {},
    allowInsecureLocalWs = false,
  } = options;

  if (!wsUrl.startsWith("wss://") && !(allowInsecureLocalWs && wsUrl.startsWith("ws://"))) {
    throw new Error(
      `ConversationRelay url must begin with wss:// (received: ${wsUrl})`
    );
  }

  const attrs: Array<[string, string]> = [
    ["url", wsUrl],
    ["welcomeGreeting", welcomeGreeting],
    ["welcomeGreetingInterruptible", "any"],
    ["language", language],
    ["ttsProvider", ttsProvider],
    ["transcriptionProvider", transcriptionProvider],
    ["speechModel", speechModel],
    ["dtmfDetection", String(dtmfDetection)],
    ["interruptible", interruptible],
    ["reportInputDuringAgentSpeech", reportInputDuringAgentSpeech],
    ["interruptSensitivity", interruptSensitivity],
    ["echoPromptFiltering", String(echoPromptFiltering)],
    ["turnDetection", String(turnDetection)],
    ["applicationReconnect", String(applicationReconnect)],
  ];

  if (voice) {
    attrs.push(["voice", voice]);
  }
  if (includeInPrompt) {
    attrs.push(["includeInPrompt", includeInPrompt]);
  }
  if (partialPrompts) {
    attrs.push(["partialPrompts", "true"]);
  }

  const serializedAttrs = attrs
    .map(([k, v]) => `${k}="${escapeXml(v)}"`)
    .join(" ");

  const safeParameterEntries = Object.entries(customParameters).filter(
    ([key]) => !PROHIBITED_PCI_PARAM_PATTERN.test(key)
  );

  const parameterXml =
    safeParameterEntries.length > 0
      ? "\n" +
        safeParameterEntries
          .map(
            ([k, v]) =>
              `      <Parameter name="${escapeXml(k)}" value="${escapeXml(v)}" />`
          )
          .join("\n") +
        "\n    "
      : "";

  const connectAttr = connectActionUrl
    ? ` action="${escapeXml(connectActionUrl)}"`
    : "";

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<Response>`,
    `  <Connect${connectAttr}>`,
    parameterXml
      ? `    <ConversationRelay ${serializedAttrs}>${parameterXml}</ConversationRelay>`
      : `    <ConversationRelay ${serializedAttrs} />`,
    `  </Connect>`,
    `</Response>`,
  ].join("\n");
}

export interface HandoffPayload {
  reasonCode: "emergency-hazmat" | "supervisor-transfer" | "resolved-hangup";
  reason: string;
  callSid?: string;
  sectorId?: string;
  callerBadge?: string;
  activeTicketId?: string;
  summary?: string;
}

export interface ConnectActionTwimlOptions {
  handoffDataRaw?: string | null;
  callStatus?: string | null;
  supervisorNumber?: string;
  callerIdNumber?: string;
  reconnectWsUrl?: string;
  connectActionUrl?: string;
  allowInsecureLocalWs?: boolean;
}

/**
 * Generates follow-up TwiML when <Connect><ConversationRelay> exits:
 * - Bridges caller via <Dial> on supervisor-transfer or emergency-hazmat handoff.
 * - Re-establishes <ConversationRelay> if an in-progress call lost its WebSocket unexpectedly.
 * - Closes cleanly on resolved-hangup.
 */
export function buildConnectActionTwiml(
  options: ConnectActionTwimlOptions
): string {
  const {
    handoffDataRaw,
    callStatus,
    supervisorNumber = "+18005550100",
    callerIdNumber,
    reconnectWsUrl,
    connectActionUrl,
    allowInsecureLocalWs = false,
  } = options;

  let parsed: HandoffPayload | null = null;
  if (handoffDataRaw && handoffDataRaw.trim().length > 0) {
    try {
      parsed = JSON.parse(handoffDataRaw) as HandoffPayload;
    } catch {
      parsed = {
        reasonCode: "supervisor-transfer",
        reason: "Unparsed handoff payload; transferring to duty supervisor",
      };
    }
  }

  if (
    parsed &&
    (parsed.reasonCode === "emergency-hazmat" ||
      parsed.reasonCode === "supervisor-transfer")
  ) {
    const announcement =
      parsed.reasonCode === "emergency-hazmat"
        ? "Priority safety transfer. Connecting you to the human duty supervisor with your sector telemetry now."
        : "Connecting you to the on-duty dispatch supervisor with your call notes now.";

    const callerIdAttr = callerIdNumber
      ? ` callerId="${escapeXml(callerIdNumber)}"`
      : "";

    return [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<Response>`,
      `  <Say>${escapeXml(announcement)}</Say>`,
      `  <Dial timeout="25"${callerIdAttr}>${escapeXml(supervisorNumber)}</Dial>`,
      `</Response>`,
    ].join("\n");
  }

  if (
    !parsed &&
    reconnectWsUrl &&
    (!callStatus || callStatus.toLowerCase() === "in-progress")
  ) {
    return buildConversationRelayTwiml({
      wsUrl: reconnectWsUrl,
      connectActionUrl,
      welcomeGreeting: "Reconnected to LineWard dispatch. Go ahead with your sector update.",
      customParameters: { recoveredSession: "true" },
      allowInsecureLocalWs,
    });
  }

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<Response>`,
    `  <Say>LineWard dispatch log closed. Stay safe on site.</Say>`,
    `  <Hangup />`,
    `</Response>`,
  ].join("\n");
}
