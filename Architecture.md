> **Archived planning notes.** This is earlier design context, not the current feature or submission checklist. See [README.md](README.md), [HANDOFF.md](HANDOFF.md) and [Hackathon_rules.md](Hackathon_rules.md) for the current build, scope and submission status.

\# Architecture



\## Stack



TypeScript, Fastify, React, SQLite and WebSockets. One Docker container on port

3000, with the database and audio on a persistent volume.



```text

React app (chat, mic, decision cards, settings)

&#x20;       | HTTP + WebSocket              ^ phone keypress webhooks

&#x20;       v                               |

Fastify server -------------------------+

&#x20;  1. Interpreter: text -> suggested changes (LLM or rules)

&#x20;  2. Speaker confirms

&#x20;  3. Decision engine: votes, versions, reopening

&#x20;  4. Delivery: in-app notices and call queue

&#x20;       |

SQLite + audio files

&#x20;       |

Optional adapters: LLM, calls

```



\*\*Key boundary:\*\* AI only suggests. The speaker confirms, and only the engine can

change a decision's status.



\## Layout



```text

src/engine/    voting, versions, dependencies, reopening

src/calls/     call queue, retries, keypress handling

src/web/       React app

src/web/voice/ recorder, Flow input, confirmation, playback

src/server/    API, sockets, database

src/adapters/  LLM, phone provider, mocks

```



\## Message flow



1\. Member taps the mic. The app records audio while Wispr Flow dictates into the

&#x20;  focused text box.

2\. The interpreter suggests a proposal, question, commitment, constraint or vote.

3\. The speaker confirms or corrects it.

4\. The engine updates state, and the server broadcasts it.

5\. Once agreed, unacknowledged members get an in-app notice, then a call if they

&#x20;  opted in.



Simultaneous recording and Flow dictation still needs testing.



\## Data



`groups`, `members`, `invites`, `messages`, `recordings`, `decisions`,

`decision\_versions`, `dependencies`, `votes`, `acknowledgements`, `calls`,

`notifications`, `events`, `settings`



\- Votes and acknowledgements belong to a decision version.

\- `events` is append-only.

\- A call response includes its call ID and decision version. Duplicates and

&#x20; responses to outdated versions are ignored.



\## With and without keys



| Feature | With keys | Without keys |

|---|---|---|

| Speech to text | Wispr Flow app, no key | Wispr Flow app or typing |

| Understanding | LLM with a strict schema | Keyword rules and manual choice |

| Translation | LLM | Prepared demo translations, otherwise labelled untranslated |

| Playback | Recorded clips, then browser voices | Same |

| Calls | Phone provider, if verified | Simulated keypad phone |



Flow provides speech to text. It is not our translation or playback service.



\## Joining



Invite link with name, language and optional phone. There are no passwords in the

prototype, so links must be kept private. Use fake data on the hosted version.



\## Keys



Keys stay on the server, are never shown again and can only be changed by the

group admin. Never commit them.



\## Calls



`queued -> ringing -> answered -> acknowledged | objected`, or `no\_answer | failed`



\- Two retries, outside quiet hours, then an in-app notice.

\- Before dialling, recheck opt-in, agreed status, current version and missing

&#x20; acknowledgement.

\- Confirm identity by keypress before giving health details.

\- Voicemail never counts as acknowledgement.



\## Hosting



Needs HTTPS, WebSockets, Docker and a persistent disk. Host not chosen yet:

Railway, Fly.io or a VPS.

