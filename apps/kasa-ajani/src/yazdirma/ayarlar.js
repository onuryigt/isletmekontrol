// Yazdırma köprüsünün yapılandırması (kasa-ajani.json):
//
//   "kopru": {
//     "etkin": true,                       köprü satış okumayla birlikte çalışır (ya da --kopru)
//     "akisZamanAsimiSaniye": 90,          akışta bu kadar veri (ping) gelmezse yeniden bağlanır
//     "cekmece": { "yazici": "Kasa" },     çekmeceyi açan yazıcı (varsayılan: ilk yazıcı)
//     "zil": { "yontem": "sistem" },       sistem | yazici | gunluk | yok
//     "tarti": { "baglanti": "sahte" },    sahte | dosya | stdin (yoksa terazi yok)
//     "musteriEkrani": { "baglanti": "ag", "host": "192.168.1.60", "port": 9100 }
//   },
//   "yazdirma": {
//     "yazicilar": [
//       { "id": "<paneldeki yazıcı kimliği>", "ad": "Mutfak", "baglanti": "ag", "host": "192.168.1.50", "port": 9100 },
//       { "ad": "Kasa", "baglanti": "usb", "usbAd": "/dev/usb/lp0" },
//       { "ad": "Deneme", "baglanti": "sahte", "kip": "success" }
//     ]
//   }
import { BAGLANTI } from './suruculer/index.js';

export class KopruConfigError extends Error {
  constructor(message) {
    super(message);
    this.code = 'CONFIG';
  }
}

const num = (v, def, min, max) => {
  const n = Number(v ?? def);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, Math.round(n)));
};
const str = (v, max = 200) => (v === undefined || v === null || v === '' ? null : String(v).slice(0, max));

function printer(p, i) {
  if (!p || typeof p !== 'object') throw new KopruConfigError(`"yazdirma.yazicilar" ${i + 1}. kayıt geçersiz.`);
  const baglanti = String(p.baglanti ?? '');
  if (!BAGLANTI.includes(baglanti)) throw new KopruConfigError(`"yazdirma.yazicilar" ${i + 1}. kayıt: "baglanti" ${BAGLANTI.join(', ')} olmalı.`);
  const ad = str(p.ad, 60);
  if (!ad) throw new KopruConfigError(`"yazdirma.yazicilar" ${i + 1}. kayıt: "ad" gerekli.`);
  return {
    id: str(p.id, 64),
    ad,
    baglanti,
    host: str(p.host, 120),
    port: p.port ? num(p.port, 9100, 1, 65535) : null,
    usbAd: str(p.usbAd, 200),
    yol: str(p.yol, 200),
    kip: str(p.kip, 20),
    yontem: p.yontem === 'paylasim' ? 'paylasim' : null,
    gecikmeMs: p.gecikmeMs ? num(p.gecikmeMs, 0, 0, 60_000) : null,
    durumSor: p.durumSor === false ? false : null,
    sutun: p.sutun ? num(p.sutun, 42, 16, 80) : null,
  };
}

/** Köprü ve yazdırma ayarlarını doğrular; varsayılanları doldurur. */
export function normalizeKopru(raw) {
  const k = raw.kopru ?? {};
  const list = raw.yazdirma?.yazicilar ?? [];
  if (!Array.isArray(list)) throw new KopruConfigError('"yazdirma.yazicilar" bir liste olmalı.');
  const yazicilar = list.map(printer);
  const names = new Set();
  for (const p of yazicilar) {
    if (names.has(p.ad)) throw new KopruConfigError(`"${p.ad}" adlı iki yazıcı var; adlar farklı olmalı.`);
    names.add(p.ad);
  }
  const token = str(k.token, 200);
  if (token && !token.startsWith('ipt_')) throw new KopruConfigError('"kopru.token" geçersiz; "--kopru-esle <KOD>" ile eşleyin.');
  const zilYontem = ['sistem', 'yazici', 'gunluk', 'yok'].includes(k.zil?.yontem) ? k.zil.yontem : 'sistem';
  const tarti = k.tarti?.baglanti ? { ...k.tarti, baglanti: String(k.tarti.baglanti), olayGonder: k.tarti.olayGonder === true, olayAraligiMs: num(k.tarti.olayAraligiMs, 1000, 200, 60_000) } : null;
  if (tarti && !['sahte', 'dosya', 'stdin'].includes(tarti.baglanti)) throw new KopruConfigError('"kopru.tarti.baglanti" sahte, dosya ya da stdin olmalı.');
  if (tarti?.baglanti === 'dosya' && !tarti.yol) throw new KopruConfigError('"kopru.tarti.yol" gerekli.');
  const me = k.musteriEkrani?.baglanti ? { baglanti: String(k.musteriEkrani.baglanti), host: str(k.musteriEkrani.host, 120), port: num(k.musteriEkrani.port, 9100, 1, 65535), sutun: num(k.musteriEkrani.sutun, 20, 8, 80) } : null;
  if (me && !['ag', 'sahte'].includes(me.baglanti)) throw new KopruConfigError('"kopru.musteriEkrani.baglanti" ag ya da sahte olmalı.');
  return {
    kopru: {
      etkin: k.etkin === true,
      token,
      akisZamanAsimiSaniye: num(k.akisZamanAsimiSaniye, 90, 20, 3600),
      cekmece: { yazici: str(k.cekmece?.yazici, 60), etkin: k.cekmece?.etkin !== false },
      zil: { yontem: zilYontem, yazici: str(k.zil?.yazici, 60) },
      tarti,
      musteriEkrani: me,
    },
    yazdirma: { yazicilar },
  };
}
