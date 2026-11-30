> **Archived planning notes.** This is earlier design context, not the current feature or submission checklist. See [README.md](README.md), [HANDOFF.md](HANDOFF.md) and [Hackathon_rules.md](Hackathon_rules.md) for the current build, scope and submission status.

\# 48-hour plan



\## Team



| Person | Handwritten part | Lines |

|---|---|---|

| A | `src/engine/`: decision engine | \~300 |

| B | `src/calls/`: queue, retries, quiet hours, keypresses, simulated provider | \~300 |

| C | `src/web/voice/`: recorder, Flow input, confirmation, playback | \~300 |



Person A pushes `types.ts` first, so the others can build against it. AI-assisted

building starts after the handwritten parts are pushed.



\## Schedule



| Hours | Work |

|---|---|

| 0-6 | Everyone writes and pushes their part |

| 6-12 | Review, Docker, server, database, live updates |

| 12-22 | Group UI, voice flow, decision cards |

| 22-28 | Demo family and simulated phone; first full demo |

| 28-34 | Hosting, LLM and translations |

| 34-40 | Real calls if access works, otherwise polish |

| 40-44 | Fresh-clone Docker test without `.env` |

| 44-48 | README, video, submit; no new features |



\## Do now



\- \[ ] A: push `types.ts`

\- \[ ] A: install Docker Desktop and Node.js, and add collaborators

\- \[ ] B: ask whether the number allows outbound API calls with keypad input

\- \[ ] C: test recording and Flow dictation at the same time

\- \[ ] Team: record Malayalam, Hindi and Tamil demo clips

\- \[ ] Team: choose a host and an optional LLM

\- \[ ] Team: confirm the questions in `HACKATHON\_RULES.md`



\## Out of scope



Passwords, WhatsApp integration and native mobile apps. Real calls are a bonus

until access is verified.

