import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { client, createApp } from './harness.mjs';

test('local draft continuity keys are private to the session and round, stay stable through renaming and cannot authenticate', async () => {
  const local = await createApp();
  try {
    const device = client(local.mf), otherDevice = client(local.mf), anonymous = client(local.mf);
    const joined = await device('/api/session', 'POST', { name: 'My name' });
    assert.equal(joined.status, 200);
    const cookie = joined.headers.getSetCookie().find(value => value.startsWith('__Host-byob_participant='));
    const rawToken = cookie.split(';')[0].split('=')[1];
    const hash = value => createHash('sha256').update(value).digest('hex');
    const person = (await device('/api/bootstrap')).body.participant, key = person.draftSessionKey;
    assert.match(key, /^[a-f0-9]{64}$/); assert.notEqual(key, rawToken); assert.notEqual(key, hash(rawToken));
    assert.notEqual(key, hash(hash(rawToken)), 'the binding is domain-separated rather than exposing a credential hash');
    assert.equal((await device('/api/bootstrap')).body.participant.draftSessionKey, key);
    assert.equal((await anonymous('/api/bootstrap')).body.participant, null);
    const replay = client(local.mf, '__Host-byob_participant=' + key);
    assert.equal((await replay('/api/bootstrap')).body.participant, null);
    assert.equal((await replay('/api/activities/byob')).status, 401);
    assert.equal((await otherDevice('/api/session', 'POST', { name: 'My name' })).body.participant.id, person.id);
    assert.notEqual((await otherDevice('/api/bootstrap')).body.participant.draftSessionKey, key);
    assert.equal((await device('/api/session', 'PATCH', { name: 'Corrected', expectedParticipantId: person.id })).status, 200);
    assert.equal((await device('/api/bootstrap')).body.participant.draftSessionKey, key);
    await local.db.prepare("UPDATE activities SET revision=revision+1 WHERE id='byob'").run();
    const nextRound = (await device('/api/bootstrap')).body.participant.draftSessionKey;
    assert.notEqual(nextRound, key);
    assert.equal((await device('/api/session', 'DELETE')).status, 200);
    assert.equal((await device('/api/bootstrap')).body.participant, null);
    assert.equal((await device('/api/session', 'POST', { name: 'Corrected' })).status, 200);
    assert.notEqual((await device('/api/bootstrap')).body.participant.draftSessionKey, nextRound);
  } finally { await local.mf.dispose(); }
});
