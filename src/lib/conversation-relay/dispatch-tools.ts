export interface GridSector {
  sectorId: string;
  shortName: string;
  location: string;
  primaryAssetId: string;
  spokenAssetLabel: string;
  telemetrySummary: string;
  pressureOrLoad: string;
  anomalyStatus: "CRITICAL_DROP" | "THERMAL_ALARM" | "ACOUSTIC_LEAK" | "VFD_FAULT";
  nearestCrewId: string;
  crewEtaMinutes: number;
  scadaPagerDigits: string;
  sttHints: string;
  keywords: string[];
}

export interface StagedDispatchTicket {
  ticketId: string;
  status: "STAGED" | "COMMITTED" | "CANCELLED";
  sectorId: string;
  sectorName: string;
  assetId: string;
  actionSummary: string;
  crewId: string;
  crewEtaMinutes: number;
  callerBadge: string;
  readBackScript: string;
  readBackCompleted: boolean;
  scadaPagerDigits: string;
  createdAtIso: string;
  committedAtIso?: string;
  confirmationMethod?: "voice" | "dtmf-1";
  receiptSha256?: string;
}

export interface ScheduledCallbackRecord {
  callbackId: string;
  phoneE164: string;
  windowMinutes: number;
  sectorId: string;
  note: string;
  createdAtIso: string;
}

export interface ToolAuditEntry {
  id: string;
  timestampIso: string;
  toolName:
    | "lookup_sector_telemetry"
    | "stage_crew_dispatch"
    | "commit_staged_dispatch"
    | "cancel_staged_dispatch"
    | "schedule_shift_callback"
    | "trigger_emergency_handoff";
  durationMs: number;
  maskingPhrase?: string;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  guardrailNote?: string;
}

export const GRID_SECTORS: GridSector[] = [
  {
    sectorId: "SEC-04",
    shortName: "Tsing Yi Pier 14 Vault",
    location: "Tsing Yi North Seawall Chamber",
    primaryAssetId: "V-18",
    spokenAssetLabel: "Valve 18",
    telemetrySummary:
      "12-inch salt-water cooling main dropped from 82 PSI to 34 PSI over 9 minutes; sump float high.",
    pressureOrLoad: "34 PSI (nominal 82 PSI)",
    anomalyStatus: "CRITICAL_DROP",
    nearestCrewId: "Delta-2",
    crewEtaMinutes: 6,
    scadaPagerDigits: "9w404#",
    sttHints: "Tsing Yi, Pier 14, Valve 18, Delta 2, seawall, sump float, 34 PSI",
    keywords: [
      "pier 14",
      "pier fourteen",
      "tsing yi",
      "sector 4",
      "sector four",
      "valve 18",
      "valve eighteen",
      "sec-04",
      "seawall",
    ],
  },
  {
    sectorId: "SEC-07",
    shortName: "Kwun Tong Substation 7B",
    location: "Kwun Tong Industrial Feeder Yard",
    primaryAssetId: "FDR-704",
    spokenAssetLabel: "Feeder 704 on Busbar 4B",
    telemetrySummary:
      "Transformer T2 top-oil at 94°C; Feeder 704 phase-B ground fault relay tripped once and reclosed.",
    pressureOrLoad: "94°C top-oil · 410 A",
    anomalyStatus: "THERMAL_ALARM",
    nearestCrewId: "Bravo-1",
    crewEtaMinutes: 4,
    scadaPagerDigits: "9w704#",
    sttHints: "Substation 7B, Kwun Tong, Feeder 704, Busbar 4B, Bravo 1, lockout tagout",
    keywords: [
      "substation 7b",
      "seven b",
      "sector 7",
      "sector seven",
      "kwun tong",
      "feeder 704",
      "busbar",
      "sec-07",
    ],
  },
  {
    sectorId: "SEC-12",
    shortName: "Quarry Bay Trunk Main",
    location: "King's Road East Crossing",
    primaryAssetId: "V-42",
    spokenAssetLabel: "Isolation Valve 42",
    telemetrySummary:
      "Acoustic logger AL-12 reporting 118 GPM leak signature downstream of Valve 42; road surface dry.",
    pressureOrLoad: "58 PSI · 118 GPM loss",
    anomalyStatus: "ACOUSTIC_LEAK",
    nearestCrewId: "Echo-4",
    crewEtaMinutes: 9,
    scadaPagerDigits: "9w412#",
    sttHints: "Quarry Bay, Main 12, Valve 42, Echo 4, King's Road, acoustic logger",
    keywords: [
      "quarry bay",
      "main 12",
      "main twelve",
      "sector 12",
      "sector twelve",
      "valve 42",
      "sec-12",
    ],
  },
  {
    sectorId: "SEC-03",
    shortName: "Mong Kok Booster Pump",
    location: "Waterloo Road Pump House",
    primaryAssetId: "P-3A",
    spokenAssetLabel: "Booster Pump 3A",
    telemetrySummary:
      "Lead pump P-3A tripped on VFD overcurrent E-19; standby pump holding header at 68 PSI.",
    pressureOrLoad: "68 PSI (standby active)",
    anomalyStatus: "VFD_FAULT",
    nearestCrewId: "Alpha-3",
    crewEtaMinutes: 11,
    scadaPagerDigits: "9w303#",
    sttHints: "Mong Kok, Booster 3, Pump 3A, Alpha 3, VFD fault",
    keywords: [
      "mong kok",
      "booster 3",
      "booster pump",
      "sector 3",
      "sector three",
      "pump 3a",
      "sec-03",
    ],
  },
];

const HAZMAT_PATTERNS: Array<{ regex: RegExp; hazardLabel: string }> = [
  { regex: /\b(smell\s+gas|gas\s+leak|gas\s+odor|natural\s+gas|methane|h2s|hydrogen\s+sulfide)\b/i, hazardLabel: "combustible or toxic gas odor" },
  { regex: /\b(live\s+wire|downed\s+wire|downed\s+line|arc\s+flash|arcing|energized\s+water)\b/i, hazardLabel: "live electrical hazard" },
  { regex: /\b(worker\s+down|man\s+down|injured|electrocut|unconscious|trapped\s+in\s+vault|smoke|explosion|fire)\b/i, hazardLabel: "personnel life-safety emergency" },
];

export function detectHazmatKeyword(utterance: string): {
  triggered: boolean;
  hazardLabel?: string;
} {
  for (const item of HAZMAT_PATTERNS) {
    if (item.regex.test(utterance)) {
      return { triggered: true, hazardLabel: item.hazardLabel };
    }
  }
  return { triggered: false };
}

export function matchGridSector(query: string): GridSector | null {
  // Strip negated/retracted sector mentions (e.g. "scratch Pier 14, stage Substation 7B")
  const cleaned = query
    .toLowerCase()
    .replace(
      /\b(?:scratch|not|cancel|abort|forget|disregard|instead\s+of)\s+(?:the\s+)?(?:pier\s*14|pier\s*fourteen|substation\s*7b|kwun\s*tong|quarry\s*bay|main\s*12|mong\s*kok|booster\s*3|sector\s*\d+|sec-\d+)\b/gi,
      " "
    );

  let bestSector: GridSector | null = null;
  let latestPos = -1;

  for (const sector of GRID_SECTORS) {
    const candidates = [
      sector.sectorId.toLowerCase(),
      sector.primaryAssetId.toLowerCase(),
      ...sector.keywords,
    ];
    for (const term of candidates) {
      const idx = cleaned.lastIndexOf(term);
      if (idx > latestPos) {
        latestPos = idx;
        bestSector = sector;
      }
    }
  }

  return bestSector;
}

export function extractBadgeId(utterance: string): string | null {
  const match = utterance.match(/\b(?:badge|tech|lineman|operator|unit)\s*#?\s*([a-z]?-?\d{2,5})\b/i);
  if (match) {
    return match[1].toUpperCase();
  }
  return null;
}

export function createStagedTicket(params: {
  sector: GridSector;
  callerBadge: string;
  actionSummary?: string;
  sequenceNumber: number;
}): StagedDispatchTicket {
  const { sector, callerBadge, sequenceNumber } = params;
  const ticketNumber = 408 + sequenceNumber;
  const ticketId = `W-${ticketNumber}`;
  const action =
    params.actionSummary ||
    `isolate ${sector.primaryAssetId} and roll ${sector.nearestCrewId}`;

  const readBackScript =
    `Read-back for Ticket ${ticketId}: ${sector.shortName}, ${sector.spokenAssetLabel}. ` +
    `We will ${action}, ETA ${sector.crewEtaMinutes} min. ` +
    `Say confirm or press 1 to execute, or press 9 to cancel.`;

  return {
    ticketId,
    status: "STAGED",
    sectorId: sector.sectorId,
    sectorName: sector.shortName,
    assetId: sector.primaryAssetId,
    actionSummary: action,
    crewId: sector.nearestCrewId,
    crewEtaMinutes: sector.crewEtaMinutes,
    callerBadge,
    readBackScript,
    readBackCompleted: false,
    scadaPagerDigits: sector.scadaPagerDigits,
    createdAtIso: new Date().toISOString(),
  };
}

export async function commitStagedTicket(
  ticket: StagedDispatchTicket,
  method: "voice" | "dtmf-1"
): Promise<StagedDispatchTicket> {
  const committedAtIso = new Date().toISOString();
  const canonical = JSON.stringify({
    ticketId: ticket.ticketId,
    sectorId: ticket.sectorId,
    assetId: ticket.assetId,
    crewId: ticket.crewId,
    callerBadge: ticket.callerBadge,
    method,
    committedAtIso,
  });
  const digestBuffer = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonical)
  );
  const receiptSha256 = Array.from(new Uint8Array(digestBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  return {
    ...ticket,
    status: "COMMITTED",
    committedAtIso,
    confirmationMethod: method,
    receiptSha256,
  };
}
