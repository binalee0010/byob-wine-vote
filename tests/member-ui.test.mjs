import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const bundle = await build({ stdin: { contents: `export {default as MemberPortal, PasswordReset, MemberSettings, MembershipRequests} from './MemberPortal'; export {api,apiPath,setMemberCsrfToken,setMemberWorkspaceSlug} from './api'; export {default as MemberPolls} from './MemberPolls'; export {candidateNameChanges,passwordChangeError,progressServerFields,progressDraftChanges,progressSettingsUpdate} from './forms'; export {submissionStatusText} from './format';`, resolveDir: fileURLToPath(new URL('../src', import.meta.url)), loader: 'tsx' }, bundle: true, write: false, format: 'esm', platform: 'browser', plugins: [{ name: 'member-test-hooks', setup(builder) {
  builder.onResolve({ filter: /^react$/ }, () => ({ path: 'hooks', namespace: 'test' }));
  builder.onLoad({ filter: /^hooks$/, namespace: 'test' }, () => ({ contents: `export const useState=v=>globalThis.memberHooks.state(v);export const useRef=v=>globalThis.memberHooks.memo(()=>({current:v}),[]);export const useEffect=(fn,deps)=>globalThis.memberHooks.effect(fn,deps);export const useLayoutEffect=useEffect;export const useCallback=(fn,deps)=>globalThis.memberHooks.memo(()=>fn,deps);export const useId=()=>globalThis.memberHooks.memo(()=> 'member-settings',[]);` }));
  builder.onResolve({ filter: /^\.\/Admin$/ }, () => ({ path: 'admin', namespace: 'test' }));
  builder.onLoad({ filter: /^admin$/, namespace: 'test' }, () => ({ contents: `export default function Admin(){return null} export function PasswordChange(){return null}` }));
  builder.onResolve({ filter: /^react\/jsx-runtime$/ }, ({ path }) => ({ path: pathToFileURL(require.resolve(path)).href, external: true }));
} }] });
const { MemberPortal, PasswordReset, MemberSettings, MembershipRequests, MemberPolls, candidateNameChanges, passwordChangeError, progressServerFields, progressDraftChanges, progressSettingsUpdate, submissionStatusText, api, apiPath, setMemberCsrfToken, setMemberWorkspaceSlug } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const uploadBundle = await build({ stdin: { contents: `export {default as Admin,sendPhoto,PasswordChange,Candidates,Participants,Progress,RankedResponses} from './Admin';export {default as App,PhotoDialog,loadPortal} from './App'; export {default as CandidatePhoto} from './CandidatePhoto';export {default as DestructiveAction} from './DestructiveAction';export {setMemberCsrfToken,setMemberWorkspaceSlug} from './api';`, resolveDir: fileURLToPath(new URL('../src', import.meta.url)), loader: 'tsx' }, bundle: true, write: false, format: 'esm', platform: 'browser', plugins: [{ name: 'legacy-test-hooks', setup(builder) {
  builder.onResolve({ filter: /^qrcode$/ }, () => ({ path: 'qr', namespace: 'test' }));
  builder.onLoad({ filter: /^qr$/, namespace: 'test' }, () => ({ contents: `export default {toDataURL:async value=>{globalThis.memberQrCalls?.push(value);return 'data:image/png;base64,c2hvcnQ='}}` }));
  builder.onResolve({ filter: /^react$/ }, () => ({ path: 'hooks', namespace: 'test' }));
  builder.onLoad({ filter: /^hooks$/, namespace: 'test' }, () => ({ contents: `export const useState=v=>globalThis.memberHooks.state(v);export const useRef=v=>globalThis.memberHooks.memo(()=>({current:v}),[]);export const useEffect=(fn,deps)=>globalThis.memberHooks.effect(fn,deps);export const useLayoutEffect=useEffect;export const useCallback=(fn,deps)=>globalThis.memberHooks.memo(()=>fn,deps);export const useMemo=(fn,deps)=>globalThis.memberHooks.memo(fn,deps);export const useId=()=>globalThis.memberHooks.memo(()=> 'member-settings',[]);` }));
  builder.onResolve({ filter: /^react\/jsx-runtime$/ }, ({ path }) => ({ path: pathToFileURL(require.resolve(path)).href, external: true }));
} }] });
const uploadApi = await import('data:text/javascript;base64,' + Buffer.from(uploadBundle.outputFiles[0].text).toString('base64'));
await uploadApi.loadPortal();
const nodes = tree => !tree || typeof tree !== 'object' ? [] : Array.isArray(tree) ? tree.flatMap(nodes) : [tree, ...nodes(tree.props?.children)];
const button = (tree, label) => nodes(tree).find(node => node.type === 'button' && node.props.children === label);
const named = (tree, name) => nodes(tree).find(node => node.type?.name === name);
const settle = () => new Promise(resolve => setImmediate(resolve));
const preventDefault = () => {};
function mount(render) {
  let cursor = 0; const slots = [], pending = [];
  const changed = (a, b) => !a || !b || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));
  const hooks = {
    state(initial) { const i = cursor++; if (!(i in slots)) slots[i] = { value: typeof initial === 'function' ? initial() : initial }; return [slots[i].value, value => { slots[i].value = typeof value === 'function' ? value(slots[i].value) : value; }]; },
    memo(fn, deps) { const i = cursor++; if (!slots[i] || changed(slots[i].deps, deps)) slots[i] = { value: fn(), deps }; return slots[i].value; },
    effect(fn, deps) { const i = cursor++; if (!slots[i] || changed(slots[i].deps, deps)) { const previous = slots[i]; slots[i] = { deps }; pending.push(() => { previous?.cleanup?.(); slots[i].cleanup = fn(); }); } },
  };
  return { render() { cursor = 0; globalThis.memberHooks = hooks; const tree = render(); pending.splice(0).forEach(run => run()); return tree; }, close() { slots.forEach(slot => slot.cleanup?.()); } };
}
function environment() {
  const previous = { fetch: globalThis.fetch, window: globalThis.window, document: globalThis.document, location: globalThis.location, history: globalThis.history, memberHooks: globalThis.memberHooks };
  globalThis.window = { setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {} }; globalThis.document = { activeElement: null, addEventListener() {}, removeEventListener() {} }; globalThis.location = { pathname: '/', search: '', hash: '', href: 'https://vote.example/', origin: 'https://vote.example', assignments: [], assign(path) { this.assignments.push(path); }, replacements: [], replace(path) { this.replacements.push(path); } };
  globalThis.history = { state: null, replacements: [], replaceState(state, title, path) { this.replacements.push(path); } };
  setMemberCsrfToken(null);
  return () => { Object.assign(globalThis, previous); setMemberCsrfToken(null); };
}
const member = (status = 'approved', role = 'member') => ({ id: 'member-id', email: 'member@example.com', role, status, workspaceSlug: status === 'approved' ? 'member-space' : null });
const session = (account = null) => ({ authenticated: !!account, csrfToken: account ? 'csrf-value' : null, member: account });

test('login keeps only its title, credentials and account actions', async () => {
  const restore = environment(); globalThis.fetch = async () => Response.json(session()); const app = mount(MemberPortal);
  try {
    const tree = app.render(); const text = JSON.stringify(tree);
    assert.deepEqual(nodes(tree).filter(node => node.type === 'h2').map(node => node.props.children), ['로그인']);
    assert.ok(button(tree, '가입 신청')); assert.ok(button(tree, '비밀번호 재설정'));
    assert.ok(!text.includes('투표 운영자')); assert.ok(!text.includes('투표 참가자는')); assert.ok(!text.includes('나만의 투표'));
  } finally { await settle(); app.close(); restore(); }
});

for (const source of ['fragment', 'query']) test(`reset link opens new password form and removes its ${source} token without fetching the session`, async () => {
  const restore = environment(); const requests = [];
  globalThis.location.search = source === 'query' ? '?reset=secret&keep=yes' : '?keep=yes';
  globalThis.location.hash = source === 'fragment' ? '#reset=secret' : '';
  globalThis.location.href = globalThis.location.origin + '/' + globalThis.location.search + globalThis.location.hash;
  globalThis.fetch = async url => { requests.push(url); return Response.json(session(member())); };
  const app = mount(MemberPortal);
  try {
    const tree = app.render(); await settle(); const reset = named(tree, 'PasswordReset');
    assert.equal(reset.props.token, 'secret'); assert.deepEqual(globalThis.history.replacements, ['/?keep=yes']);
    assert.deepEqual(requests, []); assert.equal(named(tree, 'Admin'), undefined);
    reset.props.onComplete(); const login = app.render(); assert.ok(button(login, '로그인'));
    assert.ok(JSON.stringify(login).includes('새 비밀번호로 로그인해 주세요.'));
  } finally { await settle(); app.close(); restore(); }
});

test('reset request prevents duplicate sends, preserves failed email and reports a generic result', async () => {
  const restore = environment(); const requests = []; let fail = true; let backs = 0;
  globalThis.fetch = async (url, init) => { requests.push([url, init]); return fail ? Response.json({ error: '잠시 후 다시 시도해 주세요.', code: 'mail_unavailable' }, { status: 503 }) : Response.json({ ok: true }); };
  const app = mount(() => PasswordReset({ token: null, onBack: () => { backs++; }, onRequestAgain() {}, onComplete() { assert.fail('request must not finish a reset'); } }));
  try {
    let tree = app.render(); const input = nodes(tree).find(node => node.type === 'input'); assert.equal(input.props.autoFocus, true);
    input.props.onChange({ target: { value: 'member@example.com' } }); tree = app.render();
    const submit = nodes(tree).find(node => node.type === 'form').props.onSubmit;
    const first = submit({ preventDefault }); submit({ preventDefault });
    assert.equal(button(app.render(), '로그인으로 돌아가기').props.disabled, true); await first; tree = app.render();
    assert.equal(requests.length, 1); assert.equal(nodes(tree).find(node => node.type === 'input').props.value, 'member@example.com');
    assert.ok(JSON.stringify(tree).includes('잠시 후 다시 시도해 주세요.'));
    fail = false; await nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault }); tree = app.render();
    assert.equal(requests.at(-1)[0], '/api/members/password-reset/request'); assert.deepEqual(JSON.parse(requests.at(-1)[1].body), { email: 'member@example.com' });
    assert.ok(JSON.stringify(tree).includes('가입한 이메일이면')); assert.equal(nodes(tree).filter(node => node.type === 'form').length, 0);
    button(tree, '다시 요청').props.onClick(); tree = app.render();
    assert.equal(nodes(tree).find(node => node.type === 'input').props.value, 'member@example.com');
    button(tree, '로그인으로 돌아가기').props.onClick(); assert.equal(backs, 1);
  } finally { app.close(); restore(); }
});

for (const invalid of [false, true]) test(`new password reset ${invalid ? 'offers a fresh link for expired or used tokens' : 'submits once and completes without automatic login'}`, async () => {
  const restore = environment(); const requests = []; let completed = 0; let requestedAgain = 0;
  globalThis.fetch = async (url, init) => { requests.push([url, init]); return invalid ? Response.json({ error: '잘못된 링크', code: 'invalid_reset_token' }, { status: 400 }) : Response.json({ ok: true }); };
  const app = mount(() => PasswordReset({ token: 'single-use-token', onBack() {}, onRequestAgain() { requestedAgain++; }, onComplete() { completed++; } }));
  try {
    let tree = app.render(); const input = nodes(tree).find(node => node.type === 'input');
    assert.equal(input.props.minLength, 8); assert.ok(JSON.stringify(tree).includes('8자 이상으로 입력해 주세요.')); assert.equal(input.props.maxLength, undefined); assert.equal(input.props.required, true); assert.equal(input.props.autoComplete, 'new-password'); assert.equal(input.props.autoFocus, true);
    assert.equal(button(tree, '비밀번호 변경').props.disabled, true);
    input.props.onChange({ target: { value: '1234' } }); tree = app.render();
    assert.equal(button(tree, '비밀번호 변경').props.disabled, false);
    const submit = nodes(tree).find(node => node.type === 'form').props.onSubmit; const first = submit({ preventDefault }); submit({ preventDefault }); await first; tree = app.render();
    assert.equal(requests.length, 1); assert.equal(requests[0][0], '/api/members/password-reset/confirm');
    assert.deepEqual(JSON.parse(requests[0][1].body), { token: 'single-use-token', newPassword: '1234' });
    assert.equal(completed, invalid ? 0 : 1); assert.equal(nodes(tree).find(node => node.type === 'input')?.props.value ?? '', '');
    if (invalid) { assert.ok(JSON.stringify(tree).includes('만료되었거나 이미 사용되었습니다')); button(tree, '새 재설정 메일 받기').props.onClick(); assert.equal(requestedAgain, 1); }
  } finally { app.close(); restore(); }
});

test('tenant participant requests and member mutations use separate paths and CSRF boundaries', async () => {
  const restore = environment(); const requests = [];
  try {
    globalThis.location.pathname = '/v/wine-party/';
    globalThis.fetch = async (url, init) => { requests.push([url, init]); return Response.json({ ok: true }); };
    setMemberCsrfToken('secret-token');
    assert.equal(apiPath('/bootstrap'), '/v/wine-party/api/bootstrap');
    assert.equal(apiPath('/members/session'), '/api/members/session');
    await api('/activities/byob/answer', 'PUT', { ranking: ['a'] });
    await api('/members/requests/a/approve', 'POST', {});
    await api('/admin/candidates/a/photo', 'PUT', new FormData());
    assert.equal(requests[0][1].headers['X-Member-CSRF'], undefined);
    assert.equal(requests[1][0], '/api/members/requests/a/approve');
    assert.equal(requests[1][1].headers['X-Member-CSRF'], 'secret-token');
    assert.equal(requests[2][0], '/v/wine-party/api/admin/candidates/a/photo');
    assert.equal(requests[2][1].headers['X-Member-CSRF'], 'secret-token');
    assert.equal(requests[2][1].headers['Content-Type'], undefined);
  } finally { restore(); }
});

test('photo upload keeps multipart data and sends the member CSRF token', async () => {
  const restore = environment(); const previous = globalThis.XMLHttpRequest; let sent;
  globalThis.XMLHttpRequest = class {
    upload = {}; headers = {};
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(key, value) { this.headers[key] = value; }
    send(form) { sent = this; this.form = form; this.status = 201; this.response = { candidate: { id: 'wine' } }; this.onload(); }
  };
  try {
    uploadApi.setMemberCsrfToken('photo-csrf');
    uploadApi.setMemberWorkspaceSlug('photo-owner');
    await uploadApi.sendPhoto({ id: 'upload-id', revision: 7, name: 'Wine' }, new File(['image'], 'wine.jpg', { type: 'image/jpeg' }), () => {});
    assert.equal(sent.url, '/v/photo-owner/api/admin/candidates'); assert.equal(sent.method, 'POST');
    assert.equal(sent.headers['X-Member-CSRF'], 'photo-csrf'); assert.equal(sent.headers['Content-Type'], undefined);
    assert.equal(sent.form.get('file').name, 'wine.jpg'); assert.equal(sent.form.get('revision'), '7');
  } finally { globalThis.XMLHttpRequest = previous; uploadApi.setMemberCsrfToken(null); restore(); }
});

test('standalone root and admin routes are enabled only after an explicit mode fallback', () => {
  const restore = environment(); let app;
  try {
    for (const path of ['/', '/admin', '/v/owner']) {
      globalThis.location.pathname = path; app = mount(uploadApi.App); let tree = app.render();
      if (path.startsWith('/v/')) assert.equal(tree.type.name, 'ParticipantApp');
      else { assert.equal(tree.type.name, 'MemberPortal'); tree.props.onStandalone(); tree = app.render(); assert.equal(tree.type.name, path === '/' ? 'ParticipantApp' : 'Admin'); }
      app.close(); app = null;
    }
  } finally { app?.close(); restore(); }
});

for (const scenario of ['standalone', 'membership', 'unavailable']) test(`member bootstrap mode fallback remains fail-closed (${scenario})`, async () => {
  const restore = environment(); let fallbacks = 0;
  globalThis.fetch = async url => url.endsWith('/mode') ? Response.json({ mode: 'ranked-byob', ...(scenario === 'membership' ? { membership: true } : {}) }) : Response.json({ error: '설정 확인 필요' }, { status: scenario === 'unavailable' ? 503 : 404 });
  const onStandalone = () => { fallbacks++; };
  const app = mount(() => MemberPortal({ onStandalone }));
  try { app.render(); await settle(); app.render(); assert.equal(fallbacks, scenario === 'standalone' ? 1 : 0); }
  finally { app.close(); restore(); }
});

for (const status of ['pending', 'approved']) test(`late initial session cannot overwrite a completed ${status === 'pending' ? 'signup' : 'login'}`, async () => {
  const restore = environment(); let resolveInitial; let fallbacks = 0;
  globalThis.fetch = async (url, init) => init.method === 'GET' ? new Promise(resolve => { resolveInitial = resolve; }) : Response.json(session(member(status)));
  const onStandalone = () => { fallbacks++; };
  const app = mount(() => MemberPortal({ onStandalone }));
  try {
    let tree = app.render(); if (status === 'pending') { button(tree, '가입 신청').props.onClick(); tree = app.render(); }
    nodes(tree).find(node => node.type === 'input' && node.props.name === 'email').props.onChange({ target: { value: 'member@example.com' } });
    nodes(tree).find(node => node.type === 'input' && node.props.name === 'password').props.onChange({ target: { value: 'valid-password' } });
    tree = app.render(); nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault }); await settle();
    resolveInitial(Response.json(session())); await settle(); tree = app.render();
    if (status === 'pending') assert.ok(JSON.stringify(tree).includes('가입 승인 대기 중'));
    else assert.deepEqual(globalThis.location.replacements, ['/admin']);
    assert.equal(fallbacks, 0);
  } finally { app.close(); restore(); }
});

test('standalone admin retains password login, management, password change and logout', async () => {
  const restore = environment(); let loggedIn = false; const requests = [];
  const legacyApi = await import('data:text/javascript;base64,' + Buffer.from(uploadBundle.outputFiles[0].text).toString('base64') + '#standalone-admin');
  globalThis.location.pathname = '/admin';
  globalThis.fetch = async (url, init) => {
    requests.push([url, init]);
    if (url === '/api/admin/login') { loggedIn = true; return Response.json({ ok: true }); }
    if (url === '/api/admin/session' || url === '/api/admin/password') { loggedIn = false; return Response.json({ ok: true }); }
    return loggedIn ? Response.json({ event: { title: 'Legacy event' }, activities: [{ id: 'byob', title: 'Legacy question', revision: 1, status: 'waiting' }], participants: [], candidates: [], submittedCount: 0, rosterRevision: 1 }) : Response.json({ error: '로그인 필요' }, { status: 401 });
  };
  const app = mount(legacyApi.Admin);
  try {
    app.render(); await settle(); let tree = app.render(); assert.ok(button(tree, '로그인'));
    assert.equal(globalThis.document.title, '투표 관리');
    const header = named(tree, 'AdminHeader'); assert.equal(header.props.title, '투표 관리');
    assert.equal(nodes(tree).filter(node => node.type === 'h1').length, 0);
    assert.equal(nodes(header.type(header.props)).filter(node => node.type === 'h1').length, 1);
    nodes(tree).find(node => node.type === 'input').props.onChange({ target: { value: 'legacy-password' } }); tree = app.render();
    nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault }); await settle(); tree = app.render();
    assert.ok(named(tree, 'Progress')); assert.equal(named(tree, 'AdminHeader').props.participantUrl, 'https://vote.example/');
    assert.equal(named(tree, 'AdminHeader').props.title, 'Legacy event');
    assert.equal(globalThis.document.title, 'Legacy event · 투표 관리');
    const loggedInHeader = named(tree, 'AdminHeader');
    assert.equal(nodes(loggedInHeader.type(loggedInHeader.props)).filter(node => node.type === 'button' && node.props.children === '로그아웃').length, 1);
    await named(tree, 'Progress').props.changePassword('legacy-password', 'new-password'); tree = app.render(); assert.ok(button(tree, '로그인'));
    nodes(tree).find(node => node.type === 'input').props.onChange({ target: { value: 'new-password' } }); tree = app.render(); nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault }); await settle(); tree = app.render();
    named(tree, 'AdminHeader').props.onLogout(); await settle(); tree = app.render(); assert.ok(button(tree, '로그인'));
    assert.ok(requests.some(([url]) => url === '/api/admin/password')); assert.ok(requests.some(([url]) => url === '/api/admin/session'));
  } finally { app.close(); restore(); }
});

test('signup submits once, preserves failed input, then shows pending approval without vote controls', async () => {
  const restore = environment(); let fail = true; const requests = [];
  globalThis.fetch = async (url, init) => { requests.push([url, init]); if (init.method === 'GET') return Response.json(session()); return fail ? Response.json({ error: '일시적 연결 오류' }, { status: 503 }) : Response.json(session(member('pending'))); };
  const app = mount(MemberPortal);
  try {
    app.render(); await settle(); let tree = app.render();
    assert.equal(nodes(tree).find(node => node.type === 'input' && node.props.name === 'password').props.minLength, undefined, 'login keeps accepting existing short passwords'); assert.ok(!JSON.stringify(tree).includes('8자 이상'));
    button(tree, '가입 신청').props.onClick(); tree = app.render();
    nodes(tree).find(node => node.type === 'input' && node.props.name === 'email').props.onChange({ target: { value: 'member@example.com' } });
    const password = nodes(tree).find(node => node.type === 'input' && node.props.name === 'password');
    assert.equal(password.props.minLength, 8); assert.ok(JSON.stringify(tree).includes('8자 이상으로 입력해 주세요.')); assert.equal(password.props.maxLength, undefined); assert.equal(password.props.required, true);
    password.props.onChange({ target: { value: '1234' } });
    tree = app.render(); const submit = nodes(tree).find(node => node.type === 'form').props.onSubmit;
    submit({ preventDefault }); submit({ preventDefault }); await settle(); tree = app.render();
    assert.equal(requests.filter(([url]) => url.endsWith('/signup')).length, 1);
    assert.equal(nodes(tree).find(node => node.type === 'input' && node.props.name === 'password').props.value, '1234');
    fail = false; nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault }); await settle(); tree = app.render();
    assert.ok(JSON.stringify(tree).includes('가입 승인 대기 중')); assert.equal(named(tree, 'Admin'), undefined);
    assert.ok(button(tree, '승인 상태 확인')); assert.ok(button(tree, '로그아웃'));
    assert.deepEqual(JSON.parse(requests.at(-1)[1].body), { email: 'member@example.com', password: '1234' });
  } finally { app.close(); restore(); }
});

test('approved member enters own admin, settings hides approvals from ordinary members', async () => {
  const restore = environment(); globalThis.fetch = async () => Response.json(session(member())); const app = mount(MemberPortal);
  let settings;
  try {
    globalThis.location.pathname = '/admin/p/member-space';
    app.render(); await settle(); let tree = app.render(); const admin = named(tree, 'Admin'); assert.equal(admin.props.member.workspaceSlug, 'member-space');
    admin.props.onSettings(); tree = app.render(); const props = named(tree, 'MemberSettings').props;
    settings = mount(() => MemberSettings(props)); const settingsTree = settings.render();
    assert.equal(named(settingsTree, 'MembershipRequests'), undefined); assert.equal(named(settingsTree, 'PasswordChange').props.minLength, 8); assert.ok(button(settingsTree, '로그아웃'));
    assert.ok(nodes(settingsTree).some(node => node.type === 'small' && node.props.children === '회원'));
    settings.close(); settings = mount(() => MemberSettings({ ...props, member: member('approved', 'owner') })); const ownerSettings = settings.render(); assert.ok(named(ownerSettings, 'MembershipRequests'));
    assert.ok(nodes(ownerSettings).indexOf(button(ownerSettings, '로그아웃')) < nodes(ownerSettings).indexOf(named(ownerSettings, 'MembershipRequests')), 'logout is reachable before the approval list');
    assert.ok(nodes(ownerSettings).indexOf(button(ownerSettings, '로그아웃')) < nodes(ownerSettings).indexOf(named(ownerSettings, 'PasswordChange')), 'logout is reachable before password settings');
    assert.ok(nodes(ownerSettings).some(node => node.type === 'small' && node.props.children === '관리자'));
  } finally { settings?.close(); app.close(); restore(); }
});

test('root immediately shows login without a public event shortcut and redirects approved login', async () => {
  const restore = environment(); globalThis.fetch = async (url, init) => Response.json(init.method === 'GET' ? session() : session(member())); const app = mount(MemberPortal);
  try {
    let tree = app.render(); assert.ok(button(tree, '로그인')); assert.equal(nodes(tree).filter(node => node.type === 'a' && node.props.href === '/v/owner').length, 0);
    await settle(); tree = app.render();
    nodes(tree).find(node => node.type === 'input' && node.props.name === 'email').props.onChange({ target: { value: 'member@example.com' } });
    nodes(tree).find(node => node.type === 'input' && node.props.name === 'password').props.onChange({ target: { value: 'valid-password' } });
    tree = app.render(); const submit = nodes(tree).find(node => node.type === 'form').props.onSubmit;
    await submit({ preventDefault }); tree = app.render();
    assert.deepEqual(globalThis.location.replacements, ['/admin']);
    assert.equal(nodes(tree).find(node => node.type === 'form'), undefined);
    assert.ok(nodes(tree).some(node => node.props?.role === 'status'));
    await submit({ preventDefault }); assert.deepEqual(globalThis.location.replacements, ['/admin']);
  } finally { app.close(); restore(); }
});

for (const result of ['approved', 'guest', 'failure']) test(`admin waits for its initial session without flashing login (${result})`, async () => {
  const restore = environment(); let resolveSession;
  globalThis.location.pathname = '/admin';
  globalThis.fetch = () => new Promise(resolve => { resolveSession = resolve; });
  const app = mount(MemberPortal);
  try {
    let tree = app.render(); assert.equal(nodes(tree).find(node => node.type === 'form'), undefined);
    assert.ok(nodes(tree).some(node => node.props?.role === 'status'));
    resolveSession(result === 'failure' ? Response.json({ error: '연결 오류' }, { status: 503 }) : Response.json(session(result === 'approved' ? member() : null)));
    await settle(); tree = app.render();
    if (result === 'approved') { assert.ok(named(tree, 'MemberPolls')); assert.equal(nodes(tree).find(node => node.type === 'form'), undefined); }
    else { assert.ok(button(tree, '로그인')); if (result === 'failure') assert.ok(JSON.stringify(tree).includes('연결 오류')); }
  } finally { app.close(); restore(); }
});

test('login failure preserves credentials and unlocks a single retry before navigation', async () => {
  const restore = environment(); const requests = []; let fail = true;
  globalThis.fetch = async (url, init) => {
    if (init.method === 'GET') return Response.json(session());
    requests.push([url, init]);
    return fail ? Response.json({ error: '로그인 실패' }, { status: 401 }) : Response.json(session(member()));
  };
  const app = mount(MemberPortal);
  try {
    app.render(); await settle(); let tree = app.render();
    for (const [name, value] of [['email', 'member@example.com'], ['password', 'valid-password']]) nodes(tree).find(node => node.type === 'input' && node.props.name === name).props.onChange({ target: { value } });
    tree = app.render(); const submit = nodes(tree).find(node => node.type === 'form').props.onSubmit;
    const first = submit({ preventDefault }); await submit({ preventDefault }); await first;
    tree = app.render(); assert.equal(requests.length, 1); assert.ok(JSON.stringify(tree).includes('로그인 실패'));
    assert.equal(nodes(tree).find(node => node.type === 'input' && node.props.name === 'password').props.value, 'valid-password');
    assert.equal(nodes(tree).find(node => node.type === 'fieldset').props.disabled, false);
    fail = false; await nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault });
    assert.equal(requests.length, 2); assert.equal(nodes(app.render()).find(node => node.type === 'form'), undefined);
  } finally { app.close(); restore(); }
});

for (const [path, target] of [['/admin/p/saved-poll', '/admin/p/saved-poll'], ['/admin/p/%2F%2Fevil.example', '/admin']]) test(`login keeps only a validated bookmarked poll path (${path})`, async () => {
  const restore = environment(); globalThis.location.pathname = path; globalThis.location.search = '?next=https://evil.example';
  globalThis.fetch = async (url, init) => Response.json(init.method === 'GET' ? session() : session(member()));
  const app = mount(MemberPortal);
  try {
    app.render(); await settle(); let tree = app.render();
    for (const [name, value] of [['email', 'member@example.com'], ['password', '1234']]) nodes(tree).find(node => node.type === 'input' && node.props.name === name).props.onChange({ target: { value } });
    tree = app.render(); await nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault });
    assert.deepEqual(globalThis.location.replacements, [target]); assert.equal(nodes(app.render()).find(node => node.type === 'form'), undefined);
  } finally { app.close(); restore(); }
});

test('approval mail link preserves the settings intent through owner login without approving', async () => {
  const restore = environment(); const requests = [];
  globalThis.location.pathname = '/admin'; globalThis.location.search = '?settings=approvals';
  globalThis.fetch = async (url, init) => { requests.push([url, init.method]); return Response.json(init.method === 'GET' ? session() : session(member('approved', 'owner'))); };
  const app = mount(MemberPortal);
  try {
    let tree = app.render(); assert.equal(button(tree, '로그인'), undefined); assert.equal(named(tree, 'MemberSettings'), undefined);
    await settle(); tree = app.render();
    nodes(tree).find(node => node.type === 'input' && node.props.name === 'email').props.onChange({ target: { value: 'owner@example.com' } });
    nodes(tree).find(node => node.type === 'input' && node.props.name === 'password').props.onChange({ target: { value: 'valid-password' } });
    tree = app.render(); nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault }); await settle();
    assert.deepEqual(globalThis.location.replacements, ['/admin?settings=approvals']);
    assert.deepEqual(requests.filter(([, method]) => method !== 'GET'), [['/api/members/login', 'POST']]);
  } finally { app.close(); restore(); }
});

for (const account of [member('approved', 'owner'), member(), member('pending'), member('rejected')]) test(`approval intent opens settings only for approved owner (${account.role}/${account.status})`, async () => {
  const restore = environment(); const requests = []; let settings;
  globalThis.location.pathname = '/admin'; globalThis.location.search = '?settings=approvals';
  globalThis.fetch = async (url, init) => { requests.push([url, init.method]); return Response.json(url.endsWith('/requests') ? { requests: [] } : session(account)); };
  const app = mount(MemberPortal);
  try {
    app.render(); await settle(); app.render(); let tree = app.render();
    const props = named(tree, 'MemberSettings')?.props;
    if (account.role === 'owner' && account.status === 'approved') {
      assert.ok(props); settings = mount(() => MemberSettings(props)); assert.ok(named(settings.render(), 'MembershipRequests'));
      props.onClose(); tree = app.render(); assert.equal(named(tree, 'MemberSettings'), undefined);
    } else assert.equal(props, undefined);
    assert.ok(requests.every(([, method]) => method === 'GET'));
  } finally { settings?.close(); app.close(); restore(); }
});

test('logout returns to the root login and clears the previous vote title', async () => {
  const restore = environment(); globalThis.location.pathname = '/admin'; globalThis.fetch = async (url, init) => Response.json(init.method === 'GET' ? session(member()) : { ok: true }); const app = mount(MemberPortal);
  try {
    app.render(); await settle(); let tree = app.render(); named(tree, 'MemberPolls').props.onSettings(); tree = app.render();
    globalThis.document.title = 'Previous event · 투표 관리';
    await named(tree, 'MemberSettings').props.onLogout();
    assert.deepEqual(globalThis.location.replacements, ['/']); assert.equal(globalThis.document.title, '와인 인기투표 · 로그인');
  } finally { app.close(); restore(); }
});

for (const path of ['/admin', '/admin/p/member-space']) test(`visible host logout revokes once and returns to login (${path})`, async () => {
  const restore = environment(); globalThis.location.pathname = path; let finish; const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push([url, init]);
    return init.method === 'GET' ? Response.json(session(member())) : new Promise(resolve => { finish = resolve; });
  };
  const app = mount(MemberPortal);
  try {
    app.render(); await settle(); let tree = app.render(); const screenName = path === '/admin' ? 'MemberPolls' : 'Admin';
    assert.equal(named(tree, 'MemberSettings'), undefined);
    const screen = named(tree, screenName); assert.equal(typeof screen.props.onLogout, 'function');
    screen.props.onLogout(); screen.props.onLogout(); tree = app.render();
    assert.equal(named(tree, screenName).props.loggingOut, true);
    const deletes = requests.filter(([, init]) => init.method === 'DELETE'); assert.equal(deletes.length, 1);
    assert.equal(deletes[0][0], '/api/members/session'); assert.equal(deletes[0][1].headers['X-Member-CSRF'], 'csrf-value');
    finish(Response.json({ ok: true })); await settle(); tree = app.render();
    assert.deepEqual(globalThis.location.replacements, ['/']); assert.ok(button(tree, '로그인'));
    assert.equal(named(tree, screenName), undefined); assert.equal(globalThis.document.title, '와인 인기투표 · 로그인');
  } finally { app.close(); restore(); }
});

for (const path of ['/admin', '/admin/p/member-space']) test(`failed host logout remains visible and can retry (${path})`, async () => {
  const restore = environment(); globalThis.location.pathname = path;
  globalThis.fetch = async (url, init) => init.method === 'GET' ? Response.json(session(member())) : Response.json({ error: '로그아웃 실패' }, { status: 503 });
  const app = mount(MemberPortal);
  try {
    app.render(); await settle(); let tree = app.render(); const screenName = path === '/admin' ? 'MemberPolls' : 'Admin';
    named(tree, screenName).props.onLogout(); await settle(); tree = app.render();
    assert.equal(named(tree, screenName).props.sessionError, '로그아웃 실패'); assert.equal(named(tree, screenName).props.loggingOut, false);
    assert.deepEqual(globalThis.location.replacements, []); assert.equal(named(tree, 'MemberSettings'), undefined);
  } finally { app.close(); restore(); }
});

test('admin reads and writes remain pinned to the original member despite a changed session cookie', async () => {
  const restore = environment(); const requests = [];
  try {
    const isolated = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64') + '#account-scope-test');
    globalThis.location.pathname = '/admin'; isolated.setMemberWorkspaceSlug('original-account'); isolated.setMemberWorkspaceSlug('another-account'); isolated.setMemberCsrfToken('original-session');
    globalThis.fetch = async (url, init) => { requests.push([url, init]); return Response.json({ ok: true }); };
    await isolated.api('/admin/state'); await isolated.api('/admin/settings', 'PATCH', { event: { title: 'A draft' } });
    assert.deepEqual(requests.map(([url]) => url), ['/v/original-account/api/admin/state', '/v/original-account/api/admin/settings']);
    assert.ok(requests.every(([, init]) => init.headers['X-Member-CSRF'] === 'original-session'));
  } finally { restore(); }
});

test('owner approval lists pending requests apart from members and guards duplicate decisions', async () => {
  const restore = environment(); const requests = []; let approved = false;
  globalThis.fetch = async (url, init) => { requests.push([url, init]); if (init.method === 'POST') { approved = true; return Response.json({ ok: true }); } return Response.json({ requests: [{ ...member(approved ? 'approved' : 'pending'), createdAt: '2026-11-21T10:00:00Z' }, { ...member('approved'), id: 'other-id', email: 'other@example.com', createdAt: '2026-11-20T10:00:00Z' }] }); };
  const app = mount(() => MembershipRequests({ onSessionEnded() {} }));
  const lists = tree => nodes(tree).filter(node => node.type === 'ul').map(list => nodes(list).filter(node => node.type === 'li').length);
  try {
    setMemberCsrfToken('csrf'); app.render(); await settle(); let tree = app.render();
    assert.deepEqual(lists(tree), [1, 1]);
    const approve = button(tree, '승인'); approve.props.onClick(); approve.props.onClick(); await settle(); tree = app.render();
    const decisions = requests.filter(([, init]) => init.method === 'POST'); assert.equal(decisions.length, 1); assert.equal(decisions[0][0], '/api/members/requests/member-id/approve'); assert.equal(decisions[0][1].headers['X-Member-CSRF'], 'csrf');
    assert.deepEqual(JSON.parse(decisions[0][1].body), {}, 'a pending request is decided without an expected status');
    assert.ok(JSON.stringify(tree).includes('승인 대기 중인 가입 신청이 없습니다.')); assert.deepEqual(lists(tree), [2]);
  } finally { app.close(); restore(); }
});

test('account settings stay open when a confirmation dialog inside them is dismissed', () => {
  const restore = environment(); let closed = 0; globalThis.fetch = async () => Response.json({ requests: [] });
  const settings = mount(() => MemberSettings({ member: member('approved', 'owner'), busy: false, error: '', onClose() { closed++; }, onLogout: async () => {}, onChangePassword: async () => {}, onSessionEnded() {} }));
  try {
    const dialog = nodes(settings.render()).find(node => node.type === 'dialog'), self = {};
    dialog.props.onCancel({ target: {}, currentTarget: self, preventDefault }); assert.equal(closed, 0);
    dialog.props.onCancel({ target: self, currentTarget: self, preventDefault }); assert.equal(closed, 1);
  } finally { settings.close(); restore(); }
});

test('exact-email member search ignores older lists and errors, preserves failed searches and returns to the bounded default', async () => {
  const restore = environment(); const reads = []; let ended = 0;
  globalThis.fetch = (url, init) => { assert.equal(init.method, 'GET'); return new Promise(resolve => reads.push({ url, resolve })); };
  const app = mount(() => MembershipRequests({ onSessionEnded() { ended++; } }));
  const row = email => ({ id: email, email, status: 'approved', createdAt: '2026-11-21T10:00:00Z', reviewedAt: null });
  const find = async (email) => {
    let tree = app.render(); nodes(tree).find(node => node.type === 'input').props.onChange({ target: { value: email } });
    tree = app.render(); nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault });
    return app.render();
  };
  try {
    let tree = app.render(); assert.ok(JSON.stringify(tree).includes('최대 500명')); assert.ok(JSON.stringify(tree).includes('전체 회원'));
    await find('old@example.com'); await find('  NEW+tag@Example.com  ');
    assert.deepEqual(reads.map(read => read.url), ['/api/members/requests', '/api/members/requests?email=old%40example.com', '/api/members/requests?email=new%2Btag%40example.com']);
    reads[2].resolve(Response.json({ requests: [row('new+tag@example.com')] })); await settle(); tree = app.render();
    assert.ok(JSON.stringify(tree).includes('new+tag@example.com 정지'));
    reads[0].resolve(Response.json({ requests: [row('late-default@example.com')] }));
    reads[1].resolve(Response.json({ error: '오래된 세션 오류' }, { status: 401 })); await settle(); tree = app.render();
    assert.equal(ended, 0); assert.ok(!JSON.stringify(tree).includes('late-default@example.com')); assert.ok(!JSON.stringify(tree).includes('오래된 세션 오류'));
    await find('failed@example.com'); reads[3].resolve(Response.json({ error: '검색 실패' }, { status: 503 })); await settle(); tree = app.render();
    assert.ok(JSON.stringify(tree).includes('검색 실패')); assert.equal(nodes(tree).find(node => node.type === 'input').props.value, 'failed@example.com');
    assert.ok(JSON.stringify(tree).includes('new+tag@example.com 정지'), 'a failed query leaves the previously loaded result intact');
    button(tree, '새로고침').props.onClick(); assert.equal(reads[4].url, '/api/members/requests?email=new%2Btag%40example.com');
    reads[4].resolve(Response.json({ requests: [row('new+tag@example.com')] })); await settle();
    await find('absent@example.com'); reads[5].resolve(Response.json({ requests: [] })); await settle(); tree = app.render();
    assert.ok(JSON.stringify(tree).includes('일치하는 회원이 없습니다.'));
    button(tree, '기본 목록').props.onClick(); assert.equal(reads[6].url, '/api/members/requests');
    reads[6].resolve(Response.json({ requests: [row('default@example.com')] })); await settle(); tree = app.render();
    assert.equal(nodes(tree).find(node => node.type === 'input').props.value, ''); assert.ok(JSON.stringify(tree).includes('default@example.com 정지'));
    assert.ok(!JSON.stringify(tree).includes('absent@example.com'));
  } finally { app.close(); restore(); }
});

test('a searched member stays visible after a saved approval whose filtered reload fails, with searches blocked during saving', async () => {
  const restore = environment(); const calls = []; let saved = false, finishSave;
  const email = 'found+501@example.com';
  const current = { id: 'found-id', email, status: 'pending', createdAt: '2026-11-21T10:00:00Z', reviewedAt: null };
  globalThis.fetch = (url, init) => {
    calls.push([url, init.method]);
    if (init.method === 'POST') return new Promise(resolve => { finishSave = () => { saved = true; resolve(Response.json({ ok: true })); }; });
    if (saved) return Promise.resolve(Response.json({ error: '검색 결과 재조회 실패' }, { status: 503 }));
    return Promise.resolve(Response.json({ requests: url.includes('?email=') ? [current] : [] }));
  };
  const app = mount(() => MembershipRequests({ onSessionEnded() {} }));
  try {
    app.render(); await settle(); let tree = app.render();
    nodes(tree).find(node => node.type === 'input').props.onChange({ target: { value: email } }); tree = app.render();
    nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault }); await settle(); tree = app.render();
    button(tree, '승인').props.onClick(); tree = app.render();
    assert.equal(button(tree, '이메일 찾기').props.disabled, true); assert.equal(button(tree, '기본 목록').props.disabled, true);
    nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault }); button(tree, '기본 목록').props.onClick();
    assert.equal(calls.length, 3, 'search handlers cannot race a pending decision');
    finishSave(); await settle(); tree = app.render();
    assert.deepEqual(calls.at(-1), ['/api/members/requests?email=found%2B501%40example.com', 'GET']);
    assert.ok(JSON.stringify(tree).includes(email + ' 가입을 승인했습니다.')); assert.ok(JSON.stringify(tree).includes('검색 결과 재조회 실패'));
    assert.equal(named(tree, 'DestructiveAction').props.accessibleLabel, email + ' 정지');
    assert.equal(nodes(tree).find(node => node.type === 'input').props.value, email);
  } finally { app.close(); restore(); }
});

for (const status of ['pending', 'approved', 'rejected']) test(`a saved ${status} decision survives an older read and a failed confirmation reload`, async () => {
  const restore = environment(); let readCount = 0, stale; const posts = [], dialogErrors = [];
  const current = { id: 'saved-id', email: 'saved@example.com', status, createdAt: '2026-11-21T10:00:00Z', reviewedAt: null };
  globalThis.window.requestAnimationFrame = fn => fn(); globalThis.document.getElementById = () => null;
  globalThis.fetch = (url, init) => {
    if (init.method === 'POST') { posts.push([url, JSON.parse(init.body)]); return Promise.resolve(Response.json({ ok: true })); }
    readCount++;
    if (readCount === 1) return Promise.resolve(Response.json({ requests: [current] }));
    if (readCount === 2) return new Promise(resolve => { stale = resolve; });
    return Promise.resolve(Response.json({ error: '저장 후 재조회 실패' }, { status: 503 }));
  };
  const app = mount(() => MembershipRequests({ onSessionEnded() { assert.fail('a reload failure does not end the session'); } }));
  try {
    app.render(); await settle(); let tree = app.render();
    button(tree, '새로고침').props.onClick();
    if (status === 'approved') {
      const node = named(tree, 'DestructiveAction');
      assert.equal(await node.props.action(node.props.request.path, 'POST', node.props.request.body, { error: value => dialogErrors.push(value) }), true);
    } else {
      button(tree, status === 'pending' ? '승인' : '다시 승인').props.onClick(); await settle();
    }
    tree = app.render(); assert.ok(JSON.stringify(tree).includes('저장 후 재조회 실패'));
    stale(Response.json({ requests: [current] })); await settle(); tree = app.render();
    assert.equal(posts.length, 1); assert.deepEqual(posts[0][1], status === 'pending' ? {} : { expectedStatus: status });
    assert.deepEqual(dialogErrors, []);
    assert.ok(JSON.stringify(tree).includes(status === 'approved' ? 'saved@example.com 회원을 정지했습니다.' : status === 'pending' ? 'saved@example.com 가입을 승인했습니다.' : 'saved@example.com 회원을 다시 승인했습니다.'));
    if (status === 'approved') { assert.ok(button(tree, '다시 승인')); assert.equal(named(tree, 'DestructiveAction'), undefined); }
    else { assert.ok(named(tree, 'DestructiveAction')); assert.equal(button(tree, '승인'), undefined); assert.equal(button(tree, '다시 승인'), undefined); }
  } finally { app.close(); restore(); }
});

test('an owner suspends a member only after confirming and re-approves a stopped one, each from the status the screen showed', async () => {
  const restore = environment(); const requests = []; const status = { 'member-id': 'approved', 'other-id': 'rejected' }; let conflict = false, fail = false, loadFail = false;
  globalThis.window.requestAnimationFrame = () => {}; globalThis.document.getElementById = () => null;
  globalThis.fetch = async (url, init) => {
    requests.push([url, init]);
    if (init.method !== 'POST' && loadFail) return Response.json({ error: '목록 실패' }, { status: 503 });
    if (init.method !== 'POST') return Response.json({ requests: [{ ...member(status['member-id']), createdAt: '2026-11-21T10:00:00Z' }, { ...member(status['other-id']), id: 'other-id', email: 'other@example.com', createdAt: '2026-11-20T10:00:00Z' }] });
    if (fail) return Response.json({ error: '정지 실패' }, { status: 503 });
    const [, id, decision] = url.match(/requests\/([^/]+)\/(approve|reject)$/); status[id] = decision === 'approve' ? 'approved' : 'rejected';
    // A conflict here means another screen already made the same change.
    if (conflict) { conflict = false; return Response.json({ error: '이미 처리되었거나 세션이 변경되었습니다. 화면을 새로 고쳐 주세요.', code: 'request_changed' }, { status: 409 }); }
    return Response.json({ ok: true });
  };
  const app = mount(() => MembershipRequests({ onSessionEnded() {} }));
  const posts = () => requests.filter(([, init]) => init.method === 'POST').map(([url, init]) => [url, JSON.parse(init.body)]);
  const reapprove = (tree, email) => nodes(tree).find(node => node.type === 'button' && node.props['aria-label'] === email + ' 다시 승인');
  // The shared dialog calls the action with its own error reporter and stays open while the action returns false.
  const inDialog = []; const confirm = node => node.props.action(node.props.request.path, 'POST', node.props.request.body, { error: message => inDialog.push(message), success: node.props.request.success });
  try {
    setMemberCsrfToken('csrf'); app.render(); await settle(); let tree = app.render(), text = JSON.stringify(tree);
    assert.ok(text.includes('승인 대기 중인 가입 신청이 없습니다.')); assert.ok(text.includes('회원 관리')); assert.ok(text.includes('승인됨')); assert.ok(text.includes('이용 중지 (거절 또는 정지)'));
    const suspend = named(tree, 'DestructiveAction');
    assert.equal(suspend.props.label, '정지'); assert.equal(suspend.props.accessibleLabel, 'member@example.com 정지'); assert.match(suspend.props.request.title, /member@example\.com 회원을 정지할까요/); assert.match(suspend.props.request.description, /로그인이 바로 끊기고.*다시 승인하면/);
    assert.deepEqual(posts(), [], 'nothing is sent before the dialog is confirmed');
    fail = true; assert.equal(await confirm(suspend), false); tree = app.render();
    assert.deepEqual(inDialog, ['정지 실패'], 'a refused suspension is reported inside the open dialog'); assert.ok(!JSON.stringify(tree).includes('정지 실패'));
    fail = false; assert.equal(await confirm(named(tree, 'DestructiveAction')), true); tree = app.render(); text = JSON.stringify(tree);
    assert.deepEqual(posts(), Array(2).fill(['/api/members/requests/member-id/reject', { expectedStatus: 'approved' }]));
    assert.ok(text.includes('member@example.com 회원을 정지했습니다.')); assert.equal(named(tree, 'DestructiveAction'), undefined);
    conflict = true; let loads = requests.length - posts().length;
    reapprove(tree, 'other@example.com').props.onClick(); await settle(); tree = app.render(); text = JSON.stringify(tree);
    assert.deepEqual(posts().at(-1), ['/api/members/requests/other-id/approve', { expectedStatus: 'rejected' }]);
    assert.ok(text.includes('이미 처리되었거나 세션이 변경되었습니다.')); assert.equal(requests.length - posts().length, loads + 1, 'a changed request reloads the list');
    assert.equal(named(tree, 'DestructiveAction').props.accessibleLabel, 'other@example.com 정지', 'the reloaded row offers the action for its real status');
    conflict = true; loads = requests.length - posts().length;
    assert.equal(await confirm(named(tree, 'DestructiveAction')), false); tree = app.render(); text = JSON.stringify(tree);
    assert.equal(requests.length - posts().length, loads + 1); assert.equal(named(tree, 'DestructiveAction'), undefined, 'the reloaded row no longer has the dialog that was open');
    assert.equal(inDialog.length, 2); assert.ok(text.includes('이미 처리되었거나 세션이 변경되었습니다.'), 'so the reason also shows above the lists');
    reapprove(tree, 'member@example.com').props.onClick(); await settle(); tree = app.render(); text = JSON.stringify(tree);
    assert.deepEqual(posts().at(-1), ['/api/members/requests/member-id/approve', { expectedStatus: 'rejected' }]);
    assert.ok(text.includes('member@example.com 회원을 다시 승인했습니다.')); assert.equal(named(tree, 'DestructiveAction').props.accessibleLabel, 'member@example.com 정지');
    // A saved suspension whose reload fails is still a success: the dialog closes, the row shows the new status and the reload error shows above the lists.
    loadFail = true; const sent = posts().length;
    assert.equal(await confirm(named(tree, 'DestructiveAction')), true); tree = app.render(); text = JSON.stringify(tree);
    assert.equal(posts().length, sent + 1); assert.equal(inDialog.length, 2); assert.ok(text.includes('member@example.com 회원을 정지했습니다.')); assert.ok(text.includes('목록 실패'));
    assert.equal(named(tree, 'DestructiveAction'), undefined, 'the suspended row no longer offers suspension'); assert.ok(reapprove(tree, 'member@example.com'));
  } finally { app.close(); restore(); }
});

for (const result of ['loading', 'empty', 'many', 'error']) test(`new poll shortcut focuses the existing draft without navigating or submitting during ${result}`, async () => {
  const restore = environment(); const requests = [], actions = [];
  let loggingOut = false, finishLoading;
  const polls = Array.from({ length: 16 }, (_, i) => ({ slug: 'poll-' + i, title: '보존된 투표 ' + i, status: 'waiting' }));
  globalThis.fetch = async (url, init) => {
    requests.push([url, init.method]);
    if (result === 'loading') return new Promise(resolve => { finishLoading = resolve; });
    return result === 'error' ? Response.json({ error: '목록 실패' }, { status: 503 }) : Response.json({ polls: result === 'empty' ? [] : polls });
  };
  const onSessionEnded = () => { assert.fail('session remains active'); };
  const app = mount(() => MemberPolls({ loggingOut, onSessionEnded }));
  try {
    app.render(); await settle(); let tree = app.render();
    const input = nodes(tree).find(node => node.type === 'input');
    input.props.ref.current = { focus(options) { assert.deepEqual(options, { preventScroll: true }); actions.push('focus'); } };
    nodes(tree).find(node => node.type === 'section' && node.props.ref).props.ref.current = { scrollIntoView(options) { assert.deepEqual(options, { block: 'start' }); actions.push('scroll'); } };
    input.props.onChange({ target: { value: '작성 중 제목' } }); tree = app.render();
    const shortcut = button(tree, '＋ 새 투표');
    assert.equal(shortcut.props.type, 'button'); assert.equal(shortcut.props.disabled, false);
    assert.equal(shortcut.props['aria-controls'], input.props.id);
    shortcut.props.onClick();
    assert.deepEqual(actions, ['focus', 'scroll']);
    assert.equal(nodes(app.render()).find(node => node.type === 'input').props.value, '작성 중 제목');
    assert.equal(nodes(tree).filter(node => node.type === 'li').length, result === 'many' ? 16 : 0);
    assert.deepEqual(requests, [['/api/members/polls', 'GET']]);
    assert.deepEqual(location.assignments, []); assert.deepEqual(history.replacements, []); assert.equal(location.hash, '');
    loggingOut = true; tree = app.render(); assert.equal(button(tree, '＋ 새 투표').props.disabled, true);
    button(tree, '＋ 새 투표').props.onClick(); assert.deepEqual(actions, ['focus', 'scroll']);
  } finally { app.close(); finishLoading?.(Response.json({ polls: [] })); await settle(); restore(); }
});

test('poll list opens independent polls and creates once with a stable retry request ID', async () => {
  const restore = environment(); const requests = []; let fail = true; let settings = 0;
  globalThis.fetch = async (url, init) => {
    requests.push([url, init]);
    if (init.method === 'GET') return Response.json({ polls: [{ slug: 'old-poll', title: '보존된 첫 투표', status: 'closed' }, { slug: 'other-poll', title: '점심 메뉴', status: 'waiting' }] });
    return fail ? Response.json({ error: '잠시 후 다시 시도' }, { status: 503 }) : Response.json({ poll: { slug: 'new-poll', title: '여행지', status: 'waiting' } });
  };
  const onSettings = () => { settings++; }; const onSessionEnded = () => { assert.fail('session remains active'); };
  const app = mount(() => MemberPolls({ onSettings, onSessionEnded, loggingOut: false }));
  try {
    let tree = app.render(); assert.ok(nodes(tree).some(node => node.props?.role === 'status')); await settle(); tree = app.render();
    const sections = nodes(tree).find(node => node.type === 'main').props.children.filter(node => node?.type === 'section');
    assert.deepEqual(sections.map(section => nodes(section).find(node => node.type === 'h2').props.children), ['내 투표 목록', '새 투표 만들기']);
    const list = nodes(sections[0]).find(node => node.type === 'ul' && node.props.className === 'member-poll-list');
    const form = nodes(sections[1]).find(node => node.type === 'form');
    assert.ok(list); assert.ok(form);
    assert.ok(nodes(tree).indexOf(list) < nodes(tree).indexOf(form), 'the poll list precedes the creation form in tree and focus order');
    assert.equal(nodes(sections[0]).some(node => node.type === 'form'), false);
    assert.deepEqual(nodes(tree).filter(node => node.type === 'a').map(node => node.props.href), ['/admin/p/old-poll', '/admin/p/other-poll']);
    assert.deepEqual(nodes(tree).filter(node => node.type === 'a').map(node => node.props.children), ['보존된 첫 투표', '점심 메뉴']);
    assert.equal(named(tree, 'DestructiveAction'), undefined); assert.equal(button(tree, '삭제'), undefined);
    assert.equal(globalThis.document.title, '와인 인기투표 · 내 투표 목록');
    assert.equal(named(tree, 'SiteHeader').props.title, '와인 인기투표');
    assert.equal(nodes(tree).find(node => node.type === 'input').props.placeholder, undefined);
    const header = named(tree, 'SiteHeader'); button(header, '계정 설정').props.onClick(); assert.equal(settings, 1);
    assert.equal(nodes(header).filter(node => node.type === 'button' && node.props.children === '로그아웃').length, 1);
    nodes(tree).find(node => node.type === 'input').props.onChange({ target: { value: '여행지' } }); tree = app.render();
    const submit = nodes(tree).find(node => node.type === 'form').props.onSubmit;
    setMemberCsrfToken('poll-csrf'); const first = submit({ preventDefault });
    assert.equal(button(app.render(), '＋ 새 투표').props.disabled, true);
    await submit({ preventDefault }); await first; tree = app.render();
    assert.equal(requests.filter(([, init]) => init.method === 'POST').length, 1);
    assert.equal(nodes(tree).find(node => node.type === 'input').props.value, '여행지'); assert.equal(button(tree, '투표 만들기').props.disabled, false);
    assert.equal(button(tree, '＋ 새 투표').props.disabled, false);
    const createNotice = nodes(tree).find(node => node.type?.name === 'Notice' && node.props.children === '잠시 후 다시 시도');
    assert.equal(createNotice?.props.error, true, 'creation failures keep their live alert announcement');
    assert.ok(nodes(nodes(tree).find(node => node.type === 'form')).includes(createNotice), 'creation failures stay inside the creation form');
    assert.equal(nodes(nodes(tree).find(node => node.type === 'section')).includes(createNotice), false);
    fail = false; await nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault }); tree = app.render();
    const posts = requests.filter(([, init]) => init.method === 'POST'); assert.equal(posts.length, 2);
    assert.equal(posts[0][1].body, posts[1][1].body); assert.equal(JSON.parse(posts[1][1].body).title, '여행지'); assert.ok(JSON.parse(posts[1][1].body).requestId);
    assert.ok(posts.every(([url, init]) => url === '/api/members/polls' && init.headers['X-Member-CSRF'] === 'poll-csrf'));
    assert.deepEqual(globalThis.location.assignments, ['/admin/p/new-poll']); assert.equal(nodes(tree).find(node => node.type === 'form'), undefined);
    assert.equal(button(tree, '＋ 새 투표').props.disabled, true);
    await submit({ preventDefault }); assert.equal(requests.filter(([, init]) => init.method === 'POST').length, 2);
  } finally { app.close(); restore(); }
});

test('confirmed removal restores focus on the next frame only if the user has not moved it', async () => {
  const restore = environment();
  try {
    for (const delayed of [false, true]) for (const moved of [false, true]) {
      const frames = [], heading = {}, other = {};
      window.requestAnimationFrame = fn => frames.push(fn);
      document.body = {}; document.activeElement = document.body;
      document.getElementById = id => {
        assert.equal(id, 'registered-wines-heading');
        return { focus() { document.activeElement = heading; } };
      };
      const dialog = mount(() => uploadApi.DestructiveAction({
        label: '삭제', request: { title: '와인 삭제', method: 'DELETE' }, busy: false,
        action: async () => true, focusFallback: 'registered-wines-heading',
      }));
      const trigger = button(dialog.render(), '삭제');
      const target = { isConnected: true, focus() { document.activeElement = target; } };
      trigger.props.ref.current = target;
      trigger.props.onClick();
      await nodes(dialog.render()).find(node => node.type === 'form').props.onSubmit({ preventDefault });
      if (delayed) {
        dialog.render(); assert.equal(document.activeElement, target);
      } else trigger.props.ref.current = null;
      dialog.close();
      assert.equal(frames.length, 1); assert.notEqual(document.activeElement, heading);
      document.activeElement = moved ? other : document.body;
      frames[0](); assert.equal(document.activeElement, moved ? other : heading);
    }
  } finally { restore(); }
});

test('selected poll deletion confirms its title, retries failures and returns to the list only for a matching acknowledgement', async () => {
  const restore = environment(); const requests = [];
  window.requestAnimationFrame = () => {};
  const isolated = await import('data:text/javascript;base64,' + Buffer.from(uploadBundle.outputFiles[0].text).toString('base64') + '#poll-deletion');
  const state = { event: { title: '삭제할 와인 모임' }, participantUrl: 'https://vote.example/v/managed-poll', activities: [{ id: 'byob', title: '선택', revision: 1, started: false, status: 'waiting', published: false, resultsLocked: false, resultVisibility: 'private' }], participants: [], submittedCount: 0, rosterRevision: 1, candidates: [], photoCleanupPending: 0 };
  let deletes = 0; let progress; let confirmation;
  globalThis.location.pathname = '/admin/p/managed-poll';
  isolated.setMemberWorkspaceSlug('managed-poll'); isolated.setMemberCsrfToken('delete-csrf');
  globalThis.fetch = async (path, init) => {
    requests.push([path, init]);
    if (init.method === 'GET') { assert.equal(path, '/v/managed-poll/api/admin/state'); return Response.json(state); }
    assert.equal(path, '/api/members/polls/managed-poll'); assert.equal(init.method, 'DELETE');
    assert.equal(init.headers['X-Member-CSRF'], 'delete-csrf'); assert.equal(init.credentials, 'same-origin');
    assert.deepEqual(JSON.parse(init.body), { confirm: 'delete-poll', expectedRevision: 1, expectedStatus: 'waiting' });
    deletes++;
    return deletes === 1 ? Response.json({ error: '삭제 실패' }, { status: 503 }) : Response.json({ ok: true, slug: deletes === 2 ? 'other-poll' : 'managed-poll' });
  };
  const onSessionEnded = () => assert.fail('session should remain active');
  const app = mount(() => isolated.Admin({ member: member(), pollSlug: 'managed-poll', onSessionEnded }));
  try {
    app.render(); await settle(); const adminTree = app.render();
    assert.equal(button(adminTree, '투표 진행').props['aria-current'], 'page');
    const progressNode = named(adminTree, 'Progress'); progress = mount(() => isolated.Progress(progressNode.props));
    const progressTree = progress.render(); const controls = nodes(progressTree).filter(node => node.type?.name === 'DestructiveAction');
    const deletion = controls.find(node => node.props.label === '투표 삭제'); assert.ok(deletion);
    assert.equal(deletion.props.focusFallback, 'activity-progress-heading');
    assert.equal(controls.at(-1), deletion); assert.ok(deletion.props.request.title.includes('‘삭제할 와인 모임’'));
    assert.equal(deletion.props.request.phrase, '투표 삭제'); assert.match(deletion.props.request.description, /되돌릴 수 없습니다/); assert.doesNotMatch(deletion.props.request.description, /진행 중/);
    const openProgress = mount(() => isolated.Progress({ ...progressNode.props, state: { ...state, activities: [{ ...state.activities[0], status: 'open', started: true }] } }));
    try { assert.match(nodes(openProgress.render()).find(node => node.type?.name === 'DestructiveAction' && node.props.label === '투표 삭제').props.request.description, /^지금 진행 중인 투표입니다\./); } finally { openProgress.close(); }
    confirmation = mount(() => isolated.DestructiveAction(deletion.props)); let dialog = confirmation.render();
    button(dialog, '투표 삭제').props.onClick(); dialog = confirmation.render();
    assert.equal(nodes(dialog).find(node => node.type === 'h2').props.children, deletion.props.request.title);
    button(dialog, '취소').props.onClick(); dialog = confirmation.render();
    assert.equal(nodes(dialog).find(node => node.type === 'dialog'), undefined); assert.equal(deletes, 0);
    button(dialog, '투표 삭제').props.onClick(); dialog = confirmation.render();
    const submit = () => nodes(confirmation.render()).find(node => node.type === 'form').props.onSubmit({ preventDefault });
    await submit(); assert.equal(deletes, 0, 'deletion must wait for the typed phrase');
    nodes(dialog).find(node => node.type === 'input').props.onChange({ target: { value: '투표 삭제' } });
    const first = submit(); await submit(); await first; dialog = confirmation.render();
    assert.equal(deletes, 1); assert.ok(JSON.stringify(dialog).includes('삭제 실패')); assert.ok(nodes(dialog).find(node => node.type === 'dialog'));
    assert.deepEqual(globalThis.location.assignments, []); assert.deepEqual(globalThis.location.replacements, []);
    await submit(); dialog = confirmation.render();
    assert.equal(deletes, 2); assert.ok(JSON.stringify(dialog).includes('삭제 결과를 확인하지 못했습니다.')); assert.ok(nodes(dialog).find(node => node.type === 'dialog'));
    assert.deepEqual(globalThis.location.assignments, []); assert.deepEqual(globalThis.location.replacements, []);
    const success = submit(); await submit(); await success; dialog = confirmation.render();
    assert.equal(deletes, 3); assert.equal(nodes(dialog).find(node => node.type === 'dialog'), undefined);
    assert.deepEqual(globalThis.location.replacements, ['/admin']);
    assert.equal(requests.filter(([, init]) => init.method === 'GET').length, 1);
  } finally { await settle(); confirmation?.close(); progress?.close(); app.close(); isolated.setMemberCsrfToken(null); restore(); }
});

test('unsaved settings ask before leaving until they are saved, cancelled or the poll is deleted', async () => {
  const restore = environment(); const guards = new Set(); const left = [];
  globalThis.window.addEventListener = (type, guard) => { if (type === 'beforeunload') guards.add(guard); };
  globalThis.window.removeEventListener = (type, guard) => { if (type === 'beforeunload') guards.delete(guard); };
  globalThis.window.requestAnimationFrame = () => {};
  const asks = () => { let asked = false; for (const guard of guards) guard({ preventDefault() { asked = true; } }); return asked; };
  globalThis.location.pathname = '/admin/p/guarded-poll'; globalThis.location.replace = path => { left.push([path, asks()]); };
  const isolated = await import('data:text/javascript;base64,' + Buffer.from(uploadBundle.outputFiles[0].text).toString('base64') + '#unsaved-guard');
  isolated.setMemberWorkspaceSlug('guarded-poll'); isolated.setMemberCsrfToken('guard-csrf');
  let state = { event: { title: '원래 제목' }, participantUrl: 'https://vote.example/v/guarded-poll', activities: [{ id: 'byob', title: '선택', revision: 1, started: false, status: 'waiting', published: false, resultsLocked: false, resultVisibility: 'private' }], participants: [], submittedCount: 0, rosterRevision: 1, candidates: [], photoCleanupPending: 0 };
  globalThis.fetch = async (path, init) => {
    if (init.method === 'GET') return Response.json(state);
    if (init.method === 'PATCH') { state = { ...state, event: { ...state.event, ...JSON.parse(init.body).event } }; return Response.json({ ok: true }); }
    return Response.json({ ok: true, slug: 'guarded-poll' });
  };
  const app = mount(() => isolated.Admin({ member: member(), pollSlug: 'guarded-poll', onSessionEnded() { assert.fail('session should remain active'); } }));
  let props; const progress = mount(() => isolated.Progress(props));
  const view = () => { props = named(app.render(), 'Progress').props; return progress.render(); };
  const retitle = value => { nodes(view()).find(node => node.type === 'input').props.onChange({ target: { value } }); return view(); };
  try {
    app.render(); await settle(); view(); assert.equal(asks(), false);
    let tree = retitle('바꾼 제목'); assert.equal(asks(), true, 'an edited setting blocks leaving');
    await nodes(tree).find(node => node.type === 'form' && node.props.id === 'progress-settings').props.onSubmit({ preventDefault }); view();
    assert.equal(state.event.title, '바꾼 제목'); assert.equal(asks(), false, 'saving releases the guard');
    tree = retitle('버릴 제목'); assert.equal(asks(), true); button(tree, '설정 변경 취소').props.onClick(); view(); assert.equal(asks(), false, 'cancelling releases the guard');
    tree = retitle('삭제 전 제목'); assert.equal(asks(), true);
    const deletion = nodes(tree).find(node => node.type?.name === 'DestructiveAction' && node.props.label === '투표 삭제');
    assert.equal(await deletion.props.action(deletion.props.request.path, 'DELETE', deletion.props.request.body, { error: message => assert.fail(message), success: '' }), true);
    assert.deepEqual(left, [['/admin', false]], 'the deleted poll is left without the browser asking about its unsaved settings');
  } finally { await settle(); progress.close(); app.close(); isolated.setMemberCsrfToken(null); restore(); }
});

test('draft wine registrations and both name editors independently block starting and leaving until clean', async () => {
  const restore = environment(), guards = new Set();
  window.addEventListener = (type, fn) => { if (type === 'beforeunload') guards.add(fn); };
  window.removeEventListener = (type, fn) => { if (type === 'beforeunload') guards.delete(fn); };
  const wine = { id: 'a', name: '와인 01', number: 1, photoUrl: null };
  const state = { event: { title: '모임' }, activities: [{ id: 'byob', title: '투표', status: 'waiting', revision: 1, started: false, resultVisibility: 'private' }], candidates: [wine], byobResults: [{ ...wine, candidateId: 'a', points: 0, rank: 1 }], participants: [], submittedCount: 0 };
  globalThis.fetch = async () => Response.json(state);
  const app = mount(() => uploadApi.Admin()), child = name => {
    let node;
    const screen = mount(() => node.type(node.props));
    return { render() { node = named(app.render(), name); return screen.render(); }, close: screen.close };
  };
  const progress = child('Progress'), candidates = child('Candidates'), results = child('RankedResponses');
  const check = dirty => {
    const control = named(progress.render(), 'ActivityControl');
    const start = nodes(control.type(control.props)).find(node => node.type?.name === 'DestructiveAction' && node.props.label === '시작');
    assert.equal(start.props.disabled, dirty); assert.equal(guards.size, Number(dirty));
    if (dirty) assert.match(JSON.stringify(control.type(control.props)), /저장하지 않은 와인/);
  };
  let candidateInput, resultInput;
  const type = (field, value) => { field.render().props.onChange({ target: { value } }); field.render(); };
  try {
    app.render(); await settle(); check(false);
    const register = value => { nodes(candidates.render()).find(node => node.type === 'textarea').props.onChange({ target: { value } }); candidates.render(); };
    register('새 와인'); check(true);
    const input = named(candidates.render(), 'ServerTextInput');
    let serverValue = wine.name;
    candidateInput = mount(() => input.type({ ...input.props, serverValue }));
    type(candidateInput, ''); register(''); check(true);
    button(results.render(), '와인 이름 수정').props.onClick();
    const editor = named(results.render(), 'RankedResultList').props.nameEditor(state.byobResults[0]);
    resultInput = mount(() => editor.type(editor.props));
    type(resultInput, '다른 이름'); type(candidateInput, wine.name); check(true);
    button(results.render(), '수정 취소').props.onClick(); resultInput.close(); resultInput = undefined; check(false);
    type(candidateInput, ' 리슬링 Ａ '); check(true);
    for (serverValue of ['리슬링 A', '결과 탭에서 변경']) {
      candidateInput.render(); assert.equal(candidateInput.render().props.value, serverValue); check(false);
    }
    type(candidateInput, '로컬 수정'); serverValue = '외부 수정'; candidateInput.render();
    assert.equal(candidateInput.render().props.value, '로컬 수정'); check(true);
    type(candidateInput, '저장 전'); check(true); candidateInput.close(); candidateInput = undefined; check(false);
    const requests = [];
    globalThis.fetch = async (_, init) => {
      if (init.method !== 'POST') return Response.json(state);
      const { name, requestId } = JSON.parse(init.body); requests.push({ name, requestId });
      return name === '이전 회차' || requests.length === 2 || requests.length === 3
        ? Response.json({ error: '등록 실패' }, { status: 503 }) : Response.json({ candidate: { id: requestId, name } });
    };
    const submitNames = async names => {
      register(names);
      nodes(candidates.render()).find(node => node.props.className === 'wine-name-form').props.onSubmit({ preventDefault });
      candidates.render(); check(true);
      await settle(); candidates.render(); check(true);
    };
    await submitNames('성공\n폐기\n재시도');
    const action = label => nodes(candidates.render()).find(node => node.props['aria-label'] === label);
    let frame, focused;
    window.requestAnimationFrame = fn => { frame = fn; };
    document.getElementById = id => ({ focus() { focused = id; } });
    document.activeElement = action('폐기 등록 실패 목록에서 버리기');
    document.activeElement.props.onClick({ currentTarget: document.activeElement }); candidates.render(); check(true);
    document.activeElement = document.body = {}; frame();
    assert.equal(focused, 'registered-wines-heading');
    assert.equal(action('폐기 다시 시도'), undefined);
    action('재시도 다시 시도').props.onClick(); candidates.render(); check(true);
    await settle(); candidates.render(); check(false);
    assert.equal(requests.length, 4); assert.deepEqual(requests[3], requests[2]);
    await submitNames('이전 회차');
    state.activities[0].revision++;
    await named(app.render(), 'Candidates').props.refresh(); candidates.render(); check(false);
    assert.equal(action('이전 회차 다시 시도'), undefined);
  } finally { resultInput?.close(); candidateInput?.close(); results.close(); candidates.close(); progress.close(); app.close(); restore(); }
});

test('standalone poll administration does not offer member poll deletion', async () => {
  const restore = environment(); let progress;
  globalThis.fetch = async () => Response.json({ event: { title: '독립 투표' }, activities: [{ id: 'byob', title: '선택', revision: 1, started: false, status: 'waiting' }], participants: [], submittedCount: 0, rosterRevision: 1, candidates: [], photoCleanupPending: 0 });
  const app = mount(() => uploadApi.Admin());
  try {
    app.render(); await settle(); const progressNode = named(app.render(), 'Progress');
    progress = mount(() => uploadApi.Progress(progressNode.props)); const tree = progress.render();
    assert.equal(nodes(tree).find(node => node.type?.name === 'DestructiveAction' && node.props.label === '투표 삭제'), undefined);
    assert.ok(named(tree, 'PasswordChange'));
  } finally { await settle(); progress?.close(); app.close(); restore(); }
});

test('host tab changes reveal the new panel below the full menu without jumping on polling or reselection', async () => {
  const restore = environment(); const polls = []; const scrolls = []; const replacements = [];
  globalThis.location.pathname = '/admin/p/managed-poll';
  globalThis.history.state = { existing: 'preserved' };
  globalThis.history.replaceState = state => { globalThis.history.state = state; replacements.push(state); };
  globalThis.window.setTimeout = fn => { polls.push(fn); return polls.length; };
  globalThis.window.getComputedStyle = () => ({ marginBottom: '22px' });
  globalThis.window.scrollY = 700;
  globalThis.window.scrollTo = options => { scrolls.push(options); };
  globalThis.fetch = async () => Response.json({ event: { title: '예시 투표' }, activities: [{ id: 'byob', revision: 1 }], participants: [], candidates: [], submittedCount: 0 });
  const app = mount(() => uploadApi.Admin({ member: member(), pollSlug: 'managed-poll' }));
  const panels = tree => nodes(tree).filter(node => node.type === 'div' && typeof node.props.hidden === 'boolean');
  try {
    app.render(); await settle(); let tree = app.render();
    assert.deepEqual(scrolls, []);
    const menu = nodes(tree).find(node => node.props?.className === 'admin-tabs blind-admin-tabs');
    menu.props.ref.current = { getBoundingClientRect: () => ({ height: 58 }) };
    panels(tree)[0].props.ref.current = { getBoundingClientRect: () => ({ top: -380 }) };
    const children = panels(tree).map(node => node.props.children.type);
    for (const [label, index] of [['후보 등록', 1], ['투표 결과', 2], ['투표 진행', 0]]) {
      button(tree, label).props.onClick(); tree = app.render();
      assert.deepEqual(panels(tree).map(node => node.props.hidden), [0, 1, 2].map(value => value !== index));
      assert.deepEqual(panels(tree).map(node => node.props.children.type), children);
      assert.deepEqual(scrolls.at(-1), { top: 240, behavior: 'instant' });
      assert.equal(nodes(tree).filter(node => node.props?.['aria-current'] === 'page').length, 1);
      const count = scrolls.length;
      button(tree, label).props.onClick(); tree = app.render();
      await polls.shift()(); tree = app.render();
      assert.equal(scrolls.length, count);
    }
    assert.equal(replacements.length, 3);
    assert.deepEqual(globalThis.history.state, { existing: 'preserved', byobAdminTab: { pathname: location.pathname, index: 0 } });
    globalThis.window.scrollY = 0;
    panels(tree)[0].props.ref.current = { getBoundingClientRect: () => ({ top: 40 }) };
    button(tree, '투표 결과').props.onClick(); tree = app.render();
    assert.equal(scrolls.at(-1).top, 0);
    app.close();
    const returned = mount(() => uploadApi.Admin({ member: member(), pollSlug: 'managed-poll' }));
    try {
      const count = scrolls.length;
      returned.render(); await settle(); tree = returned.render();
      assert.deepEqual(panels(tree).map(node => node.props.hidden), [true, true, false]);
      assert.equal(scrolls.length, count);
    } finally { returned.close(); }
  } finally { app.close(); restore(); }
});

test('host tab history is scoped to its poll and rejects invalid indexes while navigation tolerates unavailable history', async () => {
  const restore = environment();
  globalThis.location.pathname = '/admin/p/current';
  globalThis.fetch = async () => Response.json({ event: { title: '예시 투표' }, activities: [{ id: 'byob', revision: 1 }], participants: [], candidates: [], submittedCount: 0 });
  try {
    for (const saved of [{ pathname: '/admin/p/other', index: 2 }, { pathname: location.pathname, index: -1 }, { pathname: location.pathname, index: 3 }, { pathname: location.pathname, index: '2' }, { pathname: location.pathname, index: 1.5 }, null]) {
      globalThis.history.state = { byobAdminTab: saved };
      globalThis.history.replaceState = () => { throw new Error('unavailable'); };
      const app = mount(() => uploadApi.Admin({ member: member(), pollSlug: 'current' }));
      try {
        app.render(); await settle(); let tree = app.render();
        assert.equal(button(tree, '투표 진행').props['aria-current'], 'page');
        button(tree, '투표 결과').props.onClick(); tree = app.render();
        assert.equal(button(tree, '투표 결과').props['aria-current'], 'page');
      } finally { app.close(); }
    }
  } finally { restore(); }
});

test('poll list and creation errors stay in their sections and retry independently', async () => {
  const restore = environment(); const requests = []; let reads = 0; let creates = 0;
  const polls = Array.from({ length: 14 }, (_, i) => ({ slug: 'poll-' + i, title: '보존된 투표 ' + i, status: 'waiting' }));
  globalThis.fetch = async (url, init) => {
    requests.push([url, init.method]);
    if (init.method === 'GET') { reads++; return reads < 3 ? Response.json({ error: reads === 1 ? '목록 연결 실패' : '목록 재시도 실패' }, { status: 503 }) : Response.json({ polls }); }
    creates++; return Response.json({ error: creates === 1 ? '만들기 실패' : '만들기 재시도 실패' }, { status: 503 });
  };
  const onSessionEnded = () => { assert.fail('session remains active'); };
  const app = mount(() => MemberPolls({ sessionError: '세션 오류 안내', onSessionEnded }));
  const sections = tree => nodes(tree).find(node => node.type === 'main').props.children.filter(node => node?.type === 'section');
  const notices = section => nodes(section).filter(node => node.type?.name === 'Notice').map(node => node.props.children).filter(Boolean);
  const errors = tree => sections(tree).map(notices);
  try {
    app.render(); await settle(); let tree = app.render();
    assert.deepEqual(errors(tree), [['세션 오류 안내', '목록 연결 실패'], []]);
    nodes(tree).find(node => node.type === 'input').props.onChange({ target: { value: '새 투표' } }); tree = app.render();
    await nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault }); tree = app.render();
    assert.deepEqual(errors(tree), [['세션 오류 안내', '목록 연결 실패'], ['만들기 실패']]);
    button(tree, '다시 불러오기').props.onClick(); tree = app.render();
    assert.deepEqual(errors(tree), [['세션 오류 안내'], ['만들기 실패']]);
    assert.ok(nodes(sections(tree)[0]).some(node => node.props?.role === 'status'));
    await settle(); tree = app.render();
    assert.deepEqual(errors(tree), [['세션 오류 안내', '목록 재시도 실패'], ['만들기 실패']]);
    const retry = nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault }); tree = app.render();
    assert.deepEqual(errors(tree), [['세션 오류 안내', '목록 재시도 실패'], []]);
    await retry; tree = app.render();
    assert.deepEqual(errors(tree), [['세션 오류 안내', '목록 재시도 실패'], ['만들기 재시도 실패']]);
    button(tree, '다시 불러오기').props.onClick(); await settle(); tree = app.render();
    assert.deepEqual(errors(tree), [['세션 오류 안내'], ['만들기 재시도 실패']]);
    assert.equal(nodes(sections(tree)[0]).filter(node => node.type === 'li').length, 14);
    assert.equal(nodes(tree).find(node => node.type === 'input').props.value, '새 투표');
    assert.deepEqual(requests, ['GET', 'POST', 'GET', 'POST', 'GET'].map(method => ['/api/members/polls', method]));
    assert.deepEqual(globalThis.location.assignments, []);
  } finally { app.close(); restore(); }
});

for (const status of [401, 403]) test(`poll list reloads failed reads and ends a ${status} member session without creating`, async () => {
  const restore = environment(); let calls = 0; let ended = 0;
  globalThis.fetch = async () => { calls++; return calls === 1 ? Response.json({ error: '연결 실패' }, { status: 503 }) : Response.json({ error: '로그인 필요' }, { status }); };
  const onSessionEnded = () => { ended++; };
  const app = mount(() => MemberPolls({ onSettings() {}, onSessionEnded }));
  try {
    app.render(); await settle(); let tree = app.render(); assert.ok(button(tree, '다시 불러오기')); assert.equal(button(tree, '투표 만들기').props.disabled, true);
    button(tree, '다시 불러오기').props.onClick(); await settle(); assert.equal(ended, 1); assert.equal(calls, 2);
  } finally { app.close(); restore(); }
});

test('selected poll route pins admin requests and participant links instead of the legacy account poll', async () => {
  const restore = environment(); const requests = [];
  const isolated = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64') + '#selected-poll');
  globalThis.location.pathname = '/admin/p/second-poll';
  globalThis.fetch = async (url, init) => { requests.push([url, init]); return Response.json(session(member())); };
  const app = mount(isolated.MemberPortal);
  try {
    assert.equal(named(app.render(), 'Admin'), undefined); await settle(); let tree = app.render();
    const admin = named(tree, 'Admin'); assert.equal(admin.props.pollSlug, 'second-poll');
    await isolated.api('/admin/state'); await isolated.api('/admin/settings', 'PATCH', { event: { title: '내 두 번째 투표' } });
    assert.deepEqual(requests.slice(1).map(([url]) => url), ['/v/second-poll/api/admin/state', '/v/second-poll/api/admin/settings']);
    assert.equal(requests.at(-1)[1].headers['X-Member-CSRF'], 'csrf-value');
    const adminApp = mount(() => uploadApi.Admin({ ...admin.props }));
    try {
      const adminTree = adminApp.render(); const header = named(adminTree, 'AdminHeader');
      assert.equal(header.props.participantUrl, undefined); assert.equal(header.props.pollListUrl, '/admin');
    } finally { await settle(); adminApp.close(); }
  } finally { app.close(); restore(); }
});

test('collapsed native sharing keeps copying, QR and participant preview on the selected poll short URL', async () => {
  const restore = environment(); const previousQr = globalThis.memberQrCalls; const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const copied = []; globalThis.memberQrCalls = [];
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async value => { copied.push(value); } } });
  const participantUrl = 'https://vote.example/v/a2bc3def'; let progress;
  globalThis.fetch = async () => Response.json({ participantUrl, event: { title: '짧은 참가 주소' }, activities: [{ id: 'byob', revision: 1, status: 'waiting', started: false }], participants: [], candidates: [], submittedCount: 0 });
  const app = mount(() => uploadApi.Admin({ member: member(), pollSlug: 'a'.repeat(32), onSettings() {} }));
  try {
    assert.equal(named(app.render(), 'AdminHeader').props.participantUrl, undefined); await settle(); const tree = app.render(); const header = named(tree, 'AdminHeader');
    assert.equal(header.props.participantUrl, participantUrl);
    assert.equal(nodes(header.type(header.props)).find(node => node.type === 'a' && node.props.children === '참가자 화면 보기 ↗').props.href, participantUrl);
    const node = named(tree, 'ParticipantShare'); assert.equal(node.props.url, participantUrl);
    assert.ok(nodes(tree).indexOf(node) < nodes(tree).findIndex(item => item.props?.className === 'admin-tabs blind-admin-tabs'), 'the share panel sits above the tabs');
    progress = mount(() => node.type(node.props)); progress.render(); await settle(); const progressTree = progress.render();
    const disclosure = nodes(progressTree).find(node => node.type === 'details' && node.props.className === 'panel participant-share');
    assert.ok(disclosure);
    assert.equal(disclosure.props.open, undefined);
    assert.equal(disclosure.props.onToggle, undefined);
    assert.equal(disclosure.key, null);
    assert.equal(nodes(disclosure).find(node => node.type === 'summary').props.children, '참가자 입장 주소·QR');
    const share = nodes(progressTree).find(node => node.type === 'a' && node.props.className === 'share-url'); assert.equal(share.props.href, participantUrl); assert.equal(share.props.children, participantUrl);
    assert.ok(nodes(disclosure).includes(share));
    await button(progressTree, '주소 복사').props.onClick(); assert.deepEqual(copied, [participantUrl]); assert.deepEqual(globalThis.memberQrCalls, [participantUrl]);
    const qr = nodes(progressTree).find(node => node.type === 'img' && node.props.className === 'qr').props;
    assert.equal(qr.src, 'data:image/png;base64,c2hvcnQ='); assert.equal(qr.width, 256); assert.equal(qr.height, 256);
  } finally { await settle(); progress?.close(); app.close(); globalThis.memberQrCalls = previousQr; if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard); else delete navigator.clipboard; restore(); }
});

test('password change accepts 1234 and preserves mismatch and nonempty validation', async () => {
  assert.equal(passwordChangeError('old', '1234', '1234'), '');
  assert.ok(passwordChangeError('', '1234', '1234')); assert.ok(passwordChangeError('old', '', '')); assert.ok(passwordChangeError('old', '1234', '5678'));
  const restore = environment(); const changes = [];
  const app = mount(() => uploadApi.PasswordChange({ busy: false, onChangePassword: async (...values) => { changes.push(values); } }));
  try {
    let tree = app.render(); const inputs = nodes(tree).filter(node => node.type === 'input');
    for (const input of inputs) { assert.equal(input.props.minLength, undefined); assert.equal(input.props.maxLength, undefined); assert.equal(input.props.required, true); input.props.onChange({ target: { value: input.props.name === 'currentPassword' ? 'old' : '1234' } }); }
    tree = app.render(); await nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault }); assert.deepEqual(changes, [['old', '1234']]);
    const memberForm = mount(() => uploadApi.PasswordChange({ busy: false, onChangePassword: async () => {}, minLength: 8 })); const memberTree = memberForm.render(); memberForm.close();
    assert.deepEqual(nodes(memberTree).filter(node => node.type === 'input').map(input => [input.props.name, input.props.minLength]), [['currentPassword', undefined], ['newPassword', 8], ['confirmPassword', undefined]]);
    assert.ok(JSON.stringify(memberTree).includes('자 이상으로 입력해 주세요.')); assert.ok(!JSON.stringify(tree).includes('자 이상으로 입력해 주세요.'));
  } finally { app.close(); restore(); }
});

test('candidate registration edits names only and keeps existing descriptions out of the form payload', async () => {
  const fields = new FormData(); fields.set('a', '기존 후보'); fields.set('description:a', '수정 설명'); fields.set('b', '다른 후보'); fields.set('description:b', '');
  const original = [{ id: 'a', number: 1, name: '기존 후보', description: '기존 설명', photoUrl: '/photo-a' }, { id: 'b', number: 2, name: '다른 후보', description: '보존할 설명', photoUrl: null }];
  assert.deepEqual(candidateNameChanges(original, fields), []);
  fields.set('a', ' 수정 후보 '); assert.deepEqual(candidateNameChanges(original, fields), [{ id: 'a', name: '수정 후보' }]);
  const legacyFields = new FormData(); legacyFields.set('legacy', 'Ａ 기존 이름 '); legacyFields.set('description:legacy', '새 설명');
  assert.deepEqual(candidateNameChanges([{ id: 'legacy', name: 'Ａ 기존 이름 ', description: '예전 설명' }], legacyFields), []);
  const restore = environment(); const NativeFormData = globalThis.FormData;
  globalThis.FormData = class extends NativeFormData { constructor(form) { super(); for (const [key, value] of Object.entries(form)) this.set(key, value); } };
  try {
    for (const status of ['waiting', 'open', 'closed']) {
      const state = { event: { title: '모임', memo: '보존할 모임 메모' }, participants: [{ id: 'person', name: '참가자' }], activities: [{ id: 'byob', revision: 1, started: status !== 'waiting', status }], candidates: original, photoCleanupPending: 0 };
      const before = structuredClone(state); const requests = [];
      const app = mount(() => uploadApi.Candidates({ state, action: async (path, method, body) => { requests.push({ path, method, body }); return true; }, busy: false, refresh: async () => {}, onUploadBusy() {} }));
      try {
        const tree = app.render();
        assert.equal(named(tree, 'ServerTextInput').props.disabled, status === 'open'); assert.equal(named(tree, 'ServerTextArea'), undefined);
        assert.ok(!JSON.stringify(tree).includes('설명 (선택)')); assert.equal(named(tree, 'CandidatePhotoEditor').props.candidate, original[0]);
        const cards = nodes(tree).find(node => node.props?.className === 'candidate-names-form'); assert.equal(cards.type, 'div');
        assert.equal(nodes(cards).filter(node => node.type === 'textarea').length, 0);
        // The save bar is the form and the name fields join it by id, so no confirmation dialog (which has its own form) sits inside a form.
        const form = nodes(tree).find(node => node.type === 'form' && node.props.id === 'candidate-names');
        assert.equal(!!form, status !== 'open'); assert.equal(named(tree, 'ServerTextInput').props.form, 'candidate-names');
        assert.equal(nodes(tree).some(node => node.type === 'form' && nodes(node).some(child => child.type?.name === 'DestructiveAction')), false);
        assert.equal(!!button(tree, '와인 정보 저장'), status !== 'open');
        await form?.props.onSubmit({ preventDefault, currentTarget: { a: '수정 후보', b: '다른 후보', 'description:a': '', 'description:b': '덮어쓰지 않을 설명' } });
        assert.deepEqual(requests, status === 'open' ? [] : [{ path: '/admin/candidates/names', method: 'PUT', body: { names: [{ id: 'a', name: '수정 후보' }], revision: 1 } }]);
        if (form) assert.ok(JSON.stringify(nodes(app.render()).find(node => node.props?.className === 'candidate-save-bar')).includes('와인 정보 1개를 저장했습니다.'), 'the sticky bar repeats the success message');
        assert.deepEqual(state, before);
        // The bar's message is about the list that was saved, so it goes when a wine is added, removed or moved.
        if (form) { state.candidates = [original[1]]; app.render(); assert.ok(!JSON.stringify(nodes(app.render()).find(node => node.props?.className === 'candidate-save-bar')).includes('저장했습니다'), 'a changed wine list drops the old save message'); state.candidates = original; }
        const removals =nodes(tree).filter(node => node.type?.name === 'DestructiveAction' && node.props.label === '삭제');
        assert.equal(nodes(tree).some(node => node.props?.className === 'confirm-box'), false, 'deleting a wine asks in the shared dialog');
        if (status !== 'waiting') {
          assert.equal(removals.length, 0); assert.equal(nodes(tree).filter(node => node.type === 'input' && node.props.type === 'file').length, 0);
        } else {
          assert.equal(nodes(tree).filter(node => node.type === 'textarea').length, 1);
          assert.deepEqual(removals.map(node => [node.props.accessibleLabel, node.props.request.method, node.props.request.path, node.props.request.body]), [['기존 후보 삭제', 'DELETE', '/admin/candidates/a', { revision: 1 }], ['다른 후보 삭제', 'DELETE', '/admin/candidates/b', { revision: 1 }]]);
          assert.match(removals[0].props.request.title, /‘기존 후보’ 와인을 삭제할까요/); assert.equal(removals[0].props.focusFallback, 'registered-wines-heading');
        }
      } finally { app.close(); }
    }
    const candidate = { ...original[0], photoUrl: null }; let opened;
    const photo = uploadApi.CandidatePhoto({ candidate, onPhoto: next => { opened = next; } });
    assert.equal(photo.type, 'button'); assert.equal(photo.props['aria-label'], '기존 후보 설명 보기'); photo.props.onClick(); assert.equal(opened, candidate);
    const app = mount(() => uploadApi.PhotoDialog({ photo: candidate, onClose() {} }));
    try { assert.ok(JSON.stringify(app.render()).includes('기존 설명')); } finally { app.close(); }
  } finally { globalThis.FormData = NativeFormData; restore(); }
});

test('both reset dialogs keep the candidate version seen when opened across a poll', async () => {
  const restore = environment();
  window.requestAnimationFrame = () => {};
  try {
    for (const [Panel, label] of [[uploadApi.Progress, '투표 전체 초기화'], [uploadApi.Candidates, '와인 등록 초기화']]) {
      let state = {
        event: { title: '모임' }, activities: [{ id: 'byob', revision: 2, status: 'waiting', resultVisibility: 'private' }],
        participants: [], submittedCount: 0, rosterRevision: 1, candidates: [{ id: 'a', name: 'A', number: 1 }], candidateVersion: 7
      };
      let sent;
      const panel = mount(() => Panel({ state, busy: false, action: async (_path, _method, body) => { sent = body; return true; } }));
      const control = () => nodes(panel.render()).find(node => node.props?.label === label).props;
      let props = control();
      const dialog = mount(() => uploadApi.DestructiveAction(props));
      try {
        button(dialog.render(), label).props.onClick();
        const phrase = nodes(dialog.render()).find(node => node.type === 'input');
        phrase?.props.onChange({ target: { value: label } });
        state = { ...state, candidates: [{ id: 'b', name: 'B', number: 1 }], candidateVersion: 9 };
        props = control();
        await nodes(dialog.render()).find(node => node.type === 'form').props.onSubmit({ preventDefault });
        assert.equal(sent.expectedCandidateCount, 1); assert.equal(sent.expectedCandidateVersion, 7);
      } finally { dialog.close(); panel.close(); }
    }
  } finally { restore(); }
});

test('submission status is read-only and aggregate controls use server counts without individual answers', async () => {
  const restore = environment();
  const state = {
    event: { title: '독립 투표' },
    activities: [{ id: 'byob', title: '선택해 주세요', revision: 1, started: false, status: 'waiting', published: false, resultsLocked: false, resultVisibility: 'private', votingMethod: 'winner' }],
    participants: [{ id: 'joined-a', name: '참여한 민수', submitted: { byob: true } }, { id: 'joined-b', name: '참여한 서연', submitted: { byob: false } }],
    submittedCount: 1, rosterRevision: 7, candidates: [], byobResults: [], photoCleanupPending: 0,
  };
  Object.defineProperty(state, 'answers', { get() { assert.fail('individual answers must never be read'); } });
  try {
    const tree = uploadApi.Participants({ state }); const text = JSON.stringify(tree);
    assert.ok(text.includes('제출 현황')); assert.ok(text.includes('참여한 민수')); assert.ok(text.includes('참여한 서연'));
    assert.ok(text.includes(submissionStatusText(true))); assert.ok(text.includes(submissionStatusText(false)));
    assert.equal(nodes(tree).filter(node => ['form', 'input', 'textarea', 'button', 'select'].includes(node.type)).length, 0);
    assert.equal(named(tree, 'DestructiveAction'), undefined);
    assert.ok(JSON.stringify(uploadApi.Participants({ state: { ...state, participants: [] } })).includes('아직 참여한 사람이 없습니다.'));
    const progress = mount(() => uploadApi.Progress({ state, action: async () => true, busy: false }));
    try {
      const progressTree = progress.render(); const activity = named(progressTree, 'ActivityControl');
      assert.equal(activity.props.count, 1); assert.equal(activity.props.total, 2);
      assert.ok(!JSON.stringify(progressTree).includes('참가 방식'));
      const recordReset = nodes(progressTree).find(node => node.type?.name === 'DestructiveAction' && node.props.label === '투표 기록 초기화');
      assert.ok(recordReset.props.request.description.includes('제출·미제출 참가자 2명의 입장 기록과 참가 세션'));
      assert.ok(recordReset.props.request.description.includes('와인과 사진, 투표 정보와 참가 링크는 유지'));
      assert.ok(recordReset.props.request.description.includes('이름을 다시 입력'));
      assert.ok(recordReset.props.request.success.includes('투표 기록을 초기화'));
      assert.deepEqual(recordReset.props.request.body, { confirm: 'reset', expectedRevision: 1, expectedRosterRevision: 7, expectedSubmittedCount: 1 });
      const reset = nodes(progressTree).find(node => node.type?.name === 'DestructiveAction' && node.props.label === '투표 전체 초기화'); assert.ok(reset.props.request.description.includes('이 투표의 제출·미제출 참가 기록과 참가 세션'));
      assert.equal(reset.props.focusFallback, 'activity-progress-heading');
      assert.equal(reset.props.request.phrase, '투표 전체 초기화');
      assert.equal(reset.props.request.body.expectedRosterRevision, 7);
      assert.ok(!JSON.stringify(progressTree).includes('이전에 저장된 기록'));
    } finally { await settle(); progress.close(); }
    const results = mount(() => uploadApi.RankedResponses({ state, action: async () => true, busy: false }));
    try {
      const resultsTree = results.render(); const total = nodes(resultsTree).find(node => node.type === 'p' && Array.isArray(node.props.children) && node.props.children[0] === '투표 ');
      assert.equal(total.props.children[1], 1); assert.ok(!JSON.stringify(resultsTree).includes('참여한 민수'));
    } finally { results.close(); }
  } finally { restore(); }
});

test('result lists keep tied ranks and scores without a repeated tie explanation', () => {
  const restore = environment();
  try {
    for (const method of ['winner', 'full']) {
      const rows = [1, 1, 3].map((rank, i) => ({ id: 'wine-' + i, candidateId: 'wine-' + i, number: i + 1, name: '와인 ' + i, photoUrl: null, rank, ...(method === 'winner' ? { votes: i < 2 ? 1 : 0 } : { points: i < 2 ? 4 : 1 }) }));
      const state = { event: { title: '투표' }, activities: [{ id: 'byob', title: '질문', revision: 1, started: true, status: 'closed', votingMethod: method }], candidates: rows, byobResults: rows, submittedCount: 2 };
      const app = mount(() => uploadApi.RankedResponses({ state, action: async () => true, busy: false }));
      try {
        const tree = app.render(); assert.ok(!JSON.stringify(tree).includes('같으면 공동 순위'));
        const list = named(tree, 'RankedResultList'); const result = list.type(list.props);
        assert.equal(result.props.role, 'list'); assert.equal(result.props['aria-label'], method === 'winner' ? '와인별 순위와 득표수' : '와인별 순위와 총점');
        assert.deepEqual(result.props.children.map(row => row.props['data-rank']), [1, 1, 3]);
        assert.deepEqual(nodes(result).filter(node => node.props?.className === 'ranked-result-rank').map(node => node.props.children), ['공동 1위', '공동 1위', '3위']);
        assert.deepEqual(nodes(result).filter(node => node.props?.className === 'ranked-result-points').map(node => node.props.children), method === 'winner' ? ['1표', '1표', '0표'] : ['4점', '4점', '1점']);
      } finally { app.close(); }
    }
  } finally { restore(); }
});

test('removed participation settings never survive drafts or patch validation', () => {
  const state = { event: { title: '기존 제목', participationMode: 'restricted' }, activities: [] };
  const server = progressServerFields(state); assert.equal(server['event:participationMode'], undefined);
  const stale = { 'event:participationMode': 'restricted' };
  assert.deepEqual(progressDraftChanges(state, server, stale), {});
  assert.deepEqual(progressSettingsUpdate(state, server, stale), { patch: {}, changes: {} });
  const updated = progressSettingsUpdate(state, server, { ...stale, 'event:title': '새 제목' });
  assert.deepEqual(updated.patch, { event: { title: '새 제목' } }); assert.equal(updated.changes['event:participationMode'], undefined);
});

test('participant enters a name directly even with legacy restricted event metadata', async () => {
  const restore = environment(); const requests = []; let joined = false; let focuses = 0;
  globalThis.location.pathname = '/v/direct-poll';
  globalThis.window.requestAnimationFrame = fn => { fn(); return 1; };
  globalThis.document.getElementById = () => ({ focus() { focuses++; } });
  globalThis.fetch = async (url, init) => {
    requests.push([url, init]);
    if (init.method === 'POST') { joined = true; return Response.json({ ok: true }); }
    return Response.json({ event: { title: '이름으로 참여', participationMode: 'restricted' }, activities: [], participant: joined ? { id: 'joined', name: '새 참여자', submitted: { byob: false } } : null, admin: false });
  };
  const shell = mount(uploadApi.App); const participantElement = shell.render(); const app = mount(() => participantElement.type(participantElement.props));
  try {
    app.render(); await settle(); let tree = app.render(); const text = JSON.stringify(tree);
    assert.ok(text.includes('참여할 이름')); assert.ok(!text.includes('등록된 이름')); assert.ok(!text.includes('명단'));
    assert.ok(!text.includes('동명이인'));
    nodes(tree).find(node => node.type === 'input').props.onChange({ target: { value: '새 참여자' } }); tree = app.render();
    await nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault }); tree = app.render();
    assert.deepEqual(requests.filter(([, init]) => init.method === 'POST').map(([url, init]) => [url, JSON.parse(init.body)]), [['/v/direct-poll/api/session', { name: '새 참여자' }]]);
    assert.equal(nodes(tree).find(node => node.type === 'input'), undefined); assert.ok(JSON.stringify(tree).includes('새 참여자')); assert.equal(focuses, 1);
  } finally { await settle(); app.close(); shell.close(); restore(); }
});
