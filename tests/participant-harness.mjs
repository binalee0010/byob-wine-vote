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
function sentSubmission(init) {
  return { id: init.headers['X-Ballot-Submission-Id'], seq: Number(init.headers['X-Ballot-Sequence']) };
}
function environment(method = 'winner', saved = null, { ordered = false } = {}) {
  const previous = Object.fromEntries(['window', 'document', 'fetch', 'location', 'sessionStorage', 'clearTimeout', 'participantHooks'].map(key => [key, globalThis[key]]));
  const polls = [], timers = new Map(), storage = new Map(), requests = []; let nextTimer = 0;
  globalThis.sessionStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) };
  globalThis.window = { setTimeout(fn, delay) { const id = ++nextTimer; if ([3000, 6000, 12000, 24000, 30000].includes(delay)) { polls.push(id); timers.set(id, fn); } return id; }, clearTimeout(id) { timers.delete(id); }, requestAnimationFrame() {} };
  const counters = new Map();
  window.localStorage = { getItem: key => counters.get(key) ?? null, setItem: (key, value) => counters.set(key, value) };
  globalThis.clearTimeout = window.clearTimeout;
  globalThis.document = { getElementById: () => null, addEventListener() {}, removeEventListener() {} };
  globalThis.location = { pathname: '/v/poll' };
  let revision = 0;
  const state = {
    activity: { id: 'byob', title: '질문', revision: 2, status: 'open', started: true, published: false, resultVisibility: 'private', votingMethod: method, rankPoints: [5, 2] },
    participant: { id: 'joined', name: '참가자', submitted: { byob: !!saved }, draftSessionKey: 'a'.repeat(64) },
    get saved() { return saved; },
    set saved(value) { saved = value; revision++; if (ordered) this.participant.appliedSubmissionId = null; },
    get ballotVersion() { return saved ? 'ballot-' + revision : undefined; },
    bootstrapFailure: false, saveFailure: false,
  };
  if (ordered) Object.assign(state.participant, { sessionSubmission: null, appliedSubmissionId: null });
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
    if (init.method === 'GET' && state.activity.status !== 'open') return Response.json({ error: '투표 마감', code: 'activity_unavailable' }, { status: 403 });
    if (init.method === 'GET' && state.detailFailure) return Response.json({ error: '상세 조회 실패' }, { status: 503 });
    const receipt = () => ({ sessionSubmission: state.participant?.sessionSubmission, appliedSubmissionId: state.participant?.appliedSubmissionId, ballotVersion: state.ballotVersion });
    if (init.method === 'GET') return Response.json({ activity: state.activity, participantId: state.participant?.id, draftSessionKey: state.participant?.draftSessionKey, ...receipt(), candidates, selectionCount: method === 'full' ? candidates.length : method === 'winner' ? 1 : 2, mine: state.saved ? { ranking: state.saved } : null });
    const { expectedDraftSessionKey } = JSON.parse(init.body);
    if (expectedDraftSessionKey !== undefined && expectedDraftSessionKey !== state.participant.draftSessionKey)
      return Response.json({ error: '참여 세션이 변경되었습니다.', code: 'participant_changed' }, { status: 409 });
    if (state.activity.status !== 'open') return Response.json({ error: '투표 마감', code: 'activity_closed' }, { status: 409 });
    if (state.saveFailure) return Response.json({ error: '실제 저장 실패' }, { status: state.saveFailure === true ? 503 : state.saveFailure });
    const submission = sentSubmission(init);
    if (ordered && submission.seq <= (state.participant.sessionSubmission?.seq ?? 0)) {
      if (submission.id === state.participant.appliedSubmissionId) return Response.json({ ok: true, ...receipt() });
      return Response.json({ ok: false, superseded: true, mine: { ranking: saved }, ...receipt() });
    }
    state.saved = JSON.parse(init.body).ranking;
    if (ordered) Object.assign(state.participant, { sessionSubmission: submission, appliedSubmissionId: submission.id });
    state.participant = { ...state.participant, submitted: { byob: true } };
    if (state.lostResponse) throw new Error('lost response');
    return Response.json({ ok: true, ...receipt() });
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

export { App, mount, nodes, named, settle, environment, open, choose, ranking, submit, hasText, sentSubmission };
