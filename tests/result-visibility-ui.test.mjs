import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const bundle = await build({ stdin: { contents: `export {default as App,RankedVote,viewChangeReason,SingleWineBallot,CustomRankBallot,RankedResultList,ResultScoring} from './App'; export {default as RankedBallot} from './RankedBallot'; export {Progress,RankedResponses} from './Admin'; export {questionHeading} from './format'; export {progressServerFields,progressSettingsUpdate} from './forms';`, resolveDir: fileURLToPath(new URL('../src', import.meta.url)), loader: 'tsx' }, bundle: true, write: false, format: 'esm', platform: 'browser', plugins: [{ name: 'visibility-hooks', setup(builder) {
  builder.onResolve({ filter: /^react$/ }, () => ({ path: 'hooks', namespace: 'test' }));
  builder.onLoad({ filter: /^hooks$/, namespace: 'test' }, () => ({ contents: `export const useState=v=>globalThis.visibilityHooks.state(v);export const useRef=v=>globalThis.visibilityHooks.memo(()=>({current:v}),[]);export const useEffect=(fn,deps)=>globalThis.visibilityHooks.effect(fn,deps);export const useLayoutEffect=useEffect;export const useCallback=(fn,deps)=>globalThis.visibilityHooks.memo(()=>fn,deps);export const useMemo=(fn,deps)=>globalThis.visibilityHooks.memo(fn,deps);export const useId=()=>globalThis.visibilityHooks.memo(()=> 'visibility',[]);` }));
  builder.onResolve({ filter: /^react\/jsx-runtime$/ }, ({ path }) => ({ path: pathToFileURL(require.resolve(path)).href, external: true }));
} }] });
const { App, RankedVote, Progress, RankedBallot, SingleWineBallot, CustomRankBallot, RankedResultList, ResultScoring, RankedResponses, questionHeading, viewChangeReason, progressServerFields, progressSettingsUpdate } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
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
  return { render() { cursor = 0; globalThis.visibilityHooks = hooks; const tree = render(); pending.splice(0).forEach(run => run()); return tree; }, close() { slots.forEach(slot => slot.cleanup?.()); } };
}
function environment() {
  const previous = Object.fromEntries(['window', 'document', 'fetch', 'location', 'visibilityHooks'].map(key => [key, globalThis[key]]));
  const polls = []; globalThis.window = { setTimeout(fn, delay) { if ([3000, 15000, 30000].includes(delay)) polls.push(fn); return polls.length; }, clearTimeout() {}, requestAnimationFrame(fn) { fn(); }, addEventListener() {}, removeEventListener() {} };
  globalThis.document = { getElementById: () => null, addEventListener() {}, removeEventListener() {} }; globalThis.location = { origin: 'https://vote.test', pathname: '/v/poll' };
  return { polls, restore() { Object.assign(globalThis, previous); } };
}
const activity = (resultVisibility, status = 'closed') => ({ id: 'byob', title: '질문', revision: 2, status, started: true, published: resultVisibility !== 'private' && status === 'closed', resultVisibility, resultsLocked: true });
const participant = { id: 'joined', name: '먼저 참여한 이름', draftSessionKey: 'a'.repeat(64) };
const detailSession = { participantId: participant.id, draftSessionKey: participant.draftSessionKey };

test('only an identical event title replaces the question in participant status headings', () => {
  assert.equal(questionHeading('모임', '모임', '안내'), '안내');
  for (const question of ['별도 질문', '모임?', ' 모임 ']) assert.equal(questionHeading(question, '모임', '안내'), question);
  assert.equal(questionHeading('질문', undefined, '안내'), '질문');
  for (const [status, heading] of [['waiting', '투표 시작 대기'], ['open', '투표 참여'], ['closed', '투표 마감']]) {
    for (const title of ['모임', '별도 질문']) {
      const current = { ...activity('private', status), title };
      const app = mount(() => RankedVote({ activity: current, eventTitle: '모임', participant: null, refresh: async () => {}, onRevisionChanged() {} }));
      try {
        const tree = app.render(); const h2 = nodes(tree).find(node => node.type === 'h2');
        assert.equal(h2.props.children, title === '모임' ? heading : title);
        assert.equal(h2.props.id, 'ranked-vote-heading'); assert.equal(h2.props.tabIndex, -1);
        assert.equal(named(tree, 'Status').props.activity, current);
        if (status === 'waiting') assert.match(JSON.stringify(tree), /자동으로 바뀝니다/);
      } finally { app.close(); }
    }
  }
});

test('each ballot keeps distinct host questions and gives matching-title participants a method-specific instruction', async () => {
  const env = environment();
  const candidates = ['a', 'b'].map((id, i) => ({ id, number: i + 1, name: id, photoUrl: null }));
  try {
    for (const [method, instruction] of [['full', '좋아하는 와인부터 순서대로'], ['winner', '좋아하는 와인 한 병을 선택하세요'], ['custom', '좋아하는 와인 2개를 순서대로']]) for (const title of ['모임', '오늘의 발견은?']) {
      const current = { ...activity('private', 'open'), title, votingMethod: method, rankPoints: [3, 1] };
      globalThis.fetch = async () => Response.json({ ...detailSession, activity: current, candidates, selectionCount: method === 'winner' ? 1 : 2, mine: null });
      const entry = mount(() => RankedVote({ activity: current, eventTitle: '모임', participant, refresh: async () => {}, onRevisionChanged() {} }));
      const screen = entry.render(); const answer = mount(() => screen.type(screen.props));
      try {
        answer.render(); await settle(); const tree = answer.render(); const h2 = nodes(tree).find(node => node.type === 'h2');
        assert.equal(h2.props.children, title === '모임' ? instruction : title); assert.equal(h2.props.id, 'ranked-vote-heading'); assert.equal(h2.props.tabIndex, -1);
        assert.equal(named(tree, 'Status').props.activity, current);
      } finally { answer.close(); entry.close(); }
    }
    let submitted = false;
    const ranking = mount(() => RankedBallot({ candidates, ranking: ['a', 'b'], submitted, disabled: false, onMove() {}, onPhoto() {} }));
    try {
      const tree = ranking.render(); assert.equal(nodes(tree).find(node => node.type === 'legend').props.children, '왼쪽 순위를 끌거나 화살표로 옮기세요.');
      assert.equal(nodes(tree).find(node => node.props?.className === 'rank-draft').props.children, '미제출 · 화면에 보이는 순서로 제출됩니다.');
    for (submitted of [true, undefined]) assert.equal(nodes(ranking.render()).find(node => node.props?.className === 'rank-draft'), undefined);
    } finally { ranking.close(); }
  } finally { env.restore(); }
});

test('result scoring states actual method and exact nonmonotonic points, with a compact disclosure for large N', () => {
  assert.equal(ResultScoring({ candidateCount: 3 }), null);
  assert.equal(ResultScoring({ method: 'winner', candidateCount: 7 }).props.children, '1개만 선택 · 1표');
  assert.equal(ResultScoring({ method: 'full', candidateCount: 7 }).props.children, '전체 순위 · 1위 7점, 최하위 1점');
  assert.equal(ResultScoring({ method: 'full', candidateCount: 1 }).props.children, '전체 순위 · 1위 1점');
  assert.equal(ResultScoring({ method: 'full', candidateCount: 0 }).props.children, '전체 순위');
  assert.equal(ResultScoring({ method: 'custom', candidateCount: 7 }).props.children, 'N개 선택');
  for (const points of [[3, 1], [0, 1000000, 1], [0, 7, 7, 2, 0, 1], Array.from({ length: 100 }, (_, i) => i % 3 === 0 ? 0 : 100 - i)]) {
    Object.freeze(points);
    const tree = ResultScoring({ method: 'custom', candidateCount: 100, rankPoints: points });
    const expected = points.map((point, i) => `${i + 1}위 ${point.toLocaleString('ko-KR')}점`).join(', ');
    if (points.length <= 6) { assert.equal(tree.type, 'p'); assert.equal(tree.props.children, `${points.length}개 선택 · ${expected}`); }
    else {
      assert.equal(tree.type, 'details'); assert.equal(tree.props.open, undefined);
      assert.equal(nodes(tree).find(node => node.type === 'summary').props.children, '100개 선택 · 등수별 배점 보기');
      assert.equal(nodes(tree).find(node => node.type === 'p').props.children, expected);
    }
  }
});

test('a single-wine full ballot explains submission instead of unavailable rank movement', async () => {
  const env = environment(); const candidates = [{ id: 'a', number: 1, name: '한 병', photoUrl: null }];
  try {
    for (const title of ['모임', '별도 질문']) {
      const current = { ...activity('private', 'open'), title, votingMethod: 'full' };
      globalThis.fetch = async () => Response.json({ ...detailSession, activity: current, candidates, selectionCount: 1, mine: null });
      const entry = mount(() => RankedVote({ activity: current, eventTitle: '모임', participant, refresh: async () => {}, onRevisionChanged() {} }));
      const shown = entry.render(); const answer = mount(() => shown.type(shown.props)); let ballot;
      try {
        answer.render(); await settle(); const tree = answer.render();
        const heading = nodes(tree).find(node => node.type === 'h2'); assert.equal(heading.props.children, title === '모임' ? '와인을 확인하고 제출하세요' : title);
        const ranked = named(tree, 'RankedBallot'); ballot = mount(() => ranked.type(ranked.props)); const contents = ballot.render();
        assert.equal(nodes(contents).find(node => node.type === 'legend').props.children, '이 와인이 1위로 제출됩니다.');
        assert.equal(nodes(contents).find(node => node.props?.className === 'rank-draft').props.children, '미제출');
        assert.equal(nodes(contents).filter(node => node.type === 'button').length, 0);
        assert.ok(!JSON.stringify(contents).includes('can-drag')); assert.ok(!JSON.stringify(contents).includes('화살표'));
        assert.equal(nodes(tree).find(node => node.type === 'button' && node.props.children === '순위 제출').props.disabled, false);
      } finally { ballot?.close(); answer.close(); entry.close(); }
    }
    assert.equal(nodes(SingleWineBallot({ candidates, disabled: false, onSelect() {}, onPhoto() {} })).find(node => node.type === 'legend').props.children, '와인 선택');
    assert.equal(nodes(CustomRankBallot({ candidates, ranking: [], rankPoints: [3], disabled: false, onSelect() {}, onMove() {}, onDragMove() {}, onPhoto() {} })).find(node => node.type === 'legend').props.children, '각 와인의 선택창에서 등수를 고르세요.');
  } finally { env.restore(); }
});

test('large result totals request a wider layout and retain exact localized scores, ties and zeroes', () => {
  for (const method of ['winner', 'full']) {
    const rows = [1000000, 1000000, 9999, 0].map((value, index) => ({ id: String(index), candidateId: String(index), number: index + 1, name: '와인', photoUrl: null, rank: [1, 1, 3, 4][index], ...(method === 'winner' ? { votes: value } : { points: value }) }));
    const list = RankedResultList({ rows, method, onPhoto() {} });
    assert.equal(list.props['data-wide-scores'], true);
    assert.deepEqual(nodes(list).filter(node => node.props?.className === 'ranked-result-points').map(node => node.props.children), ['1,000,000', '1,000,000', '9,999', '0'].map(value => value + (method === 'winner' ? '표' : '점')));
    assert.deepEqual(nodes(list).filter(node => node.props?.className === 'ranked-result-rank').map(node => node.props.children), ['공동 1위', '공동 1위', '3위', '4위']);
    assert.deepEqual(list.props.children.map(node => node.props['data-rank']), [1, 1, 3, 4]);
    const empty = RankedResultList({ rows: rows.map(row => ({ ...row, rank: 1, ...(method === 'winner' ? { votes: 0 } : { points: 0 }) })), method, onPhoto() {} });
    assert.match(JSON.stringify(empty), /아직 집계된 표가 없습니다/);
    assert.ok(nodes(empty).filter(node => node.type === 'li').every(node => node.props['data-rank'] === undefined));
    assert.deepEqual(nodes(empty).filter(node => node.props?.className === 'ranked-result-rank').map(node => node.props.children), Array(4).fill('–'));
    const small = rows.slice(2); assert.equal(RankedResultList({ rows: small, method, onPhoto() {} }).props['data-wide-scores'], undefined);
    const boundary = [{ ...rows[0], ...(method === 'winner' ? { votes: 10000 } : { points: 10000 }) }];
    assert.equal(RankedResultList({ rows: boundary, method, onPhoto() {} }).props['data-wide-scores'], true);
  }
});

test('public results combine points only with matching activity metadata and clear them when access is revoked', async () => {
  const env = environment();
  const rows = [{ id: 'a', candidateId: 'a', number: 1, rank: 1, name: '와인', photoUrl: null, points: 3 }];
  try {
    for (const scope of ['public', 'participants']) for (const title of ['모임', '별도 질문']) {
      let current = { ...activity(scope), title, votingMethod: 'custom', rankPoints: [0, 3, 1] };
      const response = { id: 'byob', title, revision: 2, votingMethod: 'custom', ...(scope === 'participants' ? { participantId: participant.id } : {}), rows };
      globalThis.fetch = async () => Response.json(response);
      const entry = mount(() => RankedVote({ activity: current, eventTitle: '모임', participant: scope === 'participants' ? participant : { ...participant, submitted: { byob: true } }, refresh: async () => {}, onRevisionChanged() {} }));
      const shown = named(entry.render(), 'PublicResults'); let props = shown.props; const results = mount(() => shown.type(props));
      try {
        assert.match(JSON.stringify(results.render()), /투표 결과를 불러오고/); await settle(); let tree = results.render();
        assert.equal(JSON.stringify(tree).includes('내 투표 제출 완료'), scope === 'public');
        assert.equal(JSON.stringify(tree).includes('내 투표 미제출'), false);
        const heading = nodes(tree).find(node => node.type === 'h2'); assert.equal(heading.props.children, title === '모임' ? '최종 순위' : title); assert.equal(heading.props.id, 'ranked-vote-heading'); assert.equal(heading.props.tabIndex, -1);
        assert.deepEqual(named(tree, 'ResultScoring').props.rankPoints, [0, 3, 1]); assert.equal(named(tree, 'ResultScoring').props.method, 'custom');
        props = { ...props, activity: { ...current, votingMethod: 'winner' } }; assert.equal(named(results.render(), 'ResultScoring').props.rankPoints, undefined);
        props = { ...props, activity: { ...current, revision: 3 } }; assert.equal(named(results.render(), 'ResultScoring').props.rankPoints, undefined);
        props = { ...props, activity: { ...current, id: 'other' } }; assert.equal(named(results.render(), 'ResultScoring').props.rankPoints, undefined);
        props = { ...props, activity: current };
        globalThis.fetch = async () => Response.json({ error: '결과 비공개', code: 'results_unpublished' }, { status: 403 });
        await env.polls.at(-1)(); tree = results.render(); assert.equal(named(tree, 'ResultScoring'), undefined); assert.equal(named(tree, 'RankedResultList'), undefined);
      } finally { results.close(); entry.close(); }
    }
  } finally { env.restore(); }
});

test('host results use the same scoring summary and preserve distinct questions and result heading focus', () => {
  const env = environment();
  try {
    for (const status of ['waiting', 'open', 'closed']) for (const title of ['모임', '별도 질문']) {
      const current = { ...activity('private', status), title, votingMethod: 'custom', rankPoints: [0, 5, 1] };
      const state = { event: { title: '모임', memo: '호스트만 보는 메모' }, activities: [current], byobResults: [], submittedCount: 0 };
      const app = mount(() => RankedResponses({ state, action: async () => true, busy: false }));
      try {
        const tree = app.render(); const heading = nodes(tree).find(node => node.type === 'h2');
        assert.equal(heading.props.children, title === '모임' ? status === 'closed' ? '최종 순위' : '현재 순위' : title);
        assert.equal(heading.props.id, 'vote-results-heading'); assert.equal(heading.props.tabIndex, -1);
        assert.deepEqual(named(tree, 'ResultScoring').props, { method: 'custom', candidateCount: 0, rankPoints: [0, 5, 1] });
        assert.ok(!JSON.stringify(tree).includes(state.event.memo));
      } finally { app.close(); }
    }
  } finally { env.restore(); }
});

test('photo slots follow the whole list through photo additions and removals, including dragged rows', () => {
  const env = environment(); const previousCancel = globalThis.cancelAnimationFrame; const ghosts = [];
  window.addEventListener = window.removeEventListener = () => {};
  globalThis.cancelAnimationFrame = () => {};
  document.createElement = () => ({ style: {}, setAttribute() {}, appendChild() {}, remove() {} });
  document.body = { appendChild: ghost => ghosts.push(ghost) };
  let candidates; let compact = false;
  const common = { disabled: false, onPhoto() {}, onMove() {}, onDragMove() {}, onSelect() {}, rankPoints: [5, 2], submitted: false };
  const app = mount(() => RankedBallot({ ...common, candidates, ranking: candidates.map(row => row.id), compact }));
  try {
    for (const photos of [[], [0], [2], [0, 1, 2], []]) {
      candidates = ['a', 'b', 'c'].map((id, index) => ({ id, candidateId: id, name: id + ' 2020', number: index + 1, rank: index + 1, points: 5, photoUrl: photos.includes(index) ? '/photo-' + id : null, description: index === 1 ? '설명 보존' : '' }));
      const trees = [SingleWineBallot({ ...common, candidates }), CustomRankBallot({ ...common, candidates, ranking: [] }), RankedResultList({ ...common, rows: candidates }), app.render()];
      for (const tree of trees) {
        const rows = nodes(tree).filter(node => node.type === 'li');
        assert.equal(rows.length, 3);
        rows.forEach((row, index) => {
          assert.equal(row.props.className.includes('candidate-empty-photo'), photos.length > 0 && !photos.includes(index));
          assert.equal(row.props.className.includes('candidate-no-photo'), photos.length === 0);
        });
      }
      const description = named(trees[0], 'CandidatePhoto');
      const noPhotoDescription = nodes(trees[0]).find(node => node.type?.name === 'CandidatePhoto' && node.props.candidate.description);
      if (!noPhotoDescription.props.candidate.photoUrl) {
        const button = noPhotoDescription.type(noPhotoDescription.props);
        assert.equal(button.type, 'button'); assert.equal(button.props['aria-label'], 'b 2020 설명 보기');
      }
      assert.ok(description);
      const row = nodes(trees[3]).filter(node => node.type === 'li')[1];
      const capture = { closest: selector => selector === '.rank-grip' ? {} : null, setPointerCapture() {}, hasPointerCapture: () => true, releasePointerCapture() {} };
      row.props.onPointerDown({ currentTarget: { className: row.props.className, children: [], getBoundingClientRect: () => ({ left: 20, top: 30, width: 350, height: 108 }) }, target: capture, clientX: 25, clientY: 35, pointerId: 1, button: 0, isPrimary: true, pointerType: 'touch' });
      assert.equal(ghosts.at(-1).className, row.props.className + ' rank-ghost');
      assert.equal(ghosts.at(-1).style.width, '350px'); assert.equal(ghosts.at(-1).style.height, '108px');
      row.props.onPointerCancel({ pointerId: 1 });
      compact = true;
      assert.ok(nodes(app.render()).filter(node => node.type === 'li').every(node => !/candidate-(empty|no)-photo/.test(node.props.className)));
      compact = false;
    }
  } finally { app.close(); globalThis.cancelAnimationFrame = previousCancel; env.restore(); }
});

test('rank controls distinguish duplicate wine names and keep the actual number and points across an empty rank', () => {
  const env = environment();
  const candidates = ['와인 01', '와인 01', '같은 이름', '같은 이름'].map((name, i) => ({ id: String(i), number: i+1, name, photoUrl: null }));
  const props = { candidates, ranking: ['0', '', '1', '2', '3'], rankPoints: [5, 4, 0, 2, 1], disabled: false, compact: true };
  const app = mount(() => RankedBallot(props));
  try {
    const selects = nodes(CustomRankBallot(props)).filter(node => node.type === 'select');
    assert.deepEqual(selects.map(node => node.props['aria-label']), ['와인 01 순위', '투표 번호 2, 와인 01 순위', '와인 3, 같은 이름 순위', '와인 4, 같은 이름 순위']);
    assert.match(JSON.stringify(selects[2]), /와인 01 선택 중/);
    assert.match(JSON.stringify(selects[2]), /투표 번호 2 선택 중/);
    const rows = nodes(app.render()).filter(node => node.type === 'li');
    const small = row => nodes(row).filter(node => node.type === 'small').map(node => [node.props.children].flat().join(''));
    assert.deepEqual(small(rows[0]), ['5점']);
    assert.deepEqual(small(rows[1]), ['0점', '투표 번호 2']);
    assert.match(nodes(rows[2]).find(node => node.type === 'button').props['aria-label'], /와인 3, 같은 이름 4위에서/);
  } finally { app.close(); env.restore(); }
});

for (const edge of ['first', 'last']) test(`keyboard rank move to ${edge} keeps focus on the same wine's available arrow`, () => {
  const env = environment(); const focuses = [];
  const candidates = ['a', 'b', 'c'].map(id => ({ id, name: id, photoUrl: null }));
  let ranking = ['a', 'b', 'c'];
  const app = mount(() => RankedBallot({ candidates, ranking, disabled: false, onPhoto() {}, onMove(id, index) {
    ranking = ranking.filter(value => value !== id); ranking.splice(index, 0, id);
  } }));
  try {
    window.innerHeight = 600;
    const tree = app.render(), row = nodes(tree).filter(node => node.type === 'li')[1];
    const buttons = nodes(row).filter(node => node.type === 'button');
    const clicked = { disabled: false, parentElement: { querySelector(selector) { assert.equal(selector, 'button:not(:disabled)'); return available; } } };
    const available = { focus(options) { assert.deepEqual(options, { preventScroll: true }); focuses.push('b'); }, getBoundingClientRect: () => ({ top: 100, bottom: 144 }) };
    document.activeElement = clicked;
    buttons[edge === 'first' ? 0 : 1].props.onClick({ currentTarget: clicked });
    clicked.disabled = true;
    const moved = nodes(app.render()).filter(node => node.type === 'li')[edge === 'first' ? 0 : 2];
    const controls = nodes(moved).filter(node => node.type === 'button');
    assert.equal(ranking[edge === 'first' ? 0 : 2], 'b');
    assert.deepEqual(controls.map(node => node.props.disabled), edge === 'first' ? [true, false] : [false, true]);
    assert.match(controls[edge === 'first' ? 1 : 0].props['aria-label'], /b/);
    assert.deepEqual(focuses, ['b']);
  } finally { app.close(); env.restore(); }
});

test('the sticky footer excludes hidden drops and scrolls only a covered arrow into view', () => {
  const env = environment(), previous = { getComputedStyle: globalThis.getComputedStyle, cancelAnimationFrame: globalThis.cancelAnimationFrame };
  const candidates = ['a', 'b'].map((id, i) => ({ id, number: i+1, name: id, photoUrl: null }));
  let ranking = ['a', 'b'], bottom = 120;
  const moves = [], scrolls = [];
  const app = mount(() => RankedBallot({ candidates, ranking, onMove: (...args) => moves.push(args) }));
  try {
    window.innerHeight = 200; globalThis.getComputedStyle = () => ({ position: 'sticky' }); globalThis.cancelAnimationFrame = () => {};
    document.createElement = () => ({ style: {}, setAttribute() {}, remove() {} }); document.body = { appendChild() {} };
    const tree = app.render(), row = nodes(tree).find(node => node.type === 'li');
    nodes(tree).find(node => node.type === 'ol').props.ref.current = {
      getBoundingClientRect: () => ({ left: 0, right: 100, top: 0, bottom: 200 }),
      closest: () => ({ querySelector: () => ({ getBoundingClientRect: () => ({ top: 140 }) }) }),
      children: [0,100].map(offsetTop => ({ offsetTop, offsetHeight: 100 })),
    };
    const target = { closest: selector => selector === '.rank-grip', setPointerCapture() {}, hasPointerCapture: () => false };
    for (const clientY of [175, 140, 139]) {
      row.props.onPointerDown({ currentTarget: { children: [], getBoundingClientRect: () => ({ top: 0, left: 0, width: 100, height: 100 }) }, target, clientX: 10, clientY: 20, pointerId: 1, button: 0, isPrimary: true, pointerType: 'touch' });
      row.props.onPointerUp({ pointerId: 1, clientX: 10, clientY });
    }
    assert.deepEqual(moves, [['a', 1]]);
    window.innerHeight = 340;
    window.scrollBy = (x, y) => scrolls.push([x, y]);
    document.activeElement = { focus() {}, getBoundingClientRect: () => ({ top: 90, bottom }), scrollIntoView(options) { scrolls.push(options); bottom = Math.min(bottom, window.innerHeight - 150); } };
    for (bottom of [120, 210]) {
      nodes(row).filter(node => node.type === 'button')[1].props.onClick({ currentTarget: document.activeElement });
      ranking = [...ranking].reverse(); app.render();
    }
    assert.deepEqual(scrolls, [{ block: 'nearest' }, [0, 50]]);
  } finally { app.close(); Object.assign(globalThis,previous); env.restore(); }
});

test('three result scopes save before or after closing and show the requested labels', async () => {
  const env = environment(); const state = { event: { title: '모임', memo: '' }, activities: [activity('private')], participants: [], submittedCount: 0, candidates: [] };
  const app = mount(() => Progress({ state, action: async () => true, busy: false })); let control;
  try {
    control = mount(() => { const settings = named(app.render(), 'ActivitySettings'); return settings.type(settings.props); });
    const select = nodes(control.render()).find(node => node.type === 'select');
    assert.deepEqual(nodes(select).filter(node => node.type === 'option').map(node => [node.props.value, node.props.children]), [['private', '호스트만 보기'], ['participants', '참가자만 보기'], ['public', '전체 공개']]);
    for (const status of ['waiting', 'open', 'closed']) for (const scope of ['private', 'participants', 'public']) {
      const next = { ...state, activities: [activity('private', status)] }; const server = progressServerFields(next);
      const update = progressSettingsUpdate(next, server, { 'byob:2:resultVisibility': scope });
      assert.equal(update.patch.activities?.[0]?.resultVisibility ?? 'private', scope);
    }
  } finally { await settle(); control?.close(); app.close(); env.restore(); }
});

test('full ranking explains current candidate points outside the select only while selected', async () => {
  const env = environment(); let state = { event: { title: '모임' }, activities: [{ ...activity('private', 'waiting'), started: false, votingMethod: 'full' }], participants: [], submittedCount: 0, candidates: [] };
  const app = mount(() => Progress({ state, action: async () => true, busy: false })); let helpId;
  try {
    for (const [count, explanation] of [[0, '최하위 1점부터 순위마다 1점씩 증가'], [1, '1위 1점'], [7, '1위 7점, 최하위 1점']]) {
      state = { ...state, candidates: Array.from({ length: count }, (_, i) => ({ id: 'wine-' + i, number: i + 1, name: '와인 ' + i, photoUrl: null })) };
      const settings = named(app.render(), 'ActivitySettings'); const method = named(settings.type(settings.props), 'VotingMethodSetting');
      const methodTree = method.type(method.props); const select = nodes(methodTree).find(node => node.type === 'select');
      const option = nodes(select).find(node => node.type === 'option' && node.props.value === 'full');
      assert.equal([option.props.children].flat().join(''), '전체 순위 설정');
      helpId = select.props['aria-describedby']; assert.ok(helpId);
      const help = nodes(methodTree).find(node => node.props?.id === helpId);
      assert.equal(help.type, 'small'); assert.equal([help.props.children].flat().join(''), explanation);
      assert.ok(!nodes(select).includes(help)); assert.ok(nodes(methodTree).indexOf(select) < nodes(methodTree).indexOf(help));
      assert.equal(select.props.value, 'full');
    }
    for (const value of ['winner', 'custom']) {
      let settings = named(app.render(), 'ActivitySettings'); let method = named(settings.type(settings.props), 'VotingMethodSetting');
      nodes(method.type(method.props)).find(node => node.type === 'select').props.onChange({ target: { value } });
      settings = named(app.render(), 'ActivitySettings'); method = named(settings.type(settings.props), 'VotingMethodSetting');
      const methodTree = method.type(method.props); const select = nodes(methodTree).find(node => node.type === 'select');
      assert.equal(select.props.value, value); assert.ok(!select.props['aria-describedby']);
      assert.equal(nodes(methodTree).find(node => node.props?.id === helpId), undefined);
    }
  } finally { await settle(); app.close(); env.restore(); }
});

test('one nearby settings form preserves save retries and start-close guards with a long participant list', async () => {
  const env = environment(); const requests = []; let fail = true;
  let state = { event: { title: '모임', memo: '기존 메모' }, activities: [{ ...activity('private', 'waiting'), started: false, resultsLocked: false, votingMethod: 'full' }], participants: Array.from({ length: 200 }, (_, i) => ({ id: 'person-' + i, name: '참가자 ' + i })), submittedCount: 12, candidates: [{ id: 'wine', number: 1, name: '와인', photoUrl: null }], rosterRevision: 1 };
  const action = async (path, method, body, feedback) => {
    requests.push([path, method, JSON.parse(JSON.stringify(body))]);
    if (path === '/admin/settings') {
      if (fail) { feedback.error('설정 저장 실패'); return false; }
      state = { ...state, event: { ...state.event, ...body.event }, activities: state.activities.map(row => ({ ...row, ...body.activities?.find(update => update.id === row.id) })) };
    } else state = { ...state, activities: state.activities.map(row => ({ ...row, started: true, status: body.action === 'open' ? 'open' : 'closed' })) };
    return true;
  };
  const app = mount(() => Progress({ state, action, busy: false })); let controlNode; let control;
  const button = (tree, label) => nodes(tree).find(node => node.type === 'button' && node.props.children === label);
  const form = tree => nodes(tree).find(node => node.type === 'form' && node.props.id === 'progress-settings');
  const panel = tree => nodes(tree).find(node => node.type === 'section' && node.props.className === 'panel progress-settings');
  const confirming = (tree, label) => nodes(tree).find(node => node.type?.name === 'DestructiveAction' && node.props.label === label);
  const closing = tree => confirming(tree, '마감');
  const settings = tree => { const node = named(tree, 'ActivitySettings'); return node.type(node.props); };
  const change = (input, value) => input.props.onChange({ target: { value } });
  const render = () => { const tree = app.render(); controlNode = named(tree, 'ActivityControl'); return tree; };
  let dialog, startDialog;
  try {
    let tree = render(); const initialForm = form(tree);
    assert.equal(nodes(tree).filter(node => node.type === 'form').length, 1);
    assert.equal(nodes(panel(tree)).filter(node => node.type === 'button' && node.props.children === '설정 모두 저장').length, 1);
    assert.ok(nodes(panel(tree)).includes(initialForm)); assert.equal(button(initialForm, '설정 모두 저장'), undefined, 'the dialog brings its own form, so the save buttons stay outside the settings form');
    assert.equal(button(panel(tree), '설정 모두 저장').props.form, 'progress-settings'); assert.equal(button(panel(tree), '설정 모두 저장').props.className, undefined);
    assert.ok(named(initialForm, 'ActivitySettings')); assert.equal(named(initialForm, 'Participants'), undefined); assert.equal(named(initialForm, 'ActivityControl'), undefined);
    assert.ok(nodes(tree).indexOf(initialForm) < nodes(tree).indexOf(named(tree, 'Participants')));
    assert.equal(controlNode.props.count, 12); assert.equal(controlNode.props.total, 200);
    assert.equal(button(panel(tree), '설정 모두 저장').props.disabled, true); assert.equal(button(panel(tree), '설정 변경 취소'), undefined);
    const eventInputs = nodes(initialForm).filter(node => node.type === 'input' || node.type === 'textarea');
    assert.deepEqual(eventInputs.map(node => node.props.value), ['모임', '기존 메모']);
    change(eventInputs[0], '새 모임'); change(eventInputs[1], '첫 줄\n둘째 줄');
    let activitySettings = settings(tree);
    change(nodes(activitySettings).find(node => node.type === 'input'), '새 질문');
    const method = named(activitySettings, 'VotingMethodSetting');
    change(nodes(method.type(method.props)).find(node => node.type === 'select'), 'winner');
    change(nodes(activitySettings).find(node => node.type === 'select'), 'participants');
    tree = render(); control = mount(() => controlNode.type(controlNode.props));
    assert.equal(confirming(control.render(), '마감').props.children.props.children.join(''), '12/200명 제출 · 188명 미제출');
    assert.equal(confirming(control.render(), '시작').props.disabled, true); assert.ok(JSON.stringify(control.render()).includes('설정을 모두 저장한 뒤 시작할 수 있습니다.'));
    assert.ok([...nodes(form(tree)), ...nodes(settings(tree))].filter(node => ['input', 'textarea', 'select'].includes(node.type)).every(node => node.props.form === 'progress-settings'));
    assert.ok(button(panel(tree), '설정 변경 취소'));
    await form(tree).props.onSubmit({ preventDefault() {} }); tree = render();
    assert.ok(JSON.stringify(panel(tree)).includes('설정 저장 실패'));
    assert.deepEqual(nodes(form(tree)).filter(node => node.type === 'input' || node.type === 'textarea').map(node => node.props.value), ['새 모임', '첫 줄\n둘째 줄']);
    fail = false; await form(tree).props.onSubmit({ preventDefault() {} }); tree = render();
    assert.match(JSON.stringify(panel(tree)), /설정을 저장했습니다/);
    assert.deepEqual(requests[0], ['/admin/settings', 'PATCH', { event: { title: '새 모임', memo: '첫 줄\n둘째 줄' }, activities: [{ id: 'byob', revision: 2, title: '새 질문', votingMethod: 'winner', resultVisibility: 'participants', expectedStatus: 'waiting', expectedResultVisibility: 'private' }] }]);
    assert.deepEqual(requests[1], requests[0]); assert.equal(button(panel(tree), '설정 모두 저장').props.disabled, true);
    change(nodes(form(tree)).find(node => node.type === 'input'), '취소할 제목'); tree = render();
    assert.doesNotMatch(JSON.stringify(panel(tree)), /설정을 저장했습니다/);
    button(panel(tree), '설정 변경 취소').props.onClick(); tree = render();
    assert.equal(nodes(form(tree)).find(node => node.type === 'input').props.value, '새 모임'); assert.equal(button(panel(tree), '설정 변경 취소'), undefined); assert.equal(requests.length, 2);
    let controls = control.render(); const startNode = confirming(controls, '시작'); assert.equal(startNode.props.disabled, false); assert.equal(startNode.props.className, 'primary');
    assert.equal(nodes(controls).some(node => ['input', 'textarea', 'select'].includes(node.type)), false);
    assert.equal(nodes(controls).some(node => node.props?.className === 'confirm-box'), false, 'start and close both ask in the shared dialog');
    startDialog = mount(() => startNode.type(startNode.props)); button(startDialog.render(), '시작').props.onClick();
    assert.deepEqual(nodes(startDialog.render()).filter(node => node.type === 'button').map(node => [node.props.children, node.props.className]), [['시작', 'primary'], ['취소', undefined], ['시작 확인', 'primary']]);
    await nodes(startDialog.render()).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); tree = render();
    assert.deepEqual(requests[2], ['/admin/activities/byob/state', 'POST', { action: 'open', revision: 2 }]);
    activitySettings = settings(tree); change(nodes(activitySettings).find(node => node.type === 'select'), 'public'); tree = render();
    assert.equal(closing(control.render()).props.disabled, true); assert.ok(JSON.stringify(control.render()).includes('결과 공개 설정을 저장한 뒤 마감할 수 있습니다.'));
    await form(tree).props.onSubmit({ preventDefault() {} }); tree = render(); controls = control.render();
    assert.equal(closing(controls).props.disabled, false); assert.match(closing(controls).props.request.description, /링크가 있는 누구나/);
    const closeNode = closing(controls); dialog = mount(() => closeNode.type(closeNode.props));
    button(dialog.render(), '마감').props.onClick();
    assert.deepEqual(nodes(dialog.render()).filter(node => node.type === 'button').map(node => node.props.children), ['마감', '취소', '마감 확인'], 'cancel comes before the confirming button');
    await nodes(dialog.render()).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
    assert.deepEqual(requests.at(-1), ['/admin/activities/byob/state', 'POST', { action: 'close', revision: 2, expectedResultVisibility: 'public' }]);
  } finally { await settle(); dialog?.close(); startDialog?.close(); control?.close(); app.close(); env.restore(); }
});

test('candidate order defaults to registered, preserves failed drafts and blocks starting until saved', async () => {
  const env = environment(); const requests = []; let fail = true, busy = false;
  let state = { event: { title: '모임' }, activities: [{ ...activity('private', 'waiting'), started: false, resultsLocked: false }], participants: [], submittedCount: 0, candidates: [{ id: 'wine', number: 1, name: '와인', photoUrl: null }] };
  const action = async (path, method, patch, feedback) => {
    requests.push([path, method, JSON.parse(JSON.stringify(patch))]);
    if (fail) { feedback.error('저장 실패'); return false; }
    state = { ...state, activities: [{ ...state.activities[0], ...patch.activities[0] }] }; return true;
  };
  const app = mount(() => Progress({ state, action, busy })); let controlNode;
  const render = () => { const tree = app.render(); controlNode = named(tree, 'ActivityControl'); return tree; };
  const order = tree => { const settings = named(tree, 'ActivitySettings'); const method = named(settings.type(settings.props), 'VotingMethodSetting'); return nodes(method.type(method.props)).find(node => node.type === 'select' && node.props['aria-describedby'] === 'byob-candidate-order-help'); };
  const form = tree => nodes(tree).find(node => node.props?.id === 'progress-settings');
  const button = (tree, label) => nodes(tree).find(node => node.type === 'button' && node.props.children === label);
  render(); const control = mount(() => controlNode.type(controlNode.props));
  // The start dialog is rendered with the latest props of the first confirmation (start) in the control.
  let startNode = named(control.render(), 'DestructiveAction'); const dialog = mount(() => startNode.type(startNode.props));
  const startDialog = () => { startNode = named(control.render(), 'DestructiveAction'); return dialog.render(); };
  try {
    let tree = render(); let select = order(tree);
    assert.equal(select.props.value, 'registered'); assert.equal(select.props.form, 'progress-settings');
    assert.deepEqual(nodes(select).filter(node => node.type === 'option').map(node => [node.props.value, node.props.children]), [['registered', '등록 순서'], ['random', '참가자별 무작위 순서']]);
    button(startDialog(), '시작').props.onClick();
    select.props.onChange({ target: { value: 'random' } }); tree = render();
    assert.equal(button(startDialog(), '시작').props.disabled, true); assert.equal(button(startDialog(), '시작 확인').props.disabled, true);
    await nodes(startDialog()).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); assert.equal(requests.length, 0);
    await form(tree).props.onSubmit({ preventDefault() {} }); tree = render();
    assert.equal(order(tree).props.value, 'random'); assert.ok(JSON.stringify(tree).includes('저장 실패'));
    state = { ...state, activities: [{ ...state.activities[0] }] }; tree = render(); assert.equal(order(tree).props.value, 'random');
    fail = false; await form(tree).props.onSubmit({ preventDefault() {} }); tree = render();
    assert.deepEqual(requests, Array(2).fill(['/admin/settings', 'PATCH', { activities: [{ id: 'byob', revision: 2, candidateOrder: 'random' }] }]));
    assert.equal(button(tree, '설정 모두 저장').props.disabled, true); assert.equal(button(startDialog(), '시작 확인').props.disabled, false);
    busy = true; tree = render(); assert.equal(order(tree).props.disabled, true);
    busy = false; state = { ...state, activities: [{ ...state.activities[0], started: true, status: 'open' }] }; tree = render();
    assert.equal(order(tree).props.value, 'random'); assert.equal(order(tree).props.disabled, true);
    const server = progressServerFields(state);
    assert.equal(server['byob:2:candidateOrder'], undefined);
    assert.deepEqual(progressSettingsUpdate(state, server, { 'byob:2:candidateOrder': 'registered' }).patch, {});
    state = { ...state, activities: [{ ...state.activities[0], started: false, revision: 3 }] };
    assert.deepEqual(progressSettingsUpdate(state, progressServerFields(state), { 'byob:2:candidateOrder': 'registered' }).patch, {});
    assert.throws(() => progressSettingsUpdate(state, progressServerFields(state), { 'byob:3:candidateOrder': 'invalid' }), /후보 표시 순서/);
    assert.equal(progressSettingsUpdate(state, progressServerFields(state), { 'byob:3:candidateOrder': 'registered' }).patch.activities[0].candidateOrder, 'registered');
  } finally { await settle(); dialog.close(); control.close(); app.close(); env.restore(); }
});

test('participant ballots keep server candidate order, original numbers and explicit saved answers for every voting method', async () => {
  const env = environment();
  const candidates = ['c', 'a', 'b'].map(id => ({ id, number: { a: 1, b: 2, c: 3 }[id], name: id, photoUrl: null }));
  try {
    for (const method of ['full', 'winner', 'custom']) for (const submitted of [false, true]) {
      const currentActivity = { ...activity('private', 'open'), votingMethod: method, candidateOrder: 'random', rankPoints: [5, 2] };
      const saved = method === 'full' ? ['b', 'c', 'a'] : method === 'winner' ? ['b'] : ['b', 'a'];
      const selectionCount = method === 'full' ? 3 : method === 'winner' ? 1 : 2;
      const requests = [];
      globalThis.fetch = async (path, init) => {
        if (init.method === 'GET') return Response.json({ ...detailSession, activity: currentActivity, candidates, selectionCount, mine: submitted ? { ranking: saved } : null });
        requests.push(JSON.parse(init.body)); return Response.json({ ok: true });
      };
      const entry = mount(() => RankedVote({ activity: currentActivity, participant, refresh: async () => ({ activities: [currentActivity], participant }), onRevisionChanged() { assert.fail('unchanged vote'); } }));
      const screen = entry.render(); const answer = mount(() => screen.type(screen.props));
      try {
        answer.render(); await settle(); let tree = answer.render();
        const ballotName = method === 'full' ? 'RankedBallot' : method === 'winner' ? 'SingleWineBallot' : 'CustomRankBallot';
        let ballot = named(tree, ballotName);
        assert.deepEqual(ballot.props.candidates, candidates);
        if (method === 'winner') assert.equal(ballot.props.selectedId, submitted ? 'b' : undefined);
        else assert.deepEqual(ballot.props.ranking, submitted ? saved : method === 'full' ? ['c', 'a', 'b'] : []);
        if (!submitted && method === 'winner') ballot.props.onSelect('b');
        if (!submitted && method === 'custom') { ballot.props.onSelect('b', 0); ballot.props.onSelect('a', 1); }
        tree = answer.render(); ballot = named(tree, ballotName);
        if (method !== 'full') {
          const ballotTree = ballot.type(ballot.props);
          const rowClass = method === 'winner' ? 'single-choice-row' : 'custom-rank-row';
          assert.deepEqual(nodes(ballotTree).filter(node => node.props?.className?.startsWith(rowClass)).map(node => node.key), ['c', 'a', 'b']);
        }
        await nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
        assert.deepEqual(requests, [{ ranking: !submitted && method === 'full' ? ['c', 'a', 'b'] : saved, revision: 2, expectedParticipantId: participant.id, expectedDraftSessionKey: participant.draftSessionKey }]);
      } finally { answer.close(); entry.close(); }
    }
  } finally { env.restore(); }
});

test('cancelling start or close restores its trigger focus or the progress heading when disabled', async () => {
  const env = environment(); let focused; let control;
  const button = (tree, label) => nodes(tree).find(node => node.type === 'button' && node.props.children === label);
  globalThis.document.getElementById = id => { assert.equal(id, 'activity-progress-heading'); return { focus() { focused = 'heading'; } }; };
  try {
    for (const [status, label] of [['waiting', '시작'], ['open', '마감']]) for (const disabled of [false, true]) {
      const state = { event: { title: '모임' }, activities: [{ ...activity('private', status), started: status === 'open', resultsLocked: false }], participants: [], submittedCount: 0, candidates: [{ id: 'wine', number: 1, name: '와인', photoUrl: null }] };
      const app = mount(() => Progress({ state, action: async () => assert.fail('cancel must not send a request'), busy: false })); let dialog;
      try {
        const node = named(app.render(), 'ActivityControl'); control = mount(() => node.type(node.props));
        // Start and close both ask in the shared dialog, which restores focus itself.
        const confirmation = nodes(control.render()).find(item => item.type?.name === 'DestructiveAction' && item.props.label === label);
        assert.equal(confirmation.props.focusFallback, 'activity-progress-heading'); dialog = mount(() => confirmation.type(confirmation.props));
        const trigger = button(dialog.render(), label); focused = undefined;
        const target = { isConnected: true, disabled: false, focus() { focused = label; } }; trigger.props.ref.current = target;
        trigger.props.onClick(); let tree = dialog.render(); assert.ok(button(tree, '취소'));
        target.disabled = disabled; button(tree, '취소').props.onClick(); tree = dialog.render();
        assert.equal(button(tree, '취소'), undefined); assert.equal(focused, disabled ? 'heading' : label);
      } finally { dialog?.close(); control?.close(); control = undefined; app.close(); }
    }
  } finally { await settle(); control?.close(); env.restore(); }
});

test('custom rank selects replace an unselected wine, swap selected wines and save the visible order', async () => {
  const env = environment(); const requests = []; let fail = true; let refreshed = 0; let ballotNode; let ballot;
  const currentActivity = { ...activity('private', 'open'), resultsLocked: false, votingMethod: 'custom', rankPoints: [5, 2] };
  const candidates = ['a', 'b', 'c'].map((id, i) => ({ id, number: i + 1, name: id, photoUrl: null }));
  candidates[2].name = '와인 5';
  globalThis.fetch = async (path, init) => {
    if (init.method === 'GET') return Response.json({ ...detailSession, activity: currentActivity, candidates, selectionCount: 2, mine: null });
    requests.push([path, init.method, JSON.parse(init.body)]);
    return fail ? Response.json({ error: '저장 실패' }, { status: 503 }) : Response.json({ ok: true });
  };
  const entry = mount(() => RankedVote({ activity: currentActivity, participant, refresh: async () => { refreshed++; return { activities: [currentActivity], participant: { ...participant, submitted: { byob: true } } }; }, onRevisionChanged() { assert.fail('the current vote remains active'); } }));
  const screen = entry.render(); const answer = mount(() => screen.type(screen.props));
  const render = () => { const tree = answer.render(); ballotNode = named(tree, 'CustomRankBallot'); return tree; };
  const select = id => nodes(ballot.render()).find(node => node.type === 'select' && node.props['aria-label'] === (id === 'c' ? '투표 번호 3, 와인 5' : id) + ' 순위');
  const choose = (id, place) => { select(id).props.onChange({ target: { value: place === null ? '' : String(place) } }); render(); };
  const readback = () => candidates.map(candidate => select(candidate.id).props.value);
  try {
    answer.render(); await settle(); let tree = render(); ballot = mount(() => ballotNode.type(ballotNode.props));
    for (const candidate of candidates) assert.deepEqual(nodes(select(candidate.id)).filter(node => node.type === 'option').map(node => node.props.value), ['', 0, 1]);
    choose('a', 0);
    assert.match(JSON.stringify(select('b')), /와인 1 선택 중/);
    choose('b', 0); assert.deepEqual(readback(), ['', 0, '']);
    const status = () => nodes(ballot.render()).find(node => node.props?.role === 'status').props.children.join('');
    assert.match(status(), /1위 와인 2 · 와인 1 선택 해제/);
    choose('a', 1); choose('b', 1); assert.deepEqual(readback(), [0, 1, '']);
    assert.match(status(), /2위 와인 2 · 1위 와인 1로 교환/);
    choose('b', null); choose('a', 1); assert.deepEqual(readback(), [1, '', '']);
    tree = render(); assert.equal(nodes(tree).find(node => node.type === 'button' && node.props.children === '순위 제출').props.disabled, true);
    assert.match(JSON.stringify(tree), /1\/2개 선택 · 1위 미선택/);
    choose('a', 0); choose('b', 1); choose('c', 0);
    assert.match(status(), /1위 투표 번호 3 · 와인 1 선택 해제/);
    assert.match(JSON.stringify(select('b')), /투표 번호 3 선택 중/);
    choose('b', 0); assert.deepEqual(readback(), ['', 0, 1]);
    assert.match(status(), /1위 와인 2 · 2위 투표 번호 3로 교환/);
    const summary = named(ballot.render(), 'RankedBallot'); assert.equal(summary.props.compact, true); assert.deepEqual(summary.props.rankPoints, [5, 2]);
    summary.props.onDragMove('c', 0); render(); assert.deepEqual(readback(), ['', 1, 0]);
    named(ballot.render(), 'RankedBallot').props.onMove('c', 1); render(); assert.deepEqual(readback(), ['', 0, 1]);
    tree = render(); const submit = () => nodes(render()).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
    await submit(); tree = render(); assert.ok(JSON.stringify(tree).includes('저장 실패')); assert.deepEqual(readback(), ['', 0, 1]);
    fail = false; await submit(); tree = render();
    assert.deepEqual(requests, Array(2).fill(['/v/poll/api/activities/byob/answer', 'PUT', { ranking: ['b', 'c'], revision: 2, expectedParticipantId: participant.id, expectedDraftSessionKey: participant.draftSessionKey }]));
    assert.equal(refreshed, 1); assert.ok(JSON.stringify(tree).includes('투표를 저장했습니다.')); assert.deepEqual(readback(), ['', 0, 1]);
    const resubmit = nodes(tree).find(node => node.type === 'button' && node.props.children === '수정 내용 제출');
    assert.equal(resubmit.props.className, 'secondary'); assert.equal(resubmit.props.disabled, false);
    const ballotNodes = nodes(ballot.render());
    assert.ok(ballotNodes.findIndex(node => node.type === 'ul') < ballotNodes.findIndex(node => node.type?.name === 'RankedBallot'), 'the selection summary follows the list so it cannot push the wines down');
  } finally { ballot?.close(); answer.close(); entry.close(); env.restore(); }
});

test('loading keeps the header and private closing shows the status before checking a guest submission', async () => {
  const env = environment();
  globalThis.fetch = async () => Response.json({ event: { title: '모임' }, activities: [activity('private')], participant: null });
  const entry = mount(App); const screen = entry.render(); const app = mount(() => screen.type({}));
  try {
    const loading = app.render(); assert.ok(named(loading, 'SiteHeader')); assert.ok(nodes(loading).some(node => node.props?.id === 'main-content'));
    await settle(); const tree = app.render(); const items = nodes(tree);
    assert.ok(items.indexOf(named(tree, 'RankedVote')) < items.findIndex(node => node.type === 'form'));
    assert.match(JSON.stringify(tree), /제출 여부 확인/); assert.doesNotMatch(JSON.stringify(tree), /참여하기/);
  } finally { app.close(); entry.close(); env.restore(); }
});

test('participant-only guests receive the existing-name login form and cannot load results', async () => {
  const env = environment(); globalThis.fetch = async () => Response.json({ event: { title: '모임' }, activities: [activity('participants')], participant: null, admin: false });
  const entry = mount(App); const screen = entry.render(); const app = mount(() => screen.type({})); let ranked;
  try {
    app.render(); await settle(); const tree = app.render();
    assert.ok(JSON.stringify(tree).includes('이 투표에 참여했던 이름')); assert.ok(JSON.stringify(tree).includes('결과 보기'));
    const props = named(tree, 'RankedVote').props; ranked = mount(() => RankedVote(props));
    assert.equal(named(ranked.render(), 'PublicResults'), undefined);
  } finally { ranked?.close(); app.close(); entry.close(); env.restore(); }
});

test('result refresh denial clears displayed rows and photo, and stale responses cannot restore them', async () => {
  const env = environment(); const changes = []; const props = { activity: activity('participants'), participant, refresh: async () => {}, onRevisionChanged: (...args) => changes.push(args) };
  const entry = mount(() => RankedVote(props)); let results;
  const row = { id: 'wine', candidateId: 'wine', name: '사진 있는 와인', number: 1, rank: 1, votes: 2, photoUrl: '/photo' };
  globalThis.fetch = async () => Response.json({ id: 'byob', title: '결과', revision: 2, participantId: 'joined', rows: [row] });
  try {
    const node = named(entry.render(), 'PublicResults'); results = mount(() => node.type(node.props)); results.render(); await settle(); let tree = results.render();
    const heading = nodes(tree).find(item => item.type === 'h2'); assert.equal(heading.props.id, 'ranked-vote-heading', 'renaming on the results screen returns focus to this title'); assert.equal(heading.props.tabIndex, -1);
    assert.ok(!JSON.stringify(tree).includes('같으면 공동 순위')); assert.ok(!JSON.stringify(tree).includes('함께 나누는 결과'));
    named(tree, 'RankedResultList').props.onPhoto(row); tree = results.render(); assert.equal(named(tree, 'PhotoDialog').props.photo, row);
    globalThis.fetch = async () => Response.json({ error: '참여했던 이름으로 로그인해 주세요.', code: 'participant_required' }, { status: 403 });
    await env.polls.shift()(); tree = results.render(); assert.equal(named(tree, 'RankedResultList'), undefined); assert.equal(named(tree, 'PhotoDialog').props.photo, null); assert.equal(changes.length, 1);
    globalThis.fetch = async () => Response.json({ id: 'byob', revision: 2, participantId: 'another-session', rows: [row] });
    await env.polls.shift()(); tree = results.render(); assert.equal(named(tree, 'RankedResultList'), undefined); assert.equal(named(tree, 'PhotoDialog').props.photo, null);
    let release; globalThis.fetch = () => new Promise(resolve => { release = resolve; }); const pending = env.polls.shift()(); results.close(); release(Response.json({ id: 'byob', revision: 2, participantId: 'joined', rows: [row] })); await pending;
    assert.equal(named(results.render(), 'RankedResultList'), undefined);
    assert.equal(viewChangeReason(activity('participants'), { id: 'byob', revision: 2, results: true, resultVisibility: 'public' }), 'private');
  } finally { results?.close(); entry.close(); env.restore(); }
});

test('start explains why it is off, and a failed close keeps the dialog open with its error inside', async () => {
  const env = environment();
  const wines = count => Array.from({ length: count }, (_, i) => ({ id: 'wine-' + i, number: i + 1, name: '와인 ' + i, photoUrl: null }));
  let state = { event: { title: '모임' }, activities: [{ ...activity('private', 'waiting'), started: false, resultsLocked: false, votingMethod: 'custom', rankPoints: [5, 3, 1] }], participants: [], submittedCount: 0, candidates: [] };
  const app = mount(() => Progress({ state, action: async (path, method, body, feedback) => { feedback.error('마감 실패'); return false; }, busy: false }));
  const button = (tree, label) => nodes(tree).find(node => node.type === 'button' && node.props.children === label);
  const confirming = (tree, label) => nodes(tree).find(node => node.type?.name === 'DestructiveAction' && node.props.label === label);
  const reason = tree => nodes(tree).find(node => node.type === 'p' && node.props.className === 'muted')?.props.children;
  const view = () => { const node = named(app.render(), 'ActivityControl'); const control = mount(() => node.type(node.props)); try { return control.render(); } finally { control.close(); } };
  let control, dialog;
  try {
    for (const [count, expected] of [[0, /^와인을 등록해야 시작할 수 있습니다/], [2, /^와인을 3개 이상 등록해야 시작할 수 있습니다\. 지금은 2개입니다\.$/], [3, null]]) {
      state = { ...state, candidates: wines(count) }; const tree = view();
      assert.equal(confirming(tree, '시작').props.disabled, !!expected);
      if (expected) assert.match(reason(tree), expected); else assert.equal(reason(tree), undefined);
    }
    state = { ...state, activities: [{ ...state.activities[0], votingMethod: 'full' }], candidates: wines(1) }; assert.equal(confirming(view(), '시작').props.disabled, false);
    state = { ...state, activities: [activity('public', 'closed')] }; const locked = view();
    assert.equal(confirming(locked, '다시 시작').props.disabled, true); assert.equal(confirming(locked, '다시 시작').props.className, ''); assert.equal(confirming(locked, '마감').props.disabled, true);
    assert.match(reason(locked), /^결과를 공개한 투표는 다시 시작할 수 없습니다\. 투표 기록을 초기화하면/);
    state = { ...state, activities: [{ ...activity('private', 'open'), resultsLocked: false }] };
    const node = named(app.render(), 'ActivityControl'); control = mount(() => node.type(node.props));
    const closeNode = confirming(control.render(), '마감'); assert.match(closeNode.props.request.description, /결과는 호스트만 볼 수 있고/);
    dialog = mount(() => closeNode.type(closeNode.props)); button(dialog.render(), '마감').props.onClick(); dialog.render();
    await nodes(dialog.render()).find(item => item.type === 'form').props.onSubmit({ preventDefault() {} });
    assert.ok(nodes(dialog.render()).find(item => item.type === 'dialog'), 'a refused close stays in the dialog, like reset and delete');
    assert.ok(JSON.stringify(dialog.render()).includes('마감 실패')); assert.ok(!JSON.stringify(control.render()).includes('마감 실패'));
  } finally { await settle(); dialog?.close(); control?.close(); app.close(); env.restore(); }
});

test('the start and close confirmations remount when a setting they describe changes behind an open dialog', () => {
  const env = environment();
  let state = { event: { title: '모임' }, activities: [{ ...activity('private', 'open'), resultsLocked: false, votingMethod: 'full' }], participants: [], submittedCount: 0, candidates: [{ id: 'wine', number: 1, name: '와인', photoUrl: null }] };
  const app = mount(() => Progress({ state, action: async () => true, busy: false }));
  // A new key remounts the shared dialog, which closes it, so it cannot confirm with the wording it copied when it opened.
  const keys = () => { const node = named(app.render(), 'ActivityControl'); const control = mount(() => node.type(node.props)); try { return nodes(control.render()).filter(item => item.type?.name === 'DestructiveAction').map(item => item.key); } finally { control.close(); } };
  try {
    let previous = keys(); assert.equal(new Set(previous).size, 2); assert.ok(previous.every(Boolean));
    state = { ...state, participants: [{ id: 'person', name: '참가자' }], submittedCount: 1 }; assert.deepEqual(keys(), previous, 'an ordinary refresh keeps an open dialog');
    for (const change of [{ resultVisibility: 'public' }, { votingMethod: 'winner' }, { revision: 3 }]) {
      state = { ...state, activities: [{ ...state.activities[0], ...change }] }; const next = keys();
      assert.ok(next.every((key, index) => key !== previous[index]), JSON.stringify(change)); previous = next;
    }
  } finally { app.close(); env.restore(); }
});

test('a closed vote asks before saving a wider result audience and keeps a failed save inside the dialog', async () => {
  const env = environment(); const requests = []; let fail = true; let dialog;
  let state = { event: { title: '모임', memo: '' }, activities: [{ ...activity('private', 'closed'), resultsLocked: false }], participants: [], submittedCount: 0, candidates: [] };
  const action = async (path, method, body, feedback) => {
    const patch = JSON.parse(JSON.stringify(body)); requests.push([path, method, patch]);
    if (fail) { feedback.error('공개 저장 실패'); return false; }
    state = { ...state, activities: [{ ...state.activities[0], ...patch.activities[0], published: true, resultsLocked: true }] }; return true;
  };
  const app = mount(() => Progress({ state, action, busy: false }));
  const button = (tree, label) => nodes(tree).find(node => node.type === 'button' && node.props.children === label);
  const panel = tree => nodes(tree).find(node => node.type === 'section' && node.props.className === 'panel progress-settings');
  const confirm = tree => nodes(panel(tree)).find(node => node.type?.name === 'DestructiveAction');
  const choose = (tree, value) => { const node = named(tree, 'ActivitySettings'); nodes(node.type(node.props)).find(item => item.type === 'select').props.onChange({ target: { value } }); return app.render(); };
  const confirmSave = async node => {
    dialog?.close(); dialog = mount(() => node.type(node.props)); button(dialog.render(), '설정 모두 저장').props.onClick(); dialog.render();
    await nodes(dialog.render()).find(item => item.type === 'form').props.onSubmit({ preventDefault() {} });
    return app.render();
  };
  const dialogOpen = () => !!nodes(dialog.render()).find(item => item.type === 'dialog');
  try {
    let tree = app.render(); assert.equal(confirm(tree), undefined);
    tree = choose(tree, 'participants');
    assert.equal(button(panel(tree), '설정 모두 저장'), undefined, 'the plain save is replaced while saving would publish the results');
    assert.match(confirm(tree).props.request.description, /^저장하면 바로 이 투표에 참여했던 이름으로 로그인한 참가자가 결과를 볼 수 있습니다\./);
    assert.match(confirm(tree).props.request.description, /‘호스트만 보기’로 되돌려도 다시 시작할 수 없고, 투표 기록을 초기화해야/);
    await nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); assert.equal(requests.length, 0, 'submitting the form cannot skip the confirmation');
    tree = await confirmSave(confirm(tree)); assert.equal(requests.length, 1); assert.ok(confirm(tree));
    assert.equal(dialogOpen(), true, 'a refused save stays in the dialog'); assert.ok(JSON.stringify(dialog.render()).includes('공개 저장 실패')); assert.ok(!JSON.stringify(panel(tree)).includes('공개 저장 실패'));
    fail = false; tree = await confirmSave(confirm(tree)); assert.equal(dialogOpen(), false);
    assert.deepEqual(requests.at(-1), ['/admin/settings', 'PATCH', { activities: [{ id: 'byob', revision: 2, resultVisibility: 'participants', expectedStatus: 'closed', expectedResultVisibility: 'private' }] }]);
    assert.equal(confirm(tree), undefined); assert.equal(button(panel(tree), '설정 모두 저장').props.disabled, true);
    tree = choose(tree, 'public');
    assert.match(confirm(tree).props.request.description, /^저장하면 바로 링크가 있는 누구나 결과를 볼 수 있습니다\. 이 투표는 이미 결과가 공개된 적이 있어 다시 시작할 수 없습니다\.$/);
    tree = choose(tree, 'private'); assert.equal(confirm(tree), undefined); assert.equal(button(panel(tree), '설정 모두 저장').props.disabled, false);
    state = { ...state, activities: [{ ...activity('private', 'open'), resultsLocked: false }] }; tree = choose(app.render(), 'public');
    assert.equal(confirm(tree), undefined, 'before closing, a wider audience only takes effect at close');
  } finally { await settle(); dialog?.close(); app.close(); env.restore(); }
});
