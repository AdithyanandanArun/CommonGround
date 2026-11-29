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

1. Choose **Try the demo family**. It opens as Meera, in Malayalam.
2. Use the person menu at the top to switch to **Arjun**, in English.
3. Choose the sample **I can't bring the car.**, press **Send**, then confirm.
4. Transport and the 9 AM pickup reopen. The hospital appointment stays agreed.
5. Open **Phone** and answer the grandmother's simulated call. Press 1 to confirm
   who she is, then 1 to acknowledge or 2 to object.
6. Switch to **Meera** and send the taxi sample. Confirm that it replaces the
   reopened transport plan.
7. Agree as **Arjun** and **Ravi**. A new call is made about the taxi.

## Voice input with Wispr Flow

Select the microphone button, then dictate into the message box with the
[Wispr Flow](https://wisprflow.ai) app. The browser records the original audio
separately. Typing also works. For Tamil, select the language in Flow's settings.

Microphone access needs `localhost` or HTTPS.

## Current status

Updated 29 November 2026.

### Working

| Area | Status |
|---|---|
| Decision engine | Majority voting, blocking objections, versions, dependencies, selective reopening |
| Acknowledgement | Tracked separately from agreement, per decision version |
| Groups | Create, invite link, join, several people connected live |
| Languages | Interface and call scripts in four languages |
| Interpretation | Keyword rules, always confirmed by the speaker |
| Simulated phone | Identity check, keypad, retries, duplicate protection, in-app fallback |
| Settings | Shows "Key not set" for each optional service |
| Storage | SQLite and original recordings on a Docker volume |
| Docker | Build, startup without keys, and restart pass in GitHub Actions |
| Tests | 109 passing |

The demo steps above were also run in a desktop browser. A 360px-wide layout was
checked for sideways scrolling.

### Built but not tested with real services

- Claude for interpretation and translation
- Wispr API transcription
- Vobiz outbound calls

### Known limits

- Without a Claude key, only prepared demo phrases are translated. Other messages
  are labelled "Not translated".
- Vobiz's documentation lists no Malayalam or Tamil voices. Real calls in those
  languages fall back to an in-app notice.
- Outbound calling on the team's toll-free number is unverified.
- Spoken playback uses the device's voices, which vary by language. Browsers may
  block autoplay, so there is always a Listen button.
- There are no passwords. Keep invite links private and use fictional data.
- API keys are stored unencrypted in the server's database. They are never sent
  back to the browser.

## What still needs to be done

### Before submission

- [ ] Run `docker compose up --build` from a fresh clone on a team computer
- [ ] Test recording and Wispr Flow dictation at the same time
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

Nothing here is required. The group admin adds keys under **Settings**.

| Service | Used for | Without it |
|---|---|---|
| Wispr API | Transcribing recordings | Wispr Flow app or typing |
| Anthropic | Interpretation and translation | Rules and demo phrases |
| Vobiz | Real phone calls | Simulated phone |

| Environment variable | Purpose | Default |
|---|---|---|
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
| `src/adapters` | Interpretation, translation and Wispr |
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

- [Idea](Idea.md)
- [Requirements](Requirements.md)
- [Architecture](Architecture.md)
- [Decision engine](Engine.md)
- [Plan](Plan.md)
- [Hackathon rules](Hackathon_rules.md)
