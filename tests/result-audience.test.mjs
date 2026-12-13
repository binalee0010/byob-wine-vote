import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';
import { createApp, client, dumpPoll, TEST_PASSWORD, photo, PNG } from './harness.mjs';

const state = async admin => (await admin('/api/admin/state')).body;
const scope = async (admin, resultVisibility, revision = 0) => {
  const seen = (await state(admin)).activities[0];
  return admin('/api/admin/settings', 'PATCH', { activities: [{ id: 'byob', revision, resultVisibility, expectedStatus: seen.status, expectedResultVisibility: seen.resultVisibility }] });
};
const change = async (admin, action, revision = 0) => admin('/api/admin/activities/byob/state', 'POST',
  { action, revision, expectedResultVisibility: action === 'close' ? (await state(admin)).activities[0].resultVisibility : undefined });

test('closing and saving an audience both require the state the host confirmed', async () => {
  const { mf } = await createApp();
  try {
    const admin = client(mf);
    await admin('/api/admin/login', 'POST', { password: TEST_PASSWORD });
    await admin('/api/admin/candidates', 'POST', photo());
    assert.equal((await change(admin, 'open')).status, 200);
    const close = expectedResultVisibility => admin('/api/admin/activities/byob/state', 'POST', { action: 'close', revision: 0, expectedResultVisibility });
    const save = expectedResultVisibility => admin('/api/admin/settings', 'PATCH', { event: { memo: 'stale edit' },
      activities: [{ id: 'byob', revision: 0, resultVisibility: 'public', expectedStatus: 'open', expectedResultVisibility }] });
    const oldClose = await close(), oldSave = await admin('/api/admin/settings', 'PATCH',
      { activities: [{ id: 'byob', revision: 0, resultVisibility: 'public' }] });
    for (const response of [oldClose, oldSave]) {
      assert.equal(response.status, 400); assert.match(response.body.error, /새로고침/);
    }
    for (const response of [await close(null), await save()]) {
      assert.equal(response.status, 400); assert.doesNotMatch(response.body.error, /새로고침/);
    }
    assert.equal((await scope(admin, 'participants')).status, 200);
    const open = await state(admin);
    assert.equal((await close('private')).status, 409);
    assert.equal((await save('private')).status, 409);
    assert.deepEqual(await state(admin), open);
    await scope(admin, 'private');
    assert.equal((await close('private')).status, 200);
    const closed = await state(admin);
    assert.equal((await save('private')).status, 409);
    assert.deepEqual(await state(admin), closed);
    assert.equal((await client(mf)('/api/results/byob')).status, 403);
    assert.equal((await change(admin, 'open')).status, 200);
  } finally { await mf.dispose(); }
});

for (const legacy of [false, true]) test(`three result audiences enforce current-round entry, revocation, closed login and photo access (${legacy ? 'legacy' : 'fresh'})`, async () => {
  const local = await createApp({ legacy });
  try {
    const admin = client(local.mf), voter = client(local.mf), entrant = client(local.mf), anon = client(local.mf);
    assert.equal((await admin('/api/admin/login', 'POST', { password: TEST_PASSWORD })).status, 200);
    assert.equal((await state(admin)).activities[0].resultVisibility, 'private');
    const uploaded = await admin('/api/admin/candidates', 'POST', photo('Private wine')); assert.equal(uploaded.status, 200);
    const wine = uploaded.body.candidate;
    assert.equal((await anon(wine.photoUrl)).status, 403);
    assert.equal((await scope(admin, 'all')).status, 400);
    const voted = await voter('/api/session', 'POST', { name: 'Voter' });
    const entered = await entrant('/api/session', 'POST', { name: 'Entered without submitting' });
    assert.equal(voted.status, 200); assert.equal(entered.status, 200);
    await local.db.prepare("INSERT INTO participants VALUES('pre-registered','Never entered','never entered')").run();
    assert.equal((await scope(admin, 'participants')).status, 200);
    let bootstrap = await anon('/api/bootstrap');
    assert.equal(bootstrap.body.activities[0].resultVisibility, 'participants'); assert.equal(bootstrap.body.activities[0].published, false);
    for (const api of [anon, voter, entrant]) assert.equal((await api('/api/results/byob')).body.code, 'results_unpublished');
    assert.equal((await change(admin, 'open')).status, 200);
    assert.equal((await anon(wine.photoUrl)).status, 200);
    assert.equal((await voter('/api/activities/byob/answer', 'PUT', { ranking: [wine.id], revision: 0 })).status, 200);
    assert.equal((await entrant('/api/results/byob')).status, 403);
    assert.equal((await change(admin, 'close')).status, 200);
    bootstrap = await anon('/api/bootstrap');
    assert.equal(bootstrap.body.activities[0].published, true); assert.equal(bootstrap.body.activities[0].resultVisibility, 'participants');
    assert.equal(bootstrap.body.participant, null); assert.equal(Object.hasOwn(bootstrap.body, 'participants'), false);
    assert.equal((await anon('/api/results/byob')).body.code, 'participant_required');
    assert.equal((await anon(wine.photoUrl)).status, 403);
    const result = await entrant('/api/results/byob'); assert.equal(result.status, 200);
    assert.equal(result.body.participantId, entered.body.participant.id); assert.equal(result.body.rows[0].points, 1);
    assert.equal(JSON.stringify(result.body).includes(voted.body.participant.id), false);
    assert.equal(JSON.stringify(result.body).includes('Voter'), false);
    assert.equal((await voter('/api/results/byob')).status, 200);
    assert.equal((await entrant(wine.photoUrl)).status, 200);
    const rejoined = client(local.mf); assert.equal((await rejoined('/api/session', 'POST', { name: 'entered WITHOUT submitting' })).status, 200);
    assert.equal((await rejoined('/api/results/byob')).status, 200);
    const beforeParticipants = (await local.db.prepare('SELECT * FROM participants ORDER BY id').all()).results;
    for (const name of ['New after close', 'Never entered']) assert.equal((await anon('/api/session', 'POST', { name })).body.code, 'participant_not_entered');
    assert.deepEqual((await local.db.prepare('SELECT * FROM participants ORDER BY id').all()).results, beforeParticipants);
    assert.equal((await anon('/api/bootstrap')).body.participant, null);
    await local.db.prepare('UPDATE sessions SET expires_at=0 WHERE participant_id=?').bind(entered.body.participant.id).run();
    assert.equal((await entrant('/api/results/byob')).body.code, 'participant_required');
    assert.equal((await entrant(wine.photoUrl)).status, 403);
    assert.equal((await entrant('/api/session', 'POST', { name: 'Entered without submitting' })).status, 200);
    assert.equal((await scope(admin, 'public')).status, 200);
    assert.equal((await anon('/api/results/byob')).status, 200); assert.equal((await anon(wine.photoUrl)).status, 200);
    assert.equal(Object.hasOwn((await anon('/api/results/byob')).body, 'participantId'), false);
    assert.equal((await scope(admin, 'private')).status, 200);
    for (const api of [anon, entrant, voter]) { assert.equal((await api('/api/results/byob')).status, 403); assert.equal((await api(wine.photoUrl)).status, 403); }
    assert.equal((await admin(wine.photoUrl)).status, 200);
    const closed = await state(admin); assert.equal(closed.activities[0].resultsLocked, true);
    assert.equal((await change(admin, 'open')).status, 409);
    assert.equal((await scope(admin, 'participants')).status, 200);
    assert.deepEqual((await state(admin)).byobResults, closed.byobResults);
    // Reset revokes old sessions; the next round requires explicitly entering a name again.
    assert.equal((await admin('/api/admin/activities/byob/reset', 'POST', { confirm: 'reset', expectedRevision: 0, expectedRosterRevision: closed.rosterRevision, expectedSubmittedCount: closed.submittedCount })).status, 200);
    assert.equal((await state(admin)).activities[0].resultVisibility, 'private');
    assert.equal((await scope(admin, 'participants', 1)).status, 200);
    assert.equal((await change(admin, 'open', 1)).status, 200);
    assert.equal((await entrant('/api/bootstrap')).status, 200);
    assert.equal((await entrant('/api/bootstrap')).body.participant, null);
    assert.equal((await entrant('/api/session', 'POST', { name: 'Entered without submitting' })).status, 200);
    assert.equal((await change(admin, 'close', 1)).status, 200);
    assert.equal((await entrant('/api/results/byob')).status, 200);
    assert.equal((await voter('/api/results/byob')).body.code, 'participant_required');
    assert.equal((await voter('/api/session', 'POST', { name: 'Voter' })).body.code, 'participant_not_entered');
    assert.equal((await voter('/api/bootstrap')).body.participant, null);
    assert.equal((await voter('/api/results/byob')).status, 403);
    assert.deepEqual((await local.db.prepare('PRAGMA foreign_key_check').all()).results, []);
  } finally { await local.mf.dispose(); }
});

test('audience and session changes during result and photo reads fail closed', async () => {
  const local = await createApp();
  try {
    const admin = client(local.mf), person = client(local.mf);
    await admin('/api/admin/login', 'POST', { password: TEST_PASSWORD });
    const wine = (await admin('/api/admin/candidates', 'POST', photo('Race wine'))).body.candidate;
    const joined = await person('/api/session', 'POST', { name: 'Race entrant' });
    const cookie = joined.headers.get('set-cookie').split(';')[0];
    await scope(admin, 'public'); await change(admin, 'open'); await change(admin, 'close');
    const bundle = await build({ entryPoints: ['worker/index.ts'], bundle: true, write: false, format: 'esm', platform: 'node', external: ['node:*'], loader: { '.sql': 'text' } });
    const { default: worker } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
    let intercepted = false;
    const DB = { prepare(sql) {
      const statement = local.db.prepare(sql);
      if (!sql.startsWith('SELECT c.*,coalesce(tally.score')) return statement;
      return { async all() { const rows = await statement.all(); intercepted = true; await scope(admin, 'private'); return rows; } };
    } };
    const response = await worker.fetch(new Request('https://vote.test/api/results/byob'), { DB });
    assert.equal(response.status, 403); assert.equal(intercepted, true);
    await scope(admin, 'participants'); intercepted = false;
    const RevokedDB = { prepare(sql) {
      const statement = local.db.prepare(sql);
      if (!sql.startsWith('SELECT c.*,coalesce(tally.score')) return statement;
      return { async all() { const rows = await statement.all(); intercepted = true; await local.db.prepare("DELETE FROM sessions WHERE role='participant'").run(); return rows; } };
    } };
    const revoked = await worker.fetch(new Request('https://vote.test/api/results/byob', { headers: { Cookie: cookie } }), { DB: RevokedDB });
    assert.equal(revoked.status, 403); assert.equal(intercepted, true);
    await scope(admin, 'public'); const bucket = await local.mf.getR2Bucket('PHOTOS');
    const hidden = await worker.fetch(new Request(`https://vote.test${wine.photoUrl}`), { DB: local.db, PHOTOS: { async get(key) { const object = await bucket.get(key); await scope(admin, 'private'); return object; } } });
    assert.equal(hidden.status, 403);
  } finally { await local.mf.dispose(); }
});

test('audience migrations retain proven non-voters and exclude old roster rows', async () => {
  const migration = await readFile(new URL('../migrations/0009_result_audience.sql', import.meta.url), 'utf8');
  assert.equal(migration, await readFile(new URL('../migrations-existing/0020_result_audience.sql', import.meta.url), 'utf8'));
  assert.equal(await readFile(new URL('../migrations/0008_event_memo.sql', import.meta.url), 'utf8'), await readFile(new URL('../migrations-existing/0019_event_memo.sql', import.meta.url), 'utf8'));
  for (const revision of [0, 2]) {
    const db = new DatabaseSync(':memory:');
    try {
      for (const file of ['0001_initial.sql', '0006_participant_entries.sql']) db.exec(await readFile(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
      db.exec(`INSERT INTO participants VALUES('entrant','Existing nonvoter','existing nonvoter'); INSERT INTO participant_entries VALUES('entrant',0);
        INSERT INTO participants VALUES('old-entry','Earlier entrant','earlier entrant'); INSERT INTO participant_entries VALUES('old-entry',0);
        INSERT INTO participants VALUES('never','Preregistered','preregistered');
        INSERT INTO participants VALUES('recent','Current entrant','current entrant'); INSERT INTO participant_entries VALUES('recent',1793491200000);
        INSERT INTO candidates VALUES('wine',1,'Original wine','','','original-request');
        UPDATE activities SET revision=${revision},status='open',started_at='2026-11-01T00:00:00Z',publish_on_close=1;
        INSERT INTO answers VALUES('byob','entrant','{"ranking":["wine"]}','original-time'); UPDATE activities SET status='closed',published=1;`);
      // Only the recent entrant and voter are certain to belong to a later round.
      if (revision === 0) db.exec("DELETE FROM answers WHERE participant_id='entrant'");
      const tables = ['participants', 'answers', 'candidates', 'event'];
      const before = Object.fromEntries(tables.map(table => [table, db.prepare(`SELECT * FROM ${table}`).all()]));
      const activity = db.prepare('SELECT * FROM activities').get();
      db.exec(migration);
      assert.deepEqual(Object.fromEntries(tables.map(table => [table, db.prepare(`SELECT * FROM ${table}`).all()])), before);
      assert.deepEqual({ ...db.prepare('SELECT * FROM activities').get() }, { ...activity, result_visibility: 'public' });
      assert.deepEqual(db.prepare('SELECT participant_id FROM participant_round_entries ORDER BY participant_id').all().map(row => row.participant_id), revision === 0 ? ['entrant', 'old-entry', 'recent'] : ['entrant', 'recent']);
      assert.equal(db.prepare("SELECT count(*) AS n FROM participant_round_entries WHERE participant_id='never'").get().n, 0);
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    } finally { db.close(); }
  }
});

for (const legacy of [false, true]) test(`resetting wine registration keeps the chosen result audience and names the missing wines on start (${legacy ? 'legacy' : 'fresh'})`, async () => {
  const local = await createApp({ legacy });
  try {
    const admin = client(local.mf), guest = client(local.mf);
    assert.equal((await admin('/api/admin/login', 'POST', { password: TEST_PASSWORD })).status, 200);
    const addWine = revision => admin('/api/admin/candidates', 'POST', { name: 'Draft wine', requestId: `draft-wine-${revision}`, revision });
    const resetWines = async revision => admin('/api/admin/candidates/reset', 'POST', { confirm: 'reset-wines', revision, expectedCandidateCount: revision === 3 ? 0 : 1, expectedCandidateVersion: (await state(admin)).candidateVersion });
    const stored = () => local.db.prepare("SELECT result_visibility,publish_on_close,published,results_locked,status FROM activities WHERE id='byob'").first();
    for (const [revision, visibility] of [[0, 'participants'], [1, 'public'], [2, 'private']]) {
      assert.equal((await addWine(revision)).status, 200);
      assert.equal((await scope(admin, visibility, revision)).status, 200);
      const before = (await state(admin)).activities[0], row = await stored();
      assert.equal(before.resultVisibility, visibility); assert.equal(row.publish_on_close, Number(visibility !== 'private'));
      const reset = await resetWines(revision);
      assert.equal(reset.status, 200, JSON.stringify(reset.body)); assert.equal(reset.body.deleted, 1); assert.equal(reset.body.revision, revision + 1);
      const after = await state(admin);
      assert.deepEqual(after.activities[0], { ...before, revision: revision + 1 }); assert.deepEqual(after.candidates, []);
      assert.deepEqual(await stored(), row);
      assert.equal((await resetWines(revision)).body.code, 'revision_changed');
      assert.deepEqual(await stored(), row);
    }
    assert.equal((await scope(admin, 'participants', 3)).status, 200);
    const empty = await change(admin, 'open', 3);
    assert.equal(empty.status, 409); assert.deepEqual(empty.body, { error: '등록된 와인이 없습니다. 와인을 먼저 등록해 주세요.', code: 'no_candidates' });
    const voter = client(local.mf);
    assert.equal((await guest('/api/session', 'POST', { name: 'Entrant' })).status, 200);
    assert.equal((await voter('/api/session', 'POST', { name: 'Voter' })).status, 200);
    assert.equal((await resetWines(3)).status, 200);
    // The kept audience still applies at close, and a record reset still returns to host-only.
    assert.equal((await addWine(4)).status, 200);
    assert.equal((await change(admin, 'open', 4)).status, 200);
    const current = await state(admin);
    assert.equal((await voter('/api/activities/byob/answer', 'PUT', { ranking: [current.candidates[0].id], revision: 4 })).status, 200);
    assert.equal((await change(admin, 'open', 4)).body.code, 'state_conflict');
    assert.equal((await change(admin, 'close', 4)).status, 200);
    assert.deepEqual({ ...(await stored()) }, { result_visibility: 'participants', publish_on_close: 1, published: 1, results_locked: 1, status: 'closed' });
    assert.equal((await guest('/api/results/byob')).status, 200);
    assert.equal((await voter('/api/results/byob')).status, 200);
    assert.equal((await client(local.mf)('/api/session', 'POST', { name: 'Entrant' })).status, 200);
    assert.equal((await client(local.mf)('/api/results/byob')).body.code, 'participant_required');
    assert.equal((await admin('/api/admin/activities/byob/reset', 'POST', { confirm: 'reset', expectedRevision: 4, expectedRosterRevision: current.rosterRevision, expectedSubmittedCount: 1 })).status, 200);
    assert.equal((await state(admin)).activities[0].resultVisibility, 'private');
  } finally { await local.mf.dispose(); }
});

test('a wine registration reset keeps an audience saved while it runs, and a refused reset writes nothing', async () => {
  const local = await createApp();
  try {
    const admin = client(local.mf);
    const cookie = (await admin('/api/admin/login', 'POST', { password: TEST_PASSWORD })).headers.getSetCookie().map(set => set.split(';')[0]).join('; ');
    assert.equal((await scope(admin, 'public')).status, 200);
    assert.equal((await admin('/api/admin/candidates', 'POST', { name: 'Draft wine', requestId: 'race-wine', revision: 0 })).status, 200);
    const bundle = await build({ entryPoints: ['worker/index.ts'], bundle: true, write: false, format: 'esm', platform: 'node', external: ['node:*'], loader: { '.sql': 'text' } });
    const { default: worker } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
    // Each queued step is what another screen does after a reset attempt has read the audience and before that attempt's batch runs.
    let attempts = 0, meanwhile = [];
    const DB = { prepare(sql) { if (sql.startsWith('DELETE FROM candidates')) attempts++; return local.db.prepare(sql); },
      async batch(list) { const step = meanwhile.shift(); if (step) assert.equal((await step()).status, 200); return local.db.batch(list); } };
    const env = { DB, PHOTOS: await local.mf.getR2Bucket('PHOTOS'), PASSWORD_VERIFIER: await local.mf.getDurableObjectNamespace('PASSWORD_VERIFIER') };
    const reset = async revision => { attempts = 0; const response = await worker.fetch(new Request('https://vote.test/api/admin/candidates/reset', { method: 'POST',
      headers: { Cookie: cookie, Origin: 'https://vote.test', 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: 'reset-wines', revision, expectedCandidateCount: revision === 0 ? 1 : 0, expectedCandidateVersion: (await state(admin)).candidateVersion }) }), env, { waitUntil() {} });
      return { status: response.status, body: await response.json() }; };
    const stored = async () => ({ ...(await local.db.prepare("SELECT revision,result_visibility,publish_on_close FROM activities WHERE id='byob'").first()) });

    const wine = (await state(admin)).candidates[0];
    meanwhile = [() => admin('/api/admin/candidates/' + wine.id, 'PATCH', { name: 'Changed during reset', revision: 0 })];
    const stale = await reset(0);
    assert.equal(stale.status, 409); assert.equal(stale.body.code, 'candidate_list_changed');
    assert.deepEqual((await state(admin)).candidates, [{ ...wine, name: 'Changed during reset' }]);
    assert.deepEqual(await stored(), { revision: 0, result_visibility: 'public', publish_on_close: 1 });

    assert.equal((await client(local.mf)('/api/session', 'POST', { name: 'Guest' })).status, 200);
    let afterAudience, afterReplacement;
    meanwhile = [async () => {
      const saved = await scope(admin, 'private');
      afterAudience = await dumpPoll(local.db);
      return saved;
    }, async () => {
      assert.deepEqual(await dumpPoll(local.db), afterAudience, 'the first attempt wrote nothing');
      assert.equal((await admin('/api/admin/candidates/' + wine.id, 'DELETE', { revision: 0 })).status, 200);
      const added = await admin('/api/admin/candidates', 'POST', photo('Replacement'));
      afterReplacement = await dumpPoll(local.db);
      return added;
    }];
    const replaced = await reset(0);
    assert.equal(attempts, 2); assert.equal(replaced.status, 409); assert.equal(replaced.body.code, 'candidate_list_changed');
    assert.deepEqual(await dumpPoll(local.db), afterReplacement);
    assert.deepEqual(Buffer.from(await (await env.PHOTOS.get(afterReplacement.candidates[0].object_key)).arrayBuffer()), PNG);

    meanwhile = [() => scope(admin, 'participants')];
    const done = await reset(0);
    assert.equal(done.status, 200, JSON.stringify(done.body)); assert.equal(done.body.revision, 1);
    assert.equal(attempts, 2, 'the stopped batch ran once more with the audience saved meanwhile');
    assert.deepEqual(await stored(), { revision: 1, result_visibility: 'participants', publish_on_close: 1 }); assert.deepEqual((await state(admin)).candidates, []);

    // Another screen runs the same reset and then chooses host-only: the reset for the old round is refused and must not bring the wider audience back.
    assert.equal((await scope(admin, 'public', 1)).status, 200);
    meanwhile = [async () => { assert.equal((await admin('/api/admin/candidates/reset', 'POST', { confirm: 'reset-wines', revision: 1, expectedCandidateCount: 0, expectedCandidateVersion: (await state(admin)).candidateVersion })).status, 200); return scope(admin, 'private', 2); }];
    const refused = await reset(1);
    assert.equal(refused.status, 409); assert.equal(refused.body.code, 'revision_changed');
    assert.deepEqual(await stored(), { revision: 2, result_visibility: 'private', publish_on_close: 0 });

    // Saves that land before both attempts leave nothing locked, so the answer asks to try again instead of blaming a started vote.
    meanwhile = [() => scope(admin, 'participants', 2), () => scope(admin, 'public', 2)];
    const busy = await reset(2);
    assert.equal(busy.status, 409); assert.equal(busy.body.code, 'state_conflict'); assert.ok(!busy.body.error.includes('투표 시작'), busy.body.error);
    assert.deepEqual(await stored(), { revision: 2, result_visibility: 'public', publish_on_close: 1 });
    const retried = await reset(2);
    assert.equal(retried.status, 200); assert.deepEqual(await stored(), { revision: 3, result_visibility: 'public', publish_on_close: 1 });
  } finally { await local.mf.dispose(); }
});
