# LineWard: Twilio ConversationRelay Field Dispatch Hotline

[![Track 1: The Voice AI Agent](https://img.shields.io/badge/Twilio_Voice_AI_Hackathon-Track_1_Dispatcher-10b981)](https://twilio.devpost.com/)
[![ConversationRelay Protocol](https://img.shields.io/badge/Twilio-ConversationRelay_WSS-38bdf8)](https://www.twilio.com/docs/voice/twiml/connect/conversationrelay)
[![License: MIT](https://img.shields.io/badge/License-MIT-f59e0b)](./LICENSE)

LineWard is a municipal water, gas, and electrical substation dispatch hotline built on Twilio ConversationRelay (`<Connect><ConversationRelay>`).

When a lineman or water-main technician is standing next to a flooded vault at 2:00 AM with insulated gloves on, opening a browser dashboard is not an option. They dial dispatch on speakerphone or truck Bluetooth. Most LLM phone bots break down on field lines in three predictable ways: they keep talking over the caller or lose track of what was actually heard during a barge-in, they fire mutating tool calls on misheard valve numbers without a spoken read-back, and they improvise during gas or live-wire emergencies instead of handing the call to a human supervisor.

LineWard fixes those three failure modes directly in the ConversationRelay WebSocket state machine and pairs the live PSTN server with a zero-credential browser simulator so judges can inspect every TwiML tag, WebSocket JSON frame, barge-in rollback, and DTMF keypress in ten seconds.

## What LineWard does on a call

1. **TwiML webhook with May-2025 barge-in awareness (`POST /api/twilio/twiml`):** Validates `X-Twilio-Signature` (HMAC-SHA1 constant-time check with Voice HTTPS port-stripping support) and returns `<Connect action="/api/twilio/connect-action"><ConversationRelay .../></Connect>` configured with `dtmfDetection="true"`, `interruptible="any"`, `reportInputDuringAgentSpeech="any"`, `echoPromptFiltering="true"`, `turnDetection="true"`, and `applicationReconnect="true"`.
2. **True mid-sentence barge-in recovery (`interrupt` frame):** When the caller talks over TTS playback, LineWard aborts in-flight token streaming via `AbortController`, truncates assistant conversation history to `utteranceUntilInterrupt` (the exact words heard before `durationUntilInterruptMs`), and checks whether the caller heard the staged asset and crew IDs. If they interrupted before hearing the full read-back, `readBackCompleted` is revoked so a blind confirmation cannot fire an unverified truck roll.
3. **Two-step read-back lock (`STAGED` -> `COMMITTED`):** Asking to isolate a valve or feeder never dispatches a crew immediately. `stage_crew_dispatch` stages the ticket (`W-409`) and speaks a TTS-normalized read-back (`"Valve 18, Unit Delta-2, ETA 6 min"`). The dispatch commits only after explicit voice confirmation (`"Confirm"`) or keypad `DTMF 1`, producing a WebCrypto SHA-256 execution receipt and emitting ConversationRelay `sendDigits` (`9w404#`, where `w` inserts Twilio's standard 0.5-second trunk pause) to page the legacy SCADA relay. Pressing `DTMF 9` cancels cleanly.
4. **Hard-lock hazmat escalation & `DTMF 0` human transfer (`end` + `handoffData`):** Mentioning natural gas, downed live wires, arc flash, or an injured worker (or pressing `0` at any moment) freezes autonomous tools, cancels unconfirmed switches, and sends ConversationRelay's `{"type":"end","handoffData":"..."}` frame. Twilio immediately POSTs `HandoffData` to `/api/twilio/connect-action`, which returns `<Dial>` TwiML to bridge the live PSTN call to the human duty supervisor with caller badge and sector context.
5. **Mid-call STT vocabulary & bilingual `config` updates:** LineWard emits `hints` frames when the caller enters a district (`Pier 14`, `Substation 7B Kwun Tong`, `Quarry Bay Main 12`, `Mong Kok Booster 3`) and sends full TTS + STT provider `config` frames (`ElevenLabs` + `Deepgram nova-3-general`) when switching between English (`en-US`) and Spanish (`es-US`) to prevent Twilio error `64106`.

## Architecture

```
PSTN Handset (+1 / +852) or Browser Judge Simulator
   │
   ├── 1. POST /api/twilio/twiml  (HMAC-SHA1 X-Twilio-Signature verified)
   │      Returns <Connect action="/api/twilio/connect-action">
   │        <ConversationRelay url="wss://.../ws/relay"
   │          dtmfDetection="true" interruptible="any"
   │          reportInputDuringAgentSpeech="any"
   │          echoPromptFiltering="true" applicationReconnect="true" />
   │
   ├── 2. WSS /ws/relay  (server/ws-server.ts + ConversationRelayEngine)
   │      Inbound : setup (initial/reconnect), prompt, interrupt, dtmf, info, error
   │      Outbound: text (streaming tokens), hints, config, sendDigits, end
   │
   ├── 3. Deterministic Dispatch & Safety Layer (src/lib/conversation-relay/)
   │      - lookup_sector_telemetry (preemptible latency-masking filler)
   │      - stage_crew_dispatch     (arms two-step read-back lock)
   │      - commit_staged_dispatch  (requires voice confirm or DTMF 1 -> SHA-256 receipt)
   │      - cancel_staged_dispatch  (DTMF 9 or barge-in sector correction)
   │      - trigger_emergency_handoff (gas/wire crisis or DTMF 0 -> emits end frame)
   │
   └── 4. POST /api/twilio/connect-action
          Parses HandoffData -> <Dial> bridges live call to human Duty Supervisor,
          or re-attaches <ConversationRelay> if an active socket dropped unexpectedly.
```

## Local quickstart (zero credentials required for simulator)

```bash
# Node.js >= 20
npm install

# Run TypeScript check, Vitest protocol & WS suite, humanizer check, and Next.js build
npm run typecheck
npm test
npm run audit:humanizer
npm run build

# Terminal 1: Start standalone ConversationRelay WebSocket server (ws://127.0.0.1:8787/ws/relay)
npm run start:ws

# Terminal 2: Start Next.js console (http://127.0.0.1:3510)
npm start
```

Open `http://127.0.0.1:3510` to test the pre-hydrated Pier 14 call trace, trigger a mid-sentence barge-in override, confirm a staged ticket via `DTMF 1`, or trigger a gas-odor `end` handoff. When deployed to Vercel without an external WebSocket daemon, the UI runs the exact same `ConversationRelayEngine` over `/api/relay/session` with zero configuration.

## 2-minute live Twilio PSTN setup (Jan 4 `$25` promo checklist)

1. Redeem the hackathon `$25` promo code when fulfillment reopens on January 4, 2027 (`Billing -> Add Funds -> Promo Code`), upgrading the trial account so Twilio enables ConversationRelay.
2. In Twilio Console, open `Voice -> Settings -> General` (or `Privacy & Security`), accept the **Predictive and Generative AI/ML Features Addendum**, and click **Save**.
3. Deploy `server/ws-server.ts` to any persistent WebSocket host (Fly.io, Railway, Render, or `ngrok http 8787` locally) so you have a `wss://.../ws/relay` endpoint, and deploy the Next.js app to Vercel (`https://...vercel.app`).
4. Copy `.env.example` to `.env.local` (and Vercel/WS environment variables) and set:
   - `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `TWILIO_SUPERVISOR_NUMBER`
   - `PUBLIC_APP_URL=https://your-vercel-domain.vercel.app`
   - `PUBLIC_WSS_URL=wss://your-ws-host.example.com/ws/relay`
   - `TWILIO_VALIDATE_SIGNATURE=true`
   - `TWILIO_ALLOWED_DIAL_PREFIXES=+1,+852` (anti-toll-fraud guard)
5. Point your Twilio Phone Number's **A call comes in -> Webhook (`HTTP POST`)** to `https://your-vercel-domain.vercel.app/api/twilio/twiml`, then dial the number or use the **Outbound PSTN Call Trigger** panel on the web console.

## Verification gates

- `npm run typecheck`: `0` TypeScript errors
- `npm test` (Vitest): `15/15` passing across official Twilio `X-Twilio-Signature` HMAC-SHA1 vectors, TwiML XML & PCI stripping, ConversationRelay `64107`/`64101`/`64106` outbound schema guards, early vs late barge-in read-back locks, negated-sector speech correction, live RFC 6455 WebSocket mid-stream `AbortController` cancellation, `applicationReconnect` state continuity, and anti-toll-fraud route checks
- `npm run audit:humanizer`: `0` banned AI clichés, `0` em-dashes, `0` curly quotes, `0` decorative emojis
- `npm run build`: clean Next.js 15 production build (`0` errors, `0` warnings)
- `npm run test:e2e`: Playwright Chromium desktop (`1440x900`) and mobile (`390x844`) E2E (`0` console errors, `0` page errors, `0` HTTP 4xx/5xx errors, `0` horizontal overflow)

## License

MIT License. See [`LICENSE`](./LICENSE).
