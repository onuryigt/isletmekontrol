/** Satış ekranı akışları (Playwright sayfası üzerinde) ve bekleme yardımcıları. */
import assert from 'node:assert/strict';

import { sel, TEXT } from './selectors.mjs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * E2E_LENIENT=1: ön koşul denetimleri (bağlantı göstergesi, IndexedDB,
 * "Kuyrukta" rozeti) uyarıya döner, senaryo asıl iddiaya (sunucuda tam bir
 * kez, hata ekranı yok, çakışma ekranı) kadar ilerler. Özellik yokken
 * "önce" davranışını belgelemek içindir; normal koşu katıdır.
 */
export const LENIENT = process.env.E2E_LENIENT === '1';
export async function soft(p, what) {
  if (!LENIENT) return p;
  try {
    return await p;
  } catch (e) {
    console.log(`    ! gevşek kip, atlandı: ${what ?? e.message.split('\n')[0]}`);
    return false;
  }
}

/** Koşul doğru olana dek yoklar; olmazsa son değer/hata ile düşer. */
export async function until(fn, { timeoutMs = 15_000, intervalMs = 250, message = 'koşul sağlanmadı' } = {}) {
  const end = Date.now() + timeoutMs;
  let last;
  let lastErr;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
      lastErr = undefined;
    } catch (e) {
      lastErr = e;
    }
    await sleep(intervalMs);
  }
  throw new Error(`${typeof message === 'function' ? await message() : message} (${timeoutMs / 1000} sn)${lastErr ? `: ${lastErr.message}` : last !== undefined ? `; son değer: ${JSON.stringify(last)}` : ''}`);
}

export async function visible(locator, timeoutMs = 10_000, what) {
  try {
    await locator.first().waitFor({ state: 'visible', timeout: timeoutMs });
  } catch (e) {
    // Süre dolması dışındaki nedenler (sayfa kapandı, iki eş öğe) kendi iletisiyle görünür.
    throw new Error(`Görünmedi: ${what ?? locator.toString()} ${e.name === 'TimeoutError' ? `(${timeoutMs / 1000} sn)` : `· ${e.message}`}`, { cause: e });
  }
}

export async function hidden(locator, timeoutMs = 10_000, what) {
  try {
    await locator.first().waitFor({ state: 'hidden', timeout: timeoutMs });
  } catch {
    throw new Error(`Kaybolmadı: ${what ?? locator.toString()} (${timeoutMs / 1000} sn)`);
  }
}

/** /satis'i açar, kodla eşler; PIN ekranını bekler. */
export async function pair(page, code) {
  await page.goto('/satis');
  await page.getByLabel(TEXT.pairCode).fill(code);
  await page.getByRole('button', { name: TEXT.pairSubmit, exact: true }).click();
  await visible(page.getByText(TEXT.whoSells), 20_000, 'PIN ekranı (Kim satış yapıyor?)');
}

/** PIN ekranında personel seçip PIN girer (klavyeden). `expectOk: false` ise sonucu beklemez. */
export async function enterPin(page, staffName, pin, { expectOk = true } = {}) {
  if (await page.getByText(TEXT.whoSells).isVisible().catch(() => false)) await sel.staffButton(page, staffName).click();
  await visible(sel.pinPad(page), 10_000, 'PIN tuş takımı');
  await page.keyboard.type(pin, { delay: 30 });
  if (pin.length < 6) await page.keyboard.press('Enter');
  if (expectOk) await visible(sel.lockButton(page), 20_000, `${staffName} girişi sonrası satış ekranı`);
}

/** Tuş takımından geri (personel seçimine). */
export async function backToStaff(page) {
  const back = page.getByRole('button', { name: TEXT.pinBack });
  if (await back.isVisible().catch(() => false)) await back.click();
}

export async function lockScreen(page) {
  await sel.lockButton(page).click();
  await visible(page.getByText(TEXT.whoSells).or(sel.pinPad(page)), 10_000, 'kilit (PIN) ekranı');
}

/** Masa planındaysa hızlı satışa geçer; ürün listesini bekler. */
export async function goQuickSale(page) {
  if (!(await sel.products(page).isVisible().catch(() => false))) {
    await visible(sel.quickSale(page), 15_000, 'Hızlı satış düğmesi');
    await sel.quickSale(page).click();
  }
  await visible(sel.products(page), 15_000, 'ürün listesi');
}

export async function goFloor(page) {
  if (await sel.floorTab(page).isVisible().catch(() => false)) await sel.floorTab(page).click();
  await visible(page.getByRole('region', { name: TEXT.floor }).or(page.getByLabel(TEXT.floor)), 15_000, 'masa planı');
}

export async function openTable(page, name) {
  await goFloor(page);
  await sel.table(page, name).first().click();
  await visible(sel.products(page), 15_000, `${name} adisyonu`);
}

export async function addItem(page, name, times = 1) {
  for (let i = 0; i < times; i++) {
    await sel.product(page, name).click();
    await sleep(80);
  }
}

/** Kalem satırını açar (açıksa dokunmaz); yeni eklenen kalem zaten açıktır. */
export async function openLine(page, name) {
  const button = sel.lineButton(page, name).first();
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
}

/** Kalemler listesinde bir kalemin gösterilen adedi (aria-label "Çay, 2 adet, ..."). */
export async function shownQty(page, name) {
  const btns = sel.lines(page).getByRole('button', { name: new RegExp(`^${name}, `) });
  const n = await btns.count();
  let total = 0;
  for (let i = 0; i < n; i++) {
    const label = await btns.nth(i).getAttribute('aria-label');
    const m = label?.match(/^[^,]+, ([\d.,]+) adet/);
    if (m) total += Number(m[1].replace(',', '.'));
  }
  return total;
}

/** Ekranda gönderilmeyi bekleyen (aria-busy) kalem kalmadı mı. */
export async function noPendingLines(page) {
  return (await sel.lines(page).locator('[aria-busy="true"]').count()) === 0;
}

/** Bağlantı göstergesinin metni (Çevrimiçi / Bağlantı zayıf / Çevrimdışı) ya da null. */
export async function connState(page) {
  const loc = sel.connButton(page);
  if (!(await loc.count())) return null;
  // Simge görünümünde durum düğmenin erişilebilir adında bulunur.
  const name = await loc.getAttribute('aria-label', { timeout: 500 }).catch(() => null);
  const label = name?.match(/^Bağlantı: ([^,.]+)[,.]/)?.[1];
  for (const state of [TEXT.online, TEXT.weak, TEXT.offline]) {
    if (label === state) return state;
  }
  return null;
}

export async function waitConn(page, state, timeoutMs = 10_000) {
  return soft(until(async () => (await connState(page)) === state, { timeoutMs, intervalMs: 100, message: async () => `bağlantı göstergesi "${state}" olmadı (şu an: ${await connState(page)})` }), `gösterge "${state}"`);
}

/**
 * Bağlantı geri geldi: gösterge "Çevrimdışı"dan çıktı. Sözleşme §4: son 30 sn'de
 * ağ hatası + başarı karışıksa "Bağlantı zayıf" görünür; "Çevrimiçi" en geç
 * ~30 sn sonra gelir (ONLINE_AFTER_OUTAGE_MS ile ayrıca beklenir).
 */
export const ONLINE_AFTER_OUTAGE_MS = 40_000;
export async function waitBackOnline(page, timeoutMs = 15_000) {
  return soft(until(async () => {
    const s = await connState(page);
    return s === TEXT.online || s === TEXT.weak;
  }, { timeoutMs, intervalMs: 100, message: async () => `gösterge "Çevrimdışı"dan çıkmadı (şu an: ${await connState(page)})` }), 'bağlantı geri geldi');
}

/** Cihaz anahtarı (localStorage). */
export const deviceToken = (page) => page.evaluate(() => localStorage.getItem('ik.pos.terminal'));

/**
 * Çevrimdışına geçmeden önce: hizmet çalışanı sayfayı denetliyor ve
 * IndexedDB `ik-pos` oluşmuş olmalı (anlık görüntüler yazıldı). Hizmet
 * çalışanı ilk açılışta denetlemiyorsa sayfa bir kez yenilenir.
 */
export async function waitOfflineReady(page, { requireIdb = true } = {}) {
  await page.evaluate(() => navigator.serviceWorker?.ready.then(() => true));
  if (!(await page.evaluate(() => !!navigator.serviceWorker?.controller))) {
    await page.reload();
    await until(() => page.evaluate(() => !!navigator.serviceWorker?.controller), { timeoutMs: 15_000, message: 'hizmet çalışanı sayfayı denetlemiyor' });
  }
  if (requireIdb) {
    await soft(until(() => page.evaluate(async () => (await indexedDB.databases()).some((d) => d.name === 'ik-pos')), {
      timeoutMs: 15_000,
      message: "IndexedDB 'ik-pos' oluşmadı (çevrimdışı anlık görüntü yok)",
    }), "IndexedDB 'ik-pos'");
  }
  await sleep(1_000); // anlık görüntü yazımları bitsin
}

/** Kesikte eklenen işlem kuyrukta görünüyor: "Kuyrukta" rozeti ve "Kuyrukta N işlem" sayacı. */
export async function expectQueued(page, who = '') {
  await soft(visible(sel.queuedBadge(page), 5_000, `${who}"Kuyrukta" rozeti`), `${who}"Kuyrukta" rozeti`);
  await soft(visible(sel.queuedCounter(page), 5_000, `${who}"Kuyrukta N işlem" sayacı`), `${who}"Kuyrukta N işlem" sayacı`);
}

/** Kuyruk boşaldı mı: rozet ve sayaç yok, bekleyen kalem yok. */
export async function waitQueueDrained(page, timeoutMs = 30_000) {
  await until(async () => !(await sel.queuedBadge(page).count()) && !(await sel.queuedCounter(page).count()), {
    timeoutMs,
    message: '"Kuyrukta" rozeti/sayacı kaybolmadı (kuyruk boşalmadı)',
  });
}

/** Sunucudaki kalem toplamları beklenene eşit olana dek bekler, sonra kesin denetler. */
export async function expectTotals(getTotals, expected, what, timeoutMs = 15_000) {
  await until(async () => {
    try {
      assert.deepEqual(await getTotals(), expected);
      return true;
    } catch {
      return false;
    }
  }, { timeoutMs, message: what }).catch(() => undefined);
  assertTotals(await getTotals(), expected, what);
}

export function assertTotals(actual, expected, what) {
  assert.deepEqual(actual, expected, `${what}: sunucudaki kalemler ${JSON.stringify(actual)}, beklenen ${JSON.stringify(expected)}`);
}

export { sel, TEXT };
