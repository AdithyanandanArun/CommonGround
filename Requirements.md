> **Archived planning notes.** This is earlier design context, not the current feature or submission checklist. See [README.md](README.md), [HANDOFF.md](HANDOFF.md) and [Hackathon_rules.md](Hackathon_rules.md) for the current build, scope and submission status.

\# Prototype requirements



\## 1. User experience



\- \[ ] WhatsApp-style group interface

\- \[ ] Voice-first messaging

\- \[ ] Malayalam, Hindi, Tamil and English

\- \[ ] Preferred language for each member

\- \[ ] Latest agreed decision plays automatically on opening a group, with a large

&#x20;     play button when the browser blocks autoplay

\- \[ ] Agree by voice or button

\- \[ ] Original recordings available behind AI-generated summaries

\- \[ ] Simple enough for elderly users



\## 2. Decision engine



\- \[ ] Extract proposals, questions, commitments and constraints

\- \[ ] Track votes for each proposal

\- \[ ] Majority agreement by default

\- \[ ] Objection from a directly affected member blocks agreement

\- \[ ] Agreement and acknowledgement tracked separately

\- \[ ] Dependencies between decisions

\- \[ ] Reopen only affected decisions and preserve the rest

\- \[ ] Fresh acknowledgement when an affected decision changes

\- \[ ] Silence never counts as agreement



\## 3. Telephone calls



\- \[ ] Call only opted-in members who haven't acknowledged an agreed decision

\- \[ ] Use the recipient's preferred language

\- \[ ] Work on ordinary keypad phones

\- \[ ] 1 acknowledges, 2 objects

\- \[ ] Update the decision from the response

\- \[ ] No calls for undecided discussions

\- \[ ] Revised decisions trigger calls only to affected members

\- \[ ] Handle unanswered calls, failed calls and duplicate responses

\- \[ ] Fall back to in-app notifications



Target provider: Vobiz, with the team's toll-free number. Outbound calling on

that number is \*\*unverified\*\*. The simulated phone comes first.



\## 4. Mock mode



\- \[ ] Entire application works without API keys

\- \[ ] Settings menu shows "Ready" or "Key not set" for each integration



\## 5. Technical



\- \[ ] Persistent database

\- \[ ] Multiple connected users

\- \[ ] Group creation and invitation

\- \[ ] Original audio storage

\- \[ ] Decision version history

\- \[ ] Real-time decision updates

\- \[ ] Deterministic consensus and dependency engine

\- \[ ] AI interprets, but never decides

\- \[ ] Configurable language preferences

\- \[ ] Optional external API integrations

\- \[ ] Runs as a Docker container

\- \[ ] Hosted online

