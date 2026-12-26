/** Çekim tarayıcısı: gerçek web derlemesini açar, ekranı bekler, görüntüyü sitenin boyutlarında kaydeder. */
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { apiGerek, BURASI, IS, kayma, WEB } from './ortam.mjs';

const gerek = createRequire(import.meta.url);
const { chromium } = gerek('playwright');
const sharp = apiGerek('sharp');
export const CIKTI = process.env.CEKIM_CIKTI ?? join(BURASI, '../dosya/ekran');
/** Sitede kullanılmayan görüntü depoya girmez (test durdurur); fotoğraf sahnelerinin ham ekranları ve yedekler burada durur. */
export const EK = process.env.CEKIM_EK ?? join(IS, 'ek');
const site = join(BURASI, '..'), olcu = JSON.parse(readFileSync(join(site, 'olcu.json'), 'utf8'));
const metin = readdirSync(join(site, 'kaynak')).filter((f) => f.endsWith('.html')).map((f) => readFileSync(join(site, 'kaynak', f), 'utf8')).join('\n');
const kullanilan = new Set([...metin.matchAll(/\{\{(?:ekran|varsa) ([\w-]+)/g)].map((m) => m[1]));
const dosyalar = new Set([...metin.matchAll(/ekran\/([\w-]+\.webp)/g)].map((m) => m[1]));
for (const ad of kullanilan) if (olcu[ad]?.dar) for (const f of [olcu[ad].dar[0].split('/').pop(), `${ad}-koyu-dar.webp`]) dosyalar.add(f);
for (const f of [...dosyalar]) if (f.endsWith('-dar.webp')) dosyalar.add(f.replace(/-dar(?=\.)/, '-koyu-dar'));
const sitede = (ad) => { const m = /^(.+?)(?:-koyu)?-(\d+)$/.exec(ad); return m ? kullanilan.has(m[1]) : dosyalar.has(`${ad}.webp`); };
export const bekle = (ms) => new Promise((r) => setTimeout(r, ms));

let tarayici, acikSayfa;
/** Çekim takılırsa ekranın o anki hâli incelenebilsin diye. */
export const hataGoruntusu = (yol) => acikSayfa?.screenshot({ path: yol, timeout: 10_000 }).catch(() => undefined);
export async function ac() { tarayici ??= await chromium.launch({ args: ['--lang=tr-TR'], env: { ...process.env, LANG: 'tr_TR.UTF-8', LANGUAGE: 'tr' } }); return tarayici; }
export async function kapat() { const b = tarayici; tarayici = undefined; await Promise.race([b?.close(), bekle(10_000)]); }

/** Yeni pencere: `renk` açık/koyu, `telefon` dokunmatik, `yerel` sayfadan önce yazılan kayıtlar. */
export async function pencere({ en, boy, renk, telefon = false, yerel = {}, kat = 2 }) {
  const b = await ac();
  const c = await b.newContext({
    baseURL: WEB, viewport: { width: en, height: boy }, deviceScaleFactor: kat, isMobile: telefon, hasTouch: telefon,
    locale: 'tr-TR', timezoneId: 'Europe/Istanbul', colorScheme: renk === 'koyu' ? 'dark' : 'light', reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  c.setDefaultTimeout(Number(process.env.CEKIM_BEKLE ?? 60_000));
  c.setDefaultNavigationTimeout(120_000);
  // Tarayıcının saati sunucununkiyle aynı olsun; görünüm seçimi programın kendi ayarıdır.
  await c.addInitScript(({ fark, yerel }) => {
    const Asil = Date;
    globalThis.Date = class extends Asil { constructor(...a) { a.length ? super(...a) : super(Asil.now() + fark); } static now() { return Asil.now() + fark; } };
    try { for (const [k, v] of Object.entries(yerel)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); } catch { /* boş sayfa */ }
  }, { fark: kayma(), yerel: { gorunum: renk === 'koyu' ? 'dark' : 'light', 'ik.pos.appearance': renk === 'koyu' ? 'dark' : 'light', ...yerel } });
  const s = await c.newPage();
  acikSayfa = s;
  s.on('pageerror', (e) => console.log('  sayfa hatası:', e.message.slice(0, 160)));
  s.on('response', (r) => { if (r.status() >= 400) console.log('  yanıt', r.status(), r.url().replace(WEB, '').slice(0, 120)); });
  return s;
}

/** Yükleme göstergeleri kaybolana ve görseller inene kadar bekler. */
export async function otur(s, ek = 700) {
  await s.waitForFunction(() => !document.querySelector('[role=progressbar]:not([aria-valuenow]), .MuiSkeleton-root') && [...document.images].every((i) => i.complete || i.loading === 'lazy'), undefined, { timeout: 60_000 }).catch(() => console.log('  gösterge kaybolmadı'));
  await s.evaluate(() => document.fonts.ready);
  await bekle(ek);
  // Paneli ilk kez açana çıkan tanıtım turu önerisi: kullanıcı gibi "Bir daha gösterme" denir.
  const tur = s.getByRole('button', { name: 'Bir daha gösterme' });
  for (let i = 0; i < 6 && (await tur.count()); i++) { await tur.first().click().catch(() => undefined); await bekle(600); }
}

async function yaz(resim, ad, en, kalite) {
  const klasor = sitede(ad) ? CIKTI : EK;
  mkdirSync(klasor, { recursive: true });
  const b = await sharp(resim).resize({ width: en, withoutEnlargement: true }).webp({ quality: kalite, effort: 5 }).toFile(join(klasor, `${ad}.webp`));
  return `${b.width}x${b.height}`;
}
/** `AD-1000`, `AD-2000` gibi dosyalar; koyuda `AD-koyu-1000`. `alan` gerçek ekrandan düz kesittir. */
export async function kaydet(s, ad, renk, boylar, { alan, kalite = 80 } = {}) {
  const resim = await s.screenshot({ animations: 'disabled', caret: 'hide', ...(alan ? { clip: alan } : {}) });
  const kok = renk === 'koyu' ? `${ad}-koyu` : ad;
  const cikan = [];
  for (const [ek, en] of boylar) cikan.push(`${ek} ${await yaz(resim, `${kok}-${ek}`, en, kalite)}`);
  console.log(`  ${kok}: ${cikan.join(', ')}`);
}
export const GENIS = [['1000', 1000], ['2000', 2000]];
export const DAR = [['dar', 960]];
export const TEL = [['780', 780]];
export const SAHNE = [['2000', 2000]];
/** Öğeyi (kenar payıyla) saran kesit; çift piksele yuvarlanır. */
export async function kutu(yer, pay = 0) {
  const k = await yer.boundingBox();
  return { x: Math.max(0, Math.floor(k.x - pay)), y: Math.max(0, Math.floor(k.y - pay)), width: Math.ceil(k.width + pay * 2), height: Math.ceil(k.height + pay * 2) };
}
