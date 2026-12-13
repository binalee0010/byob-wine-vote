import { readFile, readdir, writeFile, unlink } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export function existingConfig(input, base) {
  const valid = (condition, field) => { if (!condition) throw new Error(`Invalid existing deployment field: ${field}`); };
  valid(input && typeof input === 'object' && !Array.isArray(input), 'config');
  for (const field of ['workerName', 'databaseName', 'bucketName']) valid(typeof input[field] === 'string' && /^[a-z0-9][a-z0-9-]{0,62}$/.test(input[field]), field);
  valid(typeof input.accountId === 'string' && /^[a-f0-9]{32}$/.test(input.accountId), 'accountId');
  valid(typeof input.databaseId === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(input.databaseId) && input.databaseId !== '00000000-0000-0000-0000-000000000000', 'databaseId');
  let origin;
  try { origin = new URL(input.publicOrigin); } catch { valid(false, 'publicOrigin'); }
  valid(origin.protocol === 'https:' && !origin.username && !origin.password && origin.pathname === '/' && !origin.search && !origin.hash && !origin.port, 'publicOrigin');
  valid(Array.isArray(input.routes) && input.routes.length > 0 && input.routes.length <= 10
    && input.routes.every(host => typeof host === 'string' && /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(host))
    && input.routes.includes(origin.hostname), 'routes');
  for (const field of ['adminSessionCookie', 'participantSessionCookie']) valid(typeof input[field] === 'string' && /^__Host-[A-Za-z0-9_-]{1,64}$/.test(input[field]), field);
  valid(input.adminSessionCookie !== input.participantSessionCookie, 'session cookies');
  const production = input.workerName === 'vinolog-vote' && origin.origin === 'https://vote.vinalee.dev';
  return {
    ...base, name: input.workerName, account_id: input.accountId, workers_dev: false, preview_urls: false,
    vars: { PUBLIC_ORIGIN: origin.origin, ADMIN_SESSION_COOKIE: input.adminSessionCookie, PARTICIPANT_SESSION_COOKIE: input.participantSessionCookie, MEMBERSHIP_REQUIRED: 'true' },
    d1_databases: [{ binding: 'DB', database_name: input.databaseName, database_id: input.databaseId, migrations_dir: 'migrations-existing' }],
    r2_buckets: [{ binding: 'PHOTOS', bucket_name: input.bucketName }],
    ...(production ? { queues: { consumers: [{ queue: 'vinolog-vote-deploy-failures', max_batch_size: 1, max_retries: 5, retry_delay: 300 }] } } : {}),
    routes: [...new Set(input.routes)].filter(host => !production || host !== 'event1.vinalee.dev').map(pattern => ({ pattern, custom_domain: true }))
  };
}

export function checkMigrationHistory(files, child) {
  const failed = 'Cannot verify D1 migration history. Deployment stopped. Check the database and verify that the build token can read d1_migrations with wrangler d1 execute --remote. See README.md.';
  if (child.status !== 0 || child.error) throw new Error(failed);
  let result;
  try { result = JSON.parse(child.stdout); } catch { throw new Error(failed); }
  if (!Array.isArray(result) || result.length !== 1 || result[0]?.success !== true || !Array.isArray(result[0].results)
    || result[0].results.some(row => typeof row?.name !== 'string')) throw new Error(failed);
  const required = files.filter(file => file.endsWith('.sql'));
  if (!required.length) throw new Error(failed);
  const applied = new Set(result[0].results.map(row => row.name));
  const missing = required.filter(file => !applied.has(file));
  if (missing.length) throw new Error(`Missing from d1_migrations: ${missing.join(', ')}. Deployment stopped. Compare the schema with migrations-existing and reconcile any manually applied SQL before migrating. See README.md.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const target = resolve(root, `wrangler.existing.${crypto.randomUUID()}.local.jsonc`);
  try {
    const raw = process.env.VOTE_DEPLOY_CONFIG ?? await readFile(resolve(root, '.deploy-existing.json'), 'utf8');
    let input;
    try { input = JSON.parse(raw); } catch { throw new Error('VOTE_DEPLOY_CONFIG / .deploy-existing.json must contain valid JSON.'); }
    const base = JSON.parse(await readFile(resolve(root, 'wrangler.jsonc'), 'utf8'));
    const config = existingConfig(input, base);
    await writeFile(target, JSON.stringify(config, null, 2), { flag: 'wx', mode: 0o600 });
    const args = process.argv.slice(2);
    if (args.length > 1 || args.some(arg => !['--dry-run', '--migrate'].includes(arg))) throw new Error('Use --dry-run or --migrate.');
    const wrangler = resolve(root, 'node_modules/wrangler/bin/wrangler.js');
    if (!args.length) {
      const files = await readdir(resolve(root, config.d1_databases[0].migrations_dir));
      const history = spawnSync(process.execPath, [wrangler, 'd1', 'execute', 'DB', '--remote', '--config', target,
        '--command', 'SELECT name FROM d1_migrations', '--json'], { cwd: root, encoding: 'utf8' });
      checkMigrationHistory(files, history);
    }
    const command = args[0] === '--migrate' ? ['d1', 'migrations', 'apply', 'DB', '--remote'] : ['deploy', ...args];
    const child = spawnSync(process.execPath, [wrangler, ...command, '--config', target], { cwd: root, stdio: 'inherit' });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally { await unlink(target).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}
