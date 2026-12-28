// Mac kasasının yazıcı köprüsü. Windows kasası gibi: kasa sayfada eşlenince kabuk terminal
// anahtarını verir, bu süreç şubenin cihaz köprüsü olarak panele bağlanır ve panelde
// tanımlı yazıcılara basar. Baskı ve çift fiş koruması kasa ajanınındır (apps/kasa-ajani).
//
//   ROOF_VERI=<klasör> ROOF_SUNUCU=https://…/api node kopru.mjs
//
// Girdi (satır başına JSON): {"anahtar":"ipt_…"|null}, {"dene":"<yazıcı kimliği>"}, {"yenile":true}
// Çıktı: {"durum":{bagli,engelli,yazicilar:[{id,ad,adres,sorun}]}}, {"deneme":{id,hata}}
import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { connect } from 'node:net';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

import { normalizeConfig } from '../../kasa-ajani/src/config.js';
import { createLog } from '../../kasa-ajani/src/gunluk.js';
import { encodeDocument, testPage } from '../../kasa-ajani/src/yazdirma/escpos.js';
import { Bridge } from '../../kasa-ajani/src/yazdirma/kopru.js';

const YENILE_MS = 15_000;
const veri = resolve(process.env.ROOF_VERI ?? '');
const sunucu = process.env.ROOF_SUNUCU ?? '';
if (!process.env.ROOF_VERI || !sunucu) throw Error('ROOF_VERI ve ROOF_SUNUCU gerekli.');
process.umask(0o077);
mkdirSync(veri, { recursive: true });
const soyle = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const log = createLog(join(veri, 'kopru.log'));

/** Kapı açık mı; yazıcıya hiç bayt gitmez. */
export const ulas = (host, port, ms = 2000) => new Promise((r) => {
  const s = connect({ host, port });
  const bit = (v) => { s.destroy(); r(v); };
  s.setTimeout(ms, () => bit(false)).once('connect', () => bit(true)).once('error', () => bit(false));
});
/** Mac'te kurulu yazıcı adları (CUPS). */
export const kurulu = () => new Promise((r) => execFile('/usr/bin/lpstat', ['-e'], { env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' }, timeout: 5000 },
  (e, out) => r(e ? [] : String(out).split('\n').map((s) => s.trim()).filter(Boolean))));
const sade = (s) => String(s ?? '').trim().replace(/[\s_]+/g, '_').toLocaleUpperCase('tr-TR');

/** Panelin yazıcı listesi → köprünün yerel yazıcıları ve görünen sorunlar. */
export function coz(panel, adlar) {
  const yerel = [], liste = [];
  for (const p of panel) {
    const adres = p.connection === 'NETWORK' ? `${p.host ?? ''}:${p.port ?? 9100}` : (p.usbName || p.name);
    const satir = { id: p.id, ad: p.name, adres, sorun: null };
    liste.push(satir);
    if (p.connection === 'NETWORK') {
      if (!p.host) { satir.sorun = 'Panelde yazıcının IP adresi girilmemiş.'; continue; }
      yerel.push({ id: p.id, ad: p.name, baglanti: 'ag', host: p.host, port: p.port ?? 9100, sutun: p.columns });
    } else if (p.connection === 'USB') {
      const ad = adlar.find((a) => sade(a) === sade(p.usbName || p.name));
      if (!ad) { satir.sorun = `Bu Mac'te "${p.usbName || p.name}" adlı yazıcı kurulu değil.`; continue; }
      yerel.push({ id: p.id, ad: p.name, baglanti: 'usb', usbAd: ad, sutun: p.columns });
    } else satir.sorun = 'Bu bağlantı türü kasadan basılamaz.';
  }
  return { yerel, liste };
}

export class MacKopru extends Bridge {
  liste = [];
  /** Panele ne basabildiğini bildirir; yanıttaki yazıcı listesi bunu değiştirirse bir kez daha. */
  async hello() {
    let res = await super.hello();
    const { yerel, liste } = coz(this.panelPrinters, this.panelPrinters.some((p) => p.connection === 'USB') ? await kurulu() : []);
    const eski = JSON.stringify(this.capabilities().print);
    this.cfg.yazdirma.yazicilar = yerel;
    if (JSON.stringify(this.capabilities().print) !== eski) res = await super.hello();
    const onceki = new Map(this.liste.map((p) => [p.id + p.adres, p.sorun]));
    for (const p of liste) p.sorun ??= onceki.get(p.id + p.adres) ?? null;
    this.liste = liste;
    return res;
  }
  async saglik() {
    await Promise.all(this.locals.filter((l) => l.baglanti === 'ag').map(async (l) => {
      const satir = this.liste.find((p) => p.id === l.id);
      const acik = await ulas(l.host, l.port);
      if (satir) satir.sorun = acik ? null : 'Yazıcı yanıt vermiyor. Açık mı, adresi ve kapısı doğru mu?';
    }));
  }
  bildir() {
    soyle({ durum: { bagli: this.connected, engelli: !!this.printingBlocked, yazicilar: this.liste } });
  }
}

if (process.argv[1] && import.meta.filename === resolve(process.argv[1])) {
  let kopru = null, anahtar = null, bitti = null, tur = null;
  const yenile = async () => {
    const k = kopru;
    if (!k?.connected) return k?.bildir();
    try { await k.hello(); await k.saglik(); } catch (e) { log(`Yazıcı listesi yenilenemedi: ${e.message}`); }
    if (k === kopru) k.bildir();
  };
  const durdur = async () => {
    clearInterval(tur);
    kopru?.stop();
    // Eski köprü bitmeden yenisi aynı kuyruk klasörünü açmasın.
    await bitti;
    kopru = null;
  };
  const ac = async (yeni) => {
    if (yeni === anahtar) return;
    await durdur();
    anahtar = yeni;
    if (!yeni) return soyle({ durum: { bagli: false, engelli: false, yazicilar: [] } });
    const cfg = normalizeConfig({ sunucu, veriKlasoru: veri, kopru: { etkin: true, token: yeni, zil: { yontem: 'gunluk' } } }, veri);
    kopru = new MacKopru(cfg, { log });
    bitti = kopru.run().catch((e) => log(`Köprü durdu: ${e.message}`));
    setTimeout(yenile, 1500);
    tur = setInterval(yenile, YENILE_MS);
  };
  const dene = async (id) => {
    const l = kopru?.locals.find((p) => p.id === id);
    try {
      if (!l) throw Error('Bu yazıcıya bu Mac\'ten basılamıyor.');
      await kopru.driverFor(l).send(encodeDocument(testPage(l.ad, l.sutun ?? 42), { columns: l.sutun ?? 42 }), { jobId: `deneme-${Date.now()}` });
      soyle({ deneme: { id, hata: null } });
    } catch (e) { soyle({ deneme: { id, hata: e.message } }); }
  };
  let sira = Promise.resolve();
  createInterface({ input: process.stdin }).on('line', (satir) => {
    let m;
    try { m = JSON.parse(satir); } catch { return; }
    if ('anahtar' in m && (m.anahtar === null || /^ipt_[\w.~+/=-]{16,400}$/.test(m.anahtar))) sira = sira.then(() => ac(m.anahtar));
    else if (typeof m.dene === 'string') void dene(m.dene);
    else if (m.yenile) void yenile();
  }).on('close', () => void sira.then(durdur).finally(() => process.exit(0)));
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => void durdur().finally(() => process.exit(0)));
}
