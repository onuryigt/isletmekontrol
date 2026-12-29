/**
 * Deneme sitesinde bir gün, davetten gün sonuna. Kullanım:
 *   DAVET='https://…/davet#…' GUN_GIZLI=<parola ve PIN dosyası> node gun-canli.mjs
 * Parola ve PIN üretilip dosyaya (0600) yazılır, ekrana basılmaz. İkinci koşuda ADIM=gun daveti atlar.
 */
import { randomBytes, randomInt } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { loadPlaywright } from './lib/config.mjs';
import { davetiKabulEt, gunuYasa, panelRaporu, pinBelirle, terminalYap } from './lib/gun.mjs';

const { DAVET, GUN_GIZLI, KISI = 'Deneme Müdürü' } = process.env;
if (!DAVET || !GUN_GIZLI) throw new Error('DAVET ve GUN_GIZLI gerekli');
const url = new URL(DAVET);
if (!existsSync(GUN_GIZLI)) writeFileSync(GUN_GIZLI, JSON.stringify({ parola: `${randomBytes(12).toString('base64url')}a1`, pin: String(randomInt(100000, 1000000)) }), { mode: 0o600 });
const { parola, pin } = JSON.parse(readFileSync(GUN_GIZLI, 'utf8'));
const pw = await loadPlaywright();
const browser = await pw.chromium.launch();
const durum = `${GUN_GIZLI}.oturum`;
const context = await browser.newContext({ baseURL: url.origin, locale: 'tr-TR', timezoneId: 'Europe/Istanbul', viewport: { width: 1366, height: 900 }, ...(existsSync(durum) && { storageState: durum }) });
const page = await context.newPage();
const hatalar = [];
page.on('pageerror', (e) => hatalar.push(e.message));
page.on('response', (r) => { if (r.status() >= 500) hatalar.push(`${r.status()} ${new URL(r.url()).pathname}`); });
const log = (m) => console.log('·', m);
try {
  if (process.env.ADIM !== 'gun') {
    await davetiKabulEt(page, DAVET, { ad: KISI, parola }); log('davet kabul edildi');
    await pinBelirle(page, pin); log('PIN belirlendi');
    await terminalYap(page, 'Deneme kasası'); log('cihaz terminal oldu');
    await context.storageState({ path: durum });
  }
  const s = await gunuYasa(page, { log, kisi: KISI, pin });
  await panelRaporu(page, s, log);
  console.log(s.kapandi ? 'SONUÇ: GÜN BAŞTAN SONA GEÇTİ' : 'SONUÇ: GÜN KAPATILMADI');
} catch (e) {
  console.log('SONUÇ: KALDI ·', e.message);
  await page.screenshot({ path: `${process.env.GUN_RESIM ?? '/tmp/gun'}-hata.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  console.log('sayfa hataları:', hatalar.length ? hatalar.join(' | ') : 'yok');
  await browser.close();
}
