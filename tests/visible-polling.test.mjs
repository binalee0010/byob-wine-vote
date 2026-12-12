import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: [fileURLToPath(new URL('../src/api.ts', import.meta.url))], bundle: true, write: false, format: 'esm', platform: 'browser' });
const { pollWhileVisible } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const settle = () => new Promise(resolve => setImmediate(resolve));

test('polling pauses while the page is hidden and refreshes once as soon as it is visible again', async () => {
  const previous = { window: globalThis.window, document: globalThis.document };
  const timers = new Map(), listeners = new Map(); let nextTimer = 0, loads = 0;
  const delays = [];
  globalThis.window = { setTimeout(fn, delay) { delays.push(delay); timers.set(++nextTimer, fn); return nextTimer; }, clearTimeout(id) { timers.delete(id); } };
  globalThis.document = { hidden: false, addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name) };
  const show = async visible => { document.hidden = !visible; listeners.get('visibilitychange')(); await settle(); };
  try {
    const stop = pollWhileVisible(async () => { if (++loads === 2) throw new Error('offline'); });
    assert.equal(loads, 1); await settle(); assert.equal(timers.size, 1);
    await [...timers.values()][0](); await settle(); assert.equal(loads, 2); assert.equal(timers.size, 1, 'a failed load keeps polling');
    await show(false); assert.equal(timers.size, 0, 'hiding the page stops the timer'); assert.equal(loads, 2);
    await show(true); assert.equal(loads, 3, 'coming back refreshes right away'); assert.equal(timers.size, 1);
    const late = [...timers.values()][0]; document.hidden = true; await late(); await settle();
    assert.equal(loads, 3, 'a timer that fires while hidden does not load'); assert.equal(timers.size, 0);
    await show(true); assert.equal(loads, 4); assert.equal(timers.size, 1);
    assert.deepEqual(delays, [3000, 6000, 3000, 3000]);
    stop(); assert.equal(timers.size, 0); assert.equal(listeners.size, 0);
    const retry = pollWhileVisible(async () => false); await settle();
    for (let i = 0; i < 4; i++) await [...timers.values()][0]();
    assert.deepEqual(delays.slice(-5), [6000, 12000, 24000, 30000, 30000]);
    retry();
    document.hidden = true; let background = 0; const stopBackground = pollWhileVisible(async () => { background++; }); await settle();
    assert.equal(background, 1, 'the first load still runs in a background tab'); assert.equal(timers.size, 0); stopBackground();
  } finally { Object.assign(globalThis, previous); }
});
