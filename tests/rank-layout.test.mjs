import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const bundle = await build({ stdin: { contents: `export {dragPreviewOffset} from './RankedBallot';`, resolveDir: fileURLToPath(new URL('../src', import.meta.url)), loader: 'tsx' }, bundle: true, write: false, format: 'esm', platform: 'node' });
const { dragPreviewOffset } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

for (const [label, heights, gap] of [
  ['desktop ranking', Array(5).fill(70), 4],
  ['desktop selected ranks', Array(5).fill(64), 6],
  ['wrapping mobile ranking', [98, 126, 257, 98, 184], 4],
  ['wrapping mobile selected ranks', [98, 143, 98, 209, 116], 6],
]) test(`drag preview matches every upward and downward move for ${label}`, () => {
  let top = 10;
  const rows = heights.map(offsetHeight => { const row = { offsetTop: top, offsetHeight }; top += offsetHeight + gap; return row; });
  for (let source = 0; source < rows.length; source++) for (let target = 0; target < rows.length; target++) {
    const order = rows.map((_, index) => index);
    order.splice(target, 0, order.splice(source, 1)[0]);
    let nextTop = rows[0].offsetTop;
    for (const index of order) {
      assert.equal(rows[index].offsetTop + dragPreviewOffset(index, source, target, rows), nextTop, `row ${index}, move ${source} to ${target}`);
      nextTop += rows[index].offsetHeight + gap;
    }
  }
  assert.equal(dragPreviewOffset(0, -1, 1, rows), 0);
  assert.equal(dragPreviewOffset(0, 0, -1, rows), 0);
  assert.equal(dragPreviewOffset(0, 0, 0, []), 0);
  assert.equal(dragPreviewOffset(0, 0, 0, [rows[0]]), 0);
});
