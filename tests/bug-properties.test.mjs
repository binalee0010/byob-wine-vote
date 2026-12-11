// Property-based regression tests: each block restates a bug that was fixed in this repository as a
// property over generated inputs, so the whole class of inputs is checked instead of the one example
// that exposed it. The commit that fixed each bug is named above its test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import fc from 'fast-check';
import { client, createApp, photo, TEST_PASSWORD } from './harness.mjs';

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
      { weight: 3, arbitrary: fc.record({ kind: fc.constantFrom('open', 'close', 'reset') }) },
    );
    // Some runs start with names that a reset then leaves behind, the situation the rename fixes were about.
    const earlierRound = [{ kind: 'enter', device: 0, name: 'Minsu' }, { kind: 'enter', device: 1, name: 'Jin' }, { kind: 'open' }, { kind: 'vote', device: 0 }, { kind: 'close' }, { kind: 'reset' }];
    // A third also leave a voter in a closed round, where moving a ballot to a left-behind name is refused.
    const closedVoter = [...earlierRound, { kind: 'enter', device: 2, name: 'Ara' }, { kind: 'open' }, { kind: 'vote', device: 2 }, { kind: 'close' }];
    const session = fc.tuple(fc.constantFrom([], earlierRound, closedVoter), fc.array(step, { minLength: 3, maxLength: 12 })).map(([start, steps]) => [...start, ...steps]);
    let poll = 0;
    await fc.assert(fc.asyncProperty(session, async steps => {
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
          } else if (response.status !== 200) {
            // Refusals after closing say why; "name taken" is only for names on this round's roster.
            const earlier = (await nameKeys()).some(row => row.id !== me.id && row.name_key === key(action.name));
            assert.equal(response.body?.code, earlier ? 'rename_closed' : 'participant_not_entered', JSON.stringify(response.body));
          }
        } else if (action.kind === 'vote' && entered[action.device]) {
          await devices[action.device](`${base}/activities/byob/answer`, 'PUT', { ranking: [wine], revision: round.revision });
        } else if (action.kind === 'open' || action.kind === 'close') {
          await host('/activities/byob/state', 'POST', { action: action.kind, revision: round.revision });
        } else if (action.kind === 'reset') {
          const reset = await host('/activities/byob/reset', 'POST', { confirm: 'reset', expectedRevision: round.revision });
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
        // After every step: one roster row per name, and ballots never outnumber the people on the roster.
        const after = await state();
        const keys = after.participants.map(person => key(person.name));
        assert.equal(new Set(keys).size, keys.length, `one roster row per name: ${keys}`);
        assert.equal(after.submittedCount, after.participants.filter(person => person.submitted?.byob).length);
        const ballots = (await local.db.prepare(`SELECT p.name_key FROM ${prefix}answers a JOIN ${prefix}participants p ON p.id=a.participant_id WHERE a.activity_id='byob'`).all()).results;
        assert.equal(new Set(ballots.map(row => row.name_key)).size, ballots.length, 'at most one ballot per name');
        assert.ok(ballots.length <= Math.max(after.participants.length, after.submittedCount));
      }
    }), runs(30));
  } finally { await local.mf.dispose(); }
});

// 873923a / 909de48 — new passwords shorter than 8 characters were accepted on sign-up, reset or change.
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
    }), runs(40));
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
    }), runs(30));
  } finally { await local.mf.dispose(); }
});

// 909de48 — eight wrong passwords from anywhere locked the member out for 15 minutes.
// Now each network gets 8 tries per address and only those count toward the address-wide 40.
test('wrong passwords from other networks cannot lock out a member while the address budget remains', async () => {
  const local = await createApp({ bindings: { SUPERADMIN_EMAIL: OWNER } });
  try {
    let n = 0;
    await fc.assert(fc.asyncProperty(fc.array(fc.integer({ min: 0, max: 3 }), { maxLength: 30 }), async attempts => {
      const id = n++, address = `locked${id}@example.test`, secret = 'Correct-password-1';
      const net = network => ({ headers: { 'CF-Connecting-IP': `203.0.${id}.${network + 1}` } });
      assert.equal((await client(local.mf)('/api/members/signup', 'POST', { email: address, password: secret }, net(9))).status, 201);
      const used = new Map();
      for (const network of attempts) {
        const response = await client(local.mf)('/api/members/login', 'POST', { email: address, password: 'wrong-password' }, net(network));
        assert.ok([401, 429].includes(response.status), String(response.status));
        if (response.status === 401) used.set(network, (used.get(network) ?? 0) + 1);
      }
      const budget = [...used.values()].reduce((sum, count) => sum + count, 0);
      if (budget >= 40) return;
      const member = await client(local.mf)('/api/members/login', 'POST', { email: address, password: secret }, net(8));
      assert.equal(member.status, 200, `locked out after ${attempts.length} wrong tries: ${JSON.stringify(member.body)}`);
    }), runs(12));
  } finally { await local.mf.dispose(); }
});

// ccb1f0b — a malformed If-None-Match header reached R2's conditional read and failed the photo request.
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

// ccb1f0b — a 304 for a content-hashed script lost its year-long immutable caching, so browsers revalidated every load.
test('hashed scripts and styles stay immutable on 200 and 304; other files keep their own caching', async () => {
  const bundle = await build({ entryPoints: ['worker/index.ts'], bundle: true, write: false, format: 'esm', platform: 'node', external: ['node:*'], loader: { '.sql': 'text' } });
  const { default: worker } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
  const hash = fc.string({ minLength: 8, maxLength: 8, unit: fc.constantFrom(...'abcXYZ019_-') });
  const name = fc.string({ minLength: 1, maxLength: 10, unit: fc.constantFrom(...'abcxyz-_') });
  const hashed = fc.tuple(name, hash, fc.constantFrom('js', 'css')).map(([base, digest, ext]) => `/assets/${base}-${digest}.${ext}`);
  const plain = fc.oneof(fc.tuple(fc.string({ minLength: 1, maxLength: 10, unit: fc.constantFrom(...'abcxyz') }), fc.constantFrom('js', 'css', 'png')).map(([base, ext]) => `/assets/${base}.${ext}`), fc.constantFrom('/icon-192.png', '/favicon.ico'));
  await fc.assert(fc.asyncProperty(fc.oneof(hashed.map(path => [path, true]), plain.map(path => [path, false])), fc.constantFrom(200, 304), async ([path, immutable], status) => {
    const env = { SUPERADMIN_EMAIL: OWNER, DB: { prepare() { throw new Error('static files never query the database'); } }, ASSETS: { fetch: async () => new Response(status === 304 ? null : 'x', { status, headers: { 'Content-Type': path.endsWith('.css') ? 'text/css' : 'text/javascript', 'Cache-Control': 'public, max-age=0, must-revalidate' } }) } };
    const response = await worker.fetch(new Request(`https://vote.example.test${path}`), env);
    assert.equal(response.headers.get('Cache-Control'), immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate', `${path} ${status}`);
  }), runs(200));
});
