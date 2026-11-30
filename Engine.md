> **Archived planning notes.** This is earlier design context, not the current feature or submission checklist. See [README.md](README.md), [HANDOFF.md](HANDOFF.md) and [Hackathon_rules.md](Hackathon_rules.md) for the current build, scope and submission status.

\# Decision engine



Plain TypeScript in `src/engine/`. No framework, database, network or AI calls.

IDs and timestamps are passed in, so the same input always gives the same result.



\## Files



| File | Contents | Lines |

|---|---|---|

| `types.ts` | Member, Proposal, Vote, Acknowledgement, Decision, DecisionVersion | \~60 |

| `consensus.ts` | `castVote`, `countVotes`, `hasMajority` | \~60 |

| `dependencies.ts` | `addDependency`, `findAffected`, `wouldCreateCycle` | \~70 |

| `engine.ts` | `propose`, `agree`, `object`, `acknowledge`, `reopen`, `membersToCall` | \~90 |

| `engine.test.ts` | Grandmother scenario and edge cases | \~60 |



\## States



`open -> agreed -> reopened -> agreed (next version)`, plus `withdrawn`



"Fully acknowledged" is calculated for a version, not stored as a status.



\## Rules



1\. \*\*Majority:\*\* agree votes must be more than half of all eligible members.

2\. \*\*Silence\*\* never counts as agreement.

3\. \*\*Affected members:\*\* an objection from one blocks agreement.

4\. \*\*One vote each:\*\* a new vote replaces the member's earlier vote.

5\. \*\*Proposer:\*\* a confirmed proposal counts as the proposer's agree vote.

6\. \*\*Acknowledgement is not agreement:\*\* 1 records only an acknowledgement.

7\. \*\*Objection:\*\* 2 records an objection. The decision reopens if its agreement

&#x20;  rule no longer passes.

8\. \*\*Versions:\*\* each stores its own `eligibleMemberIds` and `affectedMemberIds`.

&#x20;  Reopening creates a version with no votes or acknowledgements, and keeps the

&#x20;  old version as history.

9\. \*\*Reopening:\*\* reopen the changed decision and everything that directly or

&#x20;  indirectly depends on it. Leave everything else untouched.

10\. \*\*Cycles:\*\* reject a dependency that creates a loop.

11\. \*\*Calls:\*\* `membersToCall` returns opted-in, affected members who haven't

&#x20;   acknowledged the current version, and only for agreed decisions.



\## Required tests



\- \[ ] 3 of 4 is a majority, while 2 of 4 is not

\- \[ ] Silence doesn't count

\- \[ ] Changed vote replaces the old one

\- \[ ] Affected member's objection blocks agreement

\- \[ ] Acknowledging doesn't add a vote

\- \[ ] Son withdraws: only transport and pickup reopen

\- \[ ] Other decisions keep their votes and acknowledgements

\- \[ ] Reopened decisions need fresh acknowledgement

\- \[ ] Indirect dependants reopen

\- \[ ] Cycles are rejected

\- \[ ] No calls for open decisions, opted-out members or acknowledged members

