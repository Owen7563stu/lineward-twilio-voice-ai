import React from "react";

export interface ArchitectureDiagramProps {
  activePagerDigits?: string;
}

export function ArchitectureDiagram({
  activePagerDigits = "9w404#",
}: ArchitectureDiagramProps) {
  return (
    <section
      data-testid="architecture-diagram"
      className="rounded-lg border border-[#283444] bg-[#11161c] p-4"
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-[#f1f5f9]">
            System architecture: PSTN &amp; browser ConversationRelay pipeline
          </h2>
          <p className="text-xs text-[#cbd5e1]">
            Both live Twilio Voice calls and the browser simulator execute the same TypeScript state machine, read-back lock, and supervisor transfer flow.
          </p>
        </div>
        <span className="font-mono text-[11px] text-[#94a3b8]">
          Webhook &amp; WSS authenticated via HMAC-SHA1 X-Twilio-Signature
        </span>
      </div>

      {/* Mobile stacked schematic (< 768px): zero clipping or tiny text */}
      <div className="space-y-2 md:hidden">
        <div className="rounded border border-[#2e3c4e] bg-[#161d25] p-3">
          <div className="font-mono text-[11px] font-semibold text-[#38bdf8]">
            1. Caller Leg (PSTN or Browser Sandbox)
          </div>
          <p className="mt-1 text-xs text-[#cbd5e1]">
            Field crew dials Twilio number on speakerphone (+1 / +852) or judge runs 1-click scenarios with 12-key DTMF in browser.
          </p>
        </div>
        <div className="text-center font-mono text-[11px] text-[#94a3b8]">
          ↓ RTP Voice / HTTPS Webhook
        </div>
        <div className="rounded border border-[#2e3c4e] bg-[#161d25] p-3">
          <div className="font-mono text-[11px] font-semibold text-[#f1f5f9]">
            2. Twilio Programmable Voice &amp; ConversationRelay
          </div>
          <p className="mt-1 text-xs text-[#cbd5e1]">
            POST /api/twilio/twiml enables Deepgram nova-3 STT, ElevenLabs TTS, echo filtering, and mid-speech input forwarding.
          </p>
        </div>
        <div className="text-center font-mono text-[11px] text-[#94a3b8]">
          ↓ Bidirectional WSS JSON (/ws/relay)
        </div>
        <div className="rounded border border-[#2e3c4e] bg-[#161d25] p-3">
          <div className="font-mono text-[11px] font-semibold text-[#10b981]">
            3. LineWard Relay Engine &amp; Read-Back Guard
          </div>
          <p className="mt-1 text-xs text-[#cbd5e1]">
            Streams text tokens, aborts in-flight audio on barge-in, truncates memory to heard words, and holds tickets in STAGED state.
          </p>
        </div>
        <div className="text-center font-mono text-[11px] text-[#94a3b8]">
          ↓ Deterministic Outcome
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="rounded border border-[#f59e0b]/40 bg-[#161d25] p-2.5">
            <div className="font-mono text-[11px] font-semibold text-[#f59e0b]">
              4A. Confirmed Dispatch
            </div>
            <p className="mt-0.5 text-xs text-[#cbd5e1]">
              Voice confirm or DTMF 1 writes SHA-256 receipt and sends SCADA tone {activePagerDigits}.
            </p>
          </div>
          <div className="rounded border border-[#ef4444]/40 bg-[#161d25] p-2.5">
            <div className="font-mono text-[11px] font-semibold text-[#ef4444]">
              4B. Crisis / DTMF 0 Bridge
            </div>
            <p className="mt-0.5 text-xs text-[#cbd5e1]">
              Emits end frame with handoffData; /connect-action dials human Duty Supervisor.
            </p>
          </div>
        </div>
      </div>

      {/* Desktop precision SVG (>= 768px) */}
      <div className="hidden w-full overflow-x-auto md:block">
        <svg
          viewBox="0 0 1040 226"
          className="h-auto w-full"
          role="img"
          aria-label="LineWard Twilio ConversationRelay system architecture diagram"
        >
          <defs>
            <marker
              id="arr-blue"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8" />
            </marker>
            <marker
              id="arr-green"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#10b981" />
            </marker>
            <marker
              id="arr-amber"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#f59e0b" />
            </marker>
            <marker
              id="arr-red"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#ef4444" />
            </marker>
          </defs>

          {/* Node 1 */}
          <rect
            x="12"
            y="20"
            width="196"
            height="186"
            rx="8"
            fill="#161d25"
            stroke="#334155"
            strokeWidth="1.5"
          />
          <text x="26" y="44" fill="#f1f5f9" fontSize="12" fontWeight="600">
            1. Caller Leg
          </text>
          <text x="26" y="66" fill="#cbd5e1" fontSize="10.5">
            Inbound PSTN (+1 / +852)
          </text>
          <text x="26" y="84" fill="#cbd5e1" fontSize="10.5">
            Outbound: POST /api/twilio/call
          </text>
          <rect x="24" y="98" width="172" height="48" rx="5" fill="#0b0e11" stroke="#263241" />
          <text x="34" y="117" fill="#38bdf8" fontSize="10.5" fontFamily="monospace">
            Judge Web Simulator
          </text>
          <text x="34" y="135" fill="#cbd5e1" fontSize="10">
            12-key DTMF + Web Speech
          </text>
          <text x="26" y="168" fill="#94a3b8" fontSize="10">
            Prefix allowlist + 180s cap
          </text>
          <text x="26" y="186" fill="#94a3b8" fontSize="10">
            protects voice promo balance
          </text>

          {/* Connector 1 -> 2 */}
          <line
            x1="208"
            y1="104"
            x2="278"
            y2="104"
            stroke="#38bdf8"
            strokeWidth="1.8"
            markerEnd="url(#arr-blue)"
          />
          <text x="216" y="94" fill="#cbd5e1" fontSize="9.5" fontFamily="monospace">
            PSTN / RTP
          </text>

          {/* Node 2 */}
          <rect
            x="282"
            y="20"
            width="226"
            height="186"
            rx="8"
            fill="#161d25"
            stroke="#334155"
            strokeWidth="1.5"
          />
          <text x="296" y="44" fill="#f1f5f9" fontSize="12" fontWeight="600">
            2. Twilio ConversationRelay
          </text>
          <text x="296" y="66" fill="#cbd5e1" fontSize="10.5">
            POST /api/twilio/twiml
          </text>
          <text x="296" y="84" fill="#cbd5e1" fontSize="10.5">
            STT: Deepgram nova-3-general
          </text>
          <text x="296" y="102" fill="#cbd5e1" fontSize="10.5">
            TTS: ElevenLabs token stream
          </text>
          <rect x="294" y="116" width="202" height="48" rx="5" fill="#0b0e11" stroke="#263241" />
          <text x="304" y="135" fill="#cbd5e1" fontSize="10" fontFamily="monospace">
            echoPromptFiltering=true
          </text>
          <text x="304" y="152" fill="#10b981" fontSize="10" fontFamily="monospace">
            applicationReconnect=true
          </text>
          <text x="296" y="186" fill="#94a3b8" fontSize="10">
            Mid-speech input forwarding on
          </text>

          {/* Connectors 2 <-> 3 */}
          <line
            x1="508"
            y1="84"
            x2="584"
            y2="84"
            stroke="#38bdf8"
            strokeWidth="1.8"
            markerEnd="url(#arr-blue)"
          />
          <text x="515" y="74" fill="#38bdf8" fontSize="9.5" fontFamily="monospace">
            WSS events
          </text>

          <line
            x1="588"
            y1="132"
            x2="512"
            y2="132"
            stroke="#10b981"
            strokeWidth="1.8"
            markerEnd="url(#arr-green)"
          />
          <text x="515" y="148" fill="#10b981" fontSize="9.5" fontFamily="monospace">
            TTS tokens
          </text>

          {/* Node 3 */}
          <rect
            x="588"
            y="20"
            width="218"
            height="186"
            rx="8"
            fill="#161d25"
            stroke="#334155"
            strokeWidth="1.5"
          />
          <text x="602" y="44" fill="#f1f5f9" fontSize="12" fontWeight="600">
            3. LineWard Relay Engine
          </text>
          <text x="602" y="66" fill="#cbd5e1" fontSize="10.5">
            setup · prompt · interrupt · dtmf
          </text>
          <text x="602" y="84" fill="#cbd5e1" fontSize="10.5">
            AbortController stream halt
          </text>
          <text x="602" y="102" fill="#cbd5e1" fontSize="10.5">
            Memory clipped to heard words
          </text>
          <rect x="600" y="116" width="194" height="48" rx="5" fill="#0b0e11" stroke="#263241" />
          <text x="610" y="135" fill="#f59e0b" fontSize="10" fontFamily="monospace">
            Two-step STAGED read-back
          </text>
          <text x="610" y="152" fill="#38bdf8" fontSize="10" fontFamily="monospace">
            Outbound 64107 validator
          </text>
          <text x="602" y="186" fill="#94a3b8" fontSize="10">
            Dynamic STT hints + es-US config
          </text>

          {/* Clean split bus from Node 3 -> 4A and 4B */}
          <line x1="806" y1="113" x2="828" y2="113" stroke="#64748b" strokeWidth="1.8" />
          <line x1="828" y1="64" x2="828" y2="162" stroke="#64748b" strokeWidth="1.8" />
          <line
            x1="828"
            y1="64"
            x2="852"
            y2="64"
            stroke="#f59e0b"
            strokeWidth="1.8"
            markerEnd="url(#arr-amber)"
          />
          <line
            x1="828"
            y1="162"
            x2="852"
            y2="162"
            stroke="#ef4444"
            strokeWidth="1.8"
            markerEnd="url(#arr-red)"
          />

          {/* Node 4A */}
          <rect
            x="856"
            y="20"
            width="172"
            height="86"
            rx="8"
            fill="#161d25"
            stroke="#f59e0b"
            strokeWidth="1.4"
          />
          <text x="868" y="42" fill="#f59e0b" fontSize="11.5" fontWeight="600">
            4A. Confirmed Dispatch
          </text>
          <text x="868" y="61" fill="#cbd5e1" fontSize="10">
            Voice confirm or DTMF 1
          </text>
          <text x="868" y="77" fill="#cbd5e1" fontSize="10">
            WebCrypto SHA-256 receipt
          </text>
          <text x="868" y="94" fill="#94a3b8" fontSize="9.8" fontFamily="monospace">
            sendDigits: {activePagerDigits}
          </text>

          {/* Node 4B */}
          <rect
            x="856"
            y="120"
            width="172"
            height="86"
            rx="8"
            fill="#161d25"
            stroke="#ef4444"
            strokeWidth="1.4"
          />
          <text x="868" y="142" fill="#ef4444" fontSize="11.5" fontWeight="600">
            4B. Crisis / DTMF 0
          </text>
          <text x="868" y="161" fill="#cbd5e1" fontSize="10">
            Emits end + handoffData
          </text>
          <text x="868" y="177" fill="#cbd5e1" fontSize="10">
            POST /connect-action
          </text>
          <text x="868" y="194" fill="#94a3b8" fontSize="9.8" fontFamily="monospace">
            &lt;Dial&gt; Duty Supervisor
          </text>
        </svg>
      </div>
    </section>
  );
}
