# Common Ground prototype handoff

Updated 30 November 2026. This document and README.md describe the current prototype. Earlier planning documents are archived context; the latest user decisions take precedence.

## Current product and scope

Common Ground is an asynchronous voice-first group coordination prototype for the Scaler × Wispr Flow hackathon, in Everyday Access for All. The core job is to identify the current arrangement, capture explicit responses and explain important missed changes. Friends, students, volunteers, families and small teams share this problem; the prepared family scenario is a demo, not a market restriction.

- Navy-blue and warm-white theme in `src/web/styles/theme.css`. The former Y2K stylesheet is removed. The existing screen structure, controls and responsive layout are retained.
- Login/signup opens first. Accounts without groups see create/join/demo options; existing memberships reopen after login. Creation opens an invite dialog. Joining and creating both offer group-specific, unchecked call consent.
- Conversation, Decisions, Phone, Members and Invite remain below the group header. General settings is at the bottom of the sidebar; the header information button opens Group settings. Deletion is creator-only and requires the group name.
- Four app languages: English, Malayalam, Hindi and Tamil. Spoken language is detected independently of the profile preference. Reviewable transcripts, original recordings and recipient-language playback are distinct.
- The speaker reviews their words; contextual AI and validated rules interpret proposals, replies and changes. The engine owns votes, versions, dependencies, objections and selective reopening. Ambiguous replies ask for clarification.
- Agree/disagree buttons and explicit spoken responses affect the current decision version. Reading, listening, agreement and acknowledgement remain separate signals. Silence is never a vote.
- Catch-up focuses on important missed changes and the current result. Unchanged returns stay silent; full current-plan playback is separate. Formal-plan summaries use engine state; ordinary chat can use checked AI summaries with a grounded fallback.
- Real outbound calls and free-form spoken call responses remain in development. Current phone behaviour simulates acknowledgement and objection. The planned loop is situation summary → response/proposal → meaning confirmation → decision update.

## Run and key requirements

Docker: `docker compose up --build`, then open http://localhost:3000. No `.env` or keys are required to open the real app. Accounts, groups, typing, prepared demo phrases, rules, decisions, inline replies and simulated calls work without provider keys.

The interface explicitly says: **Speech recognition needs a configured Sarvam API key.** Missing-key handling is a copy change; the voice and decision pipelines were not replaced. Browser speech playback depends on installed language voices.

Set `SARVAM_API_KEY` in the server environment for the team-provided speech, translation, interpretation and recap flow. Ordinary participants need not supply keys when the deployment key is present. Optional group-admin setup is implemented: `GROUP_KEYS_ENCRYPTION_KEY` enables encrypted group-owned keys for transcription and playback. Demo groups cannot store their own keys. Automatic translation and contextual AI use the team key. Anthropic is an optional alternative; Wispr/Vobiz adapters remain legacy/future paths.

Current Sarvam models: `saaras:v4`, `sarvam-translate:v1`, `bulbul:v3`, `sarvam-105b`, plus transliteration. Original WAVs are retained by policy; long inputs split into 25-second chunks. Bounded generated-audio caching is scoped by group, text, language and rate.

Copy `.env.example` only on a fresh setup; never overwrite an existing `.env` or commit credentials. Local `npm start`/`npm run dev` load `.env`. Restart after environment changes. Default `LOCAL_TESTING=false` disables legacy anonymous/key-setting APIs; saved-persona switching is restricted to demos or explicit local testing.

Development: Node.js 26+, `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, `npm start`. For hot reload use `npm run dev` and `npm run dev:web`, then http://localhost:5173. The session's local application preview is on port 3102 using `/tmp/common-ground-video-data`; this is temporary local data, separate from Docker and hosting.

## Hosted preview

https://common-ground-main.onrender.com/ — Render Free over HTTPS. The public page and `/api/health` returned HTTP 200 during verification. Free services may cold-start after idle time and local files, SQLite state and recordings can reset on spin-down, restart or redeploy. This is a hackathon preview, not durable production storage.

Repository changes are pushed to `main`. The hosting owner should confirm Render deployed the latest commit; a push only updates the live app automatically when the service's linked branch and auto-deploy settings allow it. At the last post-push check, the endpoint was available but still served an older build. Use Render's Deploy latest commit if needed. Hosting/security ownership remains with the teammate.

## Accounts, consent and data

Local authentication uses salted scrypt password hashes, hashed expiring tokens, login throttling and single-use recovery codes. Password recovery revokes sessions. General settings provides password-confirmed recovery-code regeneration, JSON export and account deletion. Email ownership verification and hosted identity remain future work.

Logout clears local identities and revokes profile group tokens. Group tokens inherit account expiry. Leaving deactivates membership and call consent; explicit rejoining with the invite restores the identity. Creator-only group deletion removes memberships, invite and recordings. Shared historical messages from a deleted account can remain as Former member in groups owned by others.

Recordings expire after 30 days by default; `RECORDING_RETENTION_DAYS=0` retains them until deletion. Demo groups expire separately. Docker keeps state in its persistent `app-data` volume. Backup/restore tools require a stopped server and a new destination; see README.md. Never place real personal records, invoices or keys in public demo footage.

## Verification and current submission files

- 233 automated tests passed; typecheck and production build passed. The notice update also passed the 17 focused voice-setup tests. GitHub CI confirmed test and key-free Docker jobs for the theme/missing-key build.
- Final clean Docker startup was tested without a `.env` or provider keys: real app HTML, signup, prepared demo with four decisions, all integrations unavailable, and the explicit key notice in the browser.
- Desktop/mobile views were checked. Fresh fictional Meera/Arjun accounts exercised actual recorder → Sarvam transcript → review → agreement → revision → translated delivery; fixtures were deleted afterwards.
- Final video: 175 seconds, 1920×1080, 30 fps, H.264/AAC, Kokoro `af_heart`. Eight exported full-app views matched their uncropped source captures; 222 panel samples were checked with no blank panels. Audio peak is −1.5 dB.
- Final deck: 13 text-readable pages in the matching navy/warm-white theme. It includes the live link, key-free evaluation path, sourced audience inputs, labelled assumptions, illustrative API costs, Carbon Voice/Loomio positioning, dependencies and launch plan.

Upload-ready directory: [submission/README.md](submission/README.md). Keep one video (`Common_Ground_Launch_v2.mp4`) and one PDF (`Common_Ground_Pitch_Deck_v2.pdf`), with the matching thumbnail and YouTube description. Old exports and duplicate renders have been removed. Editable local media sources are separate from the upload directory and excluded from the Docker build.

## Remaining work

1. Confirm the hosted service deployed the latest `main`; configure its team Sarvam key if the hosted voice flow is required.
2. Have a teammate run the latest clean clone with Docker. Test real microphones, accents, mixed speech, denials, interruptions and playback on real phones.
3. Upload the final video to YouTube as public or unlisted, including the supplied music attribution. Upload the PDF and complete the one-time hackathon submission after checking the official dashboard.
4. Real calling, free-form phone proposals, durable hosting/storage and hosted identity are later work. No real-phone reliability, adoption or measured user-impact claim is made.

## Source map

- `src/engine/`: votes, versions, acknowledgement, dependencies and reopening.
- `src/server/`: API, authentication, SQLite, group-key encryption, state delivery and summaries.
- `src/adapters/`: Sarvam speech/translation/reasoning and legacy integrations.
- `src/web/styles/theme.css`: current visual theme; `app.css` and component styles retain layout rules.
- `src/web/voice/`: recording, review, key readiness, generated/browser playback.
- `src/web/lib/`: plan narratives, visit snapshots, account/session state.
- `src/calls/`: simulated phone policy/keypad handling and deferred Vobiz path.
- `src/demo/`: prepared family scenario and multilingual phrases.
- `submission/`: final upload assets, deck generator, extracted text and calculation assumptions.
