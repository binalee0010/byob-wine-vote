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
  assert.match(html, /href="\/favicon\.ico\?v=2"/);
  assert.match(html, /href="\/apple-touch-icon\.png"/);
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
  for (const path of ['/favicon.ico?v=2', '/icon-192.png?v=2', '/icon-512.png?v=2', '/apple-touch-icon.png']) {
    const icon = await worker.fetch(new Request(origin + path), env);
    assert.equal(icon.status, 200); assert.equal(assetUrl.pathname, path.split('?')[0]);
    assert.equal(assetUrl.pathname + assetUrl.search, path); assert.equal(await icon.text(), 'icon-bytes');
  }
  env.ASSETS.fetch = async () => new Response('missing', { status: 404 });
  const response = await worker.fetch(new Request(origin + '/admin?app-manifest'), env);
  assert.equal(response.status, 500); assert.ok(!(await response.text()).includes('App manifest unavailable'));
});
