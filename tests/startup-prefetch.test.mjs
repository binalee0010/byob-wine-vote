import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: [fileURLToPath(new URL('../src/api.ts', import.meta.url))], bundle: true, write: false, format: 'esm', platform: 'browser' });
const { api } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

function environment(pathname) {
  const previous = { fetch: globalThis.fetch, window: globalThis.window, location: globalThis.location };
  const calls = [];
  globalThis.window = { setTimeout, clearTimeout };
  globalThis.location = { pathname };
  globalThis.fetch = async (url, init) => { calls.push([url, init.method]); return Response.json({ fresh: true }); };
  return { calls, restore() { Object.assign(globalThis, previous); delete globalThis.__byobPrefetch; } };
}

test('the first matching read uses the early answer once; later reads go to the server', async () => {
  const env = environment('/v/poll');
  try {
    globalThis.__byobPrefetch = { url: '/v/poll/api/bootstrap', response: Promise.resolve(Response.json({ early: true })), at: Date.now() };
    assert.deepEqual(await api('/bootstrap'), { early: true });
    assert.equal(env.calls.length, 0);
    assert.deepEqual(await api('/bootstrap'), { fresh: true });
    assert.deepEqual(env.calls, [['/v/poll/api/bootstrap', 'GET']]);
  } finally { env.restore(); }
});

test('any other first call discards the early answer so it can never be served stale', async () => {
  const env = environment('/');
  try {
    globalThis.__byobPrefetch = { url: '/api/members/session', response: Promise.resolve(Response.json({ early: true })), at: Date.now() };
    assert.deepEqual(await api('/members/login', 'POST', { email: 'a@example.test', password: 'x' }), { fresh: true });
    assert.deepEqual(await api('/members/session'), { fresh: true });
    assert.equal(env.calls.length, 2);
  } finally { env.restore(); }
});

test('a failed early read falls back to a normal request', async () => {
  const env = environment('/');
  try {
    const failed = Promise.reject(new TypeError('offline')); failed.catch(() => {});
    globalThis.__byobPrefetch = { url: '/api/members/session', response: failed, at: Date.now() };
    assert.deepEqual(await api('/members/session'), { fresh: true });
    assert.deepEqual(env.calls, [['/api/members/session', 'GET']]);
  } finally { env.restore(); }
});

test('an old early answer is not used, and a stalled early body still times out with the usual error', async () => {
  const env = environment('/');
  try {
    globalThis.__byobPrefetch = { url: '/api/members/session', response: Promise.resolve(Response.json({ early: true })), at: Date.now() - 60000 };
    assert.deepEqual(await api('/members/session'), { fresh: true });
    let aborted = false;
    let stream;
    const stalled = new Response(new ReadableStream({ start(controller) { stream = controller; } }), { headers: { 'Content-Type': 'application/json' } });
    // Aborting a real fetch errors its body stream; this stands in for that.
    globalThis.__byobPrefetch = { url: '/api/members/session', response: Promise.resolve(stalled), at: Date.now(), abort: () => { aborted = true; stream.error(new DOMException('aborted', 'AbortError')); } };
    globalThis.window.setTimeout = (fn) => setTimeout(fn, 20);
    await assert.rejects(api('/members/session'), /연결을 확인한 뒤 다시 시도해 주세요/);
    assert.equal(aborted, true);
  } finally { env.restore(); }
});
