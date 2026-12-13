#!/usr/bin/env node
/**
 * POS çevrimdışı (POS-10a) uçtan uca testleri — Playwright kütüphanesiyle
 * küçük bir koşucu (@playwright/test gerekmez).
 *
 *   node apps/web/e2e/run.mjs                  # kur, tüm senaryolar, kapat
 *   node apps/web/e2e/run.mjs smoke a c        # yalnız bunlar (ad öneki yeter)
 *   node apps/web/e2e/run.mjs --keep a         # ortamı açık bırak (sonraki koşu yeniden kullanır)
 *   node apps/web/e2e/run.mjs --no-build a     # var olan web derlemesini kullan
 *   node apps/web/e2e/run.mjs setup            # yalnız ortamı kur (açık kalır)
 *   node apps/web/e2e/run.mjs teardown [--drop]# süreçleri kapat (--drop: veritabanını sil)
 *   node apps/web/e2e/run.mjs --ref HEAD a     # API+web kaynağı bir git sürümünden ("önce" ölçümü)
 *   node apps/web/e2e/run.mjs list
 *
 * Ortam ayaktaysa (setup ya da --keep sonrası) yeniden kurulmaz ve koşu
 * sonunda kapatılmaz. Ayarlar: lib/config.mjs (portlar, E2E_WORK_DIR ...).
 * Hata olursa ekran görüntüsü ve tarayıcı günlüğü WORK_DIR/artifacts altında.
 */
import { appendFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { ART_DIR, E2E_DIR, HEADED, LOG_DIR, loadPlaywright, WEB_URL } from './lib/config.mjs';
import { envUp, setup, teardown } from './lib/env.mjs';
import { call, ownerApi, terminalApi } from './lib/http.mjs';
import { enterPin, pair } from './lib/pos.mjs';
import { newTables, newTerminal } from './lib/seed.mjs';

const argv = process.argv.slice(2);
const refAt = argv.indexOf('--ref');
const ref = refAt >= 0 ? argv[refAt + 1] : undefined;
const args = refAt >= 0 ? argv.filter((_, i) => i !== refAt && i !== refAt + 1) : argv;
const flags = new Set(args.filter((a) => a.startsWith('--')));
const names = args.filter((a) => !a.startsWith('--'));
const setupOpts = () => ({ build: !flags.has('--no-build'), ref });

const SCEN_DIR = join(E2E_DIR, 'scenarios');

async function loadScenarios() {
  const files = readdirSync(SCEN_DIR).filter((f) => f.endsWith('.mjs')).sort();
  const list = [];
  for (const f of files) {
    const mod = (await import(pathToFileURL(join(SCEN_DIR, f)).href)).default;
    list.push({ file: f, ...mod });
  }
  return list;
}

function pick(all, wanted) {
  if (!wanted.length) return all;
  // Tam ad ya da önek: "f" → f1..f4, "a" → a.
  return wanted.flatMap((w) => {
    const exact = all.filter((x) => x.name === w);
    const found = exact.length ? exact : all.filter((x) => x.name.startsWith(w) || x.file.startsWith(w));
    if (!found.length) throw new Error(`Senaryo yok: ${w}. Var olanlar: ${all.map((x) => x.name).join(', ')}`);
    return found;
  });
}

function withTimeout(p, ms, what) {
  let t;
  return Promise.race([p, new Promise((_, rej) => (t = setTimeout(() => rej(new Error(`${what}: ${ms / 1000} sn zaman aşımı`)), ms)))]).finally(() => clearTimeout(t));
}

async function runScenario(browser, state, s) {
  const devices = [];
  const consoleFile = join(LOG_DIR, `browser-${s.name}.log`);
  const steps = [];
  const t = {
    seed: state.seed,
    owner: ownerApi(state.seed.owner),
    log: (...a) => {
      const line = a.join(' ');
      steps.push(line);
      console.log(`    · ${line}`);
    },
    /** Yeni tarayıcı bağlamı = yeni cihaz (ayrı IndexedDB, hizmet çalışanı, depolama). */
    async newDevice(label, opts = {}) {
      const context = await browser.newContext({
        baseURL: WEB_URL,
        viewport: { width: 1366, height: 900 },
        deviceScaleFactor: 1,
        locale: 'tr-TR',
        timezoneId: 'Europe/Istanbul',
        serviceWorkers: 'allow',
        ...opts.contextOptions,
      });
      context.setDefaultTimeout(15_000);
      const page = await context.newPage();
      if (opts.beforeGoto) await opts.beforeGoto(page, context);
      page.on('console', (m) => {
        if (m.type() === 'error' || m.type() === 'warning') appendFileSync(consoleFile, `[${label}] ${m.type()}: ${m.text()}\n`);
      });
      page.on('pageerror', (e) => appendFileSync(consoleFile, `[${label}] pageerror: ${e.message}\n`));
      const d = { label, context, page };
      devices.push(d);
      return d;
    },
    /** Yeni terminal açar, bu cihazda eşler ve personeli PIN ile sokar. */
    async pairedDevice(label, staffKey = 'waiter', opts = {}) {
      const d = await t.newDevice(label, opts);
      d.terminal = await newTerminal(state.seed.owner, `Kasa ${label}`);
      d.staff = state.seed.staff[staffKey];
      await pair(d.page, d.terminal.code);
      if (staffKey) await enterPin(d.page, d.staff.name, d.staff.pin);
      return d;
    },
    /** Yalnız HTTP ile çalışan terminal (B cihazının API'den yaptığı işler için). */
    async apiTerminal(label, staffKey = 'lead') {
      const term = await newTerminal(state.seed.owner, `Kasa ${label}`);
      const { deviceToken } = await call('POST', '/pos/terminal/pair', { body: { code: term.code }, expect: 200 });
      const staff = state.seed.staff[staffKey];
      const session = await terminalApi(deviceToken).login(staff.membershipId, staff.pin);
      return { terminal: term, staff, deviceToken, session, api: terminalApi(deviceToken, session) };
    },
    newTables: (count, prefix) => newTables(state.seed.owner, state.seed.areaId, count, prefix),
  };
  const started = Date.now();
  let error = null;
  try {
    await withTimeout(s.run(t), s.timeoutMs ?? 180_000, s.name);
  } catch (e) {
    error = e;
    for (const d of devices) {
      for (const [i, p] of d.context.pages().entries()) {
        await p.screenshot({ path: join(ART_DIR, `${s.name}-${d.label}${i ? `-${i}` : ''}.png`), fullPage: false }).catch(() => undefined);
      }
    }
  } finally {
    for (const d of devices) await d.context.close().catch(() => undefined);
  }
  return { name: s.name, title: s.title, ok: !error, error, ms: Date.now() - started, lastStep: steps.at(-1) };
}

async function main() {
  const cmd = names[0];
  if (cmd === 'teardown') return teardown({ dropDb: flags.has('--drop') });
  if (cmd === 'setup') {
    await setup(setupOpts());
    return;
  }
  const all = await loadScenarios();
  if (cmd === 'list') {
    for (const s of all) console.log(`${s.name.padEnd(8)} ${s.title}`);
    return;
  }
  const chosen = pick(all, names);

  let state = await envUp();
  const owned = !state;
  if (state) console.log('[e2e] açık ortam kullanılıyor');
  else state = await setup(setupOpts());

  mkdirSync(ART_DIR, { recursive: true });
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch(HEADED || flags.has('--headed') ? { headless: false } : {});
  const results = [];
  try {
    for (const s of chosen) {
      console.log(`\n▶ ${s.name}: ${s.title}`);
      const r = await runScenario(browser, state, s);
      results.push(r);
      console.log(r.ok ? `  ✓ geçti (${(r.ms / 1000).toFixed(1)} sn)` : `  ✗ KALDI (${(r.ms / 1000).toFixed(1)} sn): ${r.error?.message?.split('\n')[0]}`);
    }
  } finally {
    await browser.close().catch(() => undefined);
    if (owned && !flags.has('--keep')) await teardown();
  }
  console.log('\nÖzet');
  for (const r of results) console.log(`  ${r.ok ? '✓' : '✗'} ${r.name.padEnd(7)} ${r.ok ? '' : r.error?.message?.split('\n')[0]}`);
  console.log(`\nEkran görüntüleri: ${ART_DIR}\nGünlükler: ${LOG_DIR}`);
  if (results.some((r) => !r.ok)) process.exitCode = 1;
}

main().catch(async (e) => {
  console.error(e);
  process.exitCode = 1;
});
