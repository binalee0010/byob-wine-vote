import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { client, createApp, dumpPoll as dump, photo, PNG, TEST_PASSWORD } from './harness.mjs';

const state = async admin => (await admin('/api/admin/state')).body;
const reset = async (admin, revision, aggregate = false) => {
  const { rosterRevision, submittedCount } = await state(admin);
  return admin(aggregate ? '/api/admin/reset' : '/api/admin/activities/byob/reset', 'POST',
    { confirm: 'reset', expectedRosterRevision: rosterRevision, expectedSubmittedCount: submittedCount,
      ...(aggregate ? { expectedRevisions: { byob: revision } } : { expectedRevision: revision }) });
};

for (const legacy of [false, true]) test(`record reset clears submitted and unsubmitted entry, revokes sessions, preserves identities, photos, settings and history (${legacy ? 'legacy aggregate' : 'fresh activity'})`, async () => {
  const local = await createApp({ legacy });
  try {
    const admin = client(local.mf), voter = client(local.mf), duplicate = client(local.mf), idle = client(local.mf), anon = client(local.mf);
    assert.equal((await admin('/api/admin/login', 'POST', { password: TEST_PASSWORD })).status, 200);
    const joined = await voter('/api/session', 'POST', { name: 'Submitted person' });
    assert.equal((await duplicate('/api/session', 'POST', { name: 'submitted person' })).body.participant.id, joined.body.participant.id);
    assert.equal((await idle('/api/session', 'POST', { name: 'Unsubmitted person' })).status, 200);
    const uploaded = await admin('/api/admin/candidates', 'POST', photo('Preserved wine')); assert.equal(uploaded.status, 200);
    const wine = uploaded.body.candidate;
    assert.equal((await admin('/api/admin/settings', 'PATCH', { event: { title: 'Preserved poll', memo: 'Preserved memo' },
      activities: [{ id: 'byob', revision: 0, title: 'Preserved question', votingMethod: 'custom', rankPoints: [7], resultVisibility: 'participants', expectedStatus: 'waiting', expectedResultVisibility: 'private' }] })).status, 200);
    assert.equal((await admin('/api/admin/activities/byob/state', 'POST', { action: 'open', revision: 0 })).status, 200);
    assert.equal((await voter('/api/activities/byob/answer', 'PUT', { ranking: [wine.id], revision: 0 })).status, 200);
    assert.equal((await admin('/api/admin/activities/byob/state', 'POST', { action: 'close', revision: 0, expectedResultVisibility: 'participants' })).status, 200);
    const archivedWine = await local.db.prepare('SELECT * FROM candidates WHERE id=?').bind(wine.id).first();
    await local.db.prepare("INSERT INTO vote_history(id,revision,saved_at,snapshot) VALUES('preserved-history',0,'2026-11-01',?)")
      .bind(JSON.stringify({ title: 'Archived poll', rows: [{ ...archivedWine, points: 7 }] })).run();
    const bucket = await local.mf.getR2Bucket('PHOTOS');
    const before = await dump(local.db), current = await state(admin), photos = (await bucket.list()).objects.map(row => row.key);
    assert.equal(current.participants.length, 2); assert.equal(current.submittedCount, 1);
    assert.equal((await reset(anon, 0, legacy)).status, 401);
    for (const [path, body] of [
      ['activities/byob/reset', { confirm: 'reset', expectedRevision: 0 }],
      ['reset', { confirm: 'reset', expectedRevisions: { byob: 0 } }],
      ['reset-all', { confirm: 'reset-all', expectedRevision: 0, expectedRosterRevision: current.rosterRevision }],
      ['candidates/reset', { confirm: 'reset-wines', revision: 0 }],
    ]) {
      const oldTab = await admin('/api/admin/' + path, 'POST', body);
      assert.equal(oldTab.status, 400); assert.match(oldTab.body.error, /새로고침/);
    }
    assert.equal((await reset(admin, 1, legacy)).body.code, 'revision_changed');
    assert.deepEqual(await dump(local.db), before);
    assert.equal((await reset(admin, 0, legacy)).status, 200);
    const cleared = await state(admin), stored = await dump(local.db);
    assert.deepEqual(cleared.participants, []); assert.equal(cleared.submittedCount, 0); assert.deepEqual(cleared.answers.byob, []);
    assert.deepEqual(cleared.candidates, current.candidates); assert.deepEqual(cleared.event, current.event); assert.equal(cleared.participantUrl, current.participantUrl);
    assert.deepEqual(cleared.activities[0], { ...current.activities[0], revision: 1, status: 'waiting', started: false, published: false, resultVisibility: 'private', resultsLocked: false });
    assert.deepEqual(stored.participants, before.participants); assert.deepEqual(stored.candidates, before.candidates); assert.deepEqual(stored.vote_history, before.vote_history);
    assert.deepEqual(stored.participant_entries, []); assert.deepEqual(stored.participant_round_entries, []); assert.deepEqual(stored.answers, []);
    assert.deepEqual(stored.sessions, before.sessions.filter(row => row.role === 'admin'));
    assert.deepEqual((await bucket.list()).objects.map(row => row.key), photos);
    for (const key of photos) assert.deepEqual(Buffer.from(await (await bucket.get(key)).arrayBuffer()), PNG);
    for (const person of [voter, duplicate, idle]) assert.equal((await person('/api/bootstrap')).body.participant, null);
    assert.deepEqual((await state(admin)).participants, []);
    assert.equal((await voter('/api/activities/byob/answer', 'PUT', { ranking: [wine.id], revision: 0 })).status, 401);
    await local.db.prepare("CREATE TRIGGER synthetic_rejoin_failure BEFORE INSERT ON sessions WHEN NEW.role='participant' BEGIN SELECT RAISE(ABORT,'synthetic_rejoin_failure'); END").run();
    const beforeFailedRejoin = await dump(local.db);
    assert.equal((await voter('/api/session', 'POST', { name: 'Submitted person' })).status, 500);
    assert.deepEqual(await dump(local.db), beforeFailedRejoin);
    await local.db.prepare('DROP TRIGGER synthetic_rejoin_failure').run();
    const [rejoined, rejoinedDuplicate] = await Promise.all([
      voter('/api/session', 'POST', { name: 'SUBMITTED PERSON' }), duplicate('/api/session', 'POST', { name: 'submitted person' })
    ]);
    assert.equal(rejoined.status, 200); assert.deepEqual(rejoined.body.participant, joined.body.participant);
    assert.equal(rejoinedDuplicate.status, 200); assert.deepEqual(rejoinedDuplicate.body.participant, joined.body.participant);
    assert.equal((await state(admin)).rosterRevision, cleared.rosterRevision + 1);
    const afterRejoin = await dump(local.db);
    const staleFullReset = await admin('/api/admin/reset-all', 'POST', { confirm: 'reset-all', expectedRevision: 1, expectedRosterRevision: cleared.rosterRevision, expectedCandidateCount: cleared.candidates.length, expectedCandidateVersion: cleared.candidateVersion, expectedSubmittedCount: cleared.submittedCount });
    assert.equal(staleFullReset.status, 409); assert.equal(staleFullReset.body.code, 'roster_changed');
    assert.deepEqual(await dump(local.db), afterRejoin);
    assert.deepEqual((await bucket.list()).objects.map(row => row.key), photos);
    for (const aggregate of [false, true]) assert.equal((await reset(admin, 0, aggregate)).body.code, 'revision_changed');
    assert.deepEqual(await dump(local.db), afterRejoin);
    assert.equal((await admin('/api/admin/activities/byob/state', 'POST', { action: 'open', revision: 1 })).status, 200);
    assert.equal((await voter('/api/activities/byob/answer', 'PUT', { ranking: [wine.id], revision: 0 })).body.code, 'revision_changed');
    assert.equal((await voter('/api/activities/byob/answer', 'PUT', { ranking: [wine.id], revision: 1 })).status, 200);
    assert.deepEqual((await local.db.prepare('PRAGMA foreign_key_check').all()).results, []);
  } finally { await local.mf.dispose(); }
});

test('record reset rolls back entries, sessions and ballots when its final revision update fails', async () => {
  const local = await createApp();
  try {
    const admin = client(local.mf), person = client(local.mf);
    assert.equal((await admin('/api/admin/login', 'POST', { password: TEST_PASSWORD })).status, 200);
    assert.equal((await person('/api/session', 'POST', { name: 'Preserved on failure' })).status, 200);
    const wine = (await admin('/api/admin/candidates', 'POST', { name: 'Wine', requestId: 'rollback-wine', revision: 0 })).body.candidate;
    assert.equal((await admin('/api/admin/activities/byob/state', 'POST', { action: 'open', revision: 0 })).status, 200);
    assert.equal((await person('/api/activities/byob/answer', 'PUT', { ranking: [wine.id], revision: 0 })).status, 200);
    await local.db.prepare("CREATE TRIGGER synthetic_reset_failure BEFORE UPDATE OF revision ON activities BEGIN SELECT RAISE(ABORT,'synthetic_reset_failure'); END").run();
    const before = await dump(local.db);
    assert.equal((await reset(admin, 0)).status, 500);
    assert.deepEqual(await dump(local.db), before);
    await local.db.prepare('DROP TRIGGER synthetic_reset_failure').run();
    const raced = await Promise.all([reset(admin, 0), reset(admin, 0, true)]);
    assert.deepEqual(raced.map(row => row.status).sort(), [200, 409]);
    assert.equal((await state(admin)).activities[0].revision, 1); assert.deepEqual((await state(admin)).participants, []);
  } finally { await local.mf.dispose(); }
});

for (const legacy of [false, true]) test(`without ${legacy ? '0025' : '0014'}, participants can vote while admin state and both resets report the missing migration`, async () => {
  const { db, mf } = await createApp({ legacy });
  try {
    const admin = client(mf);
    await admin('/api/admin/login', 'POST', { password: TEST_PASSWORD });
    await admin('/api/admin/candidates', 'POST', photo('Wine'));
    const seen = await state(admin);
    for (const action of ['insert', 'update', 'delete']) await db.prepare('DROP TRIGGER candidates_version_' + action).run();
    await db.prepare('ALTER TABLE activities DROP COLUMN candidate_version').run();
    const before = await dump(db);
    const unavailable = response => {
      assert.equal(response.status, 503); assert.equal(response.body.code, 'migration_required');
      assert.match(response.body.error, legacy ? /0025/ : /0014/);
    };
    const voter = client(mf);
    assert.equal((await voter('/api/bootstrap')).status, 200);
    unavailable(await admin('/api/admin/state'));
    for (const expectedCandidateVersion of [undefined, seen.candidateVersion]) {
      const counts = { expectedCandidateCount: 1, expectedCandidateVersion };
      unavailable(await admin('/api/admin/candidates/reset', 'POST', { ...counts, confirm: 'reset-wines', revision: 0 }));
      unavailable(await admin('/api/admin/reset-all', 'POST', { ...counts, confirm: 'reset-all', expectedRevision: 0, expectedRosterRevision: seen.rosterRevision, expectedSubmittedCount: 0 }));
    }
    assert.deepEqual(await dump(db), before);
    assert.equal((await admin('/api/admin/activities/byob/state', 'POST', { action: 'open', revision: 0 })).status, 200);
    assert.equal((await voter('/api/session', 'POST', { name: 'Guest' })).status, 200);
    const initial = (await voter('/api/bootstrap')).body.participant;
    assert.equal(initial.submitted.byob, false);
    const ranking = [seen.candidates[0].id];
    const saved = await voter('/api/activities/byob/answer', 'PUT', { revision: 0, ranking, expectedDraftSessionKey: initial.draftSessionKey });
    assert.equal(saved.status, 200);
    const current = (await voter('/api/bootstrap')).body.participant;
    assert.equal(current.submitted.byob, true);
    assert.notEqual(current.detailVersion, initial.detailVersion);
    assert.equal(current.ballotVersion, saved.body.ballotVersion);
    assert.deepEqual((await voter('/api/activities/byob')).body.mine, { ranking });
  } finally { await mf.dispose(); }
});

for (const full of [false, true]) test(`${full ? 'full' : 'wine'} reset refuses a replacement wine even when the count is unchanged`, async () => {
  const { db, mf } = await createApp({ legacy: full });
  try {
    const admin = client(mf), other = client(mf);
    for (const host of [admin, other]) assert.equal((await host('/api/admin/login', 'POST', { password: TEST_PASSWORD })).status, 200);
    await client(mf)('/api/session', 'POST', { name: 'Guest' });
    const first = (await other('/api/admin/candidates', 'POST', photo('A'))).body.candidate;
    const seen = await state(admin);
    const reset = expectedCandidateVersion => admin(full ? '/api/admin/reset-all' : '/api/admin/candidates/reset', 'POST', {
      expectedCandidateCount: seen.candidates.length, expectedCandidateVersion,
      ...(full ? { confirm: 'reset-all', expectedRevision: 0, expectedRosterRevision: seen.rosterRevision, expectedSubmittedCount: 0 }
        : { confirm: 'reset-wines', revision: 0 })
    });
    assert.equal((await other('/api/admin/candidates/' + first.id, 'DELETE', { revision: 0 })).status, 200);
    const replacement = (await other('/api/admin/candidates', 'POST', photo('B'))).body.candidate;
    const before = await dump(db), bucket = await mf.getR2Bucket('PHOTOS');
    const stale = await reset(seen.candidateVersion);
    assert.equal(stale.status, 409); assert.equal(stale.body.code, 'candidate_list_changed');
    assert.match(stale.body.error, /와인 목록/);
    const current = await state(admin);
    assert.deepEqual(current.candidates, [replacement]); assert.ok(current.candidateVersion > seen.candidateVersion);
    for (const invalid of [undefined, null, -1, 1.5, String(current.candidateVersion)]) assert.equal((await reset(invalid)).status, 400);
    assert.deepEqual(await dump(db), before);
    assert.deepEqual(Buffer.from(await (await bucket.get(before.candidates[0].object_key)).arrayBuffer()), PNG);
    assert.equal((await reset(current.candidateVersion)).status, 200);
    const after = await state(admin);
    assert.deepEqual(after.candidates, []); assert.ok(after.candidateVersion > current.candidateVersion);
    assert.equal(after.activities[0].revision, 1); assert.equal(after.participants.length, full ? 0 : 1);
    assert.equal((await bucket.list()).objects.length, 0);
  } finally { await mf.dispose(); }
});

test('a wine replaced immediately before the full reset UPDATE survives with the roster, sessions and photo', async () => {
  const { db, mf } = await createApp({ legacy: true });
  try {
    const admin = client(mf), other = client(mf);
    const login = await admin('/api/admin/login', 'POST', { password: TEST_PASSWORD });
    await other('/api/admin/login', 'POST', { password: TEST_PASSWORD });
    assert.equal((await client(mf)('/api/session', 'POST', { name: 'Guest' })).status, 200);
    const first = (await other('/api/admin/candidates', 'POST', photo('A'))).body.candidate;
    const seen = await state(admin), bucket = await mf.getR2Bucket('PHOTOS');
    const bundle = await build({ entryPoints: ['worker/index.ts'], bundle: true, write: false, format: 'esm', platform: 'node', external: ['node:*'], loader: { '.sql': 'text' } });
    const { default: worker } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
    let before;
    const DB = { prepare(sql) {
      const statement = db.prepare(sql);
      if (!sql.includes('full_reset_revision=revision+1')) return statement;
      return { bind: (...args) => ({ async first() {
        assert.equal((await other('/api/admin/candidates/' + first.id, 'DELETE', { revision: 0 })).status, 200);
        assert.equal((await other('/api/admin/candidates', 'POST', photo('B'))).status, 200);
        before = await dump(db);
        return statement.bind(...args).first();
      } }) };
    } };
    const response = await worker.fetch(new Request('https://vote.test/api/admin/reset-all', { method: 'POST',
      headers: { Cookie: login.headers.get('set-cookie').split(';')[0], Origin: 'https://vote.test', 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'reset-all', expectedRevision: 0, expectedRosterRevision: seen.rosterRevision, expectedSubmittedCount: 0,
        expectedCandidateCount: seen.candidates.length, expectedCandidateVersion: seen.candidateVersion }) }),
    { DB, PHOTOS: bucket, PASSWORD_VERIFIER: await mf.getDurableObjectNamespace('PASSWORD_VERIFIER') });
    assert.equal(response.status, 409); assert.equal((await response.json()).code, 'candidate_list_changed');
    assert.deepEqual(await dump(db), before);
    const key = before.candidates[0].object_key;
    assert.deepEqual((await bucket.list()).objects.map(row => row.key), [key]);
    assert.deepEqual(Buffer.from(await (await bucket.get(key)).arrayBuffer()), PNG);
  } finally { await mf.dispose(); }
});

test('stale counts refuse the entire reset including entries, photos and sessions', async () => {
  const { db, mf } = await createApp({ legacy: true });
  try {
    const admin = client(mf), person = client(mf);
    await admin('/api/admin/login', 'POST', { password: TEST_PASSWORD });
    await person('/api/session', 'POST', { name: 'First guest' });
    const wine = (await admin('/api/admin/candidates', 'POST', photo())).body.candidate;
    const seen = await state(admin);
    const record = { expectedRevision: 0, expectedRosterRevision: seen.rosterRevision, expectedSubmittedCount: 0 };
    const full = { ...record, confirm: 'reset-all', expectedCandidateCount: 1, expectedCandidateVersion: seen.candidateVersion };
    const reject = async (path, confirmation) => {
      const before = await dump(db);
      assert.equal((await admin('/api/admin/' + path, 'POST', confirmation)).status, 409);
      assert.deepEqual(await dump(db), before);
      assert.equal((await (await mf.getR2Bucket('PHOTOS')).list()).objects.length, 1);
    };
    await admin('/api/admin/candidates', 'POST', { name: 'Late wine', requestId: 'late-wine', revision: 0 });
    await reject('candidates/reset', { confirm: 'reset-wines', revision: 0, expectedCandidateCount: 1, expectedCandidateVersion: seen.candidateVersion });
    await reject('reset-all', full);
    await admin('/api/admin/activities/byob/state', 'POST', { action: 'open', revision: 0 });
    const ranking = [wine.id, (await state(admin)).candidates[1].id];
    assert.equal((await person('/api/activities/byob/answer', 'PUT', { ranking, revision: 0 })).status, 200);
    await reject('activities/byob/reset', { ...record, confirm: 'reset' });
    await reject('reset-all', { ...full, expectedCandidateCount: 2, expectedCandidateVersion: (await state(admin)).candidateVersion });
    await client(mf)('/api/session', 'POST', { name: 'Late guest' });
    await reject('reset', { confirm: 'reset', expectedRevisions: { byob: 0 }, expectedRosterRevision: seen.rosterRevision, expectedSubmittedCount: 1 });
  } finally { await mf.dispose(); }
});
