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

## Try it

1. Choose **Explore a sample family**, or create your own group.
2. Use the person menu at the top to switch to **Arjun**, in English.
3. Write that the car is not available and press **Send**. Choose **Change of plan**,
   then the car decision, and confirm.
4. The car and the 9 AM pickup reopen. The hospital appointment stays agreed.
5. Answer the incoming call. Press 1 to confirm who the recipient is, then 1 to
   acknowledge or 2 to object.
6. As **Meera**, propose a replacement and choose the reopened decision it replaces.
7. Agree as **Arjun** and **Ravi**. A new call is made about the new plan.

## Voice, speech and translation

| Step | Service |
|---|---|
| Speech to text | Wispr Flow app, or the Wispr API if you have a key |
| Understanding and translating messages | OpenRouter |
| Reading decisions aloud, in the app and on calls | Sarvam |

The group admin adds keys in **Settings**. Without them the app still runs: members
dictate with Flow or write, choose the message type themselves, and hear the device's own voices.
Messages that cannot be translated are labelled "Not translated".

Press **Tap to speak**, then dictate with the [Wispr Flow](https://wisprflow.ai) app.
On Windows the default hands-free shortcut is Ctrl + Win + Space. The app records the
original voice separately and continues when Flow adds the text. Choose the same
language in Flow. A web page cannot start Flow by itself.

Recording needs `localhost` or HTTPS.
Original recordings stop after two minutes; the captured clip is kept while you
finish dictating or editing the text.

## Current status

Updated 29 November 2026.

### Working

| Area | Status |
|---|---|
| Decision engine | Majority voting, blocking objections, versions, dependencies, selective reopening |
| Acknowledgement | Tracked separately from agreement, per decision version |
| Groups | Create, invite link, join, several people connected live |
| Languages | Interface and call scripts in four languages |
| Simulated phone | Identity check, keypad, retries, duplicate protection, in-app fallback |
| Settings | Shows "Key not set" for each optional service |
| Storage | SQLite and original recordings on a Docker volume |
| Tests | 97 passing, with simulated service responses |

### Built but not tested with real services

- Wispr API transcription
- OpenRouter interpretation and translation
- Sarvam speech
- Vobiz calls, including Malayalam and Tamil calls spoken by Sarvam

### Known limits

- Flow must be installed on the device that is speaking. Its language article does
  not list Malayalam.
- Recording while Flow is listening may not work on every device, so it can be
  turned off.
- Outbound calling on the team's toll-free number is unverified.
- Browsers may block autoplay, so there is always a Listen button.
- There are no passwords. Keep invite links private and use fictional data.
- API keys are stored unencrypted in the server's database. They are never sent
  back to the browser.

## What still needs to be done

### Before submission

- [ ] Run `docker compose up --build` from a fresh clone on a team computer
- [ ] Test Flow dictation and recording together in all four languages
- [ ] Test OpenRouter and Sarvam with real keys
- [ ] Test on real phones, including Malayalam and Tamil playback
- [ ] Have native speakers check the Malayalam, Hindi and Tamil text
- [ ] Choose a host and deploy with HTTPS, WebSockets and a persistent disk
- [ ] Confirm the rules on AI-assisted code and the 300 handwritten lines
- [ ] Complete each member's handwritten code
- [ ] Independently verify the novelty claim
- [ ] Record the demo video and submit

### If time allows

- [ ] Check outbound and keypad support on the toll-free number

## Optional services

| Service | Used for | Without it |
|---|---|---|
| Wispr API | Transcribing recordings directly | Wispr Flow app or writing |
| OpenRouter | Translation and suggestions | Original language and manual choice |
| Sarvam | Spoken decisions | Device voices |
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
| `src/adapters` | Wispr, OpenRouter and Sarvam |
| `src/server` | API, live updates and database |
| `src/web` | React app |
| `src/demo` | Sample family data |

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
