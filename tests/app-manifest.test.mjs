import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const metadataText = await readFile(new URL('../public/site.webmanifest', import.meta.url), 'utf8');
const metadata = JSON.parse(metadataText);
const bundle = await build({ entryPoints: ['worker/index.ts'], bundle: true, write: false, format: 'esm', platform: 'node', external: ['node:*'], loader: { '.sql': 'text' } });
const { default: worker } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const origin = 'https://vote.example.test';
function environment() {
  const assets = [];
  return { assets, env: {
    SUPERADMIN_EMAIL: 'owner@example.test', MEMBERSHIP_REQUIRED: 'true',
    DB: { prepare() { assert.fail('app metadata must never query participant or member data'); } },
    ASSETS: { async fetch(request) {
      assets.push(request);
      assert.equal(request.url, origin + '/site.webmanifest');
      assert.equal(request.headers.get('cookie'), null);
      return new Response(metadataText, { headers: { 'Content-Type': 'application/manifest+json' } });
    } },
  } };
}

test('app metadata uses approved raster icons, the existing theme and a same-document manifest link', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<link rel="manifest" href="\?app-manifest" vite-ignore\s*\/>/);
  assert.match(html, /<link rel="icon" type="image\/x-icon" sizes="16x16 32x32 48x48" href="\/favicon\.ico\?v=2"\s*\/>/);
  assert.match(html, /<link rel="icon" type="image\/png" sizes="192x192" href="\/icon-192\.png\?v=2"\s*\/>/);
  assert.match(html, /<link rel="apple-touch-icon" sizes="180x180" href="\/touch-rounded-180\.png"\s*\/>/);
  assert.ok(!html.includes('.svg'));
  assert.equal(metadata.name, '와인 인기투표'); assert.equal(metadata.short_name, metadata.name);
  assert.equal(metadata.theme_color, '#7b283e'); assert.equal(metadata.display, 'standalone');
  assert.deepEqual(metadata.icons, [
    { src: '/icon-192.png?v=2', sizes: '192x192', type: 'image/png' },
    { src: '/icon-512.png?v=2', sizes: '512x512', type: 'image/png' },
  ]);
});

for (const path of ['/', '/admin', '/admin/', '/admin/p/1234567890abcdef1234567890abcdef', '/admin/p/1234567890abcdef1234567890abcdef/', '/v/2345abcd', '/v/1234567890abcdef1234567890abcdef/']) {
  test(`manifest preserves the entry path with an explicit start URL and isolated identity (${path})`, async () => {
    const { env, assets } = environment();
    const response = await worker.fetch(new Request(origin + path + '?token=never-store&settings=approvals&app-manifest', { headers: { Cookie: 'private-session=never-store' } }), env);
    assert.equal(response.status, 200); assert.match(response.headers.get('Content-Type'), /^application\/manifest\+json/);
    assert.equal(response.headers.get('Cache-Control'), 'no-store'); assert.equal(response.headers.get('Set-Cookie'), null);
    assert.match(response.headers.get('Content-Security-Policy'), /default-src 'self'/);
    const manifest = await response.json(), id = path === '/' ? '/' : path.replace(/\/$/, '');
    assert.deepEqual(manifest, { ...metadata, start_url: path, id, scope: id });
    assert.ok(new URL(manifest.start_url, origin).pathname.startsWith(new URL(manifest.scope, origin).pathname));
    assert.ok(!JSON.stringify(manifest).includes('never-store')); assert.equal(assets.length, 1);
    for (const icon of manifest.icons) assert.equal(new URL(icon.src, origin + path + '?app-manifest').href, origin + icon.src);
  });
}

test('a trailing slash shares the same app identity and scope while preserving its launch pathname', async () => {
  const { env } = environment();
  const plain = await (await worker.fetch(new Request(origin + '/v/2345abcd?app-manifest'), env)).json();
  const slash = await (await worker.fetch(new Request(origin + '/v/2345abcd/?app-manifest'), env)).json();
  assert.equal(plain.id, slash.id); assert.equal(plain.scope, slash.scope);
  assert.equal(plain.start_url, '/v/2345abcd'); assert.equal(slash.start_url, '/v/2345abcd/');
});

test('HEAD manifests return metadata headers without a body or database access', async () => {
  const { env } = environment();
  const response = await worker.fetch(new Request(origin + '/admin?app-manifest', { method: 'HEAD' }), env);
  assert.equal(response.status, 200); assert.equal(await response.text(), '');
  assert.match(response.headers.get('Content-Type'), /^application\/manifest\+json/);
});

test('manifest flags cannot turn APIs, assets or malformed entry paths into install targets', async () => {
  const { env, assets } = environment();
  for (const path of ['/api/bootstrap', '/v/2345abcd/api/bootstrap', '/admin/p', '/v/', '/v/uppercaseABC', '/assets/main.js', '/startup.js', '/v/2345abcd/extra', '/v/%2fadmin']) {
    const response = await worker.fetch(new Request(origin + path + '?app-manifest'), env);
    assert.equal(response.status, 404, path);
  }
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
    const response = await worker.fetch(new Request(origin + '/admin?app-manifest', { method }), env);
    assert.equal(response.status, 405, method);
  }
  assert.equal(assets.length, 0);
});

test('versioned icons keep the existing asset paths and missing manifest metadata fails closed', async () => {
  const { env } = environment(); let assetUrl;
  env.ASSETS.fetch = async request => { assetUrl = new URL(request.url); return new Response('icon-bytes', { headers: { 'Content-Type': 'image/x-icon' } }); };
  for (const path of ['/favicon.ico?v=2', '/icon-192.png?v=2', '/icon-512.png?v=2', '/touch-rounded-180.png', '/apple-touch-icon.png']) {
    const icon = await worker.fetch(new Request(origin + path), env);
    assert.equal(icon.status, 200); assert.equal(assetUrl.pathname, path.split('?')[0]);
    assert.equal(assetUrl.pathname + assetUrl.search, path); assert.equal(await icon.text(), 'icon-bytes');
  }
  env.ASSETS.fetch = async () => new Response('missing', { status: 404 });
  const response = await worker.fetch(new Request(origin + '/admin?app-manifest'), env);
  assert.equal(response.status, 500); assert.ok(!(await response.text()).includes('App manifest unavailable'));
});

for (const method of ['GET', 'HEAD']) test(`${method}: rounded touch icons separate Apple and Android responses in either request order`, async () => {
  const { env } = environment(); const requests = [];
  env.ASSETS.fetch = async request => {
    const path = new URL(request.url).pathname; requests.push(path);
    assert.equal(request.headers.get('If-None-Match'), null);
    assert.equal(request.headers.get('If-Modified-Since'), null);
    return new Response(method === 'HEAD' ? null : path === '/touch-rounded-180.png' ? 'rounded' : 'opaque', {
      headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400', Vary: 'Accept-Encoding', ETag: 'old-icon', 'Last-Modified': 'Mon, 30 Nov 2026 00:00:00 GMT' }
    });
  };
  const apple = [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
    'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)',
    'Mozilla/5.0 (iPod touch; CPU iPhone OS 18_0 like Mac OS X)',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15',
  ];
  const android = ['Mozilla/5.0 (Linux; Android 15) SamsungBrowser/28.0', 'Mozilla/5.0 (Android; Macintosh) SamsungBrowser/28.0', '', null];
  for (const sequence of [[...apple, ...android], [...android, ...apple]]) for (const userAgent of sequence) {
    const isApple = apple.includes(userAgent), before = requests.length;
    const response = await worker.fetch(new Request(origin + '/touch-rounded-180.png', { method, headers: { ...(userAgent === null ? {} : { 'User-Agent': userAgent }), 'If-None-Match': 'old-icon', 'If-Modified-Since': 'Mon, 30 Nov 2026 00:00:00 GMT' } }), env);
    assert.equal(response.status, isApple ? 302 : 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    const vary = response.headers.get('Vary').toLowerCase().split(',').map(value => value.trim());
    assert.ok(vary.includes('user-agent')); assert.match(response.headers.get('Content-Security-Policy'), /default-src 'self'/);
    if (isApple) {
      assert.equal(requests.length, before); assert.equal(response.headers.get('Location'), '/apple-touch-icon.png'); assert.equal(await response.text(), '');
      const fallback = await worker.fetch(new Request(new URL(response.headers.get('Location'), origin), { method, headers: { 'User-Agent': userAgent } }), env);
      assert.equal(fallback.status, 200); assert.equal(await fallback.text(), method === 'HEAD' ? '' : 'opaque');
      assert.equal(fallback.headers.get('Cache-Control'), 'public, max-age=86400');
    } else {
      assert.equal(requests.length, before + 1); assert.equal(response.headers.get('Location'), null);
      assert.ok(vary.includes('accept-encoding')); assert.equal(await response.text(), method === 'HEAD' ? '' : 'rounded');
    }
  }
});

for (const method of ['GET', 'HEAD']) test(`${method}: rounded 304 responses retain User-Agent separation and forbid caching`, async () => {
  const { env } = environment();
  env.ASSETS.fetch = async () => new Response(null, { status: 304, headers: { Vary: 'Accept-Encoding, user-agent', 'Cache-Control': 'public, max-age=86400', ETag: 'cached' } });
  for (const userAgent of ['Mozilla/5.0 Android SamsungBrowser/28.0', '', null]) {
    const response = await worker.fetch(new Request(origin + '/touch-rounded-180.png', { method, headers: userAgent === null ? {} : { 'User-Agent': userAgent } }), env);
    assert.equal(response.status, 304); assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(response.headers.get('Vary').toLowerCase().split(',').filter(value => value.trim() === 'user-agent').length, 1);
    assert.equal(await response.text(), '');
  }
});

test('content-hashed scripts and styles are cached for a year; other files still revalidate', async () => {
  const { env } = environment();
  env.ASSETS.fetch = async request => {
    const path = new URL(request.url).pathname;
    return new Response('x', { headers: { 'Content-Type': path.endsWith('.css') ? 'text/css' : path.endsWith('.js') ? 'text/javascript' : 'image/png', 'Cache-Control': 'public, max-age=0, must-revalidate' } });
  };
  for (const path of ['/assets/index-CE1QE6Lq.js', '/assets/Admin-HfoqAEWl.js', '/assets/index-BXs1JidF.css'])
    assert.equal((await worker.fetch(new Request(origin + path), env)).headers.get('Cache-Control'), 'public, max-age=31536000, immutable', path);
  for (const path of ['/assets/main.js', '/icon-192.png'])
    assert.equal((await worker.fetch(new Request(origin + path), env)).headers.get('Cache-Control'), 'public, max-age=0, must-revalidate', path);
  assert.equal((await worker.fetch(new Request(origin + '/startup.js'), env)).headers.get('Cache-Control'), 'no-store');
  env.ASSETS.fetch = async () => new Response(null, { status: 304, headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'public, max-age=0, must-revalidate' } });
  assert.equal((await worker.fetch(new Request(origin + '/assets/index-CE1QE6Lq.js', { headers: { 'If-None-Match': '"x"' } }), env)).headers.get('Cache-Control'), 'public, max-age=31536000, immutable');
});
