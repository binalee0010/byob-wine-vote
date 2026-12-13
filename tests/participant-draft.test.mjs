import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const bundle = await build({ stdin: { contents: `export {default as App} from './App';`, resolveDir: fileURLToPath(new URL('../src', import.meta.url)), loader: 'tsx' }, bundle: true, write: false, format: 'esm', platform: 'browser', plugins: [{ name: 'participant-hooks', setup(builder) {
  builder.onResolve({ filter: /^react$/ }, () => ({ path: 'hooks', namespace: 'test' }));
  builder.onLoad({ filter: /^hooks$/, namespace: 'test' }, () => ({ contents: `export const useState=v=>globalThis.participantHooks.state(v);export const useRef=v=>globalThis.participantHooks.memo(()=>({current:v}),[]);export const useEffect=(fn,deps)=>globalThis.participantHooks.effect(fn,deps);export const useLayoutEffect=useEffect;export const useCallback=(fn,deps)=>globalThis.participantHooks.memo(()=>fn,deps);export const useMemo=(fn,deps)=>globalThis.participantHooks.memo(fn,deps);export const useId=()=>globalThis.participantHooks.memo(()=> 'participant',[]);` }));
  builder.onResolve({ filter: /^react\/jsx-runtime$/ }, ({ path }) => ({ path: pathToFileURL(require.resolve(path)).href, external: true }));
} }] });
const { App } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const nodes = tree => !tree || typeof tree !== 'object' ? [] : Array.isArray(tree) ? tree.flatMap(nodes) : [tree, ...nodes(tree.props?.children)];
const named = (tree, name) => nodes(tree).find(node => node.type?.name === name);
const settle = () => new Promise(resolve => setImmediate(resolve));
function mount(render) {
  let cursor = 0; const slots = [], pending = [];
  const changed = (a, b) => !a || !b || a.length !== b.length || a.some((value, index) => !Object.is(value, b[index]));
  const hooks = {
    state(initial) { const index = cursor++; if (!(index in slots)) slots[index] = { value: typeof initial === 'function' ? initial() : initial }; return [slots[index].value, value => { slots[index].value = typeof value === 'function' ? value(slots[index].value) : value; }]; },
    memo(fn, deps) { const index = cursor++; if (!slots[index] || changed(slots[index].deps, deps)) slots[index] = { value: fn(), deps }; return slots[index].value; },
    effect(fn, deps) { const index = cursor++; if (!slots[index] || changed(slots[index].deps, deps)) { const previous = slots[index]; slots[index] = { deps }; pending.push(() => { previous?.cleanup?.(); slots[index].cleanup = fn(); }); } },
  };
  return { render() { cursor = 0; globalThis.participantHooks = hooks; const tree = render(); pending.splice(0).forEach(run => run()); return tree; }, close() { slots.forEach(slot => slot.cleanup?.()); } };
}
function environment(method = 'winner', saved = null) {
  const previous = Object.fromEntries(['window', 'document', 'fetch', 'location', 'sessionStorage', 'clearTimeout', 'participantHooks'].map(key => [key, globalThis[key]]));
  const polls = [], timers = new Map(), storage = new Map(), requests = []; let nextTimer = 0;
  globalThis.sessionStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) };
  globalThis.window = { setTimeout(fn, delay) { const id = ++nextTimer; if ([3000, 6000, 12000, 24000, 30000].includes(delay)) { polls.push(id); timers.set(id, fn); } return id; }, clearTimeout(id) { timers.delete(id); }, requestAnimationFrame() {} };
  globalThis.clearTimeout = window.clearTimeout;
  globalThis.document = { getElementById: () => null, addEventListener() {}, removeEventListener() {} };
  globalThis.location = { pathname: '/v/poll' };
  let revision = 0;
  const state = {
    activity: { id: 'byob', title: '질문', revision: 2, status: 'open', started: true, published: false, resultVisibility: 'private', votingMethod: method, rankPoints: [5, 2] },
    participant: { id: 'joined', name: '참가자', submitted: { byob: !!saved }, draftSessionKey: 'a'.repeat(64) },
    get saved() { return saved; },
    set saved(value) { saved = value; revision++; },
    get ballotVersion() { return saved ? 'ballot-' + revision : undefined; },
    bootstrapFailure: false, saveFailure: false,
  };
  const candidates = ['a', 'b', 'c'].map((id, index) => ({ id, name: id, number: index + 1, photoUrl: null }));
  state.candidates = candidates;
  globalThis.fetch = async (path, init) => {
    requests.push([path, init.method, init.body && JSON.parse(init.body)]);
    const { ballotVersion } = state;
    if (path.endsWith('/bootstrap')) return state.missing ? Response.json({ error: '투표 주소가 없습니다.', code: 'not_found' }, { status: 404 }) : state.bootstrapFailure ? Response.json({ error: '연결 오류' }, { status: 503 }) : Response.json({ event: { title: '모임' }, activities: [state.activity], participant: state.participant && { ...state.participant, ballotVersion }, admin: false });
    if (path.endsWith('/session') && init.method === 'DELETE') { state.participant = null; return Response.json({ ok: true }); }
    if (path.endsWith('/session') && init.method === 'POST') {
      state.participant = { id: 'new-entry', name: JSON.parse(init.body).name, submitted: { byob: false }, draftSessionKey: 'b'.repeat(64) };
      return Response.json({ participant: state.participant });
    }
    if (path.endsWith('/session') && init.method === 'PATCH') {
      if (!state.participant) return Response.json({ error: '이름을 먼저 확인해 주세요.', code: 'unauthorized' }, { status: 401 });
      if (state.nameTaken) return Response.json({ error: '이미 있는 이름입니다. 그 이름으로 참여하려면 로그아웃한 뒤 다시 입장해 주세요.', code: 'name_taken' }, { status: 409 });
      if (JSON.parse(init.body).expectedParticipantId !== state.participant.id) return Response.json({ error: '참가자 이름이 바뀌었습니다. 현재 이름을 확인한 뒤 다시 시도해 주세요.', code: 'participant_changed' }, { status: 409 });
      state.participant = { ...state.participant, id: state.continueAs ?? state.participant.id, name: JSON.parse(init.body).name };
      // The server has renamed by now; holding the reply lets a reload overtake it.
      const reply = { participant: { id: state.participant.id, name: state.participant.name } }; await state.renameReply; return Response.json(reply);
    }
    if (init.method === 'GET' && state.detailFailure) return Response.json({ error: '상세 조회 실패' }, { status: 503 });
    if (init.method === 'GET') return Response.json({ activity: state.activity, participantId: state.participant?.id, draftSessionKey: state.participant?.draftSessionKey, ballotVersion, candidates, selectionCount: method === 'full' ? 3 : method === 'winner' ? 1 : 2, mine: state.saved ? { ranking: state.saved } : null });
    const { expectedDraftSessionKey } = JSON.parse(init.body);
    if (expectedDraftSessionKey !== undefined && expectedDraftSessionKey !== state.participant.draftSessionKey)
      return Response.json({ error: '참여 세션이 변경되었습니다.', code: 'participant_changed' }, { status: 409 });
    if (state.saveFailure) return Response.json({ error: '실제 저장 실패' }, { status: state.saveFailure === true ? 503 : state.saveFailure });
    state.saved = JSON.parse(init.body).ranking;
    state.participant = { ...state.participant, submitted: { byob: true } };
    if (state.lostResponse) throw new Error('lost response');
    return Response.json({ ok: true, ballotVersion: state.ballotVersion });
  };
  return { state, storage, polls, requests, async poll() { let id; do { id = polls.shift(); } while (id !== undefined && !timers.has(id)); assert.ok(id !== undefined, 'an active poll is scheduled'); const fn = timers.get(id); timers.delete(id); await fn(); await settle(); }, restore() { Object.assign(globalThis, previous); } };
}
function screen() {
  const entry = mount(App), node = entry.render();
  const app = mount(() => node.type(node.props));
  let rankedNode, ranked, answerNode, answer, key;
  return {
    render() {
      const appTree = app.render(); rankedNode = named(appTree, 'RankedVote');
      if (key !== rankedNode?.key) { answer?.close(); ranked?.close(); answer = ranked = undefined; key = rankedNode?.key; }
      if (!rankedNode) return { appTree };
      ranked ??= mount(() => rankedNode.type(rankedNode.props));
      answerNode = named(ranked.render(), 'AnswerForm');
      if (!answerNode) { answer?.close(); answer = undefined; return { appTree, key }; }
      answer ??= mount(() => answerNode.type(answerNode.props));
      return { appTree, key, tree: answer.render() };
    },
    close() { answer?.close(); ranked?.close(); app.close(); entry.close(); },
  };
}
async function open() { const app = screen(); app.render(); await settle(); app.render(); await settle(); app.render(); return app; }
function choose(app, method) {
  const ballot = named(app.render().tree, method === 'winner' ? 'SingleWineBallot' : method === 'full' ? 'RankedBallot' : 'CustomRankBallot');
  if (method === 'winner') ballot.props.onSelect('b');
  else if (method === 'full') { ballot.props.onMove('b', 0); ballot.props.onMove('c', 1); }
  else { ballot.props.onSelect('b', 0); ballot.props.onSelect('c', 1); }
  app.render();
  return method === 'winner' ? ['b'] : method === 'full' ? ['b', 'c', 'a'] : ['b', 'c'];
}
function ranking(app, method) {
  const ballot = named(app.render().tree, method === 'winner' ? 'SingleWineBallot' : method === 'full' ? 'RankedBallot' : 'CustomRankBallot');
  return method === 'winner' ? ballot.props.selectedId ? [ballot.props.selectedId] : [] : ballot.props.ranking;
}
const submit = app => nodes(app.render().tree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
const hasText = (app, text) => JSON.stringify(app.render().tree).includes(text);

for (const method of ['winner', 'full', 'custom']) for (const submitted of [false, true]) test(`${method}: ordinary polls and result audience changes preserve ${submitted ? 'edited submitted' : 'unsubmitted'} draft without remounting`, async () => {
  const saved = submitted ? method === 'winner' ? ['a'] : method === 'full' ? ['a', 'b', 'c'] : ['a', 'b'] : null;
  const env = environment(method, saved); let app;
  try {
    app = await open(); assert.equal(hasText(app, '제출 완료'), submitted);
    const key = app.render().key, expected = choose(app, method);
    assert.equal(hasText(app, '수정 중 · 아직 제출되지 않았습니다.'), submitted); assert.equal(hasText(app, '제출 완료'), false);
    for (const resultVisibility of ['private', 'participants', 'public', 'private']) {
      env.state.activity = { ...env.state.activity, resultVisibility };
      await env.poll(); assert.equal(app.render().key, key); assert.deepEqual(ranking(app, method), expected);
    }
    assert.equal(env.requests.filter(([path]) => path.endsWith('/activities/byob')).length, 1);
    assert.deepEqual(env.state.saved, saved);
    assert.equal(env.requests.filter(([, verb]) => verb === 'PUT').length, 0);
  } finally { app?.close(); env.restore(); }
});

test('another device updates the saved ballot and a replacement photo without overwriting an active draft', async () => {
  const env = environment(); let app;
  try {
    app = await open();
    const details = () => env.requests.filter(([path]) => path.endsWith('/activities/byob')).length;
    const refresh = async () => { await env.poll(); app.render(); await settle(); app.render(); };
    env.state.saved = ['a']; env.state.participant.submitted.byob = true;
    await refresh(); assert.deepEqual(ranking(app, 'winner'), ['a']); assert.equal(details(), 2);
    await refresh(); assert.equal(details(), 2);
    choose(app, 'winner');
    env.state.saved = ['c']; env.state.participant.detailVersion = 'changed';
    await refresh(); assert.equal(details(), 3); assert.deepEqual(ranking(app, 'winner'), ['b']);
    assert(hasText(app, '수정 중 · 아직 제출되지 않았습니다.'));
    assert.deepEqual(JSON.parse([...env.storage.values()][0]).submittedRanking, ['c']);
    app.close(); app = await open(); assert.deepEqual(ranking(app, 'winner'), ['b']);
    const ballot = () => named(app.render().tree, 'SingleWineBallot').props;
    ballot().onPhoto(ballot().candidates[0]);
    env.state.candidates[0].photoUrl = 'replacement'; env.state.participant.detailVersion = 'photo';
    await refresh(); assert.equal(ballot().candidates[0].photoUrl, 'replacement');
    assert.equal(named(app.render().tree,'PhotoDialog').props.photo.photoUrl, 'replacement');
    assert.deepEqual(ranking(app, 'winner'), ['b']);
    env.state.candidates[0].name = 'corrected'; env.state.candidates[0].description = 'updated';
    env.state.participant.detailVersion = 'metadata'; await refresh();
    assert.equal(ballot().candidates[0].name, 'corrected');
    assert.equal(named(app.render().tree,'PhotoDialog').props.photo.description, 'updated');
    assert.deepEqual(ranking(app, 'winner'), ['b']);
    env.state.saved = ['b']; env.state.participant.detailVersion = 'matched';
    await refresh(); assert.equal(env.storage.size, 0); assert(hasText(app, '제출 완료'));
    env.state.saved = ['a']; env.state.participant.detailVersion = 'again';
    await refresh(); assert.deepEqual(ranking(app, 'winner'), ['a']);
  } finally { app?.close(); env.restore(); }
});

test('a lost confirmation cannot confirm a local update when the next poll returns the original version', async () => {
  const env = environment('winner', ['a']); let app;
  try {
    env.state.participant.detailVersion = 'original';
    app = await open(); choose(app, 'winner');
    env.state.bootstrapFailure = true; await submit(app);
    assert.deepEqual(env.state.saved, ['b']); assert.ok(hasText(app, '투표는 저장됐지만'));
    env.state.saved = ['a']; env.state.bootstrapFailure = false;
    await env.poll(); assert.equal(hasText(app, '제출 완료'), false);
    await settle(); app.render();
    assert.deepEqual(ranking(app, 'winner'), ['a']);
    assert.ok(hasText(app, '제출 완료')); assert.equal(hasText(app, '투표는 저장됐지만'), false);
  } finally { app?.close(); env.restore(); }
});

test('a failed detail reload suppresses stale confirmation and backs off independently of bootstrap', async t => {
  const env = environment('winner', ['a']); let app;
  const original = fetch; let failures = 0, now = 100000;
  t.mock.method(Date, 'now', () => now);
  try {
    env.state.participant.detailVersion = 'first'; app = await open();
    env.state.saved = ['b']; env.state.participant.detailVersion = 'changed';
    globalThis.fetch = (path, init) => {
      if (path.endsWith('/activities/byob')) { failures++; return Response.json({error:'상세 조회 실패'}, {status:503}); }
      return original(path, init);
    };
    const tick = async ms => { now += ms; await env.poll(); app.render(); await settle(); app.render(); };
    await tick(3000); assert.equal(failures, 1);
    assert.ok(hasText(app, '상세 조회 실패')); assert.equal(hasText(app, '제출 완료'), false);
    await tick(3000); assert.equal(failures, 1); await tick(3000); assert.equal(failures, 2);
    await tick(9000); assert.equal(failures, 2);
    globalThis.fetch = original; await tick(3000);
    assert.deepEqual(ranking(app, 'winner'), ['b']); assert.ok(hasText(app, '제출 완료'));
    assert.equal(hasText(app, '상세 조회 실패'), false);
    env.state.participant.detailVersion = 'next'; env.state.saved = ['c']; await tick(3000);
    assert.deepEqual(ranking(app, 'winner'), ['c']);
  } finally { app?.close(); env.restore(); }
});

for (const edit of [null, 'c', 'a']) test(`a lost PUT response preserves the next choice, even a return to the old answer (edit: ${edit})`, async () => {
  const env = environment('winner', edit === 'a' ? ['a'] : null); let app;
  try {
    if (edit === 'a') env.state.participant.detailVersion = 'original';
    env.state.lostResponse = true;
    app = await open(); choose(app, 'winner'); await submit(app);
    assert.ok(hasText(app, '연결을 확인한 뒤')); assert.deepEqual(env.state.saved, ['b']);
    if (edit) named(app.render().tree, 'SingleWineBallot').props.onSelect(edit);
    assert.ok(hasText(app, '확인 중'));
    assert.doesNotMatch(JSON.stringify(app.render().tree), /제출 완료|미제출/);
    assert.equal(hasText(app, '수정 중 · 아직 제출되지 않았습니다.'), !!edit);
    if (edit === 'a') env.state.participant.detailVersion = 'changed';
    await env.poll(); app.render(); await settle(); app.render();
    assert.equal(hasText(app, '연결을 확인한 뒤'), false);
    assert.equal(hasText(app, '제출 완료'), !edit); assert.deepEqual(ranking(app, 'winner'), [edit ?? 'b']);
    if (edit) {
      assert.deepEqual(JSON.parse([...env.storage.values()][0]).submittedRanking, ['b']);
      app.close(); app = await open(); assert.deepEqual(ranking(app, 'winner'), [edit]);
      assert.ok(hasText(app, '수정 중 · 아직 제출되지 않았습니다.'));
    } else assert.equal(env.storage.size, 0);
    assert.equal(env.requests.filter(([, verb]) => verb === 'PUT').length, 1);
  } finally { app?.close(); env.restore(); }
});

for (const committed of [true, false]) test(`reload before the next poll keeps an edit after an uncertain PUT (committed: ${committed})`, async () => {
  const env = environment('winner', ['a']); let app;
  try {
    env.state.lostResponse = committed; env.state.saveFailure = !committed;
    app = await open(); choose(app, 'winner'); await submit(app);
    named(app.render().tree, 'SingleWineBallot').props.onSelect('c');
    assert.deepEqual(env.state.saved, [committed ? 'b' : 'a']);
    app.close(); app = await open();
    assert.deepEqual(ranking(app, 'winner'), ['c']);
    assert.ok(hasText(app, '수정 중 · 아직 제출되지 않았습니다.'));
    // After confirmation, a later change to the other possible answer must supersede the draft.
    app.close(); env.state.saved = [committed ? 'a' : 'b']; app = await open();
    assert.deepEqual(ranking(app, 'winner'), env.state.saved); assert.equal(env.storage.size, 0);
    assert.equal(env.requests.filter(([, verb]) => verb === 'PUT').length, 1);
  } finally { app?.close(); env.restore(); }
});

for (const failure of [400, 503]) test(`an edit after a lost PUT and a failed resubmission survives reload before confirmation (${failure})`, async () => {
  const env = environment(); let app;
  try {
    app = await open(); choose(app, 'winner');
    env.state.lostResponse = true; await submit(app);
    assert.deepEqual(env.state.saved, ['b']);
    named(app.render().tree, 'SingleWineBallot').props.onSelect('c');
    env.state.lostResponse = false; env.state.saveFailure = failure; await submit(app);
    assert.ok(hasText(app, '실제 저장 실패'));
    named(app.render().tree, 'SingleWineBallot').props.onSelect('a');
    const pending = JSON.parse([...env.storage.values()][0]);
    assert.deepEqual(pending.ranking, ['a']); assert.deepEqual(pending.sentRanking, ['c']);
    assert.deepEqual(pending.unresolvedRankings, failure === 400 ? [['b']] : [['b'], ['c']]);
    app.close(); app = await open();
    assert.deepEqual(ranking(app, 'winner'), ['a']);
    assert.ok(hasText(app, '수정 중 · 아직 제출되지 않았습니다.')); assert.equal(hasText(app, '제출 완료'), false);
    assert.deepEqual(JSON.parse([...env.storage.values()][0]).submittedRanking, ['b']);
    assert.deepEqual(env.state.saved, ['b']);
    assert.deepEqual(env.requests.filter(([, verb]) => verb === 'PUT').map(([, , data]) => data.ranking), [['b'], ['c']]);
  } finally { app?.close(); env.restore(); }
});

test("an edit after a failed read of another device's submission survives reload", async () => {
  const env = environment(); let app;
  try {
    app = await open();
    env.state.saved = ['a']; env.state.participant.submitted.byob = true;
    env.state.participant.detailVersion = 'other-device'; env.state.detailFailure = true;
    await env.poll(); app.render(); await settle(); app.render();
    assert.ok(hasText(app, '상세 조회 실패'));
    choose(app, 'winner'); assert.equal(hasText(app, '제출 완료'), false);
    app.close(); env.state.detailFailure = false; app = await open();
    assert.deepEqual(ranking(app, 'winner'), ['b']);
    assert.ok(hasText(app, '수정 중 · 아직 제출되지 않았습니다.')); assert.equal(hasText(app, '제출 완료'), false);
    assert.deepEqual(JSON.parse([...env.storage.values()][0]).submittedRanking, ['a']);
    app.close(); app = await open(); assert.deepEqual(ranking(app, 'winner'), ['b']);
    assert.deepEqual(env.state.saved, ['a']);
    assert.equal(env.requests.filter(([, verb]) => verb === 'PUT').length, 0);
  } finally { app?.close(); env.restore(); }
});

for (const change of ['ballot', 'ballot after prefetch', 'wine']) test(`a pending draft after a failed detail read handles a change to the ${change} on reload`, async () => {
  const env = environment(); let app;
  try {
    app = await open();
    env.state.saved = ['a']; env.state.participant.submitted.byob = true;
    env.state.participant.detailVersion = 'first'; env.state.detailFailure = true;
    await env.poll(); app.render(); await settle();
    assert.ok(hasText(app, '상세 조회 실패'));
    choose(app, 'winner'); app.close();
    if (change === 'ballot after prefetch') {
      const url = '/v/poll/api/bootstrap';
      globalThis.__byobPrefetch = { url, response: fetch(url, { method: 'GET' }), at: Date.now() };
    }
    const changedVote = change !== 'wine';
    if (changedVote) env.state.saved = ['c'];
    else env.state.candidates[0].photoUrl = 'replacement';
    env.state.participant.detailVersion = 'second'; env.state.detailFailure = false;
    app = await open();
    assert.deepEqual(ranking(app, 'winner'), changedVote ? ['c'] : ['b']);
    assert.equal(env.storage.size, changedVote ? 0 : 1);
    assert.equal(hasText(app, '수정 중 · 아직 제출되지 않았습니다.'), !changedVote);
    assert.equal(hasText(app, '제출 완료'), changedVote);
    assert.deepEqual(env.state.saved, changedVote ? ['c'] : ['a']);
    assert.equal(env.requests.filter(([, verb]) => verb === 'PUT').length, 0);
  } finally { delete globalThis.__byobPrefetch; app?.close(); env.restore(); }
});

for (const failure of ['lost PUT', 'failed detail']) for (const recovery of ['poll', 'reload']) for (const [initial, newer] of [[null, 'a'], ['a', 'a'], ['a', 'b']]) {
  test(`pending draft on ${recovery} after ${failure} (${initial ?? 'empty'} → b → ${newer})`, async t => {
    const env = environment('winner', initial && [initial]); let app, now = 100000;
    t.mock.method(Date, 'now', () => now);
    try {
      app = await open();
      if (failure === 'lost PUT') {
        choose(app, 'winner'); env.state.lostResponse = true; await submit(app);
      } else {
        env.state.saved = ['b']; env.state.participant.submitted.byob = true;
        env.state.participant.detailVersion = 'second'; env.state.detailFailure = true;
        await env.poll(); app.render(); await settle();
        assert.ok(hasText(app, '상세 조회 실패'));
        env.state.detailFailure = false;
      }
      assert.deepEqual(env.state.saved, ['b']);
      named(app.render().tree, 'SingleWineBallot').props.onSelect('c');
      env.state.saved = [newer]; env.state.participant.detailVersion = 'third';
      const unresolved = failure === 'lost PUT' && newer === 'b';
      if (recovery === 'poll') {
        now += 6000; await env.poll(); app.render(); await settle();
        assert.deepEqual(ranking(app, 'winner'), [unresolved ? 'c' : newer]);
      }
      app.close(); app = await open();
      assert.deepEqual(ranking(app, 'winner'), [unresolved ? 'c' : newer]);
      assert.equal(env.storage.size, unresolved ? 1 : 0);
      assert.equal(hasText(app, '제출 완료'), !unresolved);
      assert.equal(hasText(app, '수정 중 · 아직 제출되지 않았습니다.'), unresolved);
      assert.equal(env.requests.filter(([, method]) => method === 'PUT').length, failure === 'lost PUT' ? 1 : 0);
    } finally { app?.close(); env.restore(); }
  });
}

for (const versioned of [true, false]) test(`a newer identical ranking supersedes a draft on reload (initial version stored: ${versioned})`, async () => {
  const env = environment('winner', ['a']); let app;
  try {
    app = await open(); choose(app, 'winner'); app.close();
    const [key] = env.storage.keys();
    if (!versioned) {
      const draft = JSON.parse(env.storage.get(key));
      delete draft.submittedBallotVersion;
      env.storage.set(key, JSON.stringify(draft));
      app = await open(); assert.deepEqual(ranking(app, 'winner'), ['b']); app.close();
    }
    assert.equal(JSON.parse(env.storage.get(key)).submittedBallotVersion, env.state.ballotVersion);
    env.state.saved = ['a'];
    app = await open();
    assert.deepEqual(ranking(app, 'winner'), ['a']); assert.equal(env.storage.size, 0);
    assert.ok(hasText(app, '제출 완료'));
  } finally { app?.close(); env.restore(); }
});

for (const confirmedBy of ['detail', 'PUT']) test(`an old bootstrap cannot replace the version confirmed by ${confirmedBy} after an uncertain save`, async () => {
  const env = environment('winner', ['a']); let app;
  try {
    if (confirmedBy === 'detail') {
      const url = '/v/poll/api/bootstrap';
      globalThis.__byobPrefetch = { url, response: fetch(url, { method: 'GET' }), at: Date.now() };
      env.state.saved = ['b'];
      app = await open();
    } else {
      app = await open(); choose(app, 'winner'); env.state.bootstrapFailure = true; await submit(app);
      env.state.bootstrapFailure = false;
    }
    assert.deepEqual(ranking(app, 'winner'), ['b']);
    named(app.render().tree, 'SingleWineBallot').props.onSelect('c');
    env.state.saveFailure = true; await submit(app);
    named(app.render().tree, 'SingleWineBallot').props.onSelect('a');
    app.close(); app = await open();
    assert.deepEqual(ranking(app, 'winner'), ['a']);
    assert.ok(hasText(app, '수정 중 · 아직 제출되지 않았습니다.'));
    assert.deepEqual(env.state.saved, ['b']);
  } finally { delete globalThis.__byobPrefetch; app?.close(); env.restore(); }
});

for (const method of ['winner', 'custom', 'full']) for (const recovery of ['reload', 'poll'])
for (const observation of ['confirmation only', 'before and after acknowledgement', 'retry after failed confirmation'])
for (const superseded of [false, true]) test(`${method}: delayed PUT acknowledgement, ${observation}, ${recovery} (later write: ${superseded})`, async t => {
  const initial = method === 'winner' ? ['a'] : method === 'custom' ? ['a', 'b'] : ['a', 'b', 'c'];
  const env = environment(method, initial); let app, release, now = 100000;
  t.mock.method(Date, 'now', () => now);
  const original = fetch;
  globalThis.fetch = async (path, init) => {
    const reply = await original(path, init);
    if (init.method === 'PUT') await new Promise(resolve => { release = resolve; });
    return reply;
  };
  try {
    env.state.participant.detailVersion = 'first';
    app = await open(); const sent = choose(app, method);
    const saving = submit(app); await settle(); app.render();
    assert.deepEqual(env.state.saved, sent);
    env.state.saved = initial; env.state.participant.detailVersion = 'other-device';
    if (observation !== 'confirmation only') { await env.poll(); app.render(); }
    env.state.bootstrapFailure = observation === 'retry after failed confirmation';
    env.state.detailFailure = true;
    release(); await saving; app.render();
    if (env.state.bootstrapFailure) {
      env.state.bootstrapFailure = false; await env.poll(); app.render();
    }
    await settle(); assert.ok(hasText(app, '상세 조회 실패'));
    if (method === 'winner') named(app.render().tree, 'SingleWineBallot').props.onSelect('c');
    if (method === 'custom') named(app.render().tree, 'CustomRankBallot').props.onSelect('c', 0);
    if (method === 'full') named(app.render().tree, 'RankedBallot').props.onMove('c', 0);
    const edited = ranking(app, method);
    assert.equal(edited[0], 'c');
    assert.ok(hasText(app, '수정 중 · 아직 제출되지 않았습니다.'));
    if (superseded) { env.state.saved = initial; env.state.participant.detailVersion = 'later'; }
    env.state.detailFailure = false;
    if (recovery === 'reload') { app.close(); app = await open(); }
    else { now += 6000; await env.poll(); app.render(); await settle(); app.render(); }
    assert.deepEqual(ranking(app, method), superseded ? initial : edited);
    assert.equal(hasText(app, '제출 완료'), superseded);
    assert.equal(hasText(app, '수정 중 · 아직 제출되지 않았습니다.'), !superseded);
    assert.equal(env.storage.size, superseded ? 0 : 1);
    assert.deepEqual(env.state.saved, initial);
    assert.equal(env.requests.filter(([, verb]) => verb === 'PUT').length, 1);
  } finally { app?.close(); env.restore(); }
});

test('a rename without a successful bootstrap cannot replace the ballot version confirmed by PUT', async () => {
  const env = environment('winner', ['a']); let app;
  try {
    env.state.participant.detailVersion = 'first';
    app = await open(); choose(app, 'winner');
    env.state.bootstrapFailure = true; await submit(app);
    assert.deepEqual(env.state.saved, ['b']);
    env.state.detailFailure = true;
    nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '이름 변경').props.onClick();
    nodes(app.render().appTree).find(node => node.type === 'input').props.onChange({ target: { value: '새 이름' } });
    await nodes(app.render().appTree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
    app.render(); await settle();
    named(app.render().tree, 'SingleWineBallot').props.onSelect('c');
    env.state.bootstrapFailure = env.state.detailFailure = false;
    app.close(); app = await open();
    assert.deepEqual(ranking(app, 'winner'), ['c']);
    assert.ok(hasText(app, '수정 중 · 아직 제출되지 않았습니다.'));
    assert.deepEqual(env.state.saved, ['b']);
  } finally { app?.close(); env.restore(); }
});

test('a definite 4xx rejection leaves an active edit intact when another ballot arrives', async () => {
  const env = environment('winner', ['a']); let app;
  try {
    app = await open(); choose(app, 'winner');
    env.state.saveFailure = 400; await submit(app);
    assert.ok(hasText(app, '실제 저장 실패'));
    env.state.saved = ['c']; env.state.participant.detailVersion = 'newer';
    await env.poll(); app.render(); await settle(); app.render();
    assert.deepEqual(ranking(app, 'winner'), ['b']);
    assert.ok(hasText(app, '수정 중 · 아직 제출되지 않았습니다.'));
    app.close(); app = await open();
    assert.deepEqual(ranking(app, 'winner'), ['b']); assert.deepEqual(env.state.saved, ['c']);
    assert.equal(env.requests.filter(([, verb]) => verb === 'PUT').length, 1);
  } finally { app?.close(); env.restore(); }
});

test('a confirmed current choice clears the error for a different failed submission', async () => {
  const env = environment('winner', ['a']); let app;
  try {
    env.state.participant.detailVersion = 'first'; app = await open(); choose(app, 'winner');
    env.state.saveFailure = true; await submit(app); assert.ok(hasText(app, '실제 저장 실패'));
    named(app.render().tree, 'SingleWineBallot').props.onSelect('c');
    env.state.saved = ['c']; env.state.participant.detailVersion = 'another-device';
    await env.poll(); app.render(); await settle(); app.render();
    assert.deepEqual(ranking(app, 'winner'), ['c']); assert.equal(env.storage.size, 0);
    assert.ok(hasText(app, '제출 완료')); assert.equal(hasText(app, '실제 저장 실패'), false);
    assert.equal(env.requests.filter(([, verb]) => verb === 'PUT').length, 1);
  } finally { app?.close(); env.restore(); }
});

test('returning to the confirmed answer after a failed save clears the obsolete error and draft', async () => {
  const env = environment('winner', ['a']); let app;
  try {
    app = await open(); choose(app, 'winner'); env.state.saveFailure = true; await submit(app);
    await env.poll(); app.render(); await settle(); app.render();
    assert.ok(hasText(app, '실제 저장 실패'));
    named(app.render().tree, 'SingleWineBallot').props.onSelect('a');
    assert.ok(hasText(app, '제출 완료')); assert.equal(hasText(app, '실제 저장 실패'), false);
    assert.equal(env.storage.size, 0);
  } finally { app?.close(); env.restore(); }
});

test('a matching detail reply overtaken by a newer version cannot clear the active draft', async () => {
  const env = environment('winner', ['a']); let app, release;
  const original = fetch;
  try {
    env.state.participant.detailVersion = 'first'; app = await open(); choose(app, 'winner');
    globalThis.fetch = async (path, init) => {
      const reply = await original(path, init);
      if (!release && path.endsWith('/activities/byob')) return new Promise(resolve => { release = () => resolve(reply); });
      return reply;
    };
    env.state.saved = ['b']; env.state.participant.detailVersion = 'intermediate';
    await env.poll(); app.render(); await settle();
    env.state.saved = ['c']; env.state.participant.detailVersion = 'latest';
    await env.poll(); app.render(); release(); await settle(); app.render(); await settle(); app.render();
    assert.deepEqual(ranking(app, 'winner'), ['b']); assert.ok(hasText(app, '수정 중'));
    assert.deepEqual(JSON.parse([...env.storage.values()][0]).submittedRanking, ['c']);
  } finally { app?.close(); env.restore(); }
});

for (const own of [false, true]) test(`a failed detail read keeps the status neutral and identifies an acknowledged save (own: ${own})`, async t => {
  const env = environment('winner', ['a']); let app, now = 100000;
  t.mock.method(Date, 'now', () => now);
  try {
    env.state.participant.detailVersion = 'first'; app = await open(); choose(app, 'winner');
    env.state.detailFailure = true; env.state.participant.detailVersion = 'changed';
    if (own) await submit(app);
    else { env.state.saved = ['b']; await env.poll(); }
    app.render(); await settle(); const tree = app.render().tree;
    const footer = nodes(tree).find(node => node.props.className === 'form-footer');
    assert.ok(hasText(app, '상세 조회 실패')); assert.match(JSON.stringify(footer), /최신 저장본 확인 중/);
    assert.equal(JSON.stringify(footer).includes('투표를 저장했습니다.'), own);
    assert.doesNotMatch(JSON.stringify(footer), /미제출|아직 제출되지 않았습니다|제출 완료/);
    assert.deepEqual(ranking(app, 'winner'), ['b']);
    if (own) {
      named(app.render().tree, 'SingleWineBallot').props.onSelect('c');
      assert.ok(hasText(app, '수정 중 · 아직 제출되지 않았습니다.'));
      assert.equal(hasText(app, '투표를 저장했습니다.'), false);
      named(app.render().tree, 'SingleWineBallot').props.onSelect('b');
      assert.equal(hasText(app, '수정 중'), false);
    }
    now += 6000; env.state.detailFailure = false; await env.poll(); app.render(); await settle(); app.render();
    assert.equal(hasText(app, '확인 중'), false); assert.equal(hasText(app, '상세 조회 실패'), false);
    assert.ok(hasText(app, own ? '투표를 저장했습니다.' : '제출 완료')); assert.equal(env.storage.size, 0);
  } finally { app?.close(); env.restore(); }
});

for (const method of ['winner', 'full', 'custom']) test(`${method}: reload restores only the tab draft and successful submission removes it`, async () => {
  const env = environment(method); let app;
  try {
    app = await open(); const expected = choose(app, method);
    assert.equal(env.storage.size, 1); app.close(); app = await open();
    assert.deepEqual(ranking(app, method), expected);
    await submit(app); app.render(); assert.equal(env.storage.size, 0); assert.deepEqual(env.state.saved, expected);
    assert.deepEqual(env.requests.find(([, verb]) => verb === 'PUT')[2], { ranking: expected, revision: 2, expectedParticipantId: 'joined', expectedDraftSessionKey: env.state.participant.draftSessionKey });
    app.close(); app = await open(); assert.deepEqual(ranking(app, method), expected);
  } finally { app?.close(); env.restore(); }
});

test('partial custom drafts preserve empty rank slots across reload', async () => {
  const env = environment('custom'); let app;
  try {
    app = await open(); named(app.render().tree, 'CustomRankBallot').props.onSelect('c', 1); app.render(); app.close(); app = await open();
    assert.deepEqual(ranking(app, 'custom'), ['', 'c']);
    assert.equal(nodes(app.render().tree).find(node => node.type === 'button' && node.props.className === 'primary').props.disabled, true);
  } finally { app?.close(); env.restore(); }
});

test('a selection is persisted before another render or effect can run', async () => {
  const env = environment('custom'); let app;
  try {
    app = await open(); named(app.render().tree, 'CustomRankBallot').props.onSelect('c', 1);
    assert.deepEqual(JSON.parse([...env.storage.values()][0]).ranking, ['', 'c']);
    app.close(); app = await open(); assert.deepEqual(ranking(app, 'custom'), ['', 'c']);
  } finally { app?.close(); env.restore(); }
});

test('drafts are isolated by poll, revision and participant; identity change and logout clear the previous draft', async () => {
  const env = environment(); let app;
  try {
    app = await open(); choose(app, 'winner'); const [key, draft] = [...env.storage][0]; app.close();
    location.pathname = '/v/another'; app = await open(); assert.deepEqual(ranking(app, 'winner'), []); app.close();
    location.pathname = '/v/poll'; env.state.activity = { ...env.state.activity, revision: 3 }; app = await open(); assert.deepEqual(ranking(app, 'winner'), []); app.close();
    env.state.activity = { ...env.state.activity, revision: 2 }; env.state.participant = { id: 'another', name: '다른 참가자' }; app = await open(); assert.deepEqual(ranking(app, 'winner'), []); app.close();
    env.state.participant = { id: 'joined', name: '참가자', draftSessionKey: 'a'.repeat(64) }; app = await open(); assert.deepEqual(ranking(app, 'winner'), ['b']);
    env.state.participant = { id: 'another', name: '다른 참가자' }; await env.poll(); app.render(); await settle(); app.render();
    assert.equal(env.storage.has(key), false); assert.deepEqual(ranking(app, 'winner'), []);
    choose(app, 'winner'); assert.equal(env.storage.size, 1);
    await nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '로그아웃').props.onClick();
    assert.equal(env.storage.size, 0); app.render();
    assert.equal(env.storage.size, 0); assert.equal(env.state.participant, null);
    assert.ok(draft.includes('"b"'));
  } finally { app?.close(); env.restore(); }
});

test('a round reset clears the current tab draft and never restores it in the new round', async () => {
  const env = environment(); let app;
  try {
    app = await open(); choose(app, 'winner');
    env.state.activity = { ...env.state.activity, revision: 3 }; env.state.participant = null;
    await env.poll(); app.render(); assert.equal(env.storage.size, 0);
    env.state.participant = { id: 'joined', name: '참가자' }; await env.poll(); app.render(); await settle(); app.render();
    assert.deepEqual(ranking(app, 'winner'), []);
  } finally { app?.close(); env.restore(); }
});

test('a newer server submission supersedes a stale tab draft without writing to the server', async () => {
  const env = environment('winner', ['a']); let app;
  try {
    app = await open(); choose(app, 'winner'); app.close(); env.state.saved = ['c']; app = await open();
    assert.deepEqual(ranking(app, 'winner'), ['c']); assert.equal(env.storage.size, 0);
    assert.equal(env.requests.filter(([, verb]) => verb === 'PUT').length, 0);
  } finally { app?.close(); env.restore(); }
});

test('separate tab storage keeps two drafts independent without submitting either one', async () => {
  const env = environment(); let app;
  const firstStorage = sessionStorage, secondDrafts = new Map();
  const secondStorage = { getItem: key => secondDrafts.get(key) ?? null, setItem: (key, value) => secondDrafts.set(key, value), removeItem: key => secondDrafts.delete(key) };
  try {
    app = await open(); choose(app, 'winner'); app.close();
    globalThis.sessionStorage = secondStorage; app = await open(); assert.deepEqual(ranking(app, 'winner'), []);
    named(app.render().tree, 'SingleWineBallot').props.onSelect('c'); app.close();
    globalThis.sessionStorage = firstStorage; app = await open(); assert.deepEqual(ranking(app, 'winner'), ['b']); app.close();
    globalThis.sessionStorage = secondStorage; app = await open(); assert.deepEqual(ranking(app, 'winner'), ['c']);
    assert.equal(env.requests.filter(([, verb]) => verb === 'PUT').length, 0);
  } finally { app?.close(); env.restore(); }
});

test('a delayed submission blocks identity remounts, then a newer draft survives reload after saving completes', async () => {
  const env = environment(); let app, release;
  const originalFetch = fetch;
  globalThis.fetch = (path, init) => init.method === 'PUT' ? new Promise(resolve => { release = async () => resolve(await originalFetch(path, init)); }) : originalFetch(path, init);
  try {
    app = await open(); choose(app, 'winner'); const key = app.render().key;
    const saving = submit(app); const tree = app.render().appTree;
    const changeName = nodes(tree).find(node => node.type === 'button' && node.props.children === '이름 변경');
    const logout = nodes(tree).find(node => node.type === 'button' && node.props.children === '로그아웃');
    assert.equal(changeName.props.disabled, true); assert.equal(logout.props.disabled, true);
    changeName.props.onClick(); await logout.props.onClick();
    assert.equal(app.render().key, key); assert.ok(app.render().tree);
    assert.equal(named(app.render().tree, 'SingleWineBallot').props.disabled, true);
    assert.equal(env.requests.filter(([path]) => path.endsWith('/session')).length, 0);
    await release(); await saving; app.render();
    assert.equal(nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '이름 변경').props.disabled, false);
    named(app.render().tree, 'SingleWineBallot').props.onSelect('c');
    app.close(); app = await open(); assert.deepEqual(ranking(app, 'winner'), ['c']); assert.deepEqual(env.state.saved, ['b']);
  } finally { app?.close(); env.restore(); }
});

test('renaming sends PATCH and keeps the same ballot, unsaved choice and draft; a taken name shows the server message', async () => {
  const env = environment(); let app;
  const find = label => nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === label);
  const rename = async name => {
    nodes(app.render().appTree).find(node => node.type === 'input' && node.props.id === 'participant-name').props.onChange({ target: { value: name } });
    await nodes(app.render().appTree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); return JSON.stringify(app.render().appTree);
  };
  try {
    app = await open(); choose(app, 'winner'); const key = app.render().key, drafts = JSON.stringify([...env.storage]);
    find('이름 변경').props.onClick(); let text = JSON.stringify(app.render().appTree);
    assert.ok(text.includes('제출한 표와 선택은 새 이름으로 그대로 옮겨집니다.')); assert.ok(!text.includes('동명이인'));
    assert.equal(app.render().key, key, 'the ballot stays mounted while the name form is open'); assert.deepEqual(ranking(app, 'winner'), ['b']);
    env.state.nameTaken = true; text = await rename('쓰는 이름');
    assert.ok(text.includes('이미 있는 이름입니다. 그 이름으로 참여하려면 로그아웃한 뒤 다시 입장해 주세요.')); assert.ok(find('취소'), 'the form stays open after a refused name');
    env.state.nameTaken = false; text = await rename('새 이름');
    assert.deepEqual(env.requests.filter(([path]) => path.endsWith('/session')), ['쓰는 이름', '새 이름'].map(name => ['/v/poll/api/session', 'PATCH', { name, expectedParticipantId: 'joined' }]), 'renaming never enters again with POST and names the participant on screen');
    assert.ok(text.includes('이름을 변경했습니다.')); assert.ok(find('이름 변경')); assert.equal(env.state.participant.id, 'joined');
    assert.ok(nodes(app.render().appTree).some(node => node.type === 'strong' && node.props.children === '새 이름'));
    assert.equal(app.render().key, key); assert.deepEqual(ranking(app, 'winner'), ['b']); assert.equal(JSON.stringify([...env.storage]), drafts);
    assert.equal(env.requests.filter(([, verb]) => verb === 'PUT').length, 0);
  } finally { app?.close(); env.restore(); }
});

for (const earlier of [false, true]) for (const retry of ['manual', 'poll']) test(`a saved ${earlier ? 'earlier-name restoration' : 'ordinary rename'} closes after bootstrap 503 and retries only GET (${retry})`, async () => {
  const env = environment('winner', earlier ? ['a'] : null); let app;
  try {
    app = await open(); choose(app, 'winner');
    nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '이름 변경').props.onClick();
    nodes(app.render().appTree).find(node => node.type === 'input' && node.props.id === 'participant-name').props.onChange({ target: { value: '저장된 이름' } });
    env.state.continueAs = earlier ? 'earlier' : undefined; env.state.bootstrapFailure = true;
    await nodes(app.render().appTree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); app.render(); await settle(); app.render();
    const tree = app.render().appTree;
    assert.ok(!nodes(tree).some(node => node.type === 'input' && node.props.id === 'participant-name'), 'a successful PATCH must close its form even if bootstrap fails');
    assert.ok(JSON.stringify(tree).includes('이름을 변경했습니다.'));
    assert.ok(nodes(tree).some(node => node.type === 'strong' && node.props.children === '저장된 이름'));
    const participant = named(tree, 'RankedVote').props.participant;
    assert.equal(participant.id, earlier ? 'earlier' : 'joined');
    assert.deepEqual(participant.submitted, earlier ? undefined : { byob: false }, 'a new ID receives no invented submission flag');
    assert.deepEqual(ranking(app, 'winner'), ['b']);
    env.state.bootstrapFailure = false;
    if (retry === 'manual') await nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '다시 불러오기').props.onClick();
    else await env.poll();
    app.render(); await settle(); app.render();
    assert.equal(env.requests.filter(([, verb]) => verb === 'PATCH').length, 1);
    assert.equal(env.requests.filter(([, verb]) => verb === 'POST').length, 0);
    assert.ok(!JSON.stringify(app.render().appTree).includes('연결 오류'));
    assert.deepEqual(named(app.render().appTree, 'RankedVote').props.participant.submitted, { byob: earlier });
    assert.deepEqual(ranking(app, 'winner'), ['b']);
  } finally { app?.close(); env.restore(); }
});

test('an actually refused rename retains its input and error without claiming success or refreshing', async () => {
  const env = environment(); let app;
  try {
    app = await open();
    nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '이름 변경').props.onClick();
    nodes(app.render().appTree).find(node => node.type === 'input' && node.props.id === 'participant-name').props.onChange({ target: { value: '사용 중 이름' } });
    env.state.nameTaken = true; const before = env.requests.filter(([path]) => path.endsWith('/bootstrap')).length;
    await nodes(app.render().appTree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
    assert.equal(nodes(app.render().appTree).find(node => node.type === 'input' && node.props.id === 'participant-name').props.value, '사용 중 이름');
    assert.ok(JSON.stringify(app.render().appTree).includes('이미 있는 이름입니다.'));
    assert.ok(!JSON.stringify(app.render().appTree).includes('이름을 변경했습니다.'));
    assert.equal(env.requests.filter(([path]) => path.endsWith('/bootstrap')).length, before);
  } finally { app?.close(); env.restore(); }
});

test('a late rename acknowledgement cannot replace a newer session observation or copy its old draft into that session', async () => {
  const env = environment(); let app, release;
  try {
    app = await open(); choose(app, 'winner');
    nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '이름 변경').props.onClick();
    nodes(app.render().appTree).find(node => node.type === 'input' && node.props.id === 'participant-name').props.onChange({ target: { value: '저장된 이름' } });
    env.state.continueAs = 'earlier'; env.state.renameReply = new Promise(resolve => { release = resolve; });
    const saving = nodes(app.render().appTree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); await settle();
    env.state.participant = { id: 'other', name: '다른 사람', submitted: { byob: false }, draftSessionKey: 'b'.repeat(64) };
    await env.poll(); env.state.bootstrapFailure = true;
    release(); await saving; app.render();
    assert.equal(named(app.render().appTree, 'RankedVote').props.participant.id, 'other', 'a newer confirmed session wins over the returned identity');
    env.state.bootstrapFailure = false;
    await nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '다시 불러오기').props.onClick(); app.render(); await settle(); app.render();
    assert.equal(named(app.render().appTree, 'RankedVote').props.participant.id, 'other');
    assert.deepEqual(ranking(app, 'winner'), []);
    assert.equal(env.requests.filter(([, verb]) => verb === 'PATCH').length, 1);
  } finally { app?.close(); env.restore(); }
});

test('a normal same-session poll during a delayed rename reply still shows the saved new identity after confirmation 503', async () => {
  const env = environment('winner', ['a']); let app, release;
  try {
    app = await open(); choose(app, 'winner');
    nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '이름 변경').props.onClick();
    nodes(app.render().appTree).find(node => node.type === 'input' && node.props.id === 'participant-name').props.onChange({ target: { value: '저장된 이름' } });
    env.state.continueAs = 'earlier'; env.state.renameReply = new Promise(resolve => { release = resolve; });
    const saving = nodes(app.render().appTree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); await settle();
    await env.poll(); env.state.bootstrapFailure = true;
    release(); await saving; app.render(); await settle(); app.render();
    const tree = app.render().appTree, participant = named(tree, 'RankedVote').props.participant;
    assert.equal(participant.id, 'earlier'); assert.equal(participant.name, '저장된 이름');
    assert.deepEqual(participant.submitted, { byob: true }, 'only the observed bootstrap supplies submission status');
    assert.ok(JSON.stringify(tree).includes('이름을 변경했습니다.'));
    assert.ok(JSON.stringify(tree).includes('최신 투표 정보를 불러오지 못했습니다.'));
    assert.deepEqual(ranking(app, 'winner'), ['b']);
    assert.equal(env.requests.filter(([, verb]) => verb === 'PATCH').length, 1);
  } finally { app?.close(); env.restore(); }
});

for (const earlier of [false, true]) test(`a second intentional rename after failed reads cannot restore an older bootstrap identity (${earlier ? 'restored ID' : 'same ID'})`, async () => {
  const env = environment(); let app;
  const rename = async value => {
    nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '이름 변경').props.onClick();
    nodes(app.render().appTree).find(node => node.type === 'input' && node.props.id === 'participant-name').props.onChange({ target: { value } });
    await nodes(app.render().appTree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); app.render(); await settle(); app.render();
  };
  try {
    app = await open(); env.state.bootstrapFailure = true; env.state.continueAs = earlier ? 'earlier' : undefined;
    await rename('첫 이름'); await rename('둘째 이름');
    const participant = named(app.render().appTree, 'RankedVote').props.participant;
    assert.equal(participant.id, earlier ? 'earlier' : 'joined'); assert.equal(participant.name, '둘째 이름');
    assert.deepEqual(env.requests.filter(([, verb]) => verb === 'PATCH').map(([, , body]) => body.expectedParticipantId), ['joined', earlier ? 'earlier' : 'joined']);
    assert.ok(!nodes(app.render().appTree).some(node => node.type === 'input' && node.props.id === 'participant-name'));
  } finally { app?.close(); env.restore(); }
});

test('an older bootstrap reply cannot restore the pre-rename identity or round after confirmation refresh', async () => {
  const env = environment(); let app, release;
  const originalFetch = fetch; let holdNextBootstrap = false;
  globalThis.fetch = async (path, init) => {
    const response = await originalFetch(path, init);
    if (path.endsWith('/bootstrap') && holdNextBootstrap) { holdNextBootstrap = false; return new Promise(resolve => { release = () => resolve(response); }); }
    if (path.endsWith('/session') && init.method === 'PATCH') env.state.activity = { ...env.state.activity, revision: 3 };
    return response;
  };
  try {
    app = await open(); choose(app, 'winner');
    nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '이름 변경').props.onClick();
    nodes(app.render().appTree).find(node => node.type === 'input' && node.props.id === 'participant-name').props.onChange({ target: { value: '저장된 이름' } });
    holdNextBootstrap = true; const oldPoll = env.poll(); await settle();
    env.state.continueAs = 'earlier';
    await nodes(app.render().appTree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); app.render(); await settle(); app.render();
    release(); await oldPoll; app.render();
    const participant = named(app.render().appTree, 'RankedVote');
    assert.equal(participant.props.activity.revision, 3); assert.equal(participant.props.participant.id, 'earlier');
    assert.deepEqual(ranking(app, 'winner'), []);
    assert.equal(env.requests.filter(([, verb]) => verb === 'PATCH').length, 1);
  } finally { app?.close(); env.restore(); }
});

for (const submitted of [false, true]) test(`renaming to a name an earlier round left behind follows the new participant id with the ${submitted ? 'submitted vote and its unsent edit' : 'unsent selection'}`, async () => {
  const env = environment('winner', submitted ? ['a'] : null); let app;
  const draftIds = () => [...env.storage.keys()].map(key => JSON.parse(key.slice(key.indexOf(':') + 1))[2]);
  try {
    app = await open(); choose(app, 'winner'); const key = app.render().key; assert.deepEqual(draftIds(), ['session:' + 'a'.repeat(64)]);
    nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '이름 변경').props.onClick();
    nodes(app.render().appTree).find(node => node.type === 'input' && node.props.id === 'participant-name').props.onChange({ target: { value: '예전 이름' } });
    env.state.continueAs = 'earlier';
    await nodes(app.render().appTree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
    app.render(); await settle(); app.render(); await settle();
    assert.ok(JSON.stringify(app.render().appTree).includes('이름을 변경했습니다.'));
    assert.notEqual(app.render().key, key, 'the ballot reloads under the new participant id');
    assert.deepEqual(ranking(app, 'winner'), ['b'], 'the selection on screen follows');
    assert.deepEqual(draftIds(), ['session:' + 'a'.repeat(64)], 'the same session draft survives the participant ID move');
    assert.equal(hasText(app, '수정 중 · 아직 제출되지 않았습니다.'), submitted, 'the submitted state stays as the server has it');
    await env.poll(); app.render(); assert.deepEqual(ranking(app, 'winner'), ['b'], 'a later refresh keeps it');
    await submit(app);
    assert.deepEqual(env.requests.filter(([, verb]) => verb === 'PUT').map(([, , body]) => [body.expectedParticipantId, body.ranking]), [['earlier', ['b']]], 'the vote is sent for the new id');
    assert.ok(hasText(app, '투표를 저장했습니다.')); assert.deepEqual(draftIds(), []);
  } finally { app?.close(); env.restore(); }
});

for (const method of ['winner', 'full', 'custom']) for (const submitted of [false, true]) for (const recovery of ['poll', 'reload']) test(`${method}: a name restored on another device keeps this session's ${submitted ? 'unsent edit' : 'unsent draft'} on ${recovery}`, async () => {
  const saved = submitted ? method === 'winner' ? ['a'] : method === 'full' ? ['a', 'b', 'c'] : ['a', 'b'] : null;
  const env = environment(method, saved); let app;
  env.state.participant.draftSessionKey = 'a'.repeat(64);
  try {
    app = await open(); const expected = choose(app, method);
    env.state.participant = { ...env.state.participant, id: 'earlier', name: '예전 이름' };
    if (recovery === 'reload') { app.close(); app = await open(); }
    else { await env.poll(); app.render(); await settle(); app.render(); }
    assert.deepEqual(ranking(app, method), expected);
    app.close(); app = await open(); assert.deepEqual(ranking(app, method), expected);
    await submit(app);
    assert.deepEqual(env.requests.filter(([, verb]) => verb === 'PUT').at(-1)[2], { ranking: expected, revision: 2, expectedParticipantId: 'earlier', expectedDraftSessionKey: env.state.participant.draftSessionKey });
  } finally { app?.close(); env.restore(); }
});

for (const nextSession of ['b'.repeat(64), undefined, 'invalid']) test(`an ID change without the same valid session binding never adopts another participant's draft (${nextSession ? nextSession.slice(0, 7) : 'missing'})`, async () => {
  const env = environment(); let app;
  try {
    app = await open(); choose(app, 'winner');
    env.state.participant = { ...env.state.participant, id: 'another', draftSessionKey: nextSession };
    await env.poll(); app.render(); await settle(); app.render();
    assert.deepEqual(ranking(app, 'winner'), []); assert.equal(env.storage.size, 0);
  } finally { app?.close(); env.restore(); }
});

for (const sameName of [false, true]) test(`prefetched bootstrap cannot restore or submit a draft after ${sameName ? 'same-name login' : 'another participant logs in'}`, async () => {
  const env = environment('winner', ['a']); let app;
  try {
    app = await open(); choose(app, 'winner'); app.close();
    const draft = [...env.storage], url = '/v/poll/api/bootstrap';
    globalThis.__byobPrefetch = { url, response: fetch(url, { method: 'GET' }), at: Date.now() };
    env.state.participant = { ...env.state.participant, id: sameName ? 'joined' : 'other', draftSessionKey: 'b'.repeat(64) };
    env.state.bootstrapFailure = true;
    app = await open();
    assert.equal(named(app.render().tree, 'SingleWineBallot'), undefined);
    assert.deepEqual([...env.storage], draft);
    assert.equal(env.requests.at(-1)[0], url, 'the mismatch immediately refreshes bootstrap');
    await submit(app);
    assert.equal(env.requests.filter(([, verb]) => verb === 'PUT').length, 0);
    env.state.bootstrapFailure = false; await env.poll(); app.render(); await settle();
    assert.deepEqual(ranking(app, 'winner'), ['a']); assert.equal(env.storage.size, 0);
    assert.deepEqual(env.state.saved, ['a']);
  } finally { delete globalThis.__byobPrefetch; app?.close(); env.restore(); }
});

for (const status of [401, 409]) test(`a detail session error (${status}) refreshes bootstrap without clearing a moved participant's draft`, async () => {
  const env = environment('winner', ['a']); let app;
  try {
    app = await open(); choose(app, 'winner'); app.close();
    const draft = [...env.storage], original = fetch;
    globalThis.fetch = async (path, init) => {
      if (path.endsWith('/activities/byob')) {
        globalThis.fetch = original;
        env.state.participant.id = 'earlier';
        return Response.json({ error: '참여 세션 변경', code: status === 401 ? 'unauthorized' : 'participant_changed' }, { status });
      }
      return original(path, init);
    };
    app = await open();
    assert.equal(named(app.render().appTree, 'RankedVote').props.participant.id, 'earlier');
    assert.deepEqual([...env.storage], draft);
    await settle();
    assert.deepEqual(ranking(app, 'winner'), ['b']); assert.ok(hasText(app, '수정 중'));
    assert.deepEqual(env.state.saved, ['a']);
  } finally { app?.close(); env.restore(); }
});

function useOldDetail(includeId) {
  const original = fetch;
  globalThis.fetch = async (path, init) => {
    const response = await original(path, init);
    if (!path.endsWith('/activities/byob')) return response;
    const detail = await response.json();
    delete detail.draftSessionKey;
    delete detail.ballotVersion;
    if (!includeId) delete detail.participantId;
    return Response.json(detail);
  };
  return original;
}

for (const includeId of [true, false]) test(`an older Worker without a detail session key allows manual voting (participant ID supplied: ${includeId})`, async () => {
  const env = environment('winner', ['a']); let app;
  try {
    useOldDetail(includeId);
    app = await open(); choose(app, 'winner'); app.close(); app = await open();
    assert.deepEqual(ranking(app, 'winner'), ['a']);
    assert.equal(env.storage.size, 0);
    assert.equal(hasText(app, '와인을 한 병 선택하세요'), false);
    assert.doesNotMatch(JSON.stringify(app.render().appTree), /참여 정보가 바뀌었습니다/);
    assert.equal(env.requests.filter(([path]) => path.endsWith('/bootstrap')).length, 2);
    choose(app, 'winner');
    await submit(app);
    assert.deepEqual(env.requests.find(([, method]) => method === 'PUT')[2], { revision: 2, ranking: ['b'], expectedParticipantId: 'joined' });
    assert.deepEqual(env.state.saved, ['b']);
  } finally { app?.close(); env.restore(); }
});

for (const includeId of [true, false]) test(`unbound detail cannot transfer a session draft to a same-name login (participant ID supplied: ${includeId})`, async () => {
  const env = environment('winner', ['a']); let app;
  try {
    app = await open();
    named(app.render().tree, 'SingleWineBallot').props.onSelect('c');
    const draft = [...env.storage];
    app.close(); useOldDetail(includeId);
    app = await open();
    assert.deepEqual(ranking(app, 'winner'), ['a']);
    assert.deepEqual([...env.storage], draft);
    env.state.participant.draftSessionKey = 'b'.repeat(64);
    await submit(app);
    assert.equal(env.requests.filter(([, method]) => method === 'PUT').length, 0);
    assert.deepEqual(env.state.saved, ['a']); assert.deepEqual([...env.storage], draft);
  } finally { app?.close(); env.restore(); }
});

test('unbound detail cannot clear a bound draft, even if the saved ballot matches', async () => {
  const env = environment('winner', ['a']); let app;
  try {
    app = await open(); choose(app, 'winner'); app.close();
    const draft = [...env.storage];
    env.state.saved = ['b'];
    const original = useOldDetail(false);
    app = await open(); assert.deepEqual([...env.storage], draft);
    named(app.render().tree, 'SingleWineBallot').props.onSelect('c');
    assert.deepEqual([...env.storage], draft);
    await submit(app); assert.deepEqual(env.state.saved, ['c']);
    assert.deepEqual([...env.storage], draft);
    app.close(); globalThis.fetch = original; app = await open();
    assert.deepEqual(ranking(app, 'winner'), ['c']); assert.equal(env.storage.size, 0);
  } finally { app?.close(); env.restore(); }
});

test('a verified edit cannot lose its session guard during an unbound detail refresh', async () => {
  const env = environment('winner', ['a']); let app;
  try {
    app = await open(); choose(app, 'winner');
    const draft = [...env.storage];
    const original = useOldDetail(false);
    env.state.participant.detailVersion = 'older-worker';
    await env.poll(); app.render(); await settle(); app.render();
    assert.deepEqual([...env.storage], draft);
    globalThis.fetch = original;
    env.state.participant.draftSessionKey = 'b'.repeat(64);
    await submit(app);
    assert.equal(env.requests.filter(([, method]) => method === 'PUT').length, 0);
    assert.deepEqual(env.state.saved, ['a']);
    env.state.participant.draftSessionKey = 'a'.repeat(64);
    env.state.participant.detailVersion = 'current-worker';
    await env.poll(); app.render(); await settle(); app.render();
    assert.deepEqual(ranking(app, 'winner'), ['b']);
    assert.ok(hasText(app, '수정 중 · 아직 제출되지 않았습니다.'));
  } finally { app?.close(); env.restore(); }
});

test('a new participant confirmed after a stale prefetch keeps the session change notice', async () => {
  const env = environment('winner', ['a']); let app;
  try {
    const url = '/v/poll/api/bootstrap';
    globalThis.__byobPrefetch = { url, response: fetch(url, { method: 'GET' }), at: Date.now() };
    env.state.participant = { ...env.state.participant, id: 'other', name: 'Other', draftSessionKey: 'b'.repeat(64) };
    app = await open(); await settle();
    assert.deepEqual(ranking(app, 'winner'), ['a']);
    assert.equal(named(app.render().appTree, 'RankedVote').props.participant.id, 'other');
    assert.match(JSON.stringify(app.render().appTree), /참여 정보가 바뀌었습니다/);
  } finally { delete globalThis.__byobPrefetch; app?.close(); env.restore(); }
});

test('a transient detail mismatch retries after bootstrap confirms the original session', async t => {
  const env = environment('winner', ['a']); let app, now = 100000;
  t.mock.method(Date, 'now', () => now);
  try {
    app = await open(); choose(app, 'winner'); app.close();
    const original = fetch; let reads = 0;
    globalThis.fetch = async (path, init) => {
      const response = await original(path, init);
      if (path.endsWith('/activities/byob') && ++reads === 1)
        return Response.json({ ...await response.json(), draftSessionKey: 'b'.repeat(64), mine: { ranking: ['b'] } });
      return response;
    };
    app = await open(); assert.equal(env.storage.size, 1);
    assert.match(JSON.stringify(app.render().appTree), /참여 정보가 바뀌었습니다/);
    now += 3000; await env.poll(); app.render(); await settle();
    assert.equal(reads, 2); assert.deepEqual(ranking(app, 'winner'), ['b']);
    assert.doesNotMatch(JSON.stringify(app.render().appTree), /참여 정보가 바뀌었습니다/);
    assert.ok(hasText(app, '수정 중 · 아직 제출되지 않았습니다.'));
    assert.deepEqual(env.state.saved, ['a']);
  } finally { app?.close(); env.restore(); }
});

test('same-name login between detail and submit rejects the old ballot and refreshes the session', async () => {
  const env = environment('winner', ['a']); let app;
  try {
    app = await open(); choose(app, 'winner');
    env.state.participant.draftSessionKey = 'b'.repeat(64);
    await submit(app); await settle(); app.render(); await settle();
    assert.deepEqual(env.state.saved, ['a']); assert.deepEqual(ranking(app, 'winner'), ['a']);
    assert.equal(env.storage.size, 0);
    assert.match(JSON.stringify(app.render().appTree), /참여 정보가 바뀌었습니다/);
    choose(app, 'winner'); await submit(app);
    assert.deepEqual(env.state.saved, ['b']);
    assert.doesNotMatch(JSON.stringify(app.render().appTree), /참여 정보가 바뀌었습니다/);
  } finally { app?.close(); env.restore(); }
});

test('a mismatched participant ID on refresh cannot confirm a draft even if the session key matches', async () => {
  const env = environment(); let app;
  try {
    app = await open(); choose(app, 'winner');
    const draft = [...env.storage];
    env.state.participant.detailVersion = 'changed'; await env.poll();
    env.state.participant.id = 'earlier'; env.state.saved = ['b']; env.state.bootstrapFailure = true;
    app.render(); await settle(); app.render();
    assert.deepEqual([...env.storage], draft);
    assert.equal(hasText(app, '제출 완료'), false);
    await submit(app); assert.equal(env.requests.filter(([, verb]) => verb === 'PUT').length, 0);
    env.state.bootstrapFailure = false; await env.poll(); app.render(); await settle();
    assert.deepEqual(ranking(app, 'winner'), ['b']); assert.equal(env.storage.size, 0);
  } finally { app?.close(); env.restore(); }
});

test('a new login session for the same participant cannot retain the previous session draft in memory or after reload', async () => {
  const env = environment(); let app;
  try {
    app = await open(); choose(app, 'winner'); const key = app.render().key;
    env.state.participant = { ...env.state.participant, draftSessionKey: 'b'.repeat(64) };
    await env.poll(); app.render(); await settle(); app.render();
    assert.notEqual(app.render().key, key); assert.deepEqual(ranking(app, 'winner'), []); assert.equal(env.storage.size, 0);
    app.close(); app = await open(); assert.deepEqual(ranking(app, 'winner'), []);
  } finally { app?.close(); env.restore(); }
});

test('a simultaneous round change never moves an old draft even if its session binding is unchanged', async () => {
  const env = environment(); let app;
  try {
    app = await open(); choose(app, 'winner');
    env.state.activity = { ...env.state.activity, revision: 3 };
    env.state.participant = { ...env.state.participant, id: 'earlier' };
    await env.poll(); app.render(); await settle(); app.render();
    assert.deepEqual(ranking(app, 'winner'), []); assert.equal(env.storage.size, 0);
  } finally { app?.close(); env.restore(); }
});

test('a legacy same-ID draft keeps its payload and validation when binding to the current session', async () => {
  const env = environment(); let app;
  try {
    app = await open(); choose(app, 'winner'); const [[key, serialized]] = [...env.storage]; app.close();
    const parts = JSON.parse(key.slice(key.indexOf(':') + 1));
    const legacy = 'byob-vote-draft:' + JSON.stringify([parts[0], parts[1], 'joined']);
    env.storage.delete(key); env.storage.set(legacy, serialized);
    app = await open(); assert.deepEqual(ranking(app, 'winner'), ['b']);
    assert.equal(env.storage.get(key), serialized); assert.equal(env.storage.has(legacy), false);
  } finally { app?.close(); env.restore(); }
});

test('another device restoring a name never overrides a newer server ballot with an old unsent edit', async () => {
  const env = environment('winner', ['a']); let app;
  try {
    app = await open(); choose(app, 'winner');
    env.state.participant = { ...env.state.participant, id: 'earlier' }; env.state.saved = ['c'];
    await env.poll(); app.render(); await settle(); app.render();
    assert.deepEqual(ranking(app, 'winner'), ['c']); assert.equal(env.storage.size, 0);
  } finally { app?.close(); env.restore(); }
});

test('editing after a successful rename reply but before its bootstrap reply preserves the newest selection', async () => {
  const env = environment(); let app, release;
  const originalFetch = fetch; let holdBootstrap = false;
  globalThis.fetch = async (path, init) => {
    const response = await originalFetch(path, init);
    if (path.endsWith('/session') && init.method === 'PATCH') holdBootstrap = true;
    if (path.endsWith('/bootstrap') && holdBootstrap) { holdBootstrap = false; return new Promise(resolve => { release = () => resolve(response); }); }
    return response;
  };
  try {
    app = await open(); choose(app, 'winner');
    nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '이름 변경').props.onClick();
    nodes(app.render().appTree).find(node => node.type === 'input' && node.props.id === 'participant-name').props.onChange({ target: { value: '예전 이름' } });
    env.state.continueAs = 'earlier';
    const saving = nodes(app.render().appTree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); await settle();
    app.render(); await settle(); app.render();
    named(app.render().tree, 'SingleWineBallot').props.onSelect('c');
    release(); await saving; app.render(); await settle(); app.render();
    assert.deepEqual(ranking(app, 'winner'), ['c']);
    app.close(); app = await open(); assert.deepEqual(ranking(app, 'winner'), ['c']);
  } finally { app?.close(); env.restore(); }
});

test('a rename form stays bound to its original ID after another device restores the name', async () => {
  const env = environment(); let app;
  try {
    app = await open(); choose(app, 'winner');
    nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '이름 변경').props.onClick();
    nodes(app.render().appTree).find(node => node.type === 'input' && node.props.id === 'participant-name').props.onChange({ target: { value: 'must not rename' } });
    env.state.participant = { ...env.state.participant, id: 'earlier', name: '예전 이름' };
    await env.poll(); app.render(); await settle(); app.render();
    await nodes(app.render().appTree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); app.render(); await settle(); app.render();
    assert.equal(env.state.participant.name, '예전 이름'); assert.deepEqual(ranking(app, 'winner'), ['b']);
    assert.deepEqual(env.requests.filter(([, verb]) => verb === 'PATCH').at(-1)[2], { name: 'must not rename', expectedParticipantId: 'joined' });
  } finally { app?.close(); env.restore(); }
});

test('a rename form never turns its typed name into a new join after another tab logs out', async () => {
  const env = environment(); let app;
  try {
    app = await open();
    nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '이름 변경').props.onClick();
    nodes(app.render().appTree).find(node => node.type === 'input' && node.props.id === 'participant-name').props.onChange({ target: { value: 'rename only' } });
    env.state.participant = null; await env.poll(); app.render();
    await nodes(app.render().appTree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); app.render();
    assert.equal(env.requests.filter(([, verb]) => verb === 'POST').length, 0);
    assert.equal(env.requests.filter(([, verb]) => verb === 'PATCH').length, 0, 'an observed logout ends renaming without another request');
    assert.equal(env.state.participant, null);
    assert.equal(nodes(app.render().appTree).find(node => node.type === 'input' && node.props.id === 'participant-name').props.value, '');
    assert.ok(JSON.stringify(app.render().appTree).includes('참여 세션이 종료되었습니다.'));
    const join = nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '참여하기');
    assert.ok(join); assert.equal(join.props.disabled, true);
  } finally { app?.close(); env.restore(); }
});

test('a rename rejected with 401 clears the form and returns to normal entry without posting the typed name', async () => {
  const env = environment(); let app;
  try {
    app = await open();
    nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '이름 변경').props.onClick();
    nodes(app.render().appTree).find(node => node.type === 'input' && node.props.id === 'participant-name').props.onChange({ target: { value: 'rename only' } });
    env.state.participant = null;
    await nodes(app.render().appTree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); app.render(); await settle(); app.render();
    assert.deepEqual(env.requests.filter(([, verb]) => verb === 'PATCH').at(-1)[2], { name: 'rename only', expectedParticipantId: 'joined' });
    assert.equal(env.requests.filter(([, verb]) => verb === 'POST').length, 0);
    assert.equal(nodes(app.render().appTree).find(node => node.type === 'input' && node.props.id === 'participant-name').props.value, '');
    assert.ok(JSON.stringify(app.render().appTree).includes('참여 세션이 종료되었습니다.'));
    assert.ok(nodes(app.render().appTree).some(node => node.type === 'button' && node.props.children === '참여하기'));
  } finally { app?.close(); env.restore(); }
});

test('a reload that overtakes the rename reply does not drop the unsent selection, and a form showing someone else renames nobody', async () => {
  const env = environment(); let app, release;
  const draftIds = () => [...env.storage.keys()].map(key => JSON.parse(key.slice(key.indexOf(':') + 1))[2]);
  const type = name => {
    nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '이름 변경')?.props.onClick();
    nodes(app.render().appTree).find(node => node.type === 'input' && node.props.id === 'participant-name').props.onChange({ target: { value: name } });
  };
  const save = () => nodes(app.render().appTree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
  const rename = name => { type(name); return save(); };
  const closedOn = name => {
    const text = JSON.stringify(app.render().appTree);
    assert.ok(text.includes('다른 화면에서 참가자 이름이 바뀌었습니다.')); assert.equal(env.state.participant.name, name);
    assert.ok(nodes(app.render().appTree).some(node => node.type === 'strong' && node.props.children === name));
    assert.ok(!nodes(app.render().appTree).some(node => node.type === 'input' && node.props.id === 'participant-name'));
  };
  try {
    app = await open(); choose(app, 'winner'); const key = app.render().key;
    env.state.continueAs = 'earlier'; env.state.renameReply = new Promise(resolve => { release = resolve; });
    const saving = rename('예전 이름'); await settle();
    await env.poll(); assert.equal(app.render().key, key, 'the reload waits for the rename'); assert.deepEqual(draftIds(), ['session:' + 'a'.repeat(64)]);
    release(); await saving; app.render(); await settle(); app.render(); await settle();
    assert.notEqual(app.render().key, key); assert.deepEqual(ranking(app, 'winner'), ['b']); assert.deepEqual(draftIds(), ['session:' + 'a'.repeat(64)]);
    // Another tab entered as someone else: the server refuses the stale form, which closes onto the name bar of who this browser is now.
    env.state.continueAs = undefined; env.state.participant = { id: 'other', name: '다른 사람', submitted: { byob: false } };
    await rename('잘못 바뀔 이름'); app.render(); await settle(); closedOn('다른 사람');
    // The same after a reload has put the newcomer behind the open form: the form still belongs to the participant it was opened for.
    type('또 잘못 바뀔 이름'); env.state.participant = { id: 'third', name: '세 번째 사람', submitted: { byob: false } };
    await env.poll(); app.render(); await settle();
    await save(); app.render(); await settle(); closedOn('세 번째 사람');
    assert.deepEqual(env.requests.filter(([, verb]) => verb === 'PATCH').at(-1)[2], { name: '또 잘못 바뀔 이름', expectedParticipantId: 'other' });
  } finally { app?.close(); env.restore(); }
});

test('an address with no vote explains it once and stops polling and retrying', async () => {
  const env = environment(); env.state.missing = true; let app;
  try {
    app = await open(); const text = JSON.stringify(app.render().appTree);
    assert.ok(text.includes('투표 주소가 없습니다')); assert.ok(text.includes('호스트에게 투표 주소를 다시 확인해 주세요.'));
    assert.equal(nodes(app.render().appTree).filter(node => node.type === 'button').length, 0, 'there is nothing to retry');
    await assert.rejects(env.poll(), /an active poll is scheduled/); await settle(); app.render();
    assert.equal(env.requests.length, 1);
  } finally { app?.close(); env.restore(); }
});

test('other addresses under /v/ show the same notice instead of the host login, without asking the server', () => {
  const env = environment();
  try {
    for (const pathname of ['/v/poll/extra', '/v/poll/extra/more', '/v/']) {
      location.pathname = pathname; const entry = mount(App);
      try {
        const tree = entry.render(), text = JSON.stringify(tree);
        assert.ok(text.includes('투표 주소가 없습니다') && text.includes('호스트에게 투표 주소를 다시 확인해 주세요.'), pathname);
        assert.equal(named(tree, 'MemberPortal'), undefined); assert.equal(named(tree, 'ParticipantApp'), undefined);
      } finally { entry.close(); }
    }
    location.pathname = '/v/poll'; const entry = mount(App);
    try { assert.equal(entry.render().type.name, 'ParticipantApp', 'a vote address still opens the vote'); } finally { entry.close(); }
    assert.equal(env.requests.length, 0);
  } finally { env.restore(); }
});

for (const commitBeforeResponse of [true, false]) test(`closing and reopening the same round waits for the previous submission before loading an editable ballot (${commitBeforeResponse ? 'committed response delayed' : 'commit delayed'})`, async () => {
  const env = environment(); let app, release;
  const originalFetch = fetch;
  globalThis.fetch = async (path, init) => {
    if (init.method !== 'PUT') return originalFetch(path, init);
    const response = commitBeforeResponse ? await originalFetch(path, init) : null;
    return new Promise(resolve => { release = async () => resolve(response ?? await originalFetch(path, init)); });
  };
  try {
    app = await open(); choose(app, 'winner'); const saving = submit(app); await settle(); app.render();
    assert.deepEqual(env.state.saved, commitBeforeResponse ? ['b'] : null);
    env.state.activity = { ...env.state.activity, status: 'closed' }; await env.poll(); app.render();
    env.state.activity = { ...env.state.activity, status: 'open' }; await env.poll(); app.render(); await settle();
    const before = app.render().tree, ballot = named(before, 'SingleWineBallot');
    assert.ok(!ballot || ballot.props.disabled, 'the replacement form must wait for the previous submission');
    assert.equal(env.requests.filter(([path]) => path.endsWith('/activities/byob')).length, 1, 'a replacement form must not load an outdated server ballot');
    await release(); await saving; app.render(); await settle(); app.render();
    assert.deepEqual(ranking(app, 'winner'), ['b']);
    named(app.render().tree, 'SingleWineBallot').props.onSelect('c');
    app.render(); env.state.saveFailure = true;
    const failed = submit(app); await settle(); app.render(); await release(); await failed; app.render(); await settle(); app.render();
    assert.equal(hasText(app, '실제 저장 실패'), true, 'resuming an old submission cannot make future submissions reset the form');
    assert.deepEqual(ranking(app, 'winner'), ['c']);
    app.close(); app = await open(); assert.deepEqual(ranking(app, 'winner'), ['c']); assert.deepEqual(env.state.saved, ['b']);
  } finally { app?.close(); env.restore(); }
});

for (const changedScope of ['round', 'participant', 'session']) test(`an old ${changedScope} submission cannot unlock or overwrite a newer scope submission`, async () => {
  const env = environment(); let app;
  const originalFetch = fetch, releases = [];
  globalThis.fetch = async (path, init) => {
    const response = await originalFetch(path, init);
    return init.method === 'PUT' ? new Promise(resolve => { releases.push(() => resolve(response)); }) : response;
  };
  try {
    app = await open(); choose(app, 'winner'); const first = submit(app); await settle(); app.render();
    env.state.activity = { ...env.state.activity, revision: changedScope === 'round' ? 3 : 2 };
    env.state.participant = { id: changedScope === 'participant' ? 'another' : 'joined', name: '현재 참가자', submitted: { byob: false }, draftSessionKey: (changedScope === 'round' ? 'a' : 'b').repeat(64) };
    env.state.saved = null;
    await env.poll(); app.render(); await settle(); app.render();
    assert.equal(named(app.render().tree, 'SingleWineBallot').props.disabled, false, 'an old scope cannot lock the new scope');
    named(app.render().tree, 'SingleWineBallot').props.onSelect('c'); app.render();
    const second = submit(app); await settle(); app.render();
    releases[0](); await first; app.render();
    assert.equal(named(app.render().tree, 'SingleWineBallot').props.disabled, true, 'ending an old request cannot unlock the current request');
    assert.equal(nodes(app.render().appTree).find(node => node.type === 'button' && node.props.children === '이름 변경').props.disabled, true);
    assert.deepEqual(ranking(app, 'winner'), ['c']); assert.deepEqual(env.state.saved, ['c']);
    releases[1](); await second; app.render();
    assert.equal(named(app.render().tree, 'SingleWineBallot').props.disabled, false);
    named(app.render().tree, 'SingleWineBallot').props.onSelect('a');
    app.close(); app = await open(); assert.deepEqual(ranking(app, 'winner'), ['a']); assert.deepEqual(env.state.saved, ['c']);
  } finally { app?.close(); env.restore(); }
});

test('corrupt or incompatible local drafts and blocked storage never prevent server ballots loading', async () => {
  const env = environment('winner', ['a']); let app;
  try {
    app = await open(); choose(app, 'winner'); const key = [...env.storage.keys()][0]; app.close();
    for (const value of ['{invalid', JSON.stringify({ method: 'winner', count: 1, submittedRanking: ['a'], ranking: ['missing'] }), JSON.stringify({ method: 'full', count: 3, submittedRanking: ['a'], ranking: ['b'] })]) {
      env.storage.set(key, value); app = await open(); assert.deepEqual(ranking(app, 'winner'), ['a']); app.close();
    }
    globalThis.sessionStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('blocked'); } };
    app = await open(); assert.deepEqual(ranking(app, 'winner'), ['a']); choose(app, 'winner'); await submit(app); assert.deepEqual(env.state.saved, ['b']);
  } finally { app?.close(); env.restore(); }
});

for (const method of ['winner', 'full', 'custom']) for (const previouslySubmitted of [false, true]) test(`${method}: a fresh successful poll clears only the post-save confirmation warning (${previouslySubmitted ? 'update' : 'first submission'})`, async () => {
  const saved = previouslySubmitted ? method === 'winner' ? ['a'] : method === 'full' ? ['a', 'b', 'c'] : ['a', 'b'] : null;
  const env = environment(method, saved); let app;
  try {
    app = await open(); choose(app, method); env.state.bootstrapFailure = true; await submit(app);
    assert.equal(hasText(app, '투표는 저장됐지만'), true);
    assert.equal(hasText(app, '제출 완료'), false);
    // An old submitted=true flag cannot confirm this update before another successful response.
    app.render(); assert.equal(hasText(app, '투표는 저장됐지만'), true);
    env.state.bootstrapFailure = false; await env.poll(); app.render();
    assert.equal(hasText(app, '투표는 저장됐지만'), false);
    assert.equal(hasText(app, '제출 완료'), true);
    assert.equal(env.requests.filter(([, verb]) => verb === 'PUT').length, 1);
  } finally { app?.close(); env.restore(); }
});

test('a successful poll cannot hide a new draft save failure after an earlier confirmation warning', async () => {
  const env = environment(); let app;
  try {
    app = await open(); choose(app, 'winner'); env.state.bootstrapFailure = true; await submit(app); app.render();
    named(app.render().tree, 'SingleWineBallot').props.onSelect('c'); app.render();
    env.state.saveFailure = true; await submit(app); app.render();
    env.state.bootstrapFailure = false; env.state.participant.detailVersion = 'new';
    await env.poll(); app.render(); await settle(); app.render();
    assert.equal(hasText(app, '실제 저장 실패'), true); assert.deepEqual(ranking(app, 'winner'), ['c']);
    assert.equal(hasText(app, '투표를 저장했습니다.'), false); assert.deepEqual(env.state.saved, ['b']);
    app.close(); app = await open(); assert.deepEqual(ranking(app, 'winner'), ['c']);
  } finally { app?.close(); env.restore(); }
});

test('confirmation recovery preserves a newer unsaved draft and never presents it as saved', async () => {
  const env = environment(); let app;
  try {
    app = await open(); choose(app, 'winner'); env.state.bootstrapFailure = true; await submit(app); app.render();
    named(app.render().tree, 'SingleWineBallot').props.onSelect('c'); app.render();
    assert.equal(hasText(app, '투표는 저장됐지만'), true);
    assert.equal(hasText(app, '확인 중'), true); assert.equal(hasText(app, '수정 중 · 아직 제출되지 않았습니다.'), true);
    env.state.bootstrapFailure = false; env.state.participant = { ...env.state.participant, submitted: { byob: false } };
    await env.poll(); app.render(); assert.equal(hasText(app, '투표는 저장됐지만'), true);
    env.state.participant = { ...env.state.participant, submitted: { byob: true } };
    await env.poll(); app.render(); assert.equal(hasText(app, '투표는 저장됐지만'), false);
    assert.equal(hasText(app, '투표를 저장했습니다.'), false); assert.deepEqual(ranking(app, 'winner'), ['c']);
    assert.equal(hasText(app, '제출 완료'), false); assert.equal(hasText(app, '수정 중 · 아직 제출되지 않았습니다.'), true);
    app.close(); app = await open(); assert.deepEqual(ranking(app, 'winner'), ['c']); assert.deepEqual(env.state.saved, ['b']);
  } finally { app?.close(); env.restore(); }
});
