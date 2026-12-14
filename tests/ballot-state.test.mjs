import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: ['src/forms.ts'], bundle: true, write: false, format: 'esm', platform: 'browser' });
const { initialBallot, updateBallot } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const poll = (ballotVersion, key = 's1') => ({ type: 'bootstrap', key, ballotVersion, submitted: true });
const detail = (id, ballotVersion) => ({ type: 'detail', ranking: [id], ballotVersion });
const edit = id => ({ type: 'edit', ranking: [id] });
const send = id => ({ type: 'send', ranking: [id] });
const ack = ballotVersion => ({ type: 'ack', ballotVersion });
const run = (state, ...events) => events.reduce(updateBallot, state);
const start = run(initialBallot(), poll('a1'), detail('a', 'a1'));

test('a pre-commit snapshot cannot retire an unknown PUT or clear an edit back to the saved vote', () => {
  const submission = { id: 'first-put', seq: 1 };
  const before = { ...detail('a', 'a1'), appliedSubmissionId: null, sessionSubmission: null };
  const after = { ...detail('b', 'b1'), appliedSubmissionId: submission.id, sessionSubmission: submission };
  for (const choice of ['a', 'c']) {
    const pending = run(start, { ...send('b'), submission }, { type: 'lost' }, edit(choice), before, before);
    assert.deepEqual(pending.draft?.ranking, [choice]);
    assert.deepEqual(pending.attempts.map(put => put.submission), [submission]);
    const restored = run(initialBallot(), poll('a1'), { ...before, restore: structuredClone(pending.draft) });
    for (const state of [pending, restored]) {
      const committed = run(state, after);
      assert.deepEqual(committed.attempts, []);
      assert.deepEqual(committed.draft.ranking, [choice]);
      assert.deepEqual(committed.draft.submittedRanking, ['b']);
    }
  }
});

test('only the session receipt covers numbered PUTs, even when another session saves the same ranking', () => {
  const one = { id: 'first-put', seq: 1 }, two = { id: 'second-put', seq: 2 };
  const pending = run(start, { ...send('b'), submission: one }, { type: 'lost' },
    { ...send('c'), submission: two }, { type: 'lost' }, edit('a'));
  const foreign = run(pending, { ...detail('c', 'other'), appliedSubmissionId: 'other-put', sessionSubmission: null });
  assert.deepEqual(foreign.attempts.map(put => put.submission), [one, two]);
  const first = run(foreign, { ...detail('b', 'b1'), appliedSubmissionId: one.id, sessionSubmission: one });
  assert.deepEqual(first.attempts.map(put => put.submission), [two]);
  for (const state of [first, pending]) {
    const last = run(state, { ...detail('c', 'c1'), appliedSubmissionId: two.id, sessionSubmission: two });
    assert.deepEqual(last.attempts, []);
    assert.deepEqual(last.draft.ranking, ['a']);
  }
});

test('applied reads advance the sequence even for identical versions, and acknowledgements preserve intervening observations', () => {
  const waiting = run(start, send('b'), poll('a1'), poll('a2'), poll('a2'));
  assert.equal(waiting.sequence, start.sequence + 3);
  const saved = run(waiting, ack('b1'), edit('c'));
  assert.equal(saved.confirmed.sequence, waiting.sequence);
  assert.deepEqual(saved.attempts, [{ ranking: ['b'], acknowledged: true, ballotVersion: 'b1', observedVersions: ['a1', 'a2'] }]);
  assert.equal(waiting.attempts[0].acknowledged, false);
  const later = run(saved, poll('a2'));
  assert.ok(later.bootstrap.sequence > saved.confirmed.sequence);
  for (const [id, version, keep] of [['a', 'a2', true], ['b', 'b1', true], ['b', 'b2', false], ['a', 'a3', false]]) {
    const reply = detail(id, version);
    const live = run(later, reply);
    const reload = run(initialBallot(), poll(version), { ...reply, restore: structuredClone(saved.draft) });
    for (const next of [live, reload]) {
      assert.deepEqual(next.draft?.ranking ?? null, keep ? ['c'] : null);
      assert.equal(next.confirmed.ballotVersion, version);
      assert.deepEqual(next.attempts, []);
    }
  }
});

test('observations after the last edit cannot legitimize a superseding ballot', () => {
  const lost = run(start, send('b'), edit('c'));
  const observed = run(lost, poll('a2'));
  assert.equal(run(observed, detail('a', 'a2')).draft, null);
  assert.deepEqual(run(observed, edit('c'), detail('a', 'a2')).draft.ranking, ['c']);
  assert.deepEqual(run(observed, detail('b', 'b1')).draft.ranking, ['c']);
  assert.deepEqual(lost.attempts[0].observedVersions, []);
});

test('a delayed bootstrap does not hide the version already confirmed by detail', () => {
  const edited = run(start, detail('b', 'b2'), poll('a1'), edit('c'));
  for (const [id, version, keep] of [['b', 'b2', true], ['a', 'a1', true], ['b', 'b3', false]]) {
    const reply = detail(id, version);
    const restored = run(initialBallot(), poll(version), { ...reply, restore: structuredClone(edited.draft) });
    for (const next of [run(edited, reply), restored]) assert.deepEqual(next.draft?.ranking ?? null, keep ? ['c'] : null);
  }
});

test('rejecting an unchanged ballot clears only an uncontested resubmission', () => {
  const reject = { type: 'reject' };
  const unchanged = run(start, send('a'), poll('a1'), reject);
  assert.equal(unchanged.draft, null);
  assert.equal(unchanged.active, false);
  for (const state of [run(start, poll('b2'), send('a')), run(start, send('a'), poll('b2')), run(start, send('b'), send('a'))]) {
    assert.deepEqual(run(state, reject).draft.ranking, ['a']);
  }
  const delayed = run(start, send('b'), poll('a2'), ack('b1'));
  const retry = run(delayed, edit('b'), send('b'), reject);
  assert.deepEqual(run(initialBallot(), poll('a2'), { ...detail('a', 'a2'), restore: retry.draft }).draft.ranking, ['b']);
  assert.equal(run(delayed, poll('b1'), send('b'), reject).draft, null);
});

test('polls repeating versions known before dispatch cannot turn a rejected retry into an edit', () => {
  for (const before of [start, run(start, poll('b1'))]) {
    const saved = run(before, send('a'), poll('a1'), poll(before.bootstrap.ballotVersion), ack('a2'));
    const rejected = run(saved, send('a'), { type: 'reject' });
    assert.equal(rejected.draft, null);
    assert.equal(rejected.active, false);
    assert.equal(run(rejected, poll('c1'), detail('c', 'c1')).draft, null);
  }
  const olderPoll = run(start, detail('b', 'b1'), send('b'), poll('a1'), ack('b2'), send('b'), { type: 'reject' });
  assert.equal(olderPoll.draft, null);
  const competing = run(start, send('a'), poll('a1'), poll('b1'), ack('a2'), send('a'), { type: 'reject' });
  assert.deepEqual(competing.draft.ranking, ['a']);
});

test('only conflicts observed after the last poll matching the acknowledgement survive a rejected retry', () => {
  for (const [versions, conflict] of [
    [['b1', 'a2'], false],
    [['a2', 'b1'], true],
    [['a2', 'b1', 'a2'], false],
    [['b1', 'a2', 'b2'], true],
    [['b1', 'a2', 'a1'], false],
  ]) {
    const saved = run(start, send('a'), ...versions.map(version => poll(version)), ack('a2'));
    const retry = run(saved, send('a'), { type: 'reject' }, detail('c', 'c1'));
    assert.deepEqual(retry.draft?.ranking ?? null, conflict ? ['a'] : null, versions.join(' → '));
  }
});

test('retries retain one unresolved ranking and bounded observations, even after a rejected retry', () => {
  let state = run(start, send('b'), { type: 'lost' });
  for (let n = 0; n < 100; n++) state = run(state, poll('v' + n), send('b'), { type: 'lost' });
  state = run(state, send('b'), { type: 'reject' }, edit('c'));
  assert.equal(state.attempts.length, 1);
  assert.ok(state.attempts[0].observedVersions.length <= 32);
  assert.deepEqual(run(state, detail('b', 'late')).draft.ranking, ['c']);
  assert.deepEqual(run(state, detail('a', 'v98')).draft.ranking, ['c']);
  assert.equal(run(state, detail('a', 'new')).draft, null);
});

test('rejection removes just the last attempt, and a live active edit only rebases on verified detail', () => {
  const rejected = run(start, send('a'), ack('a2'), edit('b'), send('b'), { type: 'reject' });
  assert.equal(rejected.active, true);
  assert.deepEqual(run(rejected, poll('c1'), detail('c', 'c1')).draft.ranking, ['b']);
  const lost = run(start, send('a'), edit('b'), send('b'), { type: 'reject' });
  assert.equal(lost.active, false);
  assert.deepEqual(lost.attempts.map(put => put.ranking), [['a']]);
  assert.deepEqual(run(lost, detail('a', 'a2')).draft.ranking, ['b']);
  assert.equal(run(lost, detail('c', 'c1')).draft, null);
  const intervening = run(start, send('b'), poll('c1'), { type: 'reject' });
  assert.deepEqual(run(intervening, detail('c', 'c1')).draft.ranking, ['b']);
  assert.equal(run(initialBallot(), poll('c1'), { ...detail('c', 'c1'), restore: intervening.draft }).draft, null);
});

test('a new session forgets both the local edit and the old attempts, even if handed their stored draft', () => {
  const old = run(start, send('b'), edit('c'));
  const next = run(old, poll('a1', 's2'));
  assert.ok(next.sequence > old.sequence);
  assert.equal(next.draft, null);
  assert.deepEqual(next.attempts, []);
  assert.deepEqual(run(next, ack('b1')), next);
  assert.deepEqual(run(next, { type: 'reject' }), next);
  assert.equal(run(next, { ...detail('a', 'a1'), restore: old.draft }).draft, null);
});
