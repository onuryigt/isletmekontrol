// Keşif: izlenen klasörde hangi dosyaların olduğunu, biçimini ve başlıklarını
// gösterir. Hiçbir şey panele gönderilmez; örnek satırlarda kişisel olabilecek
// değerler (uzun sayılar, e-posta, telefon) maskelenir.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { detectDelimiter, parseCsv } from './csv.js';
import { globToRegExp } from './adapters/klasor.js';

/** Kişisel olabilecek değeri gizler: e-posta, telefon, kart ve kimlik numarası gibi uzun rakam dizileri. */
export function mask(value) {
  const s = String(value ?? '');
  if (/@/.test(s)) return s.replace(/^[^@]+/, '***');
  return s.replace(/\d[\d\s-]{5,}\d/g, (m) => {
    const digits = m.replace(/\D/g, '');
    return `${'*'.repeat(Math.max(0, digits.length - 2))}${digits.slice(-2)}`;
  });
}

export function discover(cfg) {
  if (cfg.adaptor !== 'klasor') return { adaptor: cfg.adaptor, not: cfg.adaptor === 'yok' ? 'Satış okunmuyor (yalnız yazdırma köprüsü); keşfedilecek klasör yok.' : 'Örnek adaptörde keşfedilecek klasör yok.' };
  const k = cfg.klasor;
  if (!existsSync(k.yol)) return { klasor: k.yol, hata: 'Klasör bulunamadı.' };
  const re = globToRegExp(k.desen);
  const all = readdirSync(k.yol).filter((f) => statSync(join(k.yol, f)).isFile());
  const files = all.filter((f) => re.test(f));
  const out = { klasor: k.yol, desen: k.desen, toplamDosya: all.length, uyanDosya: files.length, dosyalar: [] };
  for (const f of files.slice(0, 10)) {
    const path = join(k.yol, f);
    const st = statSync(path);
    const info = { ad: f, boyut: st.size, degisme: new Date(st.mtimeMs).toISOString() };
    try {
      const text = readFileSync(path, k.kodlama).slice(0, 200_000);
      if (k.bicim === 'csv') {
        const rows = parseCsv(text, k.ayrac ?? undefined);
        info.ayrac = k.ayrac ?? detectDelimiter(text);
        info.basliklar = rows[0] ?? [];
        info.ornekSatirlar = rows.slice(1, 4).map((r) => r.map(mask));
        info.satirSayisi = Math.max(0, rows.length - 1);
      } else {
        const json = JSON.parse(text.replace(/^﻿/, ''));
        const sales = Array.isArray(json) ? json : json.sales;
        info.alanlar = Object.keys(Array.isArray(json) ? { sales: true } : json);
        info.fisSayisi = Array.isArray(sales) ? sales.length : 0;
        info.ilkFisAlanlari = Array.isArray(sales) && sales[0] ? Object.keys(sales[0]) : [];
      }
    } catch (e) {
      info.hata = e.message;
    }
    out.dosyalar.push(info);
  }
  return out;
}
