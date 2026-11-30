# Common Ground prototype handoff

Updated 30 November 2026. This is the Scaler × Wispr Flow hackathon prototype, focused on one working voice-to-action flow. Finish the core demo and submission before expanding into production features or real calling.

## Current product decisions

- Use the latest dark Y2K interface: charcoal chrome, lilac controls and lime confirmations. This supersedes the earlier light silver/lavender palette. The standalone group-icon picker was rolled back at the user's request; its source and unused styles were removed.
- Demo members default to English. Signup and general settings now support English, Hindi, Tamil and Malayalam; this supersedes the earlier English-only user preference.
- Use one team-owned Sarvam key on the server. Ordinary users never enter API keys.
- Sarvam now supplies speech recognition, translation, contextual interpretation and summaries from the team-owned server key. Anthropic remains optional. Rules and curated phrases are fallbacks when model services are unavailable.
- Real calling is deferred. The existing simulated phone remains available for demonstrating acknowledgement and objections.
- The speaker reviews their words and sends normally. The server infers the contribution from current messages and plans; manual interpretation controls are optional. The deterministic engine still enforces membership, agreement and revision.

## Run and configure

Requires Docker, or Node.js 26 for development.

```bash
docker compose up --build -d
```

Open http://localhost:3000. No `.env` or keys are needed to start the real interface and use typing, sample phrases, decisions, and simulated calls.

For voice input and natural speech, copy `.env.example` to `.env`, set `SARVAM_API_KEY`, and recreate the container with the command above. Local `npm start` and `npm run dev` also load `.env`. Restart after changing credentials: service readiness and keys are captured at startup. `ANTHROPIC_API_KEY` is optional.

Do not commit `.env`, store credentials in browser code, use `VITE_` variables for secrets, or copy private invoice information into documentation. The design ZIP is a local reference and is excluded from Git and Docker context.

```bash
npm ci
npm run typecheck
npm test
npm run build
npm start
```

For development, run `npm run dev` and `npm run dev:web` in separate terminals and open http://localhost:5173.

The session's local preview uses port 3102 and `/tmp/common-ground-sarvam-data`; this is a temporary preview, not a public deployment. Standard Docker uses its own persistent volume. Do not confuse old preview processes with the updated server.

## Core demo

1. Log in or create a local account, then choose Try the demo family from the empty-group screen. Switch profiles using the person menu; all four profiles now use English.
2. As Arjun, tap the mic, say “I can't bring the car”, then tap Stop. With Sarvam configured, this opens an editable transcript and interpretation sheet.
3. Confirm. Transport and pickup reopen; the appointment stays agreed. Reopened cards label the old arrangement and show why it changed.
4. As Meera, propose “Let's book a taxi for Monday”, confirm the affected members and that it replaces transport. Agree as Arjun and Ravi.
5. The current recap describes the agreed taxi, not the old car commitment or its superseded cancellation. Pickup still needs a current decision.
6. To test absence: leave the tab/window as Meera; use another browser profile/window or a test session to make a change; return as Meera. Only important missed changes should play. An unchanged return stays silent.
7. Hear the full current plan remains available explicitly. Listening does not count as agreement or acknowledgement; those are separate controls.

For a quick no-key demo, select the prepared text phrases instead of recording. Mic capture requires localhost or HTTPS.

## Implementation map

| Area | Main source |
| --- | --- |
| Decision states, votes, versions and dependencies | `src/engine/` |
| Server API and credential loading | `src/server/app.ts`, `src/server/index.ts` |
| Group operations, delivery and bounded speech cache | `src/server/service.ts` |
| SQLite schema and migrations | `src/server/db.ts`, `src/server/store.ts` |
| Sarvam HTTP contracts and WAV splitting | `src/adapters/sarvam.ts` |
| Conversation layout and focus handling | `src/web/screens/GroupScreen.tsx` |
| Create/join forms and invite-link handling | `src/web/screens/Home.tsx`, `src/web/App.tsx` |
| Shared UI styles | `src/web/styles/app.css`; panel and voice component styles remain separate |
| Recording, local preview, playback and cancellation | `src/web/voice/` |
| Current narrative, missed-update selection and visit snapshots | `src/web/lib/plan.ts`, `planNarrative.ts`, `visits.ts` |

Sarvam uses `saaras:v4` for original-language transcription and `bulbul:v3` with `ishita` for English output. Playback uses the selected/source language and the adapter’s per-language voice mapping. Original recordings remain intact; long WAVs are split into 25-second requests for transcription. Speech requests require a group session, validate input, have rate/concurrency limits, and cache audio per group/text/language/speed for one hour with bounded memory. Cancelled requests do not continue playback.

Visit snapshots include decision version/status/effective agreement and posted message IDs. Blur, hidden tabs and group switches preserve the last active snapshot; background WebSocket updates must never mark unseen changes as read. Return narration filters unchanged plans, old constraints, superseded versions and repeated votes. First visits may hear the current plan. Explicit full-plan playback is separate.

Group memberships have stable profile IDs. Creating or joining from an existing session retains that profile. New participants create a local account or log in before creating/joining a group. Existing browser profiles can link their memberships by choosing Create account in the profile dropdown. Local accounts use server-side SQLite, salted scrypt password hashes, hashed expiring bearer tokens, login throttling, and explicit logout. The server also retains known-profile group creation endpoints, but the rejected profile-picker screen is not active.

## Verification

- 181 automated tests cover the engine, server, adapters, recording encoding, profile continuity, English migration, current-plan narrative and missed-update selection.
- Type checking and production builds pass.
- Sarvam English TTS and transcription were verified live using a short synthetic clip. Real microphone quality and accents require human testing.
- Browser checks cover mic-to-confirmation and generated playback using mocked speech responses; selective reopening, replacement narration, inactive-tab snapshots, silence on unchanged return and explicit full-plan playback also pass.
- Desktop and 360/390px layouts have been checked. Final polish checks include form navigation, existing-session invite handling, mobile drawers, keyboard focus and error states.
- An isolated Node 26 Docker build starts healthy without keys; startup, application HTML and persistence/restart are checked separately from the configured preview.

## Local accounts and navigation (30 November)

- Browsers without a signed-in account open login, including browsers with legacy saved profiles. Accounts persist in the server database and restore group memberships after login; creating an account from an existing profile links its groups using its current group token.
- Group creation immediately opens an invite dialog with copyable link and code. Invite is also available below the group header, and Members retains invite details.
- Conversation, Decisions, Phone and Members sit below the group header. General settings is at the bottom of the sidebar; the header information button opens Group settings. Connections is removed.
- The user card opens a dropdown listing profiles already saved on this browser for local testing. It can switch to another profile's membership in the same group, or that profile's most recently saved group. Log out / add another tester opens authentication for another account.
- This testing dropdown deliberately retains previously saved group tokens on this device. Logout revokes the account token but does not erase the browser's testing profiles. Remove the testing switcher, clear/revoke group sessions on logout, and replace local identity with Firebase or another production provider before public use. Local accounts have no email delivery or recovery.
- Account endpoints live in `src/server/auth.ts` and `/api/auth/*`; account-owned create/join is `/api/account/groups`. Group APIs remain compatible with existing prototype sessions. The UI auth boundary lives in `AuthScreen.tsx`, with persisted account state in `lib/auth.ts`.

## Test 2 changes (30 November)

- Pre-change checkpoint pushed as `c4f5544` (`feat: add local accounts, group invites, and header navigation`).
- General settings updates name and preferred language across all memberships and the local account. Group settings contains optional phone/call consent and creator-only deletion; the header information button opens it instead of the decisions drawer.
- Signup language is persisted in accounts, defaults to new memberships, and is editable later. English, Hindi, Tamil and Malayalam are available. The old forced-English session mapping and playback filter are removed. This enables existing translation/voice paths; it does not make rules-based interpretation or arbitrary translation fully general.
- Group creation and joining both offer optional, unchecked call consent. Phone and consent are group-specific and never copied automatically to a new group. Real calling remains deferred.
- Groups persist their creator member ID, inferred from the earliest admin for legacy groups. Deletion checks this ID server-side even if another member is admin. The creator types the group name before deleting. Data, invite, memberships and recordings are removed; connected clients close their group sessions. Other groups and the account remain intact.
- Login restores existing memberships directly; create/join/demo entry appears when no memberships remain. Saved testing profiles cannot bypass opening login without an account. Selecting demo or switching profiles explicitly enters the existing local testing flow.
- Regression coverage includes preferred-language persistence across groups/login, group-specific join consent, and deletion authorization including rejection for a non-creator admin. Browser tests cover signup choices, both settings screens, consent on join, deletion, login routing and narrow layouts.

## Test 3 changes (30 November)

- STT sends `language_code=unknown`, retaining the detected source language independently of the listener preference. Typed native-script text is also detected. Original recordings remain available separately.
- Arbitrary posted text is translated into the other supported languages with `sarvam-translate:v1`; results are cached in SQLite and pushed to group members. The most recent untranslated messages backfill on opening a group. Missing translations stay explicit and never silently play the source text as though translated.
- Sarvam `sarvam-105b` interprets messages using recent conversation and current plans. Normal send only asks users to review their words; manual kind, target, affected-member and dependency controls sit inside optional advanced settings. Edited text is interpreted again at send time. Ambiguous agreement posts as conversation instead of casting an arbitrary vote. Version changes during inference reject stale actions.
- Conversation summaries now cover ordinary chat as well as decisions. They refresh after posted changes, respect the absence snapshot, and remain silent on unchanged returns. Ordinary-chat summaries are generated in English, checked against their evidence, then translated for delivery. Formal-plan summaries now use canonical current decision state directly. Invalid, unsupported or unavailable generation falls back to grounded plan text and short attributed excerpts. The product UI no longer exposes the model implementation notice. A model checking another model is not a guarantee of correctness; review real conversations.
- Decisions render in the central workspace; the old right sidebar is removed from the screen. Group rows show numeric unread-message badges rather than decision counts.
- Read positions are stored per membership in SQLite. Opening the active conversation marks only the latest rendered posted message read; own messages and drafts never count as unread. Other-group counts poll every five seconds. Read status means opened messages, not proof of listening or agreement.
- Phone shows every member's unread/online state and pending plan acknowledgements. Call (demo) requires explicit group call consent, a phone number and a confirmed plan needing acknowledgement. Manual calls are always simulated; no real outbound integration was enabled.
- Live synthetic verification: Malayalam audio submitted by an English-profile member was detected as Malayalam; English/Hindi/Tamil translations and playable TTS in all four languages passed. Generated summaries were also exercised live; poor or unsupported outputs triggered the fallback. Human accents, mixed-language notes and summary quality still need team testing.
- Browser checks cover all four saved preferences, central Decisions, member readiness, normal send without decision controls, summaries after conversation, unread badges/read clearing and 360/390px layouts.
- Only http://localhost:3102 remains running at the user’s request. Other preview servers, the Docker instance and the test browser were stopped. Do not restart additional previews unless needed and requested.

## Recap layout follow-up

- Current-plan details now live in the central Decisions panel (`panels/DecisionsPanel.tsx`). They always show the full current state, independently of the missed-update recap.
- Playback speed and browser fallback voice preferences now live under General settings (`components/PlaybackSettings.tsx`). Changes apply immediately and persist in this browser across groups. The conversation recap retains summary/play/stop controls.

## Conversation agreement fix

- Detect romanised Malayalam in the reported availability, commitment and agreement phrases instead of labelling every Latin-script message English. Question-shaped proposals (for example “Shall we meet tomorrow?”) are classified as proposals before informational questions.
- A one-time, idempotent reconciliation runs on opening a conversation with older unanalyzed messages. It repairs clear rule-supported commitments/proposals and their explicit subsequent agreement, using the original speaker and text; it does not create a plan from an informational why-question. Existing linked plans are preserved. Repair uses historical membership and message order; an earlier “I agree” cannot vote on a plan proposed later. `message_analysis` tracks completed analysis.
- Agree/Disagree controls under questions, proposals, commitments and relevant updates use the signed-in member. Linked plans use the existing versioned decision engine and reject stale/cross-group votes. Objections remain visible when the arrangement reopens. Unlinked question/update responses use `message_responses`, one response per member, and appear in Decisions separately from confirmed plans. No implicit author agreement is invented for an informational question.
- Constraints and availability appear in Decisions alongside plans. Repeated empty-decision text was removed.
- Romanised Indic text is normalized through Sarvam `/transliterate` before translation. The live check exposed a seriously incorrect direct translation of Latin-script Malayalam; the normalized path preserved the intended “go with Irha” meaning. Original text and recordings stay unchanged. Native-script renderings and recipient translations are cached; invalid normalization leaves translation unavailable rather than fabricating delivery.
- Regressions reproduce the exact four-message report, verify a single agreed plan and explicit votes, idempotent repair, persisted question response changes, plan reopening, stale/cross-group protection, and normalization before translation. Browser tests confirm repaired Decisions, inline replies, reload persistence and 360/390px controls.

## Simplified decisions, agreement summaries and Y2K theme

- Pre-change fixes were pushed as `3a8a147` (`fix: recover missed agreements and add inline message responses`) before starting this redesign.
- Decision cards now lead with one attributed arrangement, a compact approval count and names, and outstanding responses. Versions, acknowledgement details, original recordings and history sit under Details & recordings. Recording buttons identify the speaker. The current-details overview is collapsed by default, avoiding duplicate plan text.
- English first-person commitments are attributed to the speaker for display and narration (for example “But, I can go…” becomes “Sara can go…”). Stored transcripts and original audio are unchanged; revised plans use their current proposer.
- Formal summaries read confirmed arrangements and approving member names directly from the engine, without depending on an AI paraphrase. They omit obsolete informational questions and repeated constraints. No-key fallback and model outages cannot erase a known agreement. Ordinary chat can still use verified model summaries.
- Visit snapshots now include a stable vote signature. Additional explicit approval is reflected even when a decision stays agreed. An unchanged return stays silent. Client summary refresh also observes vote changes, speaker names and recipient translations. Summaries awaiting a translation are not automatically spoken; they refresh when delivery text arrives.
- `src/web/styles/y2k.css` is the active visual layer: silver chrome, lavender workspace, cobalt gradients, lime confirmation panels, beveled controls, and high-contrast text. Existing responsive navigation and recording controls remain functional. No external fonts or bitmap assets are required.
- Browser checks cover the canonical agreement summary, compact cards, accessible expanded details, mobile menu/focus, general playback settings and 360–1500px layouts. The 181 automated tests include regressions for explicit approval names, repeated-context removal, and new approvals on already agreed arrangements.

## README and remaining-work audit

- README rewritten against the current implementation on 30 November. Removed stale claims about no passwords, Claude-only translation, family-only positioning, connection settings and the old UI.
- Confirmed functional gaps outside calling/hosting: Leave only clears browser sessions; ambiguous untargeted agreements can become chat; interpretation supports one contribution per message; some newer UI copy remains hardcoded English. Latest pushed application CI (`358623d`) was checked and is green. The README separates these from real-device/submission checks and later production work.
- The audit is documentation-only. It does not implement the missing operations or start any additional preview servers.

## Remaining work and limits

- Test real microphone recordings and spoken output on the team's actual phones and browsers. Autoplay can be blocked; keep Listen available.
- The model-based interpreter and summary verifier are probabilistic. Rule interpretation and curated narratives remain bounded fallbacks; they are not general semantic understanding. Unknown short contributions are conservatively attributed/quoted; long text stays in details.
- Visit history is local to this browser, not synced across devices. Local signup/login is implemented; email verification, account recovery and production identity integration are not.
- Legacy group integration settings remain in SQLite for compatibility and tests. The ordinary UI no longer edits keys; team keys belong in server environment configuration.
- Confirm the organiser's Wispr requirement, evaluation criteria, handwritten-code rules and submission deadline in the official dashboard. Sarvam integration alone does not establish compliance with the Wispr requirement.
- Finish the fresh-clone test on a teammate's machine, the video of at most three minutes, and the text-readable PDF deck. Public hosting is optional.
- Real Vobiz access, number rental status and outbound keypad behaviour remain unverified. Do not start telephony work until the core prototype is accepted.

The README describes the current implementation. Older planning documents preserve the original multilingual vision and may contain unchecked or superseded tasks.

## Dark Y2K and completion pass — 30 November 2026

The current source supersedes older limitations in this historical handoff. README.md is the current feature/setup reference.

- Dark Y2K palette across login, conversation, decisions, dialogs and settings; compact cards and responsive focus management retained.
- Real Leave/rejoin deactivates membership, revokes its tokens and consent, preserves history and reopens affected commitments. Creator identity survives explicit account rejoin.
- Automatic send asks for plan clarification when a reply is unmatched; selected versions are checked. Distinct recognised complete clauses can produce separate actions in one original message. Action-level response buttons, links, translations and summaries use those contributions. Arbitrary unpunctuated or more complex compound speech remains a model/rule limitation.
- Catch-up snapshots persist per membership with monotonic group revisions. Stable group/member identity prevents account-token refresh from remounting the workspace and marking unseen updates seen. Read receipts, agreement and acknowledgement remain separate.
- Local signup issues four hashed, single-use recovery codes; reset revokes sessions. Password-confirmed regeneration, JSON export and account deletion are in General settings. Email verification stays with the deferred hosted identity integration; no mail-delivery claim is made.
- Logout clears browser sessions and revokes profile group tokens. Group tokens inherit account expiry. Profile switching appears only in demos or explicit LOCAL_TESTING mode; anonymous join/create and legacy key changes are disabled by default. Existing database key values are ignored, not exposed to clients.
- Recordings default to 30-day retention (0 means indefinite until explicit deletion). Offline backup/restore validates SQLite and recordings, refuses a live source and never overwrites a destination. Account deletion removes owned groups; other groups retain shared text attributed to Former member.
- Extended en/ml/hi/ta dictionaries for the new account, settings, summary and decision surfaces. Generated static translations still benefit from native-speaker review.
- Validation: 198 tests, type checking and production builds; dark desktop/mobile browser checks; keyless Node 26 Docker smoke. Browser fixtures use fictional accounts and are deleted after testing.
- Only the 3102 application preview is retained. Real-phone testing, hosting, live calling and submission are deferred as instructed.
