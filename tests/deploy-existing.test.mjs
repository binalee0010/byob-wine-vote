import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { checkMigrationHistory, existingConfig } from '../scripts/deploy-existing.mjs';

const base = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
test('both deployment guides cover rollback after 0025 in every poll state', () => {
  for (const [file, rules] of [
    ['README.md', [/롤백하지 마세요/, /투표 상태와 관계없이/, /롤백 기간 내내/, /와인 순서 변경/, /와인 초기화/, /투표 전체 초기화/]],
    ['migrations-existing/README.md', [/do not roll back/i, /any poll state/i, /entire rollback/i, /wine reordering/i, /wine resets/i, /full vote resets/i]]
  ]) {
    const guide = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    const warning = guide.split(/\r?\n\r?\n/).find(section => section.includes('0025') && rules[0].test(section));
    for (const rule of rules) assert.match(warning ?? '', rule, file);
  }
});

test('existing deploy requires every additive migration and a readable successful D1 result', () => {
  const files = readdirSync(new URL('../migrations-existing/', import.meta.url));
  const applied = files.filter(file => file.endsWith('.sql')).map(name => ({ name }));
  const history = (results, success = true) => ({ status: 0, stdout: JSON.stringify([{ results, success }]) });
  checkMigrationHistory(files, history([{ name: 'old.sql' }, ...applied]));
  assert.throws(() => checkMigrationHistory(files, history(applied.slice(1))), error => error.message.includes(applied[0].name) && /manually applied SQL/.test(error.message));
  for (const child of [{ ...history(applied), status: 1 }, { status: 0, stdout: 'invalid' }, history(applied, false), history(null), history([{}])])
    assert.throws(() => checkMigrationHistory(files, child), /Cannot verify.*build token.*wrangler d1 execute --remote/);
  assert.throws(() => checkMigrationHistory([], history(applied)), /Cannot verify/);
});
const settings = {
  workerName: 'synthetic-worker', accountId: 'a'.repeat(32), databaseName: 'synthetic-db',
  databaseId: '01234567-89ab-cdef-0123-456789abcdef', bucketName: 'synthetic-photos',
  publicOrigin: 'https://vote.example.com/', routes: ['vote.example.com', 'old.example.com'],
  adminSessionCookie: '__Host-previous_admin', participantSessionCookie: '__Host-previous_participant'
};
test('existing deployment preserves bindings and isolates fresh migrations without publishing private config', () => {
  const config = existingConfig(settings, base);
  assert.equal(config.name, settings.workerName);
  assert.equal(config.vars.PUBLIC_ORIGIN, 'https://vote.example.com');
  assert.equal(config.vars.MEMBERSHIP_REQUIRED, 'true');
  assert.equal(config.vars.ADMIN_SESSION_COOKIE, settings.adminSessionCookie);
  assert.equal(config.d1_databases[0].migrations_dir, 'migrations-existing');
  assert.deepEqual(config.durable_objects, base.durable_objects);
  assert.deepEqual(config.migrations, base.migrations);
  assert.equal(config.preview_urls, false);
  assert.equal(config.workers_dev, false);
  assert.equal(config.queues, undefined);
  assert.equal(base.queues, undefined);
  assert(!JSON.stringify(config).includes('ADMIN_PASSWORD_HASH'));
  for (const patch of [
    { databaseId: '00000000-0000-0000-0000-000000000000' }, { accountId: '' },
    { publicOrigin: 'javascript:alert(1)' }, { publicOrigin: 'https://user:password@vote.example.com' },
    { publicOrigin: 'https://vote.example.com/admin' }, { routes: [] }, { routes: ['other.example.com'] },
    { routes: ['vote.example.com/path'] }, { adminSessionCookie: 'ordinary_cookie' },
    { participantSessionCookie: settings.adminSessionCookie }, { workerName: '../outside' }
  ]) assert.throws(() => existingConfig({ ...settings, ...patch }, base), /Invalid existing deployment field/);
});

test('only the existing production Worker consumes the deployment failure queue', () => {
  const production = { ...settings, workerName: 'vinolog-vote', publicOrigin: 'https://vote.vinalee.dev', routes: ['vote.vinalee.dev'] };
  const config = existingConfig(production, base);
  assert.deepEqual(config.queues, { consumers: [{ queue: 'vinolog-vote-deploy-failures', max_batch_size: 1, max_retries: 5, retry_delay: 300 }] });
  assert.equal(existingConfig({ ...settings, workerName: 'vinolog-vote' }, base).queues, undefined);
  assert.equal(existingConfig({ ...production, workerName: 'another-worker' }, base).queues, undefined);
});

test('production deployment excludes only the retired event1 hostname from stale build settings', () => {
  const routes = Object.freeze(['vote.vinalee.dev', 'event1.vinalee.dev', 'alias.example.com', 'sub.event1.vinalee.dev', 'event10.vinalee.dev', 'vote.vinalee.dev']);
  const production = { ...settings, workerName: 'vinolog-vote', publicOrigin: 'https://vote.vinalee.dev/', routes };
  const config = existingConfig(production, base);
  assert.deepEqual(config.routes, ['vote.vinalee.dev', 'alias.example.com', 'sub.event1.vinalee.dev', 'event10.vinalee.dev'].map(pattern => ({ pattern, custom_domain: true })));
  assert.equal(config.vars.PUBLIC_ORIGIN, 'https://vote.vinalee.dev');
});

test('other deployments preserve explicitly configured event1 aliases and origins', () => {
  for (const deployment of [
    { workerName: 'another-worker', publicOrigin: 'https://vote.vinalee.dev' },
    { workerName: 'vinolog-vote', publicOrigin: 'https://customer.example.com' },
    { workerName: 'vinolog-vote', publicOrigin: 'https://event1.vinalee.dev' }
  ]) {
    const host = new URL(deployment.publicOrigin).hostname;
    const routes = [...new Set([host, 'event1.vinalee.dev'])];
    assert.deepEqual(existingConfig({ ...settings, ...deployment, routes }, base).routes, routes.map(pattern => ({ pattern, custom_domain: true })));
  }
});
