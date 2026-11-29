# Common Ground — Judge Brief & Positioning

> **One-line pitch:** Chat apps deliver messages, not shared reality—Common Ground turns voice or text into dependency-aware group decisions that members can hear, acknowledge, or reopen with a confirmed reason from a browser or an ordinary phone call.

---

## 1. One-Minute Judge Brief

### The Problem & Thesis
Everyday care coordination (like taking an older relative to a hospital appointment) breaks down in group chat:
- **Delivery is mistaken for comprehension:** "Read" does not mean everyone heard the final plan.
- **Awareness is conflated with agreement:** Knowing a decision exists is different from voting for it.
- **One snag derails the whole thread:** When a car or pickup time breaks, settled decisions get buried in noise.
- **App-only tools exclude key relatives:** Older or busy members may never open a web app.

**Common Ground** separates *discussion* from *decision*:
`Discussion → Agreement → Delivery → Acknowledgement → Revision`

- **Human-confirmed state:** AI or keyword rules only propose intent; the speaker reviews an editable confirmation sheet before anything changes. A deterministic TypeScript engine owns votes, dependencies, and versions.
- **Selective reopening:** An objection reopens **only** the affected decision and its downstream dependants, leaving unrelated agreed plans intact and surfacing **`Reason given`** on the reopened card.
- **Authenticated phone loop (PIN + Gather-ASR):** An eligible member requests a one-time 8-digit PIN tied to their own account, calls the Vobiz group number, hears the plan, presses `1` to acknowledge (*"I have heard this"*, separate from agreeing), or presses `2` to speak an objection (`en-IN`), hears an ASR read-back, and presses `1` to confirm before state changes. *(Does not require `SARVAM_API_KEY`.)*
- **Catch-up on return:** **While you were away** always displays written delta text and decision details in the browser; spoken catch-up audio plays when either `SARVAM_API_KEY` is configured on the server or a compatible browser voice is installed, and stays silent when nothing important changed.
- **Voice console:** Ask “What changed?” or “What needs my attention?” The app reads the pending decision and its version when speech is available. A separate “Confirm” marks that version heard. The same commands are available as buttons or typed phrases for a demo without keys.

### Evidence Boundary (What Is Verified Today)
| Area | Status | Honest Scope |
|---|---|---|
| **Decision engine, dependencies & browser UI** | **Verified locally & in browser** | Pure TypeScript voting, cycle checks, selective reopening, `Reason given`, editable confirmation sheet, and written/spoken return recap (mocked speech in browser tests). |
| **Voice console** | **Verified in Mingle and Docker tests** | Typed plan and catch-up, cancel without writes, and one version-bound acknowledgement. Provider-backed microphone input and audible replies in the console remain unverified live. |
| **Sarvam STT/TTS (`saaras:v4` / `bulbul:v3`)** | **Verified on synthetic English clip** | Live English TTS & transcription checked with a synthetic clip; real microphone & accent quality still require live testing. |
| **Inbound Vobiz PIN + Gather-ASR webhook** | **Built & unit/callback-tested (simulated ASR)** | Signed callback tests (`signVobizCallback`) exercise webhook verification, PIN ownership, read-back, and selective reopening with simulated `Speech` payloads—**not** live PSTN audio or live Vobiz ASR. |
| **Keypad-only simulated phone (legacy fallback)** | **Verified as partial workflow** | In-app `Phone` tab supports identity (`1`), acknowledge (`1`), and keypad objection (`2`) without spoken-reason capture or read-back. |
| **Outbound Vobiz, Anthropic LLM, Wispr API & rules** | **Built / unverified live** | Outbound Vobiz calls, live `ANTHROPIC_API_KEY` / Wispr API calls, and hackathon rule compliance (Wispr Flow eligibility, ~300-line handwritten code rule, fresh-clone check) remain open for live/organiser verification. |

*Note: Automated suite counts and the active verification port are measured independently by the coordinator on the submission build (Docker Compose defaults `PORT` to `3000`).*

### Fair Positioning vs. Carbon Voice
*Note: Searches for `"voice asynced"` point to **Carbon Voice** ("Carbon Voice: Talk Async" by Phonon X, Inc.).*

Carbon Voice is a mature production async-voice platform with native mobile/watch/desktop apps, 40+ AI transforms, *Catch-up* summaries, assignable *Action Items*, *Global Voice* translation/cloning, and AI agent/MCP integrations. **Common Ground** is a self-hosted prototype focused on a different unit of work: **versioned, dependency-linked decision state** and a **two-way PSTN PIN + spoken-objection read-back loop** for non-app callers.

| Dimension | Carbon Voice (Primary Docs) | Common Ground (Prototype Scope) |
|---|---|---|
| **Core unit** | Async voice memos, AI summaries, and assignable *Action Items* | Versioned decisions, separate *Heard by* tracking, and a dependency DAG |
| **When plans break** | Updates live in threads, *Catch-up* summaries, and *Action Items* | Selective reopening of affected branches with attached `Reason given` |
| **Non-app participation** | Shareable web links and threads started via phone/email | One-time member-scoped 8-digit PIN, PSTN voice prompt, keypad + Gather-ASR read-back *(live telco unvalidated)* |
| **Maturity** | Production SaaS (Starter/Lite/Standard/Pro) with native apps & SSO | Self-hosted Docker + SQLite prototype; English-first demo runtime |

### Live Demo Snapshot (For Judges)
1. **State & dependencies:** Open **Try the demo family** as **Meera**. Show *Monday appointment* (`Agreed`), *I'll bring the car on Monday* (`Agreed`), and *Let's pick her up at 9 AM* (`Agreed`, depends on car), while *I'll accompany her* (depends on appointment) is **`Waiting for agreement`**.
2. **Caller-owned PIN & spoken objection (Vobiz Gather-ASR):** Switch to **Ammini** (affected by transport). On *I'll bring the car on Monday*, click **Get a one-time PIN** (the PIN belongs to Ammini's authenticated session; `SARVAM_API_KEY` is not required for Vobiz Gather-ASR). Dial in as Ammini, enter the PIN, press `2` to object, say **`"I need a ride I can get into with my wheelchair"`**, and press `1` on read-back to confirm. *(Alternative: issuing the PIN and objecting on `Let's pick her up at 9 AM` reopens only pickup.)*
3. **Selective reopening & return recap:** *Transport* and *9 AM pickup* reopen with **`Reason given: I need a ride I can get into with my wheelchair`**; *Monday appointment* stays **`Agreed`** and *I'll accompany her* remains **`Waiting for agreement`**. Returning as **Meera** shows **While you were away** (written recap always visible; spoken audio when Sarvam or a compatible browser voice is available).
4. **Close the loop:** Open **Voice console** as a member with a pending acknowledgement. Ask **What changed?**, then **What needs my attention?** Show the named decision and version. Say or type **Cancel** to demonstrate that the decision stays unheard. Ask again and **Confirm** to mark only that version heard.

*(See Appendix C for offline/simulated-ASR and keypad-only fallback options.)*

---

## Appendix

### Appendix A: Detailed Product Contract & Technical Mechanics
1. **Browser voice or text (`English-first` prototype):** Members record speech (transcribed via Sarvam `saaras:v4` when `SARVAM_API_KEY` is set) or type/dictate (e.g., via Wispr Flow). An editable confirmation sheet (`ConfirmSheet.tsx`) previews the interpreted proposal, commitment, change, or objection before any state mutates.
2. **Deterministic engine (`src/engine/`):** Majority voting (`hasMajority` in `src/engine/consensus.ts`), silent-member non-consent, blocking objections by `affectedMemberIds`, cycle-checked dependencies (`src/engine/dependencies.ts`), and selective reopening (`findAffected` + `reopen` in `src/engine/engine.ts`).
3. **Member-authenticated one-time dial-in PIN (`src/calls/pin.ts`, `src/server/service.ts`):**
   - `POST /api/decisions/:id/dial-in-pin` requires an active member session (`me`), an `agreed` decision with settled dependencies, and voting eligibility on the current version.
   - Generates an 8-digit PIN (5-minute TTL, salted SHA-256 digest in SQLite via `pinDigest`). The PIN is bound to that specific `(memberId, decisionId, version)` and closes on first match.
   - Because the PIN authenticates the caller as `memberId`, the caller requesting the PIN must be the actual member who will acknowledge or object on the call.
4. **Inbound Vobiz state machine (`src/calls/inbound.ts`, `src/calls/vobiz.ts`, `src/server/app.ts`):**
   - Requires `PUBLIC_BASE_URL` (HTTPS), `VOBIZ_INBOUND_NUMBER` (E.164), and `VOBIZ_AUTH_TOKEN`. Does **not** require `SARVAM_API_KEY` or `ANTHROPIC_API_KEY`.
   - Verifies both V1 form-parameter HMAC (`X-Vobiz-Signature`) and V3/V2 nonce HMAC (`verifyVobizCallback`).
   - Flow: PIN entry (`<Gather inputType="dtmf" numDigits="8">`) → plan playback (`1` = acknowledge as *heard*, `2` = object) → spoken objection (`<Gather inputType="speech" language="en-IN">`) → read-back (`You said: … Press 1 to confirm… Press 2 to say it again.`) → `1` casts the member's objection with `spokenReason` and triggers selective reopening.
5. **Catch-up & visit tracking (`src/web/components/ListenLatest.tsx`, `src/web/lib/planNarrative.ts`, `src/web/lib/visits.ts`, `src/web/voice/useSpeech.ts`):**
   - Browser `localStorage` tracks per-profile/per-group visit snapshots on window blur, hidden tab, or group switch (background WebSocket updates do not advance the snapshot).
   - Return text summarizes only changed decisions and new constraints, excluding superseded details and repeated votes.
   - **Text is always available** in the browser (`ListenLatest` summary + `View current details`). **Spoken audio** uses Sarvam `bulbul:v3` when `SARVAM_API_KEY` is configured on the server, or falls back to `window.speechSynthesis` only when a compatible language voice is installed on the device.
6. **Legacy keypad-only simulated phone (`src/web/panels/PhonePanel.tsx`, `src/calls/ivr.ts`):**
   - Active when Vobiz outbound credentials are absent (or in demo mode). Provides a **partial workflow**: answer call, press `1` to confirm identity, press `1` to acknowledge or `2` to object via keypad. Because it has no speech-capture step, a keypad `2` objection reopens without a spoken reason.

### Appendix B: Carbon Voice Detailed Capabilities & Primary Sources
From Carbon Voice's official product and help documentation (reviewed November 2026):
- **AI transformations, Catch-Up, & AI Chat:** 40+ *AI Magic* actions (bulleted summaries, 15/30-word summaries, transcript cleanup, meeting notes, PRDs, CRM/Jira/Asana tasks, custom prompts), *Catch-up* summaries of missed messages with links to source audio, and *AI Chat* over stored conversations.
- **Agents & MCP ecosystem:** Speed-dial connections for AI agents (OpenClaw, Hermes, n8n, Tasklet, Claude Code, webhooks) and MCP integrations for Claude, ChatGPT, Cursor, and Devin.
- **Multilingual & Voice Cloning (*Global Voice*):** Per-user ordered language preferences, manual translation across plans, auto-translation on paid workspace plans (Lite USD 7/user/mo annual+), and cross-language *Voice Cloning* TTS (demonstrated English into Spanish, Mandarin, French; 30 min/mo on Pro USD 22/user/mo annual). Docs note AI translation can struggle on short inputs/bare numbers and do not publish a total language count.
- **Cross-platform & reach:** Native iOS, Android, Apple Watch, desktop, and web apps; *Listen Later*, *Engagement* status, shareable web links, and starting threads via phone number or email without requiring a recipient account upfront.
- **Action items:** Extracts *Action Items* with owner assignment, due dates, offline queuing, *Notebook* cross-thread views, and Zapier/API/MCP management.

**Primary Sources Cited:**
- Homepage & Product: https://getcarbon.app/ | https://www.carbonvoice.app/ | https://www.getcarbon.app/features
- Global Voice & Pricing: https://www.getcarbon.app/globalvoice | https://www.getcarbon.app/pricing/workspace
- Comparisons: https://www.getcarbon.app/compare/phonecalls | https://www.getcarbon.app/compare/asyncvoiceapps | https://www.getcarbon.app/compare/messagingapps
- Help Center (AI & Catch-Up): https://help.carbonvoice.app/ | https://help.carbonvoice.app/ai | https://help.carbonvoice.app/ai/catch-up-with-ai | https://help.carbonvoice.app/ai/transform-with-ai-actions
- Help Center (Language & Notes): https://help.carbonvoice.app/voice-and-language | https://help.carbonvoice.app/voice-and-language/auto-translation | https://help.carbonvoice.app/meeting-notes | https://help.carbonvoice.app/meeting-notes/action-items
- Help Center (Sharing & Agents): https://help.carbonvoice.app/conversations/creating/start-with-a-phone-number-or-email | https://help.carbonvoice.app/conversations/access-and-sharing/access-and-sharing-settings | https://help.carbonvoice.app/ai-agents | https://help.carbonvoice.app/ai-assistants

### Appendix C: Detailed Demo Script & Fallback Options
**Pre-demo state (`Try the demo family`):**
- `appointment` — *Let's book the appointment for Monday.* → **`Agreed`**
- `transport` — *I'll bring the car on Monday.* (depends on `appointment`; affects Arjun, Ammini) → **`Agreed`**
- `pickup` — *Let's pick her up at 9 AM.* (depends on `transport`; affects Ammini, Arjun) → **`Agreed`**
- `accompany` — *I'll accompany her.* (depends on `appointment`; affects Ravi, Ammini) → **`Waiting for agreement`**

**Primary Path (Live Vobiz Gather-ASR — needs `PUBLIC_BASE_URL` HTTPS, `VOBIZ_INBOUND_NUMBER`, `VOBIZ_AUTH_TOKEN`; no `SARVAM_API_KEY` needed):**
1. Open the app URL (Docker Compose defaults `PORT` to `3000`; use the active coordinator-verified URL) and select **Try the demo family**.
2. Switch to **Ammini** via the person menu (the PIN must be issued as the actual caller, and Ammini is affected by `transport`).
3. On *I'll bring the car on Monday*, click **Get a one-time PIN** to display the group number, 8-digit PIN, and 5-minute expiry.
4. Call the Vobiz number, enter Ammini's 8-digit PIN, hear the plan, press **`2`** to object, and speak: **`"I need a ride I can get into with my wheelchair"`**.
5. Hear the read-back (*"You said: I need a ride I can get into with my wheelchair. Press 1 to confirm this objection. Press 2 to say it again."*) and press **`1`** to confirm.
6. In the browser (via WebSocket, no reload):
   - *I'll bring the car on Monday* and *Let's pick her up at 9 AM* flip to **`Reopened`** with **`Reason given: I need a ride I can get into with my wheelchair`**.
   - *Let's book the appointment for Monday* stays **`Agreed`**.
   - *I'll accompany her* remains **`Waiting for agreement`**.
   - *(Alternative single-node demo: issuing Ammini's PIN on `Let's pick her up at 9 AM` and objecting there reopens **only** `pickup`, leaving `transport` and `appointment` `Agreed`, while `accompany` remains `Waiting for agreement`.)*
7. Switch back to **Meera** (or return from a backgrounded tab after proposing/agreeing a replacement like *"Let's book a taxi for Monday."*). **While you were away** renders the written delta recap immediately and plays spoken catch-up audio if Sarvam or a compatible installed browser voice is present.

**Fallback Option 1 — Signed Callback Harness (Simulated ASR Only):**
- When live PSTN / Vobiz connectivity is unavailable, `signVobizCallback` (`src/calls/vobiz.ts`) posts signed `Digits` and synthetic `Speech` payloads to `/api/vobiz/inbound/answer` against the running Fastify server.
- Be explicit with judges: this exercises real HMAC signature verification, PIN matching, and selective reopening, using **simulated ASR transcripts** rather than live carrier voice recognition.

**Fallback Option 2 — In-App Keypad-Only Simulated Phone (Partial Workflow) + Browser Composer:**
- With zero environment keys, open the **Phone** tab as **Ammini** to demonstrate the legacy **partial workflow**: answer the simulated call, press `1` for identity, and press `1` to acknowledge or `2` to object via keypad (no spoken reason is captured on the keypad call).
- To show reason capture and selective reopening in zero-key browser mode, switch to **Arjun**, submit *"I can't bring the car."* (or as **Ammini** submit *"She needs a wheelchair."* / *"I need a ride I can get into with my wheelchair"*), and confirm in the sheet.

### Appendix D: Verification & Open Questions
- **Observed locally:** `docker compose up --build` starts healthy with zero `.env` or API keys and persists SQLite + WAV recordings; TypeScript check, production build, and automated tests cover engine invariants, API contracts, Sarvam WAV splitting/HTTP mocks, Vobiz signature/XML/PIN/inbound state transitions, and return-recap filtering. Exact test counts and active preview/submission ports are measured independently by the coordinator.
- **Open items before final submission:** Live Vobiz PSTN inbound/outbound verification, live microphone & multi-accent Sarvam review, Anthropic LLM live testing, fresh-clone team verification, and organiser confirmation on Wispr Flow / ~300-line handwritten code rules.
