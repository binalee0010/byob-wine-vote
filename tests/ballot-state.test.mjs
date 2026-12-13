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
