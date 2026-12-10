import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const startup = await readFile(new URL('../public/startup.js', import.meta.url), 'utf8');
for (const path of ['/', '/admin', '/admin/', '/admin/p/saved-poll', '/admin/p/saved-poll/', '/v/saved-poll']) {
  test(`startup uses the current screen role before loading saved titles (${path})`, () => {
    const heading = {}, retry = { addEventListener() {} };
    const document = { getElementById: id => id === 'startup-retry' ? retry : heading };
    runInNewContext(startup, {
      URL, document, location: { href: 'https://vote.example.test' + path },
      window: { addEventListener() {}, removeEventListener() {} }, setTimeout() { return 1; }, clearTimeout() {},
    });
    const expected = path.startsWith('/admin') ? '투표 관리' : '와인 인기투표';
    assert.equal(document.title, expected); assert.equal(heading.textContent, expected);
  });
}

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
function page(href) {
  const events = new Map(), clicks = new Map(), timers = new Map(), navigations = [], historyChanges = [];
  const retry = { addEventListener: (name, fn) => clicks.set(name, fn), removeEventListener: name => clicks.delete(name) };
  const message = { textContent: '' }, actions = { hidden: true };
  const document = { getElementById: id => ({ 'startup-retry': retry, 'startup-message': message, 'startup-actions': actions, 'startup-title': {} })[id] };
  runInNewContext(startup, {
    URL, Date, document, location: { href, replace: value => navigations.push(value) },
    history: { state: { keep: true }, replaceState: (state, title, url) => historyChanges.push(url) },
    window: { addEventListener: (name, fn) => events.set(name, fn), removeEventListener: name => events.delete(name) },
    setTimeout(fn, delay) { assert.equal(delay, 10000); timers.set(1, fn); return 1; }, clearTimeout: id => timers.delete(id),
  });
  return { events, clicks, timers, navigations, historyChanges, message, actions };
}

test('startup shows a loading status and reveals retry only when loading is slow', () => {
  assert.match(html, /id="startup-message" role="status">화면을 불러오고 있어요/);
  assert.match(html, /<div id="startup-actions" hidden><a id="startup-retry" class="header-link" href="">다시 시도<\/a><\/div>/);
  assert.match(html, /<noscript>.*JavaScript.*새로고침/s);
  assert.doesNotMatch(startup, /\?\./, 'recovery must run on browsers without optional chaining');
  const slow = page('https://vote.example.test/v/poll?view=1');
  assert.equal(slow.actions.hidden, true);
  slow.timers.get(1)(); assert.equal(slow.actions.hidden, false); assert.match(slow.message.textContent, /시간이 걸리고/); assert.deepEqual(slow.navigations, []);
  slow.events.get('byob:mounted')();
  assert.equal(slow.events.size, 0); assert.equal(slow.clicks.size, 0); assert.equal(slow.timers.size, 0); assert.deepEqual(slow.historyChanges, []);
});

test('a failed module or preload reloads once by itself, then leaves the manual retry and removes only its marker afterwards', () => {
  const first = page('https://vote.example.test/admin/p/poll?view=1#tab');
  first.events.get('error')({ target: { tagName: 'IMG' } }); assert.deepEqual(first.navigations, [], 'other resources must not restart the app');
  let prevented = false; first.events.get('vite:preloadError')({ type: 'vite:preloadError', preventDefault() { prevented = true; } });
  assert.equal(prevented, true); assert.equal(first.navigations.length, 1); assert.equal(first.events.size, 0);
  const next = new URL(first.navigations[0]);
  assert.equal(next.pathname, '/admin/p/poll'); assert.equal(next.searchParams.get('view'), '1'); assert.equal(next.hash, '#tab'); assert.match(next.searchParams.get('__startup_retry'), /^\d+$/);
  const second = page(next.href);
  second.events.get('error')({ target: { tagName: 'SCRIPT', type: 'module' } }); second.events.get('error')({ target: { tagName: 'SCRIPT', type: 'module' } });
  assert.deepEqual(second.navigations, []); assert.equal(second.actions.hidden, false); assert.match(second.message.textContent, /불러오지 못했습니다/);
  let stopped = false; second.clicks.get('click')({ preventDefault() { stopped = true; } });
  assert.equal(stopped, true); assert.equal(second.navigations.length, 1); assert.equal(second.clicks.size, 0);
  const recovered = page(next.href); recovered.events.get('byob:mounted')();
  assert.deepEqual(recovered.historyChanges, ['https://vote.example.test/admin/p/poll?view=1#tab']);
});

test('startup starts only the first read of a vote or the member screens, never other addresses', () => {
  const cases = { '/v/saved-poll': '/v/saved-poll/api/bootstrap', '/v/saved-poll/': '/v/saved-poll/api/bootstrap', '/': '/api/members/session', '/admin': '/api/members/session', '/v/saved-poll/extra': null, '/v/': null, '/?reset=abc': null, '/#reset=abc': null };
  for (const [pathname, expected] of Object.entries(cases)) {
    const calls = [], window = { addEventListener() {}, removeEventListener() {} };
    runInNewContext(startup, {
      URL, Date, AbortController, window, document: { getElementById: () => null }, location: { href: 'https://vote.example.test' + pathname, pathname: pathname.replace(/[?#].*/, ''), search: pathname.match(/\?[^#]*/)?.[0] ?? '', hash: pathname.match(/#.*/)?.[0] ?? '' },
      fetch: (url, init) => { calls.push([url, init]); return Promise.resolve(new Response('{}')); },
    });
    if (expected === null) { assert.equal(calls.length, 0, pathname); assert.equal(window.__byobPrefetch, undefined); continue; }
    assert.deepEqual(calls.map(([url, init]) => [url, init.cache, init.credentials]), [[expected, 'no-store', 'same-origin']], pathname);
    assert.equal(window.__byobPrefetch.url, expected);
  }
});
