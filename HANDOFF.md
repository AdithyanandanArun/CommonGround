# Common Ground prototype handoff

Updated 30 November 2026. This is the Scaler × Wispr Flow hackathon prototype, focused on one working voice-to-action flow. Finish the core demo and submission before expanding into production features or real calling.

## Current product decisions

- Keep the black and electric-blue conversation layout derived from the supplied design. The standalone group-icon picker was rolled back at the user's request; its source and unused styles were removed.
- Every demo member and the current interface use English. Multilingual adapters and dictionaries are retained for future use.
- Use one team-owned Sarvam key on the server. Ordinary users never enter API keys.
- Anthropic is optional and postponed. Interpretation currently relies on deterministic keyword rules; prepared demo translations work without an LLM.
- Real calling is deferred. The existing simulated phone remains available for demonstrating acknowledgement and objections.
- AI interpretation is a suggestion. The speaker confirms it, and the deterministic engine controls agreement and revision.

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

1. Choose Try the demo family. Switch profiles using the person menu; all four profiles now use English.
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

Sarvam uses `saaras:v4` for original-language transcription and `bulbul:v3` with `ishita` for English output. The adapter retains per-language voice mapping for future use. Original recordings remain intact; long WAVs are split into 25-second requests for transcription. Speech requests require a group session, validate input, have rate/concurrency limits, and cache audio per group/text/language/speed for one hour with bounded memory. Cancelled requests do not continue playback.

Visit snapshots include decision version/status/effective agreement and posted message IDs. Blur, hidden tabs and group switches preserve the last active snapshot; background WebSocket updates must never mark unseen changes as read. Return narration filters unchanged plans, old constraints, superseded versions and repeated votes. First visits may hear the current plan. Explicit full-plan playback is separate.

Group memberships have stable profile IDs. Creating or joining from an existing session retains that profile. New participants create a local account or log in before creating/joining a group. Existing browser profiles can link their memberships by choosing Create account in the profile dropdown. Local accounts use server-side SQLite, salted scrypt password hashes, hashed expiring bearer tokens, login throttling, and explicit logout. The server also retains known-profile group creation endpoints, but the rejected profile-picker screen is not active.

## Verification

- 152 automated tests cover the engine, server, adapters, recording encoding, profile continuity, English migration, current-plan narrative and missed-update selection.
- Type checking and production builds pass.
- Sarvam English TTS and transcription were verified live using a short synthetic clip. Real microphone quality and accents require human testing.
- Browser checks cover mic-to-confirmation and generated playback using mocked speech responses; selective reopening, replacement narration, inactive-tab snapshots, silence on unchanged return and explicit full-plan playback also pass.
- Desktop and 360/390px layouts have been checked. Final polish checks include form navigation, existing-session invite handling, mobile drawers, keyboard focus and error states.
- An isolated Node 26 Docker build starts healthy without keys; startup, application HTML and persistence/restart are checked separately from the configured preview.

## Local accounts and navigation (30 November)

- New browsers open login/signup. Accounts persist in the server database and restore group memberships after login; creating an account from an existing profile links its groups using its current group token.
- Group creation immediately opens an invite dialog with copyable link and code. Invite is also available below the group header, and Members retains invite details.
- Conversation, Decisions, Phone and Members sit below the group header. Settings is at the bottom of the sidebar; Connections has been removed from Settings.
- The user card opens a dropdown listing profiles already saved on this browser for local testing. It can switch to another profile's membership in the same group, or that profile's most recently saved group. Log out / add another tester opens authentication for another account.
- This testing dropdown deliberately retains previously saved group tokens on this device. Logout revokes the account token but does not erase the browser's testing profiles. Remove the testing switcher, clear/revoke group sessions on logout, and replace local identity with Firebase or another production provider before public use. Local accounts have no email delivery or recovery.
- Account endpoints live in `src/server/auth.ts` and `/api/auth/*`; account-owned create/join is `/api/account/groups`. Group APIs remain compatible with existing prototype sessions. The UI auth boundary lives in `AuthScreen.tsx`, with persisted account state in `lib/auth.ts`.

## Remaining work and limits

- Test real microphone recordings and spoken output on the team's actual phones and browsers. Autoplay can be blocked; keep Listen available.
- The rule interpreter and curated narrative templates cover the demo well but are not general semantic understanding. Unknown short contributions are conservatively attributed/quoted; long text stays in details.
- Visit history is local to this browser, not synced across devices. Local signup/login is implemented; email verification, account recovery and production identity integration are not.
- Legacy group integration settings remain in SQLite for compatibility and tests. The ordinary UI no longer edits keys; team keys belong in server environment configuration.
- Confirm the organiser's Wispr requirement, evaluation criteria, handwritten-code rules and submission deadline in the official dashboard. Sarvam integration alone does not establish compliance with the Wispr requirement.
- Finish the fresh-clone test on a teammate's machine, the video of at most three minutes, and the text-readable PDF deck. Public hosting is optional.
- Real Vobiz access, number rental status and outbound keypad behaviour remain unverified. Do not start telephony work until the core prototype is accepted.

The README describes the current implementation. Older planning documents preserve the original multilingual vision and may contain unchecked or superseded tasks.
