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
  const ids = [];
  for (let i = 0; i < 50; i++) {
    await Promise.all(tabs.map((page, index) => {
      const id = index + '-' + i;
      ids.push(id);
      return page.evaluate(id => {
        const job = { id, kind: 'RECEIPT', copies: 1, at: Date.now() };
        window.responses.push(till.printOnTill([job], { timeoutMs: 15000, pollMs: 250 }));
      }, id);
    }));
  }
  await tabs[0].waitForFunction(n => JSON.parse(localStorage.getItem(till.QUEUE_KEY) ?? '[]').length >= n,
    ids.length, { timeout: 12000 });
  const received = await tabs[0].evaluate(() => {
    const queue = JSON.parse(localStorage.getItem(till.QUEUE_KEY));
    localStorage.setItem(till.QUEUE_KEY, '[]');
    const results = Object.fromEntries(queue.map(job => [job.id, { ok: true, at: Date.now() }]));
    localStorage.setItem(till.RESULT_KEY, JSON.stringify(results));
    return queue.map(job => job.id);
  });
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
