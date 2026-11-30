# Common Ground

> A group decision isn't complete until everyone has heard it, in their own language.

Common Ground is a voice-first group app for families coordinating healthcare and
shared responsibilities. It turns discussions in Malayalam, Hindi, Tamil and English
into agreed decisions, tracks who has heard them, and reopens only what is affected
when plans change.

**Discussion → Agreement → Delivery → Acknowledgement → Revision**

**Track:** Everyday Access

## Run it

Requires Docker. No API keys or `.env` file are needed.

```bash
git clone https://github.com/AdithyanandanArun/CommonGround.git
cd CommonGround
docker compose up --build
```

Open http://localhost:3000.

## Try the demo

1. Log in or create a local account, then choose **Try the demo family** from the empty-group screen. It opens the hospital conversation as Meera, in English.
2. Use the person menu to switch to **Arjun**, in English.
3. Choose the sample **I can't bring the car.**, press **Send**, then confirm.
4. Transport and the 9 AM pickup reopen. The hospital appointment stays agreed.
5. Open **Phone** and answer the grandmother's simulated call. Press 1 to confirm
   who she is, then 1 to acknowledge or 2 to object.
6. Switch to **Meera** and send the taxi sample. Confirm that it replaces the
   reopened transport plan.
7. Agree as **Arjun** and **Ravi**. A new call is made about the taxi.

## Voice input and playback

Choose English, Hindi, Tamil or Malayalam at signup or in general settings. The preference follows your profile across groups and controls the interface and translated playback. Voice input detects the spoken language independently. Demo profiles default to English. Original messages and recordings remain intact; missing translations can still play in their source language.

The team configures one Sarvam key on the server. People using the app never enter keys.

1. Copy `.env.example` to `.env` and fill in `SARVAM_API_KEY`.
2. Run `docker compose up --build -d` (recreate the container after changing the key).
3. Open a group, tap the mic, speak, and tap stop. The app transcribes the recording
   and opens the editable confirmation sheet. No decision changes before confirmation.
4. **Hear the current plan** and message Listen buttons use Sarvam audio when configured.

For local development, `npm start` and `npm run dev` also read the ignored `.env` file.
Do not prefix the key with `VITE_`, commit it, or paste it into group settings.
Microphone access needs `localhost` or HTTPS.

Sarvam uses Saaras v4 transcription and Bulbul v3 playback with language-specific voices.
Recaps select facts from current engine states and confirmed messages, then use multilingual
templates. Obsolete commitments, repeated votes and draft messages are excluded from speech.
Unknown short proposals are attributed and quoted; long wording stays in decision details.
On return, narration includes only changed decisions and new constraints since the last
active visit. It does not repeat unchanged context. No important changes means no automatic
playback; **Hear the full current plan** remains available. Switching groups, leaving the
window, and backgrounding the tab save the last active snapshot. Background live updates
do not advance that snapshot. Visit tracking is local to this browser.
The recap does not require an Anthropic key.

Long recordings are split into 25-second WAV chunks for REST transcription; original
recordings remain intact. Plan audio is cached on the server for one hour, scoped to the
group, language, text and speaking speed, with bounded memory. Speech requests require a
group session and have rate and concurrency limits.

Without a Sarvam key, typing, sample phrases, confirmation and decisions still work.
Browser speech is a fallback only when a matching language voice is installed.
Real-provider quality, account access and available credits must be checked with a live key.

## Current status

Updated 29 November 2026.

### Working

| Area | Status |
|---|---|
| Decision engine | Majority voting, blocking objections, versions, dependencies, selective reopening |
| Acknowledgement | Tracked separately from agreement, per decision version |
| Groups | Creation, invites, joining, creator-only deletion, numeric unread badges and live updates |
| Plan recap | Confirmed plans and approving members from current engine state; verified AI for ordinary chat, missed updates on return and silence if unchanged |
| Languages | Interface and call scripts in four languages |
| Interpretation | Contextual Sarvam interpretation on send; optional manual corrections, rules fallback and deterministic decision validation |
| Simulated phone | Member read status and acknowledgement tracking, consented demo-call controls, keypad and retries |
| Settings | General profile/language preferences; group-specific call consent and creator-only deletion |
| Storage | SQLite and original recordings on a Docker volume |
| Docker | Build, startup without keys, and restart pass in GitHub Actions |
| Tests | 181 passing |

The demo steps above were also run in a desktop browser. A 360px-wide layout was
checked for sideways scrolling.

Sarvam English speech generation and transcription were also verified against the live API
using a synthetic test clip. Real microphone speech and native-language quality still need review.

### Built but not tested with real services

- Claude for interpretation and translation
- Legacy Wispr API transcription
- Vobiz outbound calls

### Known limits

- Without a Claude key, only prepared demo phrases are translated. Other messages
  are labelled "Not translated".
- Vobiz's documentation lists no Malayalam or Tamil voices. Real calls in those
  languages fall back to an in-app notice.
- Outbound calling on the team's toll-free number is unverified.
- With a Sarvam key, playback uses generated audio. Without one, device voices vary
  by language. Browsers may block autoplay, so there is always a Listen button.
- Visit snapshots are stored on this browser, per profile and group, not synced across devices.
- There are no passwords. Keep invite links private and use fictional data.
- The team speech key stays in server environment configuration. Legacy group keys
  remain unencrypted in SQLite; the ordinary settings screen no longer edits keys.

## What still needs to be done

### Before submission

- [ ] Run `docker compose up --build` from a fresh clone on a team computer
- [ ] Test Sarvam transcription and playback with a real key and native speakers
- [ ] Test on real phones, including Malayalam and Tamil playback
- [ ] Have native speakers check the Malayalam, Hindi and Tamil text
- [ ] Choose a host and deploy with HTTPS, WebSockets and a persistent disk
- [ ] Confirm with the organisers whether the Wispr Flow app meets the requirement
- [ ] Confirm the rules on AI-assisted code and the 300 handwritten lines
- [ ] Complete each member's handwritten code
- [ ] Independently verify the novelty claim
- [ ] Record the demo video and submit

### If time allows

- [ ] Test Claude interpretation and translation with a real key
- [ ] Check outbound and keypad support on the toll-free number
- [ ] Support recorded clips for Malayalam and Tamil calls
- [ ] Add prepared voice recordings to the demo family

## Optional services

Nothing here is required to start the app. The team configures keys on the server;
group settings show service availability without credential fields.

| Service | Used for | Without it |
|---|---|---|
| Sarvam | Recording transcription and spoken playback | Typing, sample phrases, and matching browser voices |
| Anthropic | Interpretation and translation | Rules and demo phrases |
| Vobiz | Real phone calls | Simulated phone |

| Environment variable | Purpose | Default |
|---|---|---|
| `SARVAM_API_KEY` | Team-owned Sarvam transcription and speech key | Empty |
| `ANTHROPIC_API_KEY` | Optional team interpretation and translation key | Empty |
| `PUBLIC_BASE_URL` | Public HTTPS address for phone callbacks | Empty |
| `TRUST_PROXY` | Set to `true` behind a hosting proxy | `false` |

## How it works

AI only suggests. The speaker confirms, and only the deterministic engine can change
a decision's status. Silence never counts as agreement, and pressing 1 on a call
means "I have heard this", not "I agree".

| Folder | Contents |
|---|---|
| `src/engine` | Voting, versions, dependencies and reopening |
| `src/calls` | Call policy, keypad flow and Vobiz |
| `src/adapters` | Interpretation, translation, Sarvam and legacy Wispr |
| `src/server` | API, live updates and database |
| `src/web` | React app |
| `src/demo` | Demo family and phrases |

Built with TypeScript, Fastify, React and SQLite.

## Development

Requires Node.js 26.

```bash
npm install
npm test
npm run typecheck
npm run build
npm start
```

For live reload, run `npm run dev` and `npm run dev:web` in two terminals, then open
http://localhost:5173.

## Documentation

- [Prototype handoff](HANDOFF.md)

- [Idea](Idea.md)
- [Requirements](Requirements.md)
- [Architecture](Architecture.md)
- [Decision engine](Engine.md)
- [Plan](Plan.md)
- [Hackathon rules](Hackathon_rules.md)
