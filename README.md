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

### Public judge access

For a hosted rollout, deploy the Docker app over HTTPS with a separate,
persistent `DATA_DIR` volume for public groups. Set `PUBLIC_SIGNUP=true`, `SUPABASE_URL`, and
`SUPABASE_PUBLISHABLE_KEY` for a dedicated Supabase project. Generate a
`GROUP_KEYS_ENCRYPTION_KEY` with `openssl rand -base64 32` and keep it in the
host's secret settings. The app uses it to encrypt group credentials and needs
the same key after a redeploy or restore. Configure custom SMTP and set the
Supabase email sign-in template to send the `{{ .Token }}`
code. Set `SUPABASE_SMS_ENABLED=true` only after enabling and testing a
Supabase SMS provider. Anyone with a verified address or enabled mobile number
can sign up. Group invitation links are still used to join someone else's group.

Judges can explore the sample family, chat, and follow the decision flow without
provider keys. Group admins can add their own **Sarvam** key for transcription and
spoken replies, a **Wispr API** key for optional transcription, or **OpenRouter**
or **Anthropic** credentials for AI interpretation and translation under
**Settings → Connections**. Public mode uses group-supplied credentials for
these optional features. The Wispr Flow app can also enter text without an API key.
The public rollout uses simulated calls, and live Vobiz remains available in
private deployments.

For Render, import the repository's `render.yaml` Blueprint from
`feature/in-app-voice`. It uses a paid web service and a persistent disk. The
Blueprint supplies the Common Ground project URL and generates the credential
encryption key. Enter the Supabase publishable key when prompted. After custom
SMTP is configured, verify sign-in from an email address outside the Supabase
organization. Enable `SUPABASE_SMS_ENABLED` after configuring the SMS provider
and checking delivery to a real test number.

## Try the demo

1. Choose **Try the demo family**. It opens the hospital conversation as Meera, in English.
2. Use the person menu to switch to **Arjun**, in English.
3. Choose the sample **I can't bring the car.**, press **Send**, then confirm.
4. Transport and the 9 AM pickup reopen. The hospital appointment stays agreed.
5. Open **Phone** and answer the grandmother's simulated call. Press 1 to confirm
   who she is, then 1 to acknowledge or 2 to object.
6. Switch to **Meera** and send the taxi sample. Confirm that it replaces the
   reopened transport plan.
7. Agree as **Arjun** and **Ravi**. A new call is made about the taxi.

## Voice input and playback

The current prototype uses English for every member’s input and generated speech.
Existing member preferences are migrated to English on startup; original messages
and recordings remain intact. Multilingual adapters remain available for future use.

The team configures one Sarvam key on the server. People using the app never enter keys.

1. Copy `.env.example` to `.env` and fill in `SARVAM_API_KEY`.
2. Run `docker compose up --build -d` (recreate the container after changing the key).
3. Open a group, tap the mic, speak, and tap stop. The app transcribes the recording
   and opens the editable confirmation sheet. No decision changes before confirmation.
4. **Hear the current plan** and message Listen buttons use Sarvam audio when configured.

### Voice console

Open **Voice console** in the conversation. Tap the mic, say a command, then tap
again to stop. Try “What is the plan?”, “What changed?”, or “What needs my attention?”
The last command identifies the next decision waiting for your acknowledgement and
reads back its text and version. Say “Confirm” in a separate turn to mark that version
as heard, or say “Cancel”. Acknowledge is separate from voting.

When microphone transcription is unavailable, use the command buttons or type the
same phrases. Replies are shown as text and can be played when Sarvam or a matching
device voice is available. Console commands and replies are English-first.

### Wispr Flow dictation

With no transcription service configured, **Tap to speak** opens the Wispr Flow
sheet. Use the installed Wispr Flow app to dictate into the text field. Recording
the original voice in the browser is optional. The recording stops after two
minutes and the clip stays attached while you finish editing. Review the message
before posting it. The browser cannot launch Wispr Flow or guarantee it can share
the microphone with it.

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

## Phone objections (dial-in)

Set `PUBLIC_BASE_URL` to a public HTTPS origin that Vobiz can reach, set
`VOBIZ_INBOUND_NUMBER` to the dial-in number in E.164 format, and set
`VOBIZ_AUTH_TOKEN` to the account token used to verify signed callbacks. Vobiz
delivers inbound calls to:

`POST /api/vobiz/inbound/answer`

On an agreed decision whose dependencies are settled, an eligible member can request
a one-time PIN from the decision card. The card shows the group number, the PIN and
its expiry, with an explanation of what happens next. Calling the number and entering
the PIN plays the decision; the caller can acknowledge it or give a spoken objection.
A confirmed objection reopens only the affected decision and attaches the spoken reason
to its new version.

`PUBLIC_BASE_URL` must use HTTPS because the webhook signature check covers the public
callback URL. The app rejects unsigned or stale inbound requests. Compose passes
`VOBIZ_INBOUND_NUMBER` and `VOBIZ_AUTH_TOKEN` through to the server; leaving either
blank keeps the dial-in entry hidden. This wiring has not been validated against a live
Vobiz number. The simulated phone and all other voice paths work without these variables.

## Current status

Updated 29 November 2026.

### Working

| Area | Status |
|---|---|
| Decision engine | Majority voting, blocking objections, versions, dependencies, selective reopening |
| Acknowledgement | Tracked separately from agreement, per decision version |
| Groups | Conversation sidebar, group creation, invite link, joining, and live updates |
| Plan recap | On return, only important changes since leaving; silent if unchanged. Full current plan is available separately |
| Languages | Interface and call scripts in four languages |
| Interpretation | Keyword rules, always confirmed by the speaker |
| Simulated phone | Identity check, keypad, retries, duplicate protection, in-app fallback |
| Settings | Shows "Key not set" for each optional service |
| Storage | SQLite and original recordings on a Docker volume |
| Docker | Build, startup without keys, and restart pass in GitHub Actions |
| Tests | 148 passing |

The demo steps above were also run in a desktop browser. A 360px-wide layout was
checked for sideways scrolling.

Sarvam English speech generation and transcription were also verified against the live API
using a synthetic test clip. Real microphone speech and native-language quality still need review.

### Built but not tested with real services

- Claude for interpretation and translation
- Legacy Wispr API transcription
- Vobiz outbound calls
- Vobiz inbound dial-in (PIN, signed webhook and spoken objection)

### Known limits

- Without a Claude key, only prepared demo phrases are translated. Other messages
  are labelled "Not translated".
- Vobiz's documentation lists no Malayalam or Tamil voices. Real calls in those
  languages fall back to an in-app notice.
- Outbound calling on the team's toll-free number is unverified.
- The inbound number, signature flow and spoken-objection call have not been validated with a live Vobiz number.
- With a Sarvam key, playback uses generated audio. Without one, device voices vary
  by language. Browsers may block autoplay, so there is always a Listen button.
- Visit snapshots are stored on this browser, per profile and group, not synced across devices.
- Keep group invite links private and use fictional data in judge demonstrations.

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

Nothing here is required to start the app or try the sample decision flow.

| Service | Used for | Without it |
|---|---|---|
| Sarvam | Recording transcription and spoken playback | Typing, sample phrases, and matching browser voices |
| OpenRouter or Anthropic | Interpretation and translation | Rules and demo phrases |
| Vobiz | Outbound calls and inbound dial-in objections | Simulated phone |

Group admins can manage optional group credentials under **Settings → Connections**.
In private mode, the deployment's Sarvam and Anthropic environment keys take
precedence over group keys.

| Environment variable | Purpose | Default |
|---|---|---|
| `SARVAM_API_KEY` | Team-owned Sarvam transcription and speech key | Empty |
| `ANTHROPIC_API_KEY` | Optional team interpretation and translation key | Empty |
| `PUBLIC_BASE_URL` | Public HTTPS address for phone callbacks, including `POST /api/vobiz/inbound/answer` | Empty |
| `VOBIZ_INBOUND_NUMBER` | Vobiz dial-in number in E.164 format | Empty |
| `VOBIZ_AUTH_TOKEN` | Vobiz token used to verify signed inbound webhooks | Empty |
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
