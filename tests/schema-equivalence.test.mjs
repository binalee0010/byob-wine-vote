// B9: the production database (legacy fixtures + migrations-existing) and a fresh database (migrations/) must enforce
// the same rules. Table layouts may differ in column order and legacy-only columns; every trigger must match except
// the documented legacy differences below, so a later migration cannot silently weaken one path.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

function apply(db, folder) {
  const dir = new URL(folder, import.meta.url);
  for (const file of readdirSync(dir).filter(name => name.endsWith('.sql')).sort()) {
    const sql = readFileSync(new URL(file, dir), 'utf8').replace(/^\uFEFF/, '');
    for (const statement of sql.split(/;\s*(?:\r?\n|$)/).map(s => s.trim()).filter(Boolean)) db.exec(statement);
  }
}
const normalize = sql => sql.replace(/\s+/g, ' ').replace(/"/g, '').trim();
function objects(db, type) {
  return new Map(db.prepare("SELECT name,sql FROM sqlite_master WHERE type=? AND name NOT LIKE 'sqlite_%'").all(type).map(row => [row.name, normalize(row.sql)]));
}

// Legacy-only differences, each harmless for the BYOB worker (see docs/INVARIANTS.md, B9).
const LEGACY_TRIGGER_DIFFERENCES = [
  'activity_reset_clear',         // also clears the retired blind-tasting grades table
  'admin_session_version',        // allows an admin session before any credential row; createSession and session() also require the current version
  'blind_grade_invalidate',       // retired blind-tasting table
  'byob_candidate_insert',        // legacy single-choice payloads; the worker only writes ranking arrays
  'byob_candidate_update',
  'grade_insert_results_lock',    // retired blind-tasting table
  'grade_update_results_lock',
  'participant_delete_children',  // also clears grades
  'price_lock',                   // retired price game
  'vote_full_reset',              // scoped to the byob row, which is the only row the worker uses
];

test('the legacy production schema enforces the same triggers and indexes as a fresh database, apart from documented legacy rules', () => {
  const fresh = new DatabaseSync(':memory:'), legacy = new DatabaseSync(':memory:');
  try {
    apply(fresh, '../migrations/');
    apply(legacy, './fixtures/legacy/'); apply(legacy, '../migrations-existing/');
    const freshTriggers = objects(fresh, 'trigger'), legacyTriggers = objects(legacy, 'trigger');
    const differing = [...new Set([...freshTriggers.keys(), ...legacyTriggers.keys()])]
      .filter(name => freshTriggers.get(name) !== legacyTriggers.get(name)).sort();
    assert.deepEqual(differing, LEGACY_TRIGGER_DIFFERENCES);
    for (const name of freshTriggers.keys()) assert.ok(legacyTriggers.has(name), `legacy database lacks trigger ${name}`);
    const freshIndexes = objects(fresh, 'index'), legacyIndexes = objects(legacy, 'index');
    for (const [name, sql] of freshIndexes) assert.equal(legacyIndexes.get(name), sql, `index ${name}`);
    for (const table of fresh.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(row => row.name)) {
      const columns = db => db.prepare(`SELECT name,type,"notnull",dflt_value,pk FROM pragma_table_info(?) ORDER BY name`).all(table).map(row => JSON.stringify(row));
      const missing = columns(fresh).filter(column => !columns(legacy).includes(column));
      assert.deepEqual(missing, [], `legacy ${table} has every fresh column with the same type, default and key`);
    }
  } finally { fresh.close(); legacy.close(); }
});
