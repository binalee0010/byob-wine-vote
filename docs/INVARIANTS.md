# BYOB vote invariants

What the code silently relies on, how each rule is enforced, and how it was checked. "Proved" means a model
checker or solver covered every case of the stated model; "explored" means seeded random walks over the real
Worker checked it after every step; neither is a proof for unbounded inputs unless it says so.

| # | Invariant | Enforced by | Status | Evidence |
|---|-----------|-------------|--------|----------|
| B1 | Every stored ballot lists distinct, existing candidates, exactly as many as the method asks (1 / number of custom points / all) | `byob_candidate_insert/update` triggers, candidate and method locks after start, `activity_reset_clear` | Proved (model), explored (code) | `formal/ByobRound.tla` `BallotsValid`; `tests/invariants.test.mjs` |
| B2 | Total points = ballots × weight of one ballot (1, sum of points, n(n+1)/2) | follows from B1 and `rankedCandidateSql` | Explored | `tests/invariants.test.mjs` checks the admin tally every step |
| B3 | Rank = 1 + number of candidates with strictly more points (ties share a rank, ranks in 1..n) | `rankRows` | Proved for up to 8 candidates with any scores and any tie order; general proof below | `formal/ranking.py`; walks check real responses |
| B4 | published ⇒ closed; never started ⇒ waiting with no ballots; locked ⇒ not open; published ⇒ locked; published ⇒ audience is not private; publish-on-close ⇔ audience is not private | guarded `changeState`, `updateSettings`, `activity_results_lock_sync`, `activity_publish_on_close_sync` (as replaced in 0009) | Proved (model), explored (code) | `ByobRound.tla` invariants; walks |
| B5 | Round revision, roster revision and candidate version never decrease. Every candidate insert, update or delete advances the version, even if the count or final contents are unchanged | `candidates_version_insert/update/delete` on each poll's BYOB activity (0014 fresh, 0025 legacy) | Explored | walks, `tests/bug-properties.test.mjs` |
| B6 | Candidate numbers are always exactly 1..n. While a round is started, the candidate set, their ids and numbers, the method and the points do not change; names and descriptions can be corrected only once the round is closed; photos can be replaced at any time | `candidates_*_lock` (as replaced in 0011), `byob_method_lock`, `byob_rank_points_lock`, `byob_candidate_order_lock`, SQL guards | Proved (model, set and method), explored (code, ids, numbers, names). Photo replacement: existing tests only | `ByobRound.tla` `FrozenAfterStart`; walks rename and reorder candidates |
| B7 | Participant sessions point at present participants; admin sessions carry the current credential version | `participant_delete_children`, `admin_session_version`, `createSession` and `session()` guards | Explored (sessions); existing tests (credentials) | walks; `tests/auth.test.mjs` |
| B8 | Once results are locked, the ballots behind them (as a multiset) never change within the round, so the points and ranks shown never change; results are readable only when closed, published and not private; "participants only" results are readable exactly by someone who entered this round under their current name (never anonymously); readable results equal the admin tally | lock triggers, `answer_*_open` triggers, `resultAccess` | Ballots frozen: proved (model) and explored. Readability and audience: explored only (`resultAccess` is not in the model). A ballot may move to another participant row when a guest continues under an earlier name; the model allows that anywhere | `ByobRound.tla` `LockedResultsFrozen`; walks read results as participants and anonymously |
| B9 | The production (legacy) schema enforces the same rules as a fresh database | migrations | Triggers, indexes and column types checked, with 10 documented legacy-only trigger differences. Table CHECK/UNIQUE/FK clauses were compared by hand (legacy `activities.id` also allows the retired `price` and `blind` rows) | `tests/schema-equivalence.test.mjs` and walks alternate fresh and legacy schemas. `tests/workspaces.test.mjs` compares the tables, indexes and triggers of new and upgraded member polls to a fresh installation. `tests/legacy.test.mjs` covers pre-ranking single choices, which count as submitted but do not contribute points or votes to the ranking tally. |

## Reset confirmations

The admin state reads `candidateVersion` and the wines in one batch. Both wine registration reset and full vote
reset keep the version and count shown when the dialog opened. The Worker requires `expectedCandidateVersion`
and checks it alongside the count and round in the guarded write. A stale list returns 409 without changing
entries, sessions, ballots, wines or photos. Retrying after an audience change uses the original candidate version.
Record-only resets keep the wines and need no list confirmation. If the candidate version migration is missing,
admin state and the two destructive resets return 503. Participant voting still works, but wine edits may
require a reload until the migration is applied.

## Participant polling and drafts

While voting is open, bootstrap, detail and PUT replies derive `ballotVersion` from the session hash, saved
answer and update time. Each new write advances the row's timestamp by at least one millisecond, even for
identical rankings. Bootstrap includes the candidate version in `detailVersion` and never reads the candidate
list. A wine edit followed by an undo still invalidates detail while leaving `ballotVersion` unchanged.

Detail joins the active session, participant and optional answer, then rechecks the session, round and availability.
Before using a ballot or draft, the client checks the participant ID and `draftSessionKey` against bootstrap.
A mismatch or lost session triggers a new bootstrap. Only the form that reported the mismatch clears the notice
when its retry matches. A session-bound draft requires both matching fields to restore, update, clear or submit
it. With unbound detail from an older Worker, manual selections stay in memory. A substituted full ranking
requires an explicit edit or confirmation before submission. Verified detail can restore the bound draft.

### Submission ordering

Each new ballot PUT carries a random `X-Ballot-Submission-Id` and a strictly increasing positive
`X-Ballot-Sequence`. Retrying the last uncertain PUT with the same ranking reuses both. The tab saves
pending identities and choices in its session-bound draft before dispatch. Tabs sharing a cookie reserve
numbers using Web Locks and a single numeric localStorage counter. The next number exceeds the counter,
this session's receipts and restored attempts. The browser uses the current time in milliseconds as a
lower bound even when storage fails. Reloading never submits a ballot.

The Worker derives the ordering key from the authenticated participant session. The guarded UPSERT accepts
a numbered request only above that session's last applied sequence for this ballot. It merges the session's
`{id, seq}` into `answers.payload.submissions` and changes `appliedSubmissionId` in the same statement.
Other sessions' entries survive, so a new login can start at 1, and its write cannot make an old request
from the first device eligible again. The receipts move with the answer on rename and disappear on reset.
The table layout is unchanged. Triggers and tally queries read `ranking`, detail strips the internal metadata
from `mine`, and admin, results and CSV never receive it.

An exact retry of the current submission returns its existing version. Any other non-advancing request gets
`superseded: true` with the current ballot and receipt. Neither changes the row or its timestamp. The form
keeps a differing selection as an unsent edit and lets the voter decide whether to submit again.

### Resolving drafts

Open-round bootstrap, detail and PUT replies report the current ballot's `appliedSubmissionId` and the
calling session's `sessionSubmission`, each nullable. Bootstrap can prompt a read. Only verified detail
showing the attempted ID in that session or a higher sequence from that session can resolve an uncertain
PUT by polling. A definitive PUT reply can also settle it. Until then a pre-commit snapshot, a matching
ranking or another session's write leaves the attempt and the latest selection intact, even across reload
and even if the voter selected the previously saved ranking again. Once settled, the form clears a matching
draft or rebases an edit explained by its own write. An unexplained newer ballot can supersede a restored
edit. Live ordinary edits survive polling.

`updateBallot` in `src/forms.ts` numbers applied reads separately from submissions. Each edit freezes the
confirmed and observed versions. Either can match after reload, even if a stale poll arrived last. A definite
rejection of an unchanged ballot leaves no edit unless evidence conflicts. A poll repeating a version known
before dispatch cannot conflict with that PUT's acknowledgement. The last poll matching the acknowledged
version resolves earlier conflicts. Later observations can still conflict. Each PUT retains up to 32 distinct
recent poll versions.

Within the same session and round, a remounted form prefers the last verified in-memory choice or removal.
A blocked read leaves storage untouched. Polls and page exit retry saving the latest draft after a write
failure. Only obsolete or explicitly cleared choices are removed. A failed removal warns the voter and
retries on the same events.

**Scope and compatibility.** Different logins sharing a name still share a ballot. Their eligible writes
take effect in commit order. Old clients can write without headers, clearing the current ID but preserving
each session's receipt. Old Workers ignore the headers and omit the receipt fields. In that case the client
uses the earlier version and ranking rules, which cannot distinguish a pre-commit read or prevent a late
write. If browser storage is unavailable, drafts can be lost on reload. Without shared storage or Web Locks,
tabs can reserve equal numbers. The Worker refuses the conflicting write and the voter can submit again.
The payload retains one receipt per submitting session until reset.

See `tests/ballot-state.test.mjs`, `tests/participant-draft.test.mjs`, `tests/bug-properties.test.mjs` and
`tests/voting.test.mjs`. `formal/ByobRound.tla` models a committed ranking as one atomic `Vote` and allows
stuttering for writes that change nothing. It has no sessions, requests, reads or drafts, so it does not
prove submission ordering or client reconciliation.

## Not invariants (by design)

- **A higher place does not always earn more points.** Custom points accept any non-negative integers with at least one
  above zero, so `[1, 3]` gives second place more than first. The admin screen allows it on purpose.
- **A candidate's name is not frozen for the whole round.** After closing (even once published) the host can fix a
  wine's name or description, and the published results show the new name. Points and ranks cannot change.
- **A name is the participant's identity.** Typing an existing name enters as that participant; nothing stops one guest
  from changing another's ballot. This is the product's open-entry design, not an authentication rule.
- `vote_history` is no longer written by any code path; it is only read by the photo-cleanup trigger and query.

## Not covered

- Member accounts and member polls (workspaces), member sessions and credential versions, and a deleted poll refusing
  writes (`activePoll`) are covered only by the existing tests, not by the walks.
- That a reset removes the round's participant entries is not asserted by the walks.
- The walks never call the bulk name edit (`PUT /api/admin/candidates/names`), a candidate description edit, photo
  upload, replacement or cleanup (`POST /api/admin/candidates/cleanup`), event settings (`PATCH /api/admin/event`),
  session revocation (`DELETE /api/admin/sessions`), the full event reset (`POST /api/admin/reset`) or logout; those
  are covered by the existing tests only.
- Requests are sent one at a time, so the SQL guards against concurrent requests are never raced.

## General proof of B3

`rankRows` sorts scores descending and gives row *i* (0-based) the rank `i + 1` when its score differs from the previous
row, otherwise the previous rank. In a descending list the first row with score *s* sits right after every row with a
strictly higher score, so its index equals the number of higher rows; later rows with the same score copy that rank.
Hence rank = 1 + #{higher}. Z3 checks this mechanically for n ≤ 8, including every tie order a sort may return.

## How to run

- Random walks: `npm test` runs 10 walks × 80 steps. The actions and states the walks must reach are asserted for the default seed (what CI runs); with `INVARIANT_SEED` set, any invariant violation still fails and coverage gaps are only reported. Picks follow candidate numbers, not random ids, and guidance only looks at the walk's own progress, so the seed in a
  failure message replays that walk with `INVARIANT_SEED=<seed> INVARIANT_WALKS=1`. Longer: `INVARIANT_WALKS=40 INVARIANT_STEPS=100 node --test tests/invariants.test.mjs`
  (40 × 100 found nothing).
- TLA+: from `formal/`, `java -cp tla2tools.jar tlc2.TLC -deadlock -metadir /tmp/tlc ByobRound.tla` (2 participants,
  3 candidates, up to 2 resets: 13,437 distinct states, no violation). Without `-metadir`, TLC writes its state files to
  `formal/states/`, which is ignored by git.
- Z3: `pip install z3-solver && python3 formal/ranking.py` (about 75 seconds).
