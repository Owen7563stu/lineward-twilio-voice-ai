# Devpost Submission Copy (Twilio Voice AI Hackathon)

- **Selected Track:** Track 1: The Voice AI Agent (`$7,500` 1st / `$3,000` 2nd + `$1,500` Honorable Mention pool)
- **Project Title:** LineWard: ConversationRelay Field Outage & Utility Dispatch Hotline
- **Tagline (<= 140 chars):** Hands-free municipal grid & water dispatch over Twilio ConversationRelay with mid-sentence barge-in rollback and two-step read-back locks.
- **Open-Source License:** MIT (`LICENSE` at repository root)

---

## Inspiration

Field utility crews do not file web tickets when a 12-inch cooling main drops to 34 PSI at 2:00 AM or a substation transformer trips in the rain. They call the dispatch desk on speakerphone with work gloves on.

Putting a plain LLM on a phone line is dangerous in this setting. Standard voice wrappers fail in three specific ways:
1. When a lineman barges in mid-sentence ("Wait, scratch Pier 14, wrong vault, stage Substation 7B!"), naive servers either drop the interruption (especially after Twilio's May 2025 change setting `reportInputDuringAgentSpeech` default to `none`) or leave the interrupted sentence in memory as if the caller heard all of it.
2. Mishearing "Valve 18" as "Valve 80" and firing a tool call immediately sends a truck to the wrong district.
3. During a gas leak or downed-wire report, an open-ended model tries to keep chatting instead of freezing remote actuation and transferring the live PSTN leg to a human supervisor.

## What it does

LineWard is an automated voice dispatch hotline and real-time protocol console built on **Twilio ConversationRelay**:

- **Live PSTN + Zero-Key Judge Simulator:** Connects to real Twilio phone numbers via `POST /api/twilio/twiml` and `wss://.../ws/relay`, and runs the exact same `ConversationRelayEngine` inside a zero-credential web console so judges can test voice turns, mid-sentence barge-in, 12-key DTMF, and raw WebSocket JSON frames immediately.
- **Mid-sentence barge-in truncation & read-back lock revocation:** Processes ConversationRelay `interrupt` frames (`utteranceUntilInterrupt`, `durationUntilInterruptMs`), aborts queued outbound `text` tokens via `AbortController`, rewrites assistant history to only the words spoken before the interruption, and revokes `readBackCompleted` if the caller interrupted before hearing the staged crew and asset ID.
- **Two-step read-back confirmation + SCADA `sendDigits`:** `stage_crew_dispatch` holds every crew assignment in `STAGED` state until the caller confirms by voice or presses `DTMF 1`. Once confirmed, `commit_staged_dispatch` records a WebCrypto SHA-256 execution receipt and sends a ConversationRelay `sendDigits` frame (`9w404#`) to trigger the district pager relay. Pressing `DTMF 9` cancels cleanly.
- **Deterministic crisis lock & `<Connect action>` supervisor `<Dial>`:** Reporting natural gas, live wires, or injured personnel (or pressing `DTMF 0`) cancels any unconfirmed staged switches and emits `{"type":"end","handoffData":"..."}`. Twilio's `<Connect action="/api/twilio/connect-action">` webhook parses `HandoffData` and bridges the caller to the human duty supervisor via `<Dial>`.
- **Anti-toll-fraud outbound dialer (`POST /api/twilio/call`):** Lets judges trigger an outbound PSTN call to their phone while enforcing E.164 validation, country prefix allowlisting (`+1`, `+852`), `TimeLimit=180s`, and per-IP sliding-window rate limits.

## How I built it

- **Twilio Voice & ConversationRelay:** Built `buildConversationRelayTwiml` and `buildConnectActionTwiml` in TypeScript (`src/lib/conversation-relay/twiml.ts`) with explicit `reportInputDuringAgentSpeech="any"`, `interruptible="any"`, `dtmfDetection="true"`, `echoPromptFiltering="true"`, `turnDetection="true"`, and `applicationReconnect="true"`, plus automatic `<Parameter>` PCI key filtering.
- **WebSocket server & outbound `64107`/`64106` validator:** Built `server/ws-server.ts` on Node `http` + `ws` with constant-time `X-Twilio-Signature` HMAC-SHA1 verification (`src/lib/conversation-relay/signature.ts`) covering POST webhooks, `bodySHA256` JSON callbacks, Voice HTTPS port stripping, and WSS trailing-slash normalization. Every outbound frame (`text`, `hints`, `config`, `sendDigits`, `end`) passes a runtime schema check before leaving the socket, including full ElevenLabs + Deepgram provider declarations on mid-call `es-US` switches.
- **Interactive Judge Console:** Built with Next.js 15 App Router, React 19, and Tailwind CSS v4, featuring a live WebSocket/HTTP transport bridge, Web Speech audio monitor, 12-key DTMF keypad, millisecond Turn-to-Voice latency waterfall, raw JSON wire inspector, and TwiML preview.

## Challenges I ran into

- **The May 2025 `reportInputDuringAgentSpeech` default change:** Setting `interruptible="any"` stops Twilio's TTS audio when a caller speaks, but because `reportInputDuringAgentSpeech` now defaults to `none`, the WebSocket never hears what the caller said during playback unless `reportInputDuringAgentSpeech="any"` is also set.
- **Distinguishing early vs. late barge-in during read-backs:** If a lineman interrupts 400ms into a read-back, they have not heard which valve or crew was staged, so accepting `"Confirm"` would be unsafe. If they interrupt at the very end after both the asset ID and crew ID were spoken, wiping the ticket forces a frustrating repeat. Checking `utteranceUntilInterrupt` against the staged asset and crew IDs solved both cases cleanly.
- **Preventing Error `64106` on mid-call Spanish switches:** Switching `ttsLanguage` via `config` to a language not pre-declared in TwiML fails unless `ttsProvider`, `voice`, `transcriptionProvider`, and `speechModel` are all supplied in the same `config` message.

## Accomplishments that I'm proud of

- Matching Twilio's official `X-Twilio-Signature` documentation test vectors byte-for-byte in zero-dependency Node `crypto` with constant-time comparison.
- Proving real mid-stream `AbortController` token cancellation and `applicationReconnect` session recovery over live RFC 6455 WebSockets in automated Vitest integration tests.
- Building a dual-mode architecture where Devpost judges can dial a real PSTN number, request an outbound call, or run every ConversationRelay protocol edge case in the browser with zero setup.

## What's next for LineWard

- Connecting Twilio Conversation Intelligence post-call compliance transcripts to municipal shift handover reports.
- Adding multi-leg conference warm-transfer via Twilio Programmable Voice Conference so the AI dispatcher can brief the human supervisor for five seconds before merging the field lineman into the bridge.

## Testing instructions for judges

1. **Instant Browser ConversationRelay Sandbox (0 keys / 0 phone required):** Open the live demo URL. Ticket `W-409` (`Pier 14 · Valve V-18 · Delta-2`) is staged on load. Click **2. Mid-Sentence Barge-In Override**, press **`1`** on the DTMF keypad to commit and emit `sendDigits`, or press **`0`** to emit `{"type":"end","handoffData":"..."}` and inspect the raw ConversationRelay JSON frames on the right.
2. **Live PSTN Phone Call:** Dial the Twilio phone number listed in the submission field (or enter a `+1` / `+852` number in the **Outbound PSTN Call Trigger** box on the demo page) to speak with the same LineWard ConversationRelay backend over a real phone call.
