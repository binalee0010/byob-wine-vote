// Property-based regression tests: each block restates a bug that was fixed in this repository as a
// property over generated inputs, so the whole class of inputs is checked instead of the one example
// that exposed it. The commit that fixed each bug is named above its test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import fc from 'fast-check';
import { client, createApp, photo, TEST_PASSWORD } from './harness.mjs';

const resetBundle = await build({ entryPoints: ['worker/password-reset.ts'], bundle: true, write: false, format: 'esm', platform: 'node', external: ['node:*'] });
const { requestPasswordReset } = await import(`data:text/javascript;base64,${Buffer.from(resetBundle.outputFiles[0].text).toString('base64')}`);

// A fixed seed keeps CI reproducible; FC_SEED explores other inputs locally.
const runs = numRuns => ({ numRuns, seed: process.env.FC_SEED ? Number(process.env.FC_SEED) : 20261211 });
const OWNER = 'owner@example.test';

// Owner session with the member CSRF header, as the host screens send it.
async function ownerClient(mf) {
  const api = client(mf); let csrf = '';
  const owner = async (path, method = 'GET', data, options = {}) => {
    const response = await api(path, method, data, { ...options, headers: { ...(csrf ? { 'X-Member-CSRF': csrf } : {}), ...options.headers } });
    if (response.body && 'csrfToken' in response.body) csrf = response.body.csrfToken;
    return response;
  };
  assert.equal((await owner('/api/members/login', 'POST', { email: OWNER, password: TEST_PASSWORD })).status, 200);
  return owner;
}

// 758e8b5, e681665, f34b809 — names across rounds.
// - A vote-record reset kept earlier rows, so correcting a name to one an earlier round used was refused as taken, and
//   entering under that name again gave one person a second ballot (758e8b5).
// - After closing, that refusal advised "sign out and enter again", which could not work (e681665: rename_closed).
// - A reset left participants' sessions and submission marks in place (f34b809).
// - A form or ballot showing another participant than the session's (another tab) acted on the wrong person (f9b46a5, f80429a).
// Random sessions of enter / rename / vote / open / close / reset on a fresh poll must keep these rules.
test('names stay one person with at most one ballot through any sequence of entries, renames, votes and resets', async () => {
  const local = await createApp({ bindings: { SUPERADMIN_EMAIL: OWNER } });
  try {
    const owner = await ownerClient(local.mf);
    const NAMES = ['Minsu', ' minsu', 'MINSU ', 'Minsyu', 'Jin', 'Ara'];
    const key = name => name.trim().replace(/\s+/g, ' ').toLowerCase();
    const device = fc.integer({ min: 0, max: 2 });
    const step = fc.oneof(
      { weight: 4, arbitrary: fc.record({ kind: fc.constant('enter'), device, name: fc.constantFrom(...NAMES) }) },
      { weight: 4, arbitrary: fc.record({ kind: fc.constant('rename'), device, name: fc.constantFrom(...NAMES) }) },
      { weight: 3, arbitrary: fc.record({ kind: fc.constant('vote'), device }) },
      // f9b46a5 / f80429a: a screen showing another participant (another tab entered as someone else) must change nothing.
      { weight: 3, arbitrary: fc.record({ kind: fc.constantFrom('stale-rename', 'stale-vote'), device, other: device, name: fc.constantFrom(...NAMES) }) },
      { weight: 3, arbitrary: fc.record({ kind: fc.constantFrom('open', 'close', 'reset') }) },
    );
    // Some runs start with names that a reset then leaves behind, the situation the rename fixes were about.
    const earlierRound = [{ kind: 'enter', device: 0, name: 'Minsu' }, { kind: 'enter', device: 1, name: 'Jin' }, { kind: 'open' }, { kind: 'vote', device: 0 }, { kind: 'close' }, { kind: 'reset' }];
    // A third also leave a voter in a closed round, where moving a ballot to a left-behind name is refused.
    const closedVoter = [...earlierRound, { kind: 'enter', device: 2, name: 'Ara' }, { kind: 'open' }, { kind: 'vote', device: 2 }, { kind: 'close' }];
    // And some start with two tabs entered as different people, the situation of the stale-screen fixes.
    const twoTabs = [{ kind: 'enter', device: 0, name: 'Minsu' }, { kind: 'enter', device: 1, name: 'Jin' }];
    const session = start => fc.array(step, { minLength: 3, maxLength: 12 }).map(steps => [...start, ...steps]);
    let poll = 0;
    // Every starting situation gets its own runs, so each one is always exercised.
    // Each start is followed at once by the request its fix was about, then by random steps.
    const starts = [
      [],
      [...earlierRound, { kind: 'enter', device: 2, name: 'Ara' }, { kind: 'rename', device: 2, name: ' minsu' }],
      [...closedVoter, { kind: 'rename', device: 2, name: 'MINSU ' }],
      [...earlierRound, { kind: 'enter', device: 2, name: 'Ara' }, { kind: 'open' }, { kind: 'vote', device: 2 }, { kind: 'rename', device: 2, name: 'MINSU ' }],
      [...twoTabs, { kind: 'stale-rename', device: 0, other: 1, name: 'Ara' }, { kind: 'stale-vote', device: 1, other: 0 }],
    ];
    for (const start of starts) await fc.assert(fc.asyncProperty(session(start), async steps => {
      const created = await owner('/api/members/polls', 'POST', { title: `Property poll ${poll}`, requestId: `property-poll-${poll++}` });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const base = `/v/${created.body.poll.slug}/api`, prefix = `m_${created.body.poll.slug}_`;
      const host = (path, method, data) => owner(`${base}/admin${path}`, method, data);
      const state = async () => { const response = await host('/state'); assert.equal(response.status, 200); return response.body; };
      const wine = (await host('/candidates', 'POST', { name: 'Wine', requestId: `wine-request-${poll}`, revision: 0 })).body.candidate.id;
      const devices = [client(local.mf), client(local.mf), client(local.mf)];
      const entered = [false, false, false];
      const nameKeys = async () => (await local.db.prepare(`SELECT id,name_key FROM ${prefix}participants`).all()).results;

      for (const action of steps) {
        const before = await state(), round = before.activities[0];
        if (action.kind === 'enter') {
          const response = await devices[action.device](`${base}/session`, 'POST', { name: action.name });
          if (response.status === 200) {
            entered[action.device] = true;
            // Entering a name someone on this round's roster already uses is that same participant.
            const holder = before.participants.find(person => key(person.name) === key(action.name));
            if (holder) assert.equal(response.body.participant.id, holder.id, `enter ${action.name}`);
          }
        } else if (action.kind === 'rename' && entered[action.device]) {
          const me = (await devices[action.device](`${base}/bootstrap`)).body.participant;
          if (!me) continue;
          const response = await devices[action.device](`${base}/session`, 'PATCH', { name: action.name });
          const otherOnRoster = before.participants.some(person => person.id !== me.id && key(person.name) === key(action.name));
          if (otherOnRoster) assert.equal(response.body?.code, 'name_taken', `rename to a name on the roster: ${JSON.stringify(response.body)}`);
          else if (round.status !== 'closed') {
            // Any name nobody else uses in this round is accepted while voting is not closed, including one an earlier round left behind.
            assert.equal(response.status, 200, `rename ${me.name} → ${action.name} while ${round.status}: ${JSON.stringify(response.body)}`);
            assert.equal(key(response.body.participant.name), key(action.name));
            // The device now is that participant, on the roster under the new name, with its ballot still counted once.
            const now = (await devices[action.device](`${base}/bootstrap`)).body.participant, after = await state();
            assert.equal(now.id, response.body.participant.id, 'the session follows the rename');
            assert.equal(now.submitted.byob, me.submitted.byob, 'the ballot follows the rename');
            assert.deepEqual(after.participants.filter(person => person.id === now.id).map(person => key(person.name)), [key(action.name)]);
            assert.equal(after.submittedCount, before.submittedCount, 'a rename never adds or drops a ballot');
          } else if (response.status !== 200) {
            // Refusals after closing say why; "name taken" is only for names on this round's roster.
            const earlier = (await nameKeys()).some(row => row.id !== me.id && row.name_key === key(action.name));
            assert.equal(response.body?.code, earlier ? 'rename_closed' : 'participant_not_entered', JSON.stringify(response.body));
          }
        } else if (action.kind === 'vote' && entered[action.device]) {
          await devices[action.device](`${base}/activities/byob/answer`, 'PUT', { ranking: [wine], revision: round.revision });
        } else if (action.kind.startsWith('stale-') && entered[action.device]) {
          const me = (await devices[action.device](`${base}/bootstrap`)).body.participant;
          const shown = entered[action.other] ? (await devices[action.other](`${base}/bootstrap`)).body.participant : null;
          if (!me || !shown || shown.id === me.id) continue;
          const snapshot = async () => (await local.db.prepare(`SELECT p.id,p.name,(SELECT count(*) FROM ${prefix}answers a WHERE a.participant_id=p.id) AS ballots FROM ${prefix}participants p ORDER BY p.id`).all()).results;
          const kept = await snapshot();
          const response = action.kind === 'stale-rename'
            ? await devices[action.device](`${base}/session`, 'PATCH', { name: action.name, expectedParticipantId: shown.id })
            : await devices[action.device](`${base}/activities/byob/answer`, 'PUT', { ranking: [wine], revision: round.revision, expectedParticipantId: shown.id });
          assert.equal(response.body?.code, 'participant_changed', JSON.stringify(response.body));
          assert.deepEqual(await snapshot(), kept, 'a refused request changes nothing');
        } else if (action.kind === 'open' || action.kind === 'close') {
          await host('/activities/byob/state', 'POST', { action: action.kind, revision: round.revision, expectedResultVisibility: round.resultVisibility });
        } else if (action.kind === 'reset') {
          const reset = await host('/activities/byob/reset', 'POST', { confirm: 'reset', expectedRevision: round.revision, expectedRosterRevision: before.rosterRevision, expectedSubmittedCount: before.submittedCount });
          if (reset.status === 200) {
            const after = await state();
            assert.deepEqual(after.participants, [], 'a reset clears the roster');
            assert.equal(after.submittedCount, 0, 'a reset clears submission marks');
            for (const [index, api] of devices.entries()) {
              if (entered[index]) assert.equal((await api(`${base}/bootstrap`)).body.participant, null, 'a reset ends participant sessions');
              entered[index] = false;
            }
          }
        }
        // After every step: one roster row per name (the schema enforces it; kept as a statement of the rule), and the host's
        // count matches the roster's marks.
        const after = await state();
        const keys = after.participants.map(person => key(person.name));
        assert.equal(new Set(keys).size, keys.length, `one roster row per name: ${keys}`);
        assert.equal(after.submittedCount, after.participants.filter(person => person.submitted?.byob).length);
      }
    }), runs(6));
  } finally { await local.mf.dispose(); }
});

// 909de48 — new passwords shorter than 8 characters were accepted on sign-up and reset; 873923a — and on the signed-in change.
test('every new password shorter than 8 characters is refused and every longer one passes the length rule', async () => {
  const local = await createApp({ bindings: { SUPERADMIN_EMAIL: OWNER } });
  try {
    let n = 0;
    await fc.assert(fc.asyncProperty(fc.string({ minLength: 1, maxLength: 12, unit: fc.constantFrom('a', 'Z', '7', ' ', '!', '와', 'é') }), async secret => {
      const api = client(local.mf), id = n++;
      // Each try comes from its own network so the sign-up limit never answers first.
      const signup = await api('/api/members/signup', 'POST', { email: `member${id}@example.test`, password: secret }, { headers: { 'CF-Connecting-IP': `198.51.100.${id % 250}`, 'X-Test': String(id) } });
      if (secret.length < 8) { assert.equal(signup.status, 400); assert.equal(signup.body.code, 'password_too_short'); return; }
      assert.notEqual(signup.body?.code, 'password_too_short');
      assert.equal(signup.status, 201, JSON.stringify(signup.body));
    }), runs(20));
    // The signed-in change applies the same rule to the new password only; each try uses a fresh member and network.
    await fc.assert(fc.asyncProperty(fc.string({ minLength: 1, maxLength: 12 }), async next => {
      const id = n++, net = { headers: { 'CF-Connecting-IP': `198.51.101.${id % 250}` } };
      const plain = client(local.mf); let csrf = '';
      const member = async (path, method, data) => {
        const response = await plain(path, method, data, { headers: { ...net.headers, ...(csrf ? { 'X-Member-CSRF': csrf } : {}) } });
        if (response.body && 'csrfToken' in response.body) csrf = response.body.csrfToken;
        return response;
      };
      assert.equal((await member('/api/members/signup', 'POST', { email: `change${id}@example.test`, password: 'Current-password-1' })).status, 201);
      const response = await member('/api/members/password', 'POST', { currentPassword: 'Current-password-1', newPassword: next });
      if (next.length < 8) assert.equal(response.body?.code, 'password_too_short');
      else assert.notEqual(response.body?.code, 'password_too_short', JSON.stringify(response.body));
    }), runs(20));
    // A reset link applies it too: the token is issued as the reset mail would carry it.
    const smtp = JSON.stringify({ secure: true, host: 'smtp.example.test', port: 465, user: 'synthetic', pass: 'synthetic', from: 'BYOB <noreply@example.test>' });
    const env = { DB: local.db, SUPERADMIN_EMAIL: OWNER, PUBLIC_ORIGIN: 'https://vote.test', SMTP_CONFIG: smtp, PASSWORD_VERIFIER: await local.mf.getDurableObjectNamespace('PASSWORD_VERIFIER') };
    await fc.assert(fc.asyncProperty(fc.string({ minLength: 1, maxLength: 12 }), async next => {
      const id = n++, address = `reset${id}@example.test`, net = { headers: { 'CF-Connecting-IP': `198.51.102.${id % 250}` } };
      assert.equal((await client(local.mf)('/api/members/signup', 'POST', { email: address, password: 'Current-password-1' }, net)).status, 201);
      let token;
      await requestPasswordReset(env, address, async (_env, notice) => { token = notice.token; });
      const response = await client(local.mf)('/api/members/password-reset/confirm', 'POST', { token, newPassword: next }, net);
      if (next.length < 8) assert.equal(response.body?.code, 'password_too_short');
      else assert.equal(response.status, 200, JSON.stringify(response.body));
    }), runs(20));
  } finally { await local.mf.dispose(); }
});

// 909de48 — eight wrong passwords from anywhere locked the member out for 15 minutes.
// Now each network gets 8 tries per address and only those count toward the address-wide 40.
test('wrong passwords from other networks cannot lock out a member while the address budget remains', async () => {
  const local = await createApp({ bindings: { SUPERADMIN_EMAIL: OWNER } });
  try {
    let n = 0;
    // Short bursts, long bursts across 7 networks (past the address-wide cap of 40), and long bursts from 2 networks
    // (past the per-network cap of 8), so both caps are reached.
    const net = fc.integer({ min: 0, max: 6 });
    const attemptsArb = fc.oneof(
      fc.array(net, { maxLength: 12 }),
      fc.array(net, { minLength: 45, maxLength: 70, size: 'max' }),
      fc.array(fc.integer({ min: 0, max: 1 }), { minLength: 12, maxLength: 24, size: 'max' }),
    );
    await fc.assert(fc.asyncProperty(attemptsArb, async attempts => {
      const window = Math.floor(Date.now() / 900000);
      const id = n++, address = `locked${id}@example.test`, secret = 'Correct-password-1';
      const net = network => ({ headers: { 'CF-Connecting-IP': `203.0.${id}.${network + 1}` } });
      assert.equal((await client(local.mf)('/api/members/signup', 'POST', { email: address, password: secret }, net(9))).status, 201);
      const used = new Map();
      for (const network of attempts) {
        const response = await client(local.mf)('/api/members/login', 'POST', { email: address, password: 'wrong-password' }, net(network));
        assert.ok([401, 429].includes(response.status), String(response.status));
        if (response.status === 401) used.set(network, (used.get(network) ?? 0) + 1);
      }
      // Limits count per 15-minute window; a run that crossed a window boundary may legitimately exceed them.
      const sameWindow = window === Math.floor(Date.now() / 900000);
      // Blocked tries do not use up the address budget: only the tries that were checked (401) count toward 40.
      if (sameWindow) for (const count of used.values()) assert.ok(count <= 8, `one network got ${count} checked tries`);
      const budget = [...used.values()].reduce((sum, count) => sum + count, 0);
      if (sameWindow) assert.ok(budget <= 40, `the address got ${budget} checked tries`);
      const member = await client(local.mf)('/api/members/login', 'POST', { email: address, password: secret }, net(8));
      if (budget < 40) assert.equal(member.status, 200, `locked out after ${attempts.length} wrong tries: ${JSON.stringify(member.body)}`);
    }), { ...runs(6),
      // Always also check the two decisive shapes: one network spent past its cap followed by tries from six others
      // (blocked tries must not use the address budget), and seven networks at their cap (the address-wide cap binds).
      examples: [
        [[...Array(12).fill(0), ...Array.from({ length: 35 }, (_, at) => 1 + at % 6)]],
        [Array.from({ length: 56 }, (_, at) => at % 7)],
      ],
      // A failing run of up to 70 tries is reported unshrunk: shrinking it replays every login and takes many minutes.
      endOnFailure: true });
  } finally { await local.mf.dispose(); }
});

// ccb1f0b (PR #1, squashed as 87861f3) — a malformed If-None-Match header reached R2's conditional read and failed the photo request.
test('any If-None-Match value gets the photo or a 304, never an error', async () => {
  const local = await createApp();
  try {
    const admin = client(local.mf);
    assert.equal((await admin('/api/admin/login', 'POST', { password: TEST_PASSWORD })).status, 200);
    const candidate = (await admin('/api/admin/candidates', 'POST', photo('Photo wine'))).body.candidate;
    assert.equal((await admin('/api/admin/activities/byob/state', 'POST', { action: 'open', revision: 0 })).status, 200);
    const etag = (await local.mf.dispatchFetch(`https://vote.test${candidate.photoUrl}`)).headers.get('etag');
    // [header, well-formed]: only a well-formed list that names the photo's tag must answer 304.
    const quoted = fc.string({ maxLength: 8 }).filter(text => !text.includes('"')).map(text => `"${text}"`);
    const header = fc.oneof(
      fc.string({ maxLength: 40 }).map(value => [value, false]),
      fc.constantFrom('*', etag, `W/${etag}`, `"a", ${etag}`).map(value => [value, true]),
      fc.constantFrom(etag.replaceAll('"', ''), '"', '""', ',', 'W/', `${etag},`, `""", ${etag}`).map(value => [value, false]),
      fc.array(fc.oneof(fc.constant(etag), quoted), { minLength: 1, maxLength: 3 }).map(tags => [tags.join(', '), true]),
    ).filter(([value]) => !/[\r\n\0]/.test(value));
    await fc.assert(fc.asyncProperty(header, async ([value, wellFormed]) => {
      const response = await local.mf.dispatchFetch(`https://vote.test${candidate.photoUrl}`, { headers: { 'If-None-Match': value } });
      await response.arrayBuffer();
      assert.ok([200, 304].includes(response.status), `${JSON.stringify(value)} → ${response.status}`);
      const tags = value.split(',').map(tag => tag.trim().replace(/^W\//, ''));
      if (wellFormed && (value === '*' || tags.includes(etag))) assert.equal(response.status, 304, value);
    }), runs(150));
  } finally { await local.mf.dispose(); }
});

// ccb1f0b (PR #1, squashed as 87861f3) — a 304 for a content-hashed script lost its year-long immutable caching, so browsers revalidated every load.
test('hashed scripts and styles stay immutable on 200 and 304; other files keep their own caching', async () => {
  const bundle = await build({ entryPoints: ['worker/index.ts'], bundle: true, write: false, format: 'esm', platform: 'node', external: ['node:*'], loader: { '.sql': 'text' } });
  const { default: worker } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
  const hash = fc.string({ minLength: 8, maxLength: 8, unit: fc.constantFrom(...'abcXYZ019_-') });
  const name = fc.string({ minLength: 1, maxLength: 10, unit: fc.constantFrom(...'abcxyz-_') });
  const hashed = fc.tuple(name, hash, fc.constantFrom('js', 'css')).map(([base, digest, ext]) => `/assets/${base}-${digest}.${ext}`);
  const plainName = fc.string({ minLength: 1, maxLength: 10, unit: fc.constantFrom(...'abcxyz') });
  // Near misses keep their own caching: no hash, a 7- or 9-character hash, another extension, a nested folder, a source map.
  const plain = fc.oneof(
    fc.tuple(fc.string({ minLength: 1, maxLength: 10, unit: fc.constantFrom(...'abcxyz') }), fc.constantFrom('js', 'css', 'png')).map(([base, ext]) => `/assets/${base}.${ext}`),
    fc.tuple(plainName, fc.oneof(fc.string({ minLength: 7, maxLength: 7, unit: fc.constantFrom(...'abcXYZ019') }), fc.string({ minLength: 9, maxLength: 9, unit: fc.constantFrom(...'abcXYZ019') })), fc.constantFrom('js', 'css')).map(([base, digest, ext]) => `/assets/${base}-${digest}.${ext}`),
    fc.tuple(plainName, hash, fc.constantFrom('png', 'map', 'js.map', 'svg')).map(([base, digest, ext]) => `/assets/${base}-${digest}.${ext}`),
    fc.tuple(plainName, hash, fc.constantFrom('js', 'css')).map(([base, digest, ext]) => `/assets/nested/${base}-${digest}.${ext}`),
    fc.constantFrom('/icon-192.png', '/favicon.ico'));
  await fc.assert(fc.asyncProperty(fc.oneof(hashed.map(path => [path, true]), plain.map(path => [path, false])), fc.constantFrom(200, 304), async ([path, immutable], status) => {
    const env = { SUPERADMIN_EMAIL: OWNER, DB: { prepare() { throw new Error('static files never query the database'); } }, ASSETS: { fetch: async () => new Response(status === 304 ? null : 'x', { status, headers: { 'Content-Type': path.endsWith('.css') ? 'text/css' : 'text/javascript', 'Cache-Control': 'public, max-age=0, must-revalidate' } }) } };
    const response = await worker.fetch(new Request(`https://vote.example.test${path}`), env);
    assert.equal(response.headers.get('Cache-Control'), immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate', `${path} ${status}`);
  }), runs(200));
});

test('only an unresolved send can explain a conflicting ballot version, even when rankings match', async () => {
  const bundle = await build({ entryPoints: ['src/forms.ts'], bundle: true, write: false, format: 'esm', platform: 'browser' });
  const { draftMatchesBallot } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
  const ranking = fc.shuffledSubarray(['a', 'b', 'c'], { minLength: 3 });
  fc.assert(fc.property(fc.option(ranking), fc.array(ranking, { maxLength: 6 }), ranking, (submittedRanking, unresolvedRankings, saved) => {
    const baseline = { submittedRanking, unresolvedRankings, submittedBallotVersion: 'confirmed' };
    const draft = { ...baseline, observedBallotVersion: 'observed' };
    assert.equal(draftMatchesBallot(draft, saved, 'observed'), true);
    assert.equal(draftMatchesBallot(draft, saved, 'confirmed'), true);
    const unresolved = unresolvedRankings.some(row => JSON.stringify(row) === JSON.stringify(saved));
    assert.equal(draftMatchesBallot(draft, saved, 'newer'), unresolved);
    assert.equal(draftMatchesBallot(baseline, saved, 'newer'), unresolved);
    assert.equal(draftMatchesBallot(draft, saved, undefined), unresolved || JSON.stringify(submittedRanking) === JSON.stringify(saved));
  }), runs(200));
});

test('pre-commit reads and reloads retain exactly the PUTs beyond this session’s last receipt', async () => {
  const bundle = await build({ entryPoints: ['src/forms.ts'], bundle: true, write: false, format: 'esm', platform: 'browser' });
  const { initialBallot, updateBallot } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
  const choice = fc.constantFrom('a', 'b', 'c');
  fc.assert(fc.property(fc.array(choice, { minLength: 1, maxLength: 8 }), choice, fc.array(fc.nat(8), { maxLength: 12 }), (votes, edit, reads) => {
    const puts = votes.map((_, i) => ({ id: 'submission-' + i, seq: i + 1 }));
    let state = initialBallot('session');
    for (const [i, vote] of votes.entries()) {
      state = updateBallot(state, { type: 'send', ranking: [vote], submission: puts[i] });
      state = updateBallot(state, { type: 'lost' });
    }
    state = updateBallot(state, { type: 'edit', ranking: [edit] });
    // Partial commits can skip earlier requests and several reads may return the same snapshot.
    for (const n of [0, ...reads.filter(n => n < votes.length).sort((a, b) => a - b), votes.length]) {
      const receipt = puts[n - 1] ?? null;
      const detail = { type: 'detail', ranking: [votes[n - 1] ?? 'a'], ballotVersion: 'v' + n,
        appliedSubmissionId: receipt?.id ?? null, sessionSubmission: receipt };
      const live = updateBallot(state, detail);
      const restored = updateBallot(initialBallot('session'), { ...detail, restore: structuredClone(state.draft) });
      for (const result of [live, restored]) {
        assert.deepEqual(result.attempts.map(put => put.submission), puts.slice(n));
        assert.deepEqual(result.draft?.ranking ?? result.confirmed.ranking, [edit]);
        if (n < votes.length) assert.ok(result.draft);
      }
      state = restored;
    }
  }), runs(200));
});

test('any arrival order of two same-name sessions, duplicate deliveries and a legacy vote respects each session’s sequence', async () => {
  const { mf } = await createApp({ bindings: { SUPERADMIN_EMAIL: OWNER } });
  try {
    const owner = await ownerClient(mf);
    const created = await owner('/api/members/polls', 'POST', { title: 'Ballot order', requestId: 'ballot-order-poll' });
    const base = '/v/' + created.body.poll.slug + '/api';
    const wines = [];
    for (const name of ['A', 'B']) {
      const added = await owner(base + '/admin/candidates', 'POST', { name, requestId: 'wine-order-' + name, revision: 0 });
      wines.push(added.body.candidate.id);
    }
    assert.equal((await owner(base + '/admin/activities/byob/state', 'POST', { action: 'open', revision: 0 })).status, 200);
    const deliveries = fc.shuffledSubarray([0, 1, 2, 3, 4, 5, 4, 1, -1], { minLength: 9 });
    let round = 0;
    await fc.assert(fc.asyncProperty(deliveries, fc.integer({ min: 10, max: 1_000_000 }), async (order, offset) => {
      const devices = [client(mf), client(mf)], name = 'Guest ' + ++round;
      for (const device of devices) assert.equal((await device(base + '/session', 'POST', { name })).status, 200);
      const last = [null, null];
      let current;
      for (const i of order) {
        const who = i > 2 ? 1 : 0;
        const submission = i < 0 ? null : { id: 'submission-' + i, seq: who ? i - 2 : offset + i };
        const ranking = i % 2 ? wines : wines.toReversed();
        const headers = submission ? { 'X-Ballot-Submission-Id': submission.id, 'X-Ballot-Sequence': String(submission.seq) } : {};
        const response = await devices[who](base + '/activities/byob/answer', 'PUT', { ranking, revision: 0 }, { headers });
        assert.equal(response.status, 200);
        if (!submission || submission.seq > (last[who]?.seq ?? 0)) {
          if (submission) last[who] = submission;
          current = { ranking, id: submission?.id ?? null };
        }
        assert.equal(response.body.ok, current.id === (submission?.id ?? null));
        assert.equal(response.body.appliedSubmissionId, current.id);
        assert.deepEqual(response.body.sessionSubmission, last[who]);
        const other = (await devices[1 - who](base + '/activities/byob')).body;
        assert.deepEqual(other.mine, { ranking: current.ranking });
        assert.equal(other.appliedSubmissionId, current.id);
        assert.deepEqual(other.sessionSubmission, last[1 - who]);
      }
    }), runs(16));
  } finally { await mf.dispose(); }
});

test('ballot interleavings preserve the latest edit, truthful submission status and session isolation', async t => {
  const { environment, open, named, ranking, settle, submit, sentSubmission } = await import('./participant-harness.mjs');
  let now = 100000;
  t.mock.method(Date, 'now', () => now);
  const step = fc.constantFrom('edit a', 'edit b', 'edit c', 'edit b', 'send', 'send', 'commit', 'commit oldest',
    'ack', 'lose', 'reject', 'poll', 'poll failure', 'read poll', 'deliver poll', 'start detail', 'read detail',
    'detail', 'detail', 'detail failure', 'other a', 'other b', 'other c', 'reload', 'close', 'reopen', 'login');
  const prefix = fc.constantFrom([], ['edit b', 'other c', 'detail'], ['edit b', 'send', 'lose', 'edit c', 'login'],
    ['start detail', 'read poll', 'other b', 'detail', 'deliver poll', 'edit c', 'detail'],
    ['edit b', 'send', 'lose', 'edit c', 'commit', 'reload'],
    ['edit b', 'send', 'lose', 'edit a', 'read detail', 'commit', 'detail', 'reload'],
    ['edit b', 'send', 'lose', 'edit c', 'send', 'commit', 'ack', 'commit oldest'],
    ['edit b', 'send', 'commit', 'other a', 'poll', 'poll failure', 'ack', 'edit c'],
    ['edit b', 'send', 'commit', 'other a', 'poll', 'poll failure', 'ack', 'edit b', 'send', 'reject', 'reload'],
    ['edit b', 'poll failure', 'send', 'commit', 'ack', 'edit a', 'send', 'close', 'reject', 'reopen'],
    ['other c', 'detail failure', 'edit b'], ['edit b', 'read detail', 'other c', 'detail']);
  const methods = { winner: 'SingleWineBallot', custom: 'CustomRankBallot', full: 'RankedBallot' };
  async function runSchedule(method, steps) {
    const order = id => ({ a: ['a', 'b', 'c'], b: ['b', 'c', 'a'], c: ['c', 'a', 'b'] })[id]
      .slice(0, method === 'winner' ? 1 : method === 'custom' ? 2 : 3);
    const env = environment(method, order('a'), { ordered: true }), { state } = env;
    const original = fetch;
    const snapshot = (choice, version) => ({ choice, version, token: state.ballotVersion,
      applied: state.participant.appliedSubmissionId, seq: state.participant.sessionSubmission?.seq ?? 0 });
    let server = snapshot('a', 0), sessions = 0, changes = 0;
    const invalidate = () => { state.participant.detailVersion = 'detail-' + ++changes; };
    invalidate();

    // Only supersession uses commit order. Conflicts depend on delivered opaque tokens.
    let confirmed = server, seen = 0, awaiting = false, conflict = false, intent, restoring = true;
    const uncertain = new Map(), delivered = new Set();
    let issued = 0;
    const remember = (choice, sending = false) => {
      const pending = uncertain.size || awaiting || conflict;
      intent = !sending && !pending && choice === confirmed.choice ? null
        : { choice, active: !sending && !pending, seen, possible: new Set(uncertain.keys()), key: state.participant.draftSessionKey };
    };
    const confirm = ballot => {
      seen = Math.max(seen, ballot.version);
      delivered.add(ballot.token);
      confirmed = ballot; awaiting = conflict = false;
      for (const [id, seq] of uncertain) if (seq <= ballot.seq) uncertain.delete(id);
      if (intent) {
        const superseded = ballot.version > intent.seen && !intent.possible.has(ballot.applied);
        if (!uncertain.size && (intent.choice === ballot.choice || (superseded && (restoring || !intent.active)))) intent = null;
        else remember(intent.choice);
      }
      restoring = false;
    };

    const writes = [];
    let app, request, saving, hold, poll, detail, lastDetailVersion;
    const discardDetail = () => {
      detail?.resolve(Response.json({ error: 'cancelled' }, { status: 503 }));
      detail = null;
    };
    globalThis.fetch = async (path, init) => {
      if (init.method === 'PUT') {
        request = { path, init, known: new Set(delivered), polls: [], ...Promise.withResolvers() };
        return request.promise;
      }
      if (path.endsWith('/activities/byob')) {
        detail = { path, init, since: lastDetailVersion, ...Promise.withResolvers() };
        return detail.promise;
      }
      const ballot = server, status = state.activity.status, version = state.participant.detailVersion, gate = hold;
      const reply = await original(path, init);
      if (gate) await gate.promise;
      if (reply.ok) {
        seen = Math.max(seen, ballot.version); lastDetailVersion = version;
        delivered.add(ballot.token); request?.polls.push(ballot.token);
        awaiting = false; conflict = ballot.token !== confirmed.token;
        if (status === 'closed') { restoring = true; discardDetail(); }
      }
      return reply;
    };
    const render = async () => { app.render(); await settle(); app.render(); };
    const deliverPoll = async () => {
      if (!poll) return;
      poll.resolve(); await poll.done; poll = null;
    };
    const readDetail = async action => {
      if (!detail) return;
      if (!detail.reply) {
        state.detailFailure = action === 'detail failure';
        detail.snapshot = server;
        detail.reply = await original(detail.path, detail.init);
      }
      if (action === 'read detail') return;
      if (detail.reply.ok && detail.since === lastDetailVersion) confirm(detail.snapshot);
      detail.resolve(detail.reply); detail = null;
      await settle();
    };
    const deliver = async kind => {
      if (kind === 'lose') {
        uncertain.set(request.submission.id, request.submission.seq); intent.possible.add(request.submission.id);
        request.reject(new Error('lost reply'));
      } else if (kind === 'ack' && request.superseded) {
        intent.seen = request.committed.version;
        confirm(request.committed);
        request.resolve(request.reply);
      } else if (kind === 'ack') {
        uncertain.clear();
        confirmed = request.committed; seen = Math.max(seen, confirmed.version);
        delivered.add(confirmed.token);
        conflict = false;
        for (const token of request.polls) {
          if (token === confirmed.token) conflict = false;
          else if (!request.known.has(token)) conflict = true;
        }
        awaiting = true; intent = null;
        request.resolve(request.reply);
      } else {
        assert.equal(writes.pop(), request);
        intent.active = !uncertain.size;
        if (intent.active && intent.choice === confirmed.choice && !conflict) intent = null;
        request.resolve(Response.json({ error: '마감', code: 'activity_closed' }, { status: 409 }));
      }
      await saving; request = null;
    };
    try {
      app = await open(); await readDetail('detail');
      for (const action of [...steps, 'reopen', 'reload', 'detail']) {
        now += 31000;
        if (action.startsWith('edit') && !restoring && !request) {
          const choice = action.at(-1), props = named(app.render().tree, methods[method]).props;
          remember(choice);
          if (method === 'winner') props.onSelect(choice);
          else order(choice).forEach((id, place) => method === 'custom' ? props.onSelect(id, place) : props.onMove(id, place));
        } else if (action === 'send' && !restoring && !request) {
          const choice = intent?.choice ?? confirmed.choice;
          remember(choice, true);
          saving = submit(app); discardDetail(); await settle();
          const body = JSON.parse(request.init.body);
          assert.deepEqual(body.ranking, order(choice));
          assert.equal(body.expectedDraftSessionKey, intent.key);
          request.submission = sentSubmission(request.init);
          const { id, seq } = request.submission;
          if (uncertain.has(id)) assert.equal(seq, uncertain.get(id));
          else { assert.ok(seq > issued); issued = seq; }
          request.choice = choice;
          writes.push(request);
        } else if ((action === 'commit' || action === 'commit oldest') && writes.length && state.activity.status === 'open') {
          const write = action === 'commit oldest' ? writes.shift() : writes.pop();
          write.reply = await original(write.path, write.init);
          assert.equal(write.reply.status, 200);
          if (write.submission.seq > server.seq) {
            server = snapshot(write.choice, server.version + 1);
            assert.equal(server.applied, write.submission.id);
            invalidate();
          } else {
            write.superseded = write.submission.id !== server.applied;
            assert.equal(state.ballotVersion, server.token);
            assert.deepEqual(state.saved, order(server.choice));
          }
          write.committed = server;
        } else if ((action === 'ack' && request?.committed && !poll) || (action === 'reject' && request && !request.committed) || (action === 'lose' && request)) {
          await deliver(action);
        } else if (action.startsWith('other') && state.activity.status === 'open') {
          const choice = action.at(-1);
          state.saved = order(choice); server = snapshot(choice, server.version + 1); invalidate();
        } else if (action === 'close' || action === 'reopen') {
          state.activity.status = action === 'close' ? 'closed' : 'open';
        } else if (action === 'reload' || action === 'login') {
          if (request) await deliver('lose');
          await deliverPoll(); discardDetail();
          state.bootstrapFailure = false; restoring = true;
          if (action === 'reload') { app.close(); app = await open(); }
          else {
            state.participant.draftSessionKey = (++sessions).toString(16).padStart(64, '0');
            state.participant.sessionSubmission = null; server = { ...server, seq: 0 }; issued = 0;
            intent = null; writes.length = 0; uncertain.clear(); delivered.clear();
            await env.poll();
            // Check before a matching detail can mask a leaked draft or PUT from the old session.
            const session = named(app.render().appTree, 'RankedVote').props.ballot.current;
            assert.equal(session.draft, null);
            assert.deepEqual(session.attempts, []);
          }
          await readDetail('detail');
        } else if (action === 'read poll' && !poll) {
          state.bootstrapFailure = false; hold = Promise.withResolvers();
          poll = { ...hold, done: env.poll() }; hold = null;
        } else if (action === 'deliver poll') await deliverPoll();
        else if (!poll && (action === 'poll' || action === 'poll failure')) {
          state.bootstrapFailure = action === 'poll failure';
          await env.poll();
        } else if (action.includes('detail')) {
          if (!detail && !poll) {
            state.bootstrapFailure = false; invalidate(); await env.poll(); await render();
          }
          if (action !== 'start detail') await readDetail(action);
        }
        await render();
        if (restoring) {
          assert.equal(named(app.render().tree, methods[method]), undefined, 'wait for detail in this session');
          continue;
        }
        if (intent) assert.equal(intent.key, state.participant.draftSessionKey);
        assert.deepEqual(ranking(app, method), order(intent?.choice ?? confirmed.choice), action);
        if (intent) assert.doesNotMatch(JSON.stringify(app.render().tree), /제출 완료|투표를 저장했습니다/);
      }
      return { saved: state.saved, selected: ranking(app, method) };
    } finally {
      if (request) await deliver('lose');
      await deliverPoll(); discardDetail();
      app?.close(); env.restore();
    }
  }

  for (const method of Object.keys(methods)) await t.test(method + ': a matching poll resolves an earlier conflict before the ACK', async () => {
    const result = await runSchedule(method, ['send', 'other b', 'poll', 'commit', 'poll', 'poll failure', 'ack',
      'send', 'reject', 'other c', 'detail']);
    assert.equal(result.saved[0], 'c');
    assert.deepEqual(result.selected, result.saved);
  });

  await t.test('the same delivered evidence preserves the retry in either hidden commit order', async () => {
    for (const order of [['other b', 'poll', 'commit'], ['commit', 'other b', 'poll']]) {
      const result = await runSchedule('winner', ['send', ...order, 'poll failure', 'ack', 'send', 'reject', 'other c', 'detail']);
      assert.deepEqual(result, { saved: ['c'], selected: ['a'] });
    }
  });

  await t.test('two lost responses cannot let the first PUT replace the second or the newest edit', async () => {
    const result = await runSchedule('winner', ['edit b', 'send', 'lose', 'edit c', 'send', 'commit', 'lose',
      'edit a', 'commit oldest', 'reload']);
    assert.deepEqual(result, { saved: ['c'], selected: ['a'] });
  });

  await t.test('a late PUT cannot replace a confirmed vote', async () => {
    const result = await runSchedule('winner', ['edit b', 'send', 'lose', 'edit c', 'send', 'commit', 'ack', 'commit oldest']);
    assert.deepEqual(result, { saved: ['c'], selected: ['c'] });
  });

  for (const [name, schedule] of [
    ['after a rejected retry', ['send', 'reject', 'commit']],
    ['before a retry is rejected', ['send', 'commit oldest', 'reject']],
    ['after a pre-commit detail snapshot is applied', ['read detail', 'detail', 'commit']],
    ['between reading and applying a detail snapshot', ['read detail', 'commit', 'detail']],
    ['after a discarded detail snapshot', ['read detail', 'other a', 'poll', 'detail', 'commit']],
    ['before a stale detail snapshot is discarded', ['read detail', 'commit', 'poll', 'detail']],
  ]) await t.test('a lost PUT can still commit ' + name, async () => {
    const result = await runSchedule('winner', ['edit b', 'send', 'lose', 'edit c', ...schedule]);
    assert.deepEqual(result, { saved: ['b'], selected: ['c'] });
  });
  const property = fc.asyncProperty(fc.constantFrom(...Object.keys(methods)), prefix,
    fc.array(step, { minLength: 24, maxLength: 64 }), async (method, start, steps) => {
      await runSchedule(method, [...start, ...steps]);
    });
  const options = runs(400);
  const seeds = process.env.FC_SEED ? [options.seed] : [options.seed, 220499, 54614, 69464];
  for (const seed of seeds) await t.test('FC_SEED=' + seed, () => fc.assert(property, { ...options, seed }));
});

test('any candidate change invalidates both reset confirmations, even when the list returns to its old contents', async () => {
  const local = await createApp({ bindings: { SUPERADMIN_EMAIL: OWNER } });
  try {
    const owner = await ownerClient(local.mf);
    const changes = ['insert', 'delete', 'name', 'description', 'photo', 'reorder'];
    let poll = 0;
    await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom(...changes), { minLength: 1, maxLength: 5 }), async steps => {
      const created = await owner('/api/members/polls', 'POST', { title: 'Reset', requestId: `reset-poll-${poll++}` });
      assert.equal(created.status, 201);
      const base = `/v/${created.body.poll.slug}/api`;
      const host = (path, method, data) => owner(base + '/admin' + path, method, data);
      const state = async () => (await host('/state')).body;
      const add = () => host('/candidates', 'POST', { name: 'Wine', requestId: crypto.randomUUID(), revision: 0 });
      assert.equal((await client(local.mf)(base + '/session', 'POST', { name: 'Guest' })).status, 200);
      for (let i = 0; i <= steps.length; i++) assert.equal((await add()).status, 200);
      const seen = await state();
      let current = seen;
      for (const change of steps) {
        const wine = current.candidates[0], path = '/candidates/' + wine.id;
        let response;
        if (change === 'insert') response = await add();
        if (change === 'delete') response = await host(path, 'DELETE', { revision: 0 });
        if (change === 'name') response = await host(path, 'PATCH', { revision: 0, name: wine.name + '!' });
        if (change === 'description') response = await host('/candidates/names', 'PUT', { revision: 0, names: [{ id: wine.id, name: wine.name, description: wine.description + '!' }] });
        if (change === 'photo') {
          const form = photo(); form.set('revision', '0'); form.set('expectedPhotoUrl', wine.photoUrl ?? '');
          response = await host(path + '/photo', 'PUT', form);
        }
        if (change === 'reorder') response = await host('/candidates/order', 'PUT', { revision: 0, ids: current.candidates.map(w => w.id).reverse() });
        assert.equal(response.status, 200, JSON.stringify(response.body));
        const next = await state();
        assert.ok(next.candidateVersion > current.candidateVersion, change);
        current = next;
      }
      const expected = { expectedCandidateCount: seen.candidates.length, expectedCandidateVersion: seen.candidateVersion };
      for (const [path, fields] of [
        ['/candidates/reset', { confirm: 'reset-wines', revision: 0 }],
        ['/reset-all', { confirm: 'reset-all', expectedRevision: 0, expectedRosterRevision: seen.rosterRevision, expectedSubmittedCount: seen.submittedCount }]
      ]) {
        const response = await host(path, 'POST', { ...fields, ...expected });
        assert.equal(response.status, 409); assert.equal(response.body.code, 'candidate_list_changed');
        assert.deepEqual(await state(), current, path);
      }
    }), { ...runs(12), examples: [...changes.map(change => [[change]]), [['delete', 'insert']], [['reorder', 'reorder']]] });
  } finally { await local.mf.dispose(); }
});

// 909de48 — resetting the wine registration dropped the host's result audience back to "private".
// For any audience choices, wines, opens and resets: a reset keeps the last saved audience, and a refused reset changes nothing.
// (The later fixes f9b46a5 / f80429a are about a setting saved while a reset runs; that race is covered in result-audience.test.mjs.)
test('a wine registration reset keeps the chosen result audience', async () => {
  const local = await createApp({ bindings: { SUPERADMIN_EMAIL: OWNER } });
  try {
    const owner = await ownerClient(local.mf);
    const step = fc.oneof(
      fc.record({ kind: fc.constant('audience'), visibility: fc.constantFrom('private', 'participants', 'public') }),
      fc.record({ kind: fc.constant('wine') }),
      fc.record({ kind: fc.constant('reset'), stale: fc.boolean({ trueBias: 0.2 }) }),
      fc.record({ kind: fc.constant('open') }),
    );
    let poll = 0;
    await fc.assert(fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 10 }), async steps => {
      const created = await owner('/api/members/polls', 'POST', { title: `Audience poll ${poll}`, requestId: `audience-poll-${poll++}` });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const base = `/v/${created.body.poll.slug}/api`, prefix = `m_${created.body.poll.slug}_`;
      const host = (path, method, data) => owner(`${base}/admin${path}`, method, data);
      const round = async () => (await host('/state')).body.activities[0];
      const stored = async () => ({
        activity: await local.db.prepare(`SELECT result_visibility,publish_on_close,published,status,revision,candidate_version FROM ${prefix}activities WHERE id='byob'`).first(),
        wines: (await local.db.prepare(`SELECT id FROM ${prefix}candidates ORDER BY id`).all()).results,
      });
      let saved = 'private', wines = 0;
      for (const action of steps) {
        const current = await round();
        if (action.kind === 'audience') {
          const response = await host('/settings', 'PATCH', { activities: [{ id: 'byob', revision: current.revision, resultVisibility: action.visibility, expectedStatus: current.status, expectedResultVisibility: current.resultVisibility }] });
          if (response.status === 200) saved = action.visibility;
        } else if (action.kind === 'wine') {
          await host('/candidates', 'POST', { name: 'Wine', requestId: `audience-wine-${poll}-${wines++}`, revision: current.revision });
        } else if (action.kind === 'open') {
          await host('/activities/byob/state', 'POST', { action: 'open', revision: current.revision });
        } else {
          const before = await stored();
          const reset = await host('/candidates/reset', 'POST', { confirm: 'reset-wines', expectedCandidateCount: before.wines.length, expectedCandidateVersion: before.activity.candidate_version, revision: current.revision - (action.stale ? 1 : 0) });
          if (reset.status === 200) {
            assert.equal((await round()).resultVisibility, saved, 'the reset kept the saved audience');
            assert.equal((await stored()).activity.publish_on_close, Number(saved !== 'private'), 'and its publishing on close');
          } else {
            assert.deepEqual(await stored(), before, `a refused reset (${reset.body?.code}) changed nothing`);
          }
        }
      }
    }), { ...runs(12), examples: [[[{ kind: 'audience', visibility: 'public' }, { kind: 'wine' }, { kind: 'reset', stale: false }]]] });
  } finally { await local.mf.dispose(); }
});
