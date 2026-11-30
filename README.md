# Common Ground

> Know the current plan, what changed, and who agreed.

You leave a group chat with one plan and return to a different one. The messages are there, but working out what still applies takes another conversation.

Common Ground is a voice-first coordination prototype for small groups: friends planning a trip, students working together, volunteers organising an event, or families sharing responsibilities. It turns spoken discussion into explicit arrangements, tracks agreement on each version, and explains important changes when someone returns.

Built for the **Scaler × Wispr Flow hackathon**. This README describes the implementation as of **30 November 2026**. The hackathon preview is hosted on Render Free: **https://common-ground-main.onrender.com/**. Real outbound calling remains deferred.

## Submission files

The upload-ready files are in [submission/](submission/README.md):

- [Demo video](submission/Common_Ground_Launch_v2.mp4) — 2 minutes 55 seconds, navy-blue and warm-white theme, full app captures and hosted preview link.
- [Pitch deck](submission/Common_Ground_Pitch_Deck_v2.pdf) — 13 pages with selectable text, linked sources, hosting details and explicit prototype limits.
- [YouTube description and music credits](submission/Common_Ground_Launch_v2_description.txt) and [thumbnail](submission/Common_Ground_Launch_v2_Thumbnail.jpg).

Only the final video and PDF are retained in that folder. Uploading the video to YouTube and completing the hackathon submission are still manual steps.

## The core flow

1. Create a local account and choose a preferred language.
2. Create a group and share its invite link or join code.
3. Speak, review the transcript, and send. The app interprets the message using recent conversation and existing plans; manual interpretation controls are optional.
4. Members respond by voice or with **Agree / Disagree**. Decisions shows the current arrangements, approving members, pending responses and relevant constraints.
5. When a commitment changes, affected arrangements reopen for fresh agreement. Returning members hear important missed updates; an unchanged return stays silent. **Hear the full current plan** is available separately.

The family appointment is a prepared demo scenario, not a restriction on who can use the product.

## Implemented features

| Area | Current behaviour |
| --- | --- |
| Accounts | Local signup/login, salted password hashes, expiring sessions, single-use recovery codes, group-token revocation on logout, data export and password-confirmed account deletion |
| Groups | Create/join, invite dialog after creation, copyable links/codes, live updates and persistent Leave/rejoin and creator-only deletion with confirmation |
| Voice | Automatic spoken-language detection independent of profile preference, editable transcription, original recording retention and generated playback |
| Languages | English, Malayalam, Hindi and Tamil; messages translate for the listener before playback. Recognised romanised Malayalam is normalized into native script before translation |
| Interpretation | Contextual Sarvam interpretation, validated member/decision IDs, rules fallback, and re-interpretation of edited text on send, clarification for unmatched replies and separate actions from clear combined clauses |
| Agreement | Versioned plans, majority approval, blocking objections from affected members, dependencies and selective reopening |
| Inline replies | Agree/Disagree buttons on relevant messages. Plan responses update real votes; replies to informational questions are listed separately in Decisions |
| Summaries | Formal-plan summaries use current decision state and approving members directly. Ordinary chat can use checked AI summaries, with a grounded fallback |
| Catch-up | Server-backed absence snapshots across devices, with local fallback, important missed changes, additional approvals, no automatic replay on unchanged return, and explicit full-plan playback |
| Read status | Persistent unread counts per group membership. Opening an active conversation marks its displayed messages read; other-group counts refresh periodically |
| Interface | Responsive navy-blue and warm-white theme with soft surfaces, central Conversation/Decisions/Phone/Members tabs and compact decision cards with expandable details |
| Settings | General profile, language and playback preferences; group-specific phone consent and deletion through the header information button |
| Phone preview | Member read/acknowledgement status and consent-based simulated calls. No real call is placed by the **Call (demo)** button |
| Storage | SQLite for accounts and group state, original WAV recordings on disk, configurable retention, a persistent Docker volume and offline backup/restore tools |

**Reading, listening, agreeing and acknowledging are different actions.** Read status means opening the latest messages. Agreement is an explicit vote on a plan version. Plan acknowledgement is tracked separately; silence never counts as approval.

## Run with Docker

The app starts without API keys and without a `.env` file.

```bash
git clone https://github.com/AdithyanandanArun/CommonGround.git
cd CommonGround
docker compose up --build
```

Open **http://localhost:3000**. A fresh browser starts at login/signup. After login, existing groups reopen; accounts without groups see create/join/demo options.

Docker stores the database and recordings in the `app-data` volume. Stopping or restarting the app preserves that volume.

Without external keys, local accounts, groups, typing, prepared demo phrases, rule-based interpretation, decisions, inline responses and simulated calls work. The interface explicitly states that speech recognition needs a configured Sarvam API key. Judges do not need to supply keys to start the app or use this reduced-functionality path. Natural speech recognition requires a team or group Sarvam key. Automatic Sarvam translation uses the team key. Browser speech can provide playback when the device has a matching language voice.

## Enable the full voice flow

On a fresh checkout, copy `.env.example` to `.env` and fill in `SARVAM_API_KEY`. If `.env` already exists, edit it rather than replacing it.

```bash
cp .env.example .env
# Set SARVAM_API_KEY in .env, then recreate the app:
docker compose up --build -d --force-recreate
```

For bring-your-own-key setup, set `GROUP_KEYS_ENCRYPTION_KEY` in the server environment to the output of `openssl rand -base64 32`. Keep it unchanged across restarts so saved group keys remain readable. Group admins can then create a group and save a Sarvam key from its voice setup. One key covers transcription and spoken playback for the group. The server encrypts it at rest and never sends it back to the browser. The prepared demo uses the team key when configured.

The public Render Free preview can take about a minute to wake after 15 minutes idle. Its ephemeral filesystem can reset accounts, recordings and saved group keys after spin-downs, restarts or redeploys. It is a hackathon preview, not durable production storage.

The Sarvam integration uses:

- `saaras:v4` for original-language transcription with automatic language detection.
- `/transliterate` to normalize recognised romanised Indic text before translation.
- `sarvam-translate:v1` for recipient-language translation.
- `bulbul:v3` for spoken playback.
- `sarvam-105b` for contextual interpretation and ordinary-conversation summaries.

Microphone access requires **localhost or HTTPS**. Translation can finish after a message is posted; the interface updates when it arrives. Missing translations remain explicit, and pending plan translations are not automatically narrated as if ready. Original text and recordings remain available separately.

Long recordings are split into 25-second WAV chunks for transcription. Generated audio is cached with bounded memory for one hour, scoped by group, text, language and speed. Speech endpoints require a group session and enforce request/concurrency limits.

### Configuration

| Variable | Purpose | Default |
| --- | --- | --- |
| `SARVAM_API_KEY` | Team-owned transcription, translation, speech and contextual AI | Empty; reduced-functionality mode |
| `GROUP_KEYS_ENCRYPTION_KEY` | Enables group admins to save an encrypted voice key. Use 32 random bytes encoded as base64. | Empty; group setup disabled |
| `ANTHROPIC_API_KEY` | Optional alternative interpretation/translation integration; not needed for the Sarvam flow | Empty |
| `PORT` | Local Node server port; Compose publishes `3000:3000` | `3000` |
| `HOST` | Server bind address | `0.0.0.0` |
| `DATA_DIR` | SQLite and recording directory | `data` locally; `/app/data` in Docker |
| `PUBLIC_BASE_URL` | Public HTTPS address for future telephony callbacks | Empty unless configured |
| `LOCAL_TESTING` | Enable saved-profile switching and legacy anonymous/key-setting APIs for local tests only | `false` |
| `RECORDING_RETENTION_DAYS` | Remove original WAVs after this many days; `0` keeps them until explicit deletion | `30` |
| `TRUST_PROXY` | Honour forwarding through a trusted hosting proxy | `false` |

Local `npm start` and `npm run dev` load `.env` too. Restart after changing service keys. Keep `.env` out of Git, and never put secrets in browser code or `VITE_` variables. Legacy Wispr, Anthropic and Vobiz adapters remain in the repository; the current microphone flow uses Sarvam.

## Try it

### Your own group

1. Create an account, save the recovery codes shown once, then create a group. Copy the invite link/code from the invite dialog.
2. Open another browser profile or an incognito window. Create another account and join the group.
3. Propose a simple arrangement by voice, review the words, and send. Use Agree/Disagree under the proposal or in Decisions.
4. Check that the current plan and approving members appear in both Decisions and the full-plan summary.
5. Background one member's window. Have another member change an arrangement, then return to hear the missed update.
6. Return again without changing anything: no automatic recap should play.
7. Give members different preferred languages and check translated text and audio. A Malayalam utterance does not require the speaker's profile to be set to Malayalam.

Use separate browser profiles/windows for realistic multi-person tests. The user dropdown switches between saved profiles inside prepared demos or when the server is explicitly started with `LOCAL_TESTING=true`. Ordinary accounts use separate login sessions.

### Prepared demo

After signup/login, choose **Try the demo family** from the empty-group screen.

1. Switch to **Arjun** using the user dropdown.
2. Send the sample **“I can't bring the car.”** Transport and pickup reopen; the appointment stays agreed.
3. Switch to **Meera** and propose **“Let's book a taxi for Monday.”**
4. Agree as **Arjun** and **Ravi**, using the inline response buttons or Decisions.
5. Check that the taxi is the current agreed arrangement and obsolete car wording is not presented as the current plan.

Demo persona switching is a local testing mode, not production account isolation. The Phone tab can demonstrate the simulated acknowledgement/keypad flow separately.

## Development and verification

Requires **Node.js 26+** and npm, or use Docker.

```bash
npm ci
npm run typecheck
npm test
npm run build
npm start
```

For live reload, run `npm run dev` and `npm run dev:web` in separate terminals, then open **http://localhost:5173**.

Current verification:

- **233 automated tests** covering the decision engine, API, local accounts, speech adapters, recording encoding, translation handling, conversation repair, inline responses, summaries and missed updates.
- Type checking and production builds pass.
- Desktop/mobile browser checks cover 360–1500px layouts, navigation/focus, recording review, profiles/invites, responses, unread badges and simplified decision cards.
- Live synthetic checks exercised Malayalam audio from an English-profile member, translated delivery and generated audio in all four supported languages. Team testing has also exposed real conversation cases that now have regression coverage.
- Local checks cover type/test/build, desktop/mobile layouts and a Docker image that starts without keys or a `.env`. CI repeats the keyless application/startup and restart checks after pushing. A teammate’s clean-machine run remains a submission check.

Do not interpret synthetic checks as proof of recognition quality for every accent or mixed-language utterance.

## Account recovery, privacy and backups

Signup shows four single-use recovery codes once. Store them privately. **Forgot password** accepts the account email, an unused code and a new password, and revokes existing sessions. General settings can replace the codes after checking your password. This works without an email service; email ownership verification is deferred to hosted authentication.

Logout removes saved browser identities and revokes the profile’s group tokens on the server, including tokens issued before the session-binding migration. Another logged-in device can refresh its account to obtain fresh group tokens. Account sessions expire after 30 days.

**Leave** deactivates server membership and call consent. Joining explicitly with the invite code restores your identity; simply logging in does not rejoin. Plans involving a departing affected member reopen. Historical messages retain their author attribution.

General settings offers a JSON export and password-confirmed account deletion. Deletion removes the account, credentials, original recordings and groups it created. Shared text in groups created by others stays under **Former member**; the confirmation explains this before deletion.

Original recordings expire after 30 days by default. Set `RECORDING_RETENTION_DAYS=0` to retain them until explicit deletion. Transcripts and decisions remain. Demo groups expire separately after 24 hours. Playback preferences stay local to each browser.

For local backup/restore, **stop the server** and use a new destination directory:

```bash
npm run data:backup -- data /private/path/common-ground-backup
npm run data:restore -- /private/path/common-ground-backup /private/path/common-ground-restored
# Start the restored copy:
DATA_DIR=/private/path/common-ground-restored npm start
```

The tools validate database integrity and referenced recordings, refuse a running source and never overwrite an existing destination. Backups contain private data and credentials; keep them private and delete outdated copies yourself. Docker users can copy the stopped volume to a local directory before using these tools. Legacy plaintext provider settings are ignored by the default server and cannot be updated through its API; old database/backup copies may still contain them.

## Remaining external checks

- [ ] Test on real phones with multiple people: accents, names/dates, negation, mixed speech, microphone denial, service limits, interrupted connections and autoplay recovery.
- [ ] Have a teammate run the latest clean clone with Docker, first without keys and then with the team speech key.
- [ ] Review the updated demo video and text-readable PDF deck, check the official rules and submit.
- [x] Public hackathon preview hosted on Render Free at https://common-ground-main.onrender.com/.
- [ ] Hosted identity/email verification and real outbound calling remain deferred.

Interface dictionaries cover English, Malayalam, Hindi and Tamil, including the newer settings, account, summary and decision controls. Native-speaker review is still useful; server diagnostic errors and user-authored history can remain in their original language.

### Deliberate prototype limits

- AI interpretation and translation remain probabilistic. A second model check is not a guarantee of summary correctness. Formal agreement summaries therefore use engine state directly.
- Romanised Malayalam detection covers recognised patterns; it is not a universal language-identification system. Normalization or translation failure remains visible rather than pretending delivery succeeded.
- Combined-message handling conservatively separates up to five complete clauses only when each has a recognisable, distinct intent. It is not unrestricted extraction of every action from arbitrary speech. Unmatched replies ask for a plan or can explicitly be sent as conversation.
- One-time repair can recover clear, rule-supported plans and agreements from older unlinked messages. It does not reconstruct arbitrary historical conversation semantics.
- There is no offline message queue or background push-notification system. The visible notification panel and live updates work while the app is connected.
- The default agreement rule is majority approval with blocking objections from affected members, not configurable unanimous or organiser-only approval.

## Code map

| Location | Responsibility |
| --- | --- |
| `src/engine/` | Votes, versions, acknowledgements, dependencies and reopening |
| `src/server/` | Fastify API, local authentication, SQLite, live updates, read state and summaries |
| `src/adapters/` | Sarvam speech/translation/reasoning, interpretation validation and legacy integrations |
| `src/web/` | React screens, decision cards, recording/review, playback and catch-up snapshots |
| `src/web/styles/theme.css` | Current navy-blue and warm-white visual theme |
| `src/calls/` | Simulated call policy/keypad flow and deferred Vobiz integration |
| `src/demo/` | Prepared family scenario and multilingual phrases |

Built with **TypeScript, React, Fastify and SQLite**.

See [HANDOFF.md](HANDOFF.md) for implementation details and testing history. [Idea.md](Idea.md), [Requirements.md](Requirements.md), [Architecture.md](Architecture.md), [Engine.md](Engine.md), [Plan.md](Plan.md) and [Hackathon_rules.md](Hackathon_rules.md) preserve earlier thinking and may describe superseded scope or unverified requirements. Current behaviour is documented here and in the handoff.
