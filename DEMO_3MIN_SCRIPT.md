# Demo Video Script (< 2:45 YouTube Walkthrough)

**Target runtime:** `2:30` (strictly under the `3:00` Devpost ceiling).
**Twilio Devpost video rule:** Put a live working call in the first `10-15` seconds; zero title slides, zero loading spinners, zero background music.
**Voiceover:** Real human voice + real speakerphone call audio.

---

## `[0:00 - 0:15]` Cold open: Live PSTN phone call + mid-sentence barge-in

*(Camera / screen split: mobile phone on speakerphone dialing the LineWard Twilio number alongside the live WebSocket frame log scrolling in real time.)*

- **Twilio Phone Audio (`[0:02]`):** *"LineWard municipal dispatch. State your badge and sector, or press 0 for the duty supervisor."*
- **Owen (on speakerphone, `[0:06]`):** *"Badge 419 at Pier 14, pressure dropped to 34 PSI, stage dispatch on Valve 18."*
- **Twilio Phone Audio (`[0:10]`):** *"Checking Pier 14 Marine Vault telemetry. Pier 14 Marine Vault shows 34 P S I. Read-back for ticket W 4 0 9..."*
- **Owen (barging in mid-sentence at `[0:13]`):** *"Wait, scratch Pier 14, wrong vault! Stage Substation 7B Kwun Tong instead!"*
- **Twilio Phone Audio (`[0:15]`):** *(Stops Pier 14 audio immediately)* *"Checking Substation 7B Kwun Tong telemetry. Substation 7B Kwun Tong shows 94 C top-oil..."*

---

## `[0:15 - 0:45]` Why field dispatch breaks ordinary phone bots

- **Owen:** "That was a live Twilio ConversationRelay call handling a mid-sentence barge-in without losing state. Field linemen and water crews work in the dark with gloves on, so they call dispatch on speakerphone rather than opening a web app. Ordinary LLM voice bots fail here: they talk over interruptions, fire tool calls on misheard valve numbers, and keep chatting during gas or electrical hazards. I built LineWard on Twilio ConversationRelay to make high-stakes field calls deterministic."

---

## `[0:45 - 1:25]` Two-step read-back lock, `DTMF 1` commit, and `sendDigits` pager tone

*(Focus on the LineWard console: Guardrail State Card showing `TWO-STEP READ-BACK LOCK ARMED · W-410` and the 12-key DTMF pad.)*

- **Owen:** "Notice that asking to roll a crew to Substation 7B did not dispatch anyone yet. LineWard holds Ticket W-410 in a staged read-back lock. Because I interrupted Pier 14 early at 540 milliseconds before hearing the crew ID, LineWard revoked the Pier 14 lock automatically and swapped to Substation 7B."
- *(Presses `1` on the phone / DTMF keypad.)*
- **Twilio / Console Audio:** *"Confirmed by keypad 1. Ticket W-410 is live, Bravo-1 rolling to Kwun Tong Substation 7B, ETA 4 min. Pager tone 9w704# transmitted."*
- **Owen:** "Pressing keypad 1 commits the ticket, hashes a SHA-256 audit receipt, and emits a ConversationRelay `sendDigits` frame (`9w704#`) to trigger the legacy substation pager."

---

## `[1:25 - 2:00]` Hazmat hard-lock, `DTMF 0`, and `<Connect action>` supervisor `<Dial>`

*(Click `4. Gas-Odor Safety Lock` or speak into the phone: "Hold up, I smell natural gas in the vault!")*

- **Twilio / Console Audio:** *"Safety lock engaged for combustible or toxic gas odor. Hold clear of the vault and do not operate local switchgear. Bridging you directly to the human duty supervisor now."*
- *(Point to the `end` frame in the WebSocket JSON inspector and switch to the `TwiML & Signature` tab.)*
- **Owen:** "The instant a caller reports gas, live wires, or presses 0, LineWard cancels any unconfirmed switches and sends ConversationRelay's `end` frame with structured `handoffData`. Twilio hits `/api/twilio/connect-action`, verifies `X-Twilio-Signature` with HMAC-SHA1, and returns `<Dial>` TwiML to bridge the live call to the human duty supervisor. Look at the TwiML tab: we explicitly set `reportInputDuringAgentSpeech=\"any\"` alongside `interruptible=\"any\"` to account for Twilio's May 2025 default change, plus `echoPromptFiltering` and `applicationReconnect`."

---

## `[2:00 - 2:30]` Zero-key judge simulator & anti-toll-fraud outbound trigger

*(Show the Turn-to-Voice Latency Waterfall at `268ms` and the Outbound PSTN Call Trigger box.)*

- **Owen:** "Judges can dial our Twilio number, trigger an outbound PSTN call protected by E.164 prefix allowlisting and a 180-second cap so demo traffic-pumping cannot drain credits, or test every ConversationRelay frame right in the browser with zero setup. Thanks for watching."
