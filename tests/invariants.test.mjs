// Stateful invariant exploration of the real Worker.
// Random walks drive the API the way an admin and several participants can, including stale revisions and
// invalid ballots, and after every step the database and the public responses must satisfy the invariants
// listed in docs/INVARIANTS.md (B1–B9). Walk count and length can be raised with INVARIANT_WALKS / INVARIANT_STEPS.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp, client, TEST_PASSWORD } from './harness.mjs';

const WALKS = Number(process.env.INVARIANT_WALKS ?? 10);
const STEPS = Number(process.env.INVARIANT_STEPS ?? 80);
const SEED = Number(process.env.INVARIANT_SEED ?? 20261211);

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (random, list) => list[Math.floor(random() * list.length)];
function shuffle(random, list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

// Competition ranking ("1224"): rank is one more than the number of rows with a strictly higher score.
export function checkRanking(rows, scoreOf) {
  for (const row of rows) {
    const higher = rows.filter(other => scoreOf(other) > scoreOf(row)).length;
    assert.equal(row.rank, higher + 1, `rank of ${row.candidateId} must be 1 + rows with more points`);
  }
}

async function snapshot(db) {
  const activity = await db.prepare("SELECT * FROM activities WHERE id='byob'").first();
  const event = await db.prepare('SELECT roster_revision FROM event WHERE id=1').first();
  const candidates = (await db.prepare('SELECT id,number,name,description,object_key FROM candidates ORDER BY number, id').all()).results;
  const answers = (await db.prepare("SELECT participant_id,payload FROM answers WHERE activity_id='byob' ORDER BY participant_id").all()).results;
  const participants = (await db.prepare('SELECT id FROM participants').all()).results.map(row => row.id);
  const sessions = (await db.prepare('SELECT role,participant_id FROM sessions').all()).results;
  const roundEntries = (await db.prepare('SELECT participant_id,revision FROM participant_round_entries').all()).results;
  return { activity, rosterRevision: event.roster_revision, candidates, answers, participants, sessions, roundEntries };
}

function selectionCount(activity, candidateCount) {
  if (activity.voting_method === 'winner') return 1;
  if (activity.voting_method === 'top2') return JSON.parse(activity.rank_points).length;
  return candidateCount;
}
function ballotWeight(activity, candidateCount) {
  if (activity.voting_method === 'winner') return 1;
  if (activity.voting_method === 'top2') return JSON.parse(activity.rank_points).reduce((sum, value) => sum + value, 0);
  return candidateCount * (candidateCount + 1) / 2;
}

async function checkInvariants(state, previous, admin, viewers, label) {
  const { activity: a, candidates, answers, participants } = state;
  const ids = new Set(candidates.map(c => c.id));
  // B6 candidate numbers are exactly 1..n.
  assert.deepEqual(candidates.map(c => c.number).sort((x, y) => x - y), candidates.map((_, i) => i + 1), `${label}: B6 candidate numbers are 1..n`);
  // B4 lifecycle lattice.
  assert.ok(!a.published || a.status === 'closed', `${label}: B4 published only when closed`);
  assert.ok(a.started_at !== null || (a.status === 'waiting' && answers.length === 0), `${label}: B4 never started ⇒ waiting with no ballots`);
  assert.ok(!a.results_locked || a.status !== 'open', `${label}: B4 locked results never reopen`);
  assert.ok(answers.length === 0 || a.started_at !== null, `${label}: B4 ballots exist only after start`);
  assert.ok(!a.published || a.results_locked, `${label}: B4 published results are locked`);
  assert.ok(!a.published || a.result_visibility !== 'private', `${label}: B4 published results have an audience`);
  assert.equal(a.publish_on_close, Number(a.result_visibility !== 'private'), `${label}: B4 publish-on-close matches the audience`);
  // B1 every stored ballot is valid for the current settings.
  for (const answer of answers) {
    const ranking = JSON.parse(answer.payload).ranking;
    assert.ok(Array.isArray(ranking), `${label}: B1 ranking is an array`);
    assert.equal(ranking.length, selectionCount(a, candidates.length), `${label}: B1 ballot length matches the method`);
    assert.equal(new Set(ranking).size, ranking.length, `${label}: B1 no candidate twice`);
    assert.ok(ranking.every(id => ids.has(id)), `${label}: B1 only existing candidates`);
    assert.ok(participants.includes(answer.participant_id), `${label}: B1 ballot belongs to a present participant`);
  }
  // B7 participant sessions point at present participants.
  for (const s of state.sessions) if (s.role === 'participant') assert.ok(participants.includes(s.participant_id), `${label}: B7 dangling participant session`);
  // B5 monotone counters.
  if (previous) {
    assert.ok(a.revision >= previous.activity.revision, `${label}: B5 revision never decreases`);
    assert.ok(state.rosterRevision >= previous.rosterRevision, `${label}: B5 roster revision never decreases`);
    assert.ok(a.candidate_version >= previous.activity.candidate_version, `${label}: B5 candidate version never decreases`);
    if (a.candidate_version === previous.activity.candidate_version) assert.deepEqual(candidates, previous.candidates, `${label}: B5 same version, same wines`);
    // B6 while a round is started the candidate set and numbering are frozen; names and descriptions may be corrected only once closed.
    if (previous.activity.started_at !== null && a.started_at !== null && a.revision === previous.activity.revision) {
      assert.deepEqual(state.candidates.map(c => [c.id, c.number]), previous.candidates.map(c => [c.id, c.number]), `${label}: B6 candidate ids and numbers frozen after start`);
      if (a.status !== 'closed') assert.deepEqual(state.candidates.map(c => [c.name, c.description]), previous.candidates.map(c => [c.name, c.description]), `${label}: B6 names fixed while not closed`);
      assert.equal(a.voting_method, previous.activity.voting_method, `${label}: B6 method frozen after start`);
      assert.equal(a.rank_points, previous.activity.rank_points, `${label}: B6 points frozen after start`);
    }
    // B8 once results are locked, the ballots behind them (as a multiset) never change within the round.
    if (previous.activity.results_locked && a.revision === previous.activity.revision) {
      assert.deepEqual(answers.map(x => x.payload).sort(), previous.answers.map(x => x.payload).sort(), `${label}: B8 locked ballots frozen`);
    }
  }
  // B2 tally conservation and B3 ranking, read through the admin API.
  const view = await admin('/api/admin/state');
  assert.equal(view.status, 200);
  assert.equal(view.body.candidateVersion, a.candidate_version, `${label}: B5 admin sees the current candidate version`);
  const rows = view.body.byobResults;
  const score = row => row.votes ?? row.points;
  assert.equal(rows.length, candidates.length);
  assert.equal(rows.reduce((sum, row) => sum + score(row), 0), answers.length * ballotWeight(a, candidates.length), `${label}: B2 total points = ballots × weight`);
  checkRanking(rows, score);
  for (const row of rows) assert.ok(row.rank >= 1 && row.rank <= rows.length, `${label}: B3 rank within 1..n`);
  // B8 results are readable only when closed, published and not private.
  const readable = a.status === 'closed' && a.published === 1 && a.result_visibility !== 'private';
  for (const viewer of viewers) {
    const response = await viewer.request('/api/results/byob');
    if (!readable) assert.equal(response.status, 403, `${label}: B8 results hidden (${viewer.name})`);
    else if (a.result_visibility === 'public') assert.equal(response.status, 200, `${label}: B8 public results readable (${viewer.name})`);
    else {
      // Participants-only results: readable exactly by someone who entered this round under their current name.
      const me = viewer.name === 'anonymous' ? null : (await viewer.request('/api/bootstrap')).body?.participant?.id;
      const entered = !!me && state.roundEntries.some(e => e.participant_id === me && e.revision === a.revision);
      assert.equal(response.status, entered ? 200 : 403, `${label}: B8 participants-only results readable exactly by this round's participants (${viewer.name})`);
      reached.add(entered ? 'participants-only read by participant' : 'participants-only refused');
    }
    if (response.status === 200) {
      assert.deepEqual(response.body.rows.map(row => [row.candidateId, score(row), row.rank]), rows.map(row => [row.candidateId, score(row), row.rank]), `${label}: B8 public tally equals admin tally`);
    }
  }
}

const reached = new Set();
async function walk(seed, steps) {
  const random = rng(seed);
  // Guidance looks only at what this walk has reached, so a walk replays from its own seed alone.
  const walkReached = new Set(), mark = flag => { walkReached.add(flag); reached.add(flag); };
  // Odd walks run on the production database's legacy schema (fixtures + later migrations), even walks on a fresh one.
  const local = await createApp({ legacy: seed % 2 === 1 });
  try {
    const { mf, db } = local;
    const admin = client(mf);
    assert.equal((await admin('/api/admin/login', 'POST', { password: TEST_PASSWORD })).status, 200);
    let ip = 0, submissionSeq = 0;
    const people = ['가', '나', '다'].map(name => ({ name, request: client(mf), joined: false }));
    const anonymous = { name: 'anonymous', request: client(mf) };
    const current = async () => (await snapshot(db)).activity;
    const revisionFor = async () => (random() < 0.1 ? Math.max(0, (await current()).revision - 1) : (await current()).revision);
    const actions = {
      async addCandidate() { await admin('/api/admin/candidates', 'POST', { name: `와인 ${Math.floor(random() * 1000)}`, requestId: `req-${seed}-${Math.floor(random() * 1e9)}`, revision: await revisionFor() }); },
      async deleteCandidate() {
        const { candidates } = await snapshot(db);
        if (candidates.length) await admin(`/api/admin/candidates/${pick(random, candidates).id}`, 'DELETE', { revision: await revisionFor() });
      },
      async method() {
        // Coverage-guided: lean towards a method whose ballots have not been seen yet.
        const missing = [['winner ballots', { votingMethod: 'winner' }], ['full ranking ballots', { votingMethod: 'full' }], ['custom points ballots', { votingMethod: 'custom', rankPoints: [3, 1] }]]
          .filter(([flag]) => !walkReached.has(flag)).map(([, method]) => method);
        const choice = missing.length && random() < 0.6 ? pick(random, missing)
          : pick(random, [{ votingMethod: 'winner' }, { votingMethod: 'full' }, { votingMethod: 'custom', rankPoints: [3, 1] }, { votingMethod: 'custom', rankPoints: [5, 3, 1] }, { votingMethod: 'custom', rankPoints: [2] }]);
        await admin('/api/admin/activities/byob', 'PATCH', { ...choice, revision: await revisionFor() });
      },
      async audience() {
        const seen = await current();
        await admin('/api/admin/settings', 'PATCH', { activities: [{ id: 'byob', revision: await revisionFor(), expectedStatus: seen.status, expectedResultVisibility: seen.result_visibility, resultVisibility: pick(random, ['private', 'participants', 'public']) }] });
      },
      async rename() {
        const { candidates } = await snapshot(db);
        if (candidates.length) await admin(`/api/admin/candidates/${pick(random, candidates).id}`, 'PATCH', { name: `고친 이름 ${Math.floor(random() * 100)}`, revision: await revisionFor() });
      },
      async reorder() {
        const { candidates } = await snapshot(db);
        if (candidates.length > 1) await admin('/api/admin/candidates/order', 'PUT', { ids: shuffle(random, candidates.map(c => c.id)), revision: await revisionFor() });
      },
      async resetWines() {
        const state = await snapshot(db);
        await admin('/api/admin/candidates/reset', 'POST', { confirm: 'reset-wines', revision: await revisionFor(), expectedCandidateCount: state.candidates.length, expectedCandidateVersion: state.activity.candidate_version });
      },
      async renamePerson() {
        const joined = people.filter(p => p.joined);
        if (!joined.length) return;
        const person = pick(random, joined);
        const me = await person.request('/api/bootstrap');
        const name = pick(random, ['가', '나', '다', '라', '마']);
        const response = await person.request('/api/session', 'PATCH', { name, expectedParticipantId: me.body?.participant?.id }, { headers: { 'cf-connecting-ip': `10.2.${seed % 250}.${ip++ % 250}` } });
        if (response.status === 200) { for (const other of people) if (other !== person && other.name === name) other.joined = false; person.name = name; }
      },
      // Guided step: finish a round that has ballots, so published results with ballots are reached often.
      async finish() {
        const state = await snapshot(db);
        if (state.activity.status !== 'open' || !state.answers.length) return;
        await admin('/api/admin/activities/byob/state', 'POST', { action: 'close', revision: state.activity.revision, expectedResultVisibility: state.activity.result_visibility });
        await admin('/api/admin/activities/byob/state', 'POST', { action: 'publish', revision: state.activity.revision });
      },
      async open() { await admin('/api/admin/activities/byob/state', 'POST', { action: 'open', revision: await revisionFor() }); },
      async close() { await admin('/api/admin/activities/byob/state', 'POST', { action: 'close', revision: await revisionFor(), expectedResultVisibility: (await current()).result_visibility }); },
      async publish() { await admin('/api/admin/activities/byob/state', 'POST', { action: 'publish', revision: await revisionFor() }); },
      async reset() {
        const state = await snapshot(db);
        await admin('/api/admin/activities/byob/reset', 'POST', { confirm: 'reset', expectedRevision: await revisionFor(), expectedRosterRevision: state.rosterRevision, expectedSubmittedCount: state.answers.length });
      },
      async resetAll() {
        const state = await snapshot(db);
        const response = await admin('/api/admin/reset-all', 'POST', { confirm: 'reset-all', expectedRevision: state.activity.revision, expectedRosterRevision: state.rosterRevision, expectedSubmittedCount: state.answers.length, expectedCandidateCount: state.candidates.length, expectedCandidateVersion: state.activity.candidate_version });
        if (response.status === 200) for (const person of people) person.joined = false;
      },
      async join() {
        const person = pick(random, people);
        const response = await person.request('/api/session', 'POST', { name: person.name }, { headers: { 'cf-connecting-ip': `10.0.${seed % 250}.${ip++ % 250}` } });
        if (response.status === 200) person.joined = true;
      },
      async vote() {
        const joined = people.filter(p => p.joined);
        const person = joined.length && random() < 0.9 ? pick(random, joined) : pick(random, people);
        const state = await snapshot(db);
        const ids = state.candidates.map(c => c.id);
        const count = selectionCount(state.activity, ids.length);
        let ranking = shuffle(random, ids).slice(0, count);
        const r = random();
        if (r < 0.1) ranking = [...ranking, ranking[0]].filter(Boolean);
        else if (r < 0.2) ranking = ranking.slice(1);
        else if (r < 0.25) ranking = ['missing-candidate', ...ranking.slice(1)];
        const seq = ++submissionSeq;
        await person.request('/api/activities/byob/answer', 'PUT', { ranking, revision: random() < 0.1 ? state.activity.revision + 1 : state.activity.revision },
          { headers: { 'X-Ballot-Submission-Id': 'walk-put-' + seq, 'X-Ballot-Sequence': String(seq) } });
      },
    };
    const weights = [['addCandidate', 5], ['deleteCandidate', 1], ['method', 2], ['audience', 2], ['open', 3], ['close', 2], ['publish', 2], ['reset', 1], ['resetAll', 0.5], ['rename', 1.5], ['reorder', 1], ['resetWines', 0.3], ['renamePerson', 1], ['finish', 1], ['join', 4], ['vote', 8]];
    const total = weights.reduce((sum, [, w]) => sum + w, 0);
    // Each walk starts from a different voting method so every tally rule is exercised with ballots.
    const initial = [{ votingMethod: 'full' }, { votingMethod: 'winner' }, { votingMethod: 'custom', rankPoints: [3, 1] }][seed % 3];
    assert.equal((await admin('/api/admin/activities/byob', 'PATCH', { ...initial, revision: 0 })).status, 200);
    let previous = await snapshot(db);
    const trace = [];
    for (let step = 0; step < steps; step++) {
      let roll = random() * total, name = weights[0][0];
      for (const [candidate, w] of weights) { if ((roll -= w) < 0) { name = candidate; break; } }
      trace.push(name);
      await actions[name]();
      const state = await snapshot(db);
      await checkInvariants(state, previous, admin, [...people.filter(p => p.joined), anonymous], `seed ${seed} step ${step} [${trace.slice(-6).join(' → ')}]`);
      if (state.answers.length) mark('ballots');
      if (state.answers.length && state.activity.published) mark('published ballots');
      if (state.activity.voting_method === 'top2' && state.answers.length) mark('custom points ballots');
      if (state.activity.voting_method === 'winner' && state.answers.length) mark('winner ballots');
      if (state.activity.voting_method === 'full' && state.answers.length) mark('full ranking ballots');
      if (state.activity.results_locked && state.activity.status === 'closed') mark('locked results');
      if (state.activity.status === 'closed' && previous.activity.status === 'closed' && state.candidates.some(c => previous.candidates.find(o => o.id === c.id)?.name !== c.name)) mark('renamed after close');
      previous = state;
    }
    return trace;
  } finally { await local.mf.dispose(); }
}

// Coverage is asserted for the default seed, which CI runs and which replays exactly. Other seeds still fail on any
// invariant violation, but only report coverage gaps, since rare states are not guaranteed for every seed.
test('random walks over the real Worker keep the BYOB invariants after every step', { timeout: Math.max(600_000, WALKS * STEPS * 1000) }, async t => {
  const seen = new Set();
  for (let i = 0; i < WALKS; i++) for (const name of await walk(SEED + i, STEPS)) seen.add(name);
  // The walk must actually reach every kind of step, or a passing run proves little.
  const covered = (actual, expected, what) => {
    if (process.env.INVARIANT_SEED === undefined) assert.deepEqual(actual, expected, what);
    else for (const name of expected.filter(name => !actual.includes(name))) t.diagnostic(`coverage gap (${what}): ${name}`);
  };
  covered([...reached].sort(), ['ballots', 'custom points ballots', 'full ranking ballots', 'locked results', 'participants-only read by participant', 'participants-only refused', 'published ballots', 'renamed after close', 'winner ballots'], 'states');
  covered([...seen].sort(), ['addCandidate', 'audience', 'close', 'deleteCandidate', 'finish', 'join', 'method', 'open', 'publish', 'rename', 'renamePerson', 'reorder', 'reset', 'resetAll', 'resetWines', 'vote'], 'actions');
});
