// node apps/web/e2e/till-tabs.mjs — gerçek sekmeler, benzetilmiş yazıcı, sunucu gerekmez.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { build } from 'vite';
import { loadPlaywright, WEB_DIR } from './lib/config.mjs';

const bundle = await build({
  configFile: false, logLevel: 'error',
  build: {
    write: false,
    lib: { entry: join(WEB_DIR, 'src/pages/pos/offline/tillPrint.ts'), name: 'till', formats: ['iife'] },
  },
});
const { code } = [bundle].flat()[0].output.find(part => part.type === 'chunk' && part.isEntry);
const { chromium } = loadPlaywright();
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM_PATH });
try {
  const context = await browser.newContext();
  await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<title>Kasa</title>' }));
  const tabs = await Promise.all(['A', 'B'].map(async label => {
    const page = await context.newPage();
    await page.goto('http://localhost/' + label);
    await page.addScriptTag({ content: code });
    await page.evaluate(() => {
      window.responses = [];
      const ping = () => localStorage.setItem(till.TILL_KEY, JSON.stringify({ at: Date.now() }));
      ping();
      setInterval(ping, 1000);
    });
    return page;
  }));
  // Denemeler ayrı çalışır. "legacy" mevcut Windows okumasının benzetimi,
  // "shared" aynı kilitle çalışan öneri. İkisi de fiziksel yazıcıya bağlanmaz.
  const mode = process.argv[2] ?? 'batch';
  assert.ok(['batch', 'legacy', 'shared'].includes(mode));
  const interval = Number(process.argv[3] ?? 1000);
  assert.ok([20, 1000].includes(interval));
  const reader = mode === 'batch' ? readBatch(tabs[0], 100) : readDuringWrites(tabs[0], mode, interval);
  const ids = [];
  for (let i = 0; i < 50; i++) {
    // Bir saniyelik kasa okuması ile yeni işlerin yazımını üst üste getir.
    if (mode !== 'batch' && interval === 1000 && i % 10 === 0) await tabs[0].waitForTimeout(928);
    await Promise.all(tabs.map((page, index) => {
      const id = index + '-' + i;
      ids.push(id);
      return page.evaluate(id => {
        const job = { id, kind: 'RECEIPT', copies: 1, at: Date.now() };
        window.responses.push(till.printOnTill([job], { timeoutMs: 15000, claimedTimeoutMs: 18000, pollMs: 250 }));
      }, id);
    }));
  }
  if (mode !== 'batch') {
    // Son gönderimlerin de kilitten geçtiğini doğrulamadan okuyucuyu durdurma.
    await Promise.all(tabs.map(page => page.evaluate(() => navigator.locks.request('ik-pos-till-print', () => {}))));
    await tabs[0].evaluate(() => { window.producersDone = true; });
  }
  const received = await reader;
  console.log(mode, 'okuma', received.length, 'farklı iş', new Set(received).size);
  assert.deepEqual(received.sort(), ids.sort());
  const replies = await Promise.all(tabs.map(page => page.evaluate(() => Promise.all(window.responses))));
  for (const [tab, batch] of replies.entries()) {
    assert.equal(batch.length, 50);
    batch.forEach((reply, i) => assert.equal(reply[tab + '-' + i]?.ok, true));
  }
  assert.deepEqual(await tabs[0].evaluate(() => JSON.parse(localStorage.getItem(till.QUEUE_KEY))), []);
  console.log('İki sekme, 100 farklı fiş, 100 başarılı yanıt, kuyruk boş.');
} finally {
  await browser.close();
}

async function readBatch(page, count) {
  await page.waitForFunction(n => JSON.parse(localStorage.getItem(till.QUEUE_KEY) ?? '[]').length >= n,
    count, { timeout: 12000 });
  return await page.evaluate(() => {
    const queue = JSON.parse(localStorage.getItem(till.QUEUE_KEY));
    localStorage.setItem(till.QUEUE_KEY, '[]');
    const results = Object.fromEntries(queue.map(job => [job.id, { ok: true, at: Date.now() }]));
    localStorage.setItem(till.RESULT_KEY, JSON.stringify(results));
    return queue.map(job => job.id);
  });
}

// Kasa.cs LocalRead ile PrintLocal arasındaki yazıcı çağrısı kilit dışındadır.
// Sonuçlar toplu yazılmaz, her bir iş bitince iletilir.
function readDuringWrites(page, mode, interval) {
  return page.evaluate(async ({ mode, interval }) => {
    const access = fn => mode === 'shared' ? till.withTillLock(localStorage, fn) : fn();
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const seen = [];
    const deadline = performance.now() + 14000;
    while (performance.now() < deadline) {
      const start = performance.now();
      const done = window.producersDone;
      const jobs = await access(() => {
        const queue = JSON.parse(localStorage.getItem(till.QUEUE_KEY) ?? '[]');
        if (queue.length) localStorage.setItem(till.QUEUE_KEY, '[]');
        return queue;
      });
      if (done && !jobs.length) break;
      for (const job of jobs) {
        seen.push(job.id);
        await wait(3);
        await access(() => {
          const results = JSON.parse(localStorage.getItem(till.RESULT_KEY) ?? '{}');
          results[job.id] = { ok: true, at: Date.now() };
          localStorage.setItem(till.RESULT_KEY, JSON.stringify(results));
        });
      }
      await wait(Math.max(0, interval - (performance.now() - start)));
    }
    return seen;
  }, { mode, interval });
}
