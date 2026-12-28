// Yerel işletmede e-posta dışarı gitmez; sunucu günlüğüne yazılır. Uygulamanın gelen kutusu
// doğrulama kodlarını ve davetleri buradan okur.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

const EN_COK = 2_000_000;
/** Günlük metni → en yeni önce { kime, konu, metin }. */
export function postalar(gunluk) {
  return gunluk.replace(/\x1b\[[0-9;]*m/g, '').split(/^(?=\[[\w-]+\] \d+ )/m).flatMap((kayit) => {
    const m = /E-posta \(yalnızca günlük\) → (.*)\nKonu: (.*)\n\n([\s\S]*)$/.exec(kayit);
    return m ? [{ kime: m[1].trim(), konu: m[2].trim(), metin: m[3].trim() }] : [];
  }).reverse().slice(0, 50);
}
/** Günlüğün sonu; dosya yoksa boş. */
export function gunlukSonu(dosya) {
  let f;
  try { f = openSync(dosya, 'r'); } catch { return ''; }
  try {
    const boy = fstatSync(f).size, al = Math.min(boy, EN_COK), b = Buffer.alloc(al);
    return b.toString('utf8', 0, readSync(f, b, 0, al, boy - al));
  } finally { closeSync(f); }
}
const kacis = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Yalnız bu işletmenin adresleri bağlantı olur. */
export function postaSayfasi(liste, adres) {
  const metin = (s) => kacis(s).replace(/http:\/\/127\.0\.0\.1:\d+\/[^\s<>()]*/g, (u) => (u.startsWith(adres + '/') ? `<a href="${u}" target="_blank" rel="opener">${u}</a>` : u));
  const govde = liste.map((p) => `<article><h2>${kacis(p.konu)}</h2><small>Kime: ${kacis(p.kime)}</small><p>${metin(p.metin)}</p></article>`).join('')
    || '<p>Henüz e-posta yok. Kayıt olduğunuzda doğrulama kodunuz burada görünür.</p>';
  return `<!doctype html><html lang="tr"><meta charset="utf-8"><meta http-equiv="refresh" content="4"><title>Gelen kutusu</title>
<style>:root{color-scheme:light dark}body{font:15px/1.5 -apple-system,sans-serif;max-width:640px;margin:24px auto;padding:0 20px}article{border-top:1px solid #8884;padding:14px 0}h2{font-size:17px;margin:0}small{opacity:.7}p{white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0 0}</style>
<body><h1 style="font-size:22px">Gelen kutusu</h1><p>Bu Mac'teki işletmeden e-posta dışarı gitmez. Gönderilenlerin hepsi burada görünür.</p>${govde}</body></html>`;
}
