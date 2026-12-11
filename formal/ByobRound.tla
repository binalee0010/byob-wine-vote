---------------------------- MODULE ByobRound ----------------------------
(* The BYOB vote round as the database enforces it: each action below is one guarded UPDATE/INSERT/DELETE in
   worker/index.ts together with every trigger it fires, as the migrations leave them (0001, with
   activity_publish_on_close_sync as replaced by 0009_result_audience.sql). TLC explores every
   interleaving of admin and participant actions for the bounded sets in ByobRound.cfg and checks the invariants
   B1, B4 and the action properties B6/B8 of docs/INVARIANTS.md. *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Participants, Candidates, MaxRevision, NULL

Methods == {"winner", "custom", "full"}
Visibilities == {"private", "participants", "public"}

VARIABLES status, published, publishOnClose, locked, started, revision,
          method, points, visibility, cands, ballots

vars == <<status, published, publishOnClose, locked, started, revision, method, points, visibility, cands, ballots>>

\* Ballots are sequences of distinct candidates.
Distinct(s) == \A i, j \in 1..Len(s) : i # j => s[i] # s[j]
Rankings == UNION { [1..n -> Candidates] : n \in 1..Cardinality(Candidates) }
SelectionCount == CASE method = "winner" -> 1
                    [] method = "custom" -> points
                    [] method = "full"   -> Cardinality(cands)
ValidBallot(b) == Len(b) = SelectionCount /\ Distinct(b) /\ \A i \in 1..Len(b) : b[i] \in cands

TypeOK ==
  /\ status \in {"waiting", "open", "closed"}
  /\ published \in {0, 1} /\ publishOnClose \in {0, 1} /\ locked \in {0, 1}
  /\ started \in BOOLEAN /\ revision \in 0..MaxRevision
  /\ method \in Methods /\ points \in 1..Cardinality(Candidates) /\ visibility \in Visibilities
  /\ cands \subseteq Candidates
  /\ ballots \in [Participants -> Rankings \cup {NULL}]

Init ==
  /\ status = "waiting" /\ published = 0 /\ publishOnClose = 0 /\ locked = 0 /\ started = FALSE
  /\ revision = 0 /\ method = "full" /\ points = 2 /\ visibility = "private"
  /\ cands = {} /\ ballots = [p \in Participants |-> NULL]

\* activity_results_lock_sync (0001), on UPDATE OF published, revision.
LockAfter(newPublished, oldPublished, revChanged, oldLocked) ==
  IF newPublished = 1 /\ oldLocked = 0 THEN 1
  ELSE IF revChanged /\ newPublished = 0 /\ oldLocked = 1 THEN 0 ELSE oldLocked
\* activity_publish_on_close_sync (0009): when revision or published actually changes,
\* publish_on_close := published and the audience becomes private on a new round or when unpublished.
Fires(newPublished, oldPublished, revChanged) == revChanged \/ newPublished # oldPublished
PocAfter(newPublished, newPoc, oldPublished, revChanged) ==
  IF Fires(newPublished, oldPublished, revChanged) THEN newPublished ELSE newPoc
VisAfter(newPublished, newVis, oldPublished, revChanged) ==
  IF ~Fires(newPublished, oldPublished, revChanged) THEN newVis
  ELSE IF revChanged \/ newPublished = 0 THEN "private"
  ELSE IF newVis = "private" THEN "public" ELSE newVis

\* addCandidate / deleteCandidate / resetCandidates: guarded by started_at IS NULL and the candidates_*_lock triggers.
AddCandidate(c) == ~started /\ c \notin cands /\ cands' = cands \cup {c}
                   /\ UNCHANGED <<status, published, publishOnClose, locked, started, revision, method, points, visibility, ballots>>
DeleteCandidate(c) == ~started /\ c \in cands /\ cands' = cands \ {c}
                   /\ UNCHANGED <<status, published, publishOnClose, locked, started, revision, method, points, visibility, ballots>>

\* configure / updateSettings: method and points only while started_at IS NULL (byob_method_lock, byob_rank_points_lock).
SetMethod(m, k) == ~started /\ method' = m /\ points' = (IF m = "custom" THEN k ELSE points)
                   /\ UNCHANGED <<status, published, publishOnClose, locked, started, revision, visibility, cands, ballots>>

\* updateSettings with resultVisibility: published follows the audience only once closed.
SetVisibility(v) ==
  LET poc == IF v # "private" THEN 1 ELSE 0
      pub == IF status = "closed" THEN poc ELSE published
  IN /\ visibility' = VisAfter(pub, v, published, FALSE) /\ published' = pub
     /\ publishOnClose' = PocAfter(pub, poc, published, FALSE)
     /\ locked' = LockAfter(pub, published, FALSE, locked)
     /\ UNCHANGED <<status, started, revision, method, points, cands, ballots>>

\* changeState open: published=0 AND results_locked=0 AND status IN (waiting, closed) AND candidates exist AND enough for the points.
Open == /\ status \in {"waiting", "closed"} /\ published = 0 /\ locked = 0 /\ cands # {}
        /\ (method # "custom" \/ Cardinality(cands) >= points)
        /\ status' = "open" /\ started' = TRUE
        /\ UNCHANGED <<published, publishOnClose, locked, revision, method, points, visibility, cands, ballots>>

\* changeState close: status='closed', published=publish_on_close.
Close == /\ status = "open" /\ published = 0
         /\ status' = "closed" /\ published' = publishOnClose
         /\ locked' = LockAfter(publishOnClose, published, FALSE, locked)
         /\ publishOnClose' = PocAfter(publishOnClose, publishOnClose, published, FALSE)
         /\ visibility' = VisAfter(publishOnClose, visibility, published, FALSE)
         /\ UNCHANGED <<started, revision, method, points, cands, ballots>>

\* changeState publish: published=1, result_visibility='public'.
Publish == /\ status = "closed" /\ published = 0
           /\ published' = 1 /\ visibility' = VisAfter(1, "public", published, FALSE)
           /\ locked' = LockAfter(1, published, FALSE, locked)
           /\ publishOnClose' = PocAfter(1, publishOnClose, published, FALSE)
           /\ UNCHANGED <<status, started, revision, method, points, cands, ballots>>

\* resetActivities: new round; activity_reset_clear deletes every ballot.
Reset == /\ revision < MaxRevision
         /\ status' = "waiting" /\ published' = 0 /\ started' = FALSE /\ revision' = revision + 1
         /\ locked' = LockAfter(0, published, TRUE, locked)
         /\ publishOnClose' = PocAfter(0, 0, published, TRUE)
         /\ visibility' = VisAfter(0, visibility, published, TRUE)
         /\ ballots' = [p \in Participants |-> NULL]
         /\ UNCHANGED <<method, points, cands>>

\* resetRankedVote: also vote_full_reset deletes every candidate and participant.
ResetAllAction == /\ revision < MaxRevision
                  /\ status' = "waiting" /\ published' = 0 /\ started' = FALSE /\ revision' = revision + 1
                  /\ locked' = LockAfter(0, published, TRUE, locked)
                  /\ publishOnClose' = PocAfter(0, 0, published, TRUE)
                  /\ visibility' = VisAfter(0, visibility, published, TRUE)
                  /\ ballots' = [p \in Participants |-> NULL] /\ cands' = {}
                  /\ UNCHANGED <<method, points>>

\* resetCandidates: only while waiting, unpublished and without ballots; the new revision clears the audience
\* through the trigger and the same batch writes the host's audience back.
ResetWines == /\ revision < MaxRevision /\ ~started /\ status = "waiting" /\ published = 0
              /\ \A p \in Participants : ballots[p] = NULL
              /\ revision' = revision + 1 /\ cands' = {}
              /\ locked' = LockAfter(0, published, TRUE, locked)
              /\ UNCHANGED <<status, published, publishOnClose, started, method, points, visibility, ballots>>

\* renameParticipant / continueEarlierParticipant may hand a ballot to another participant row.
\* Over-approximated: allowed in any state.
MoveBallot(p, q) == /\ p # q /\ ballots[p] # NULL /\ ballots[q] = NULL
                    /\ ballots' = [ballots EXCEPT ![q] = ballots[p], ![p] = NULL]
                    /\ UNCHANGED <<status, published, publishOnClose, locked, started, revision, method, points, visibility, cands>>

\* submit: INSERT ... WHERE status='open' AND published=0; byob_candidate_insert/update reject invalid rankings.
Vote(p, b) == /\ status = "open" /\ published = 0 /\ ValidBallot(b)
              /\ ballots' = [ballots EXCEPT ![p] = b]
              /\ UNCHANGED <<status, published, publishOnClose, locked, started, revision, method, points, visibility, cands>>

Next ==
  \/ \E c \in Candidates : AddCandidate(c) \/ DeleteCandidate(c)
  \/ \E m \in Methods, k \in 1..Cardinality(Candidates) : SetMethod(m, k)
  \/ \E v \in Visibilities : SetVisibility(v)
  \/ Open \/ Close \/ Publish \/ Reset \/ ResetAllAction \/ ResetWines
  \/ \E p, q \in Participants : MoveBallot(p, q)
  \/ \E p \in Participants, b \in Rankings : Vote(p, b)

Spec == Init /\ [][Next]_vars

----------------------------------------------------------------------------
\* B4 lifecycle lattice
PublishedOnlyWhenClosed == published = 1 => status = "closed"
NeverStartedIsEmpty == ~started => (status = "waiting" /\ \A p \in Participants : ballots[p] = NULL)
LockedNeverOpen == locked = 1 => status # "open"
PublishedIsLocked == published = 1 => locked = 1
\* B4 the audience and publish-on-close agree, and published results always have an audience
AudienceMatches == publishOnClose = (IF visibility # "private" THEN 1 ELSE 0)
PublishedHasAudience == published = 1 => visibility # "private"
\* B1 every stored ballot is valid for the current candidates and method
BallotsValid == \A p \in Participants : ballots[p] # NULL => ValidBallot(ballots[p])

\* B6 while a round is started its candidates and method never change
FrozenAfterStart == [][started /\ revision' = revision => (cands' = cands /\ method' = method /\ points' = points)]_vars
\* B8 once results are locked, the ballots behind them never change within the round
\* (as a multiset: a ballot may move to another participant row, but no ballot is added, removed or changed)
Bag(f) == [b \in Rankings |-> Cardinality({p \in Participants : f[p] = b})]
LockedResultsFrozen == [][locked = 1 /\ revision' = revision => Bag(ballots') = Bag(ballots)]_vars
=============================================================================
