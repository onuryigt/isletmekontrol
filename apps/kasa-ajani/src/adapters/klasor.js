// Klasör adaptörü: kasa programının dışa verdiği CSV ya da JSON dosyalarını okur.
//
// - JSON: panelin kasa bağlantısı biçimi ({ "sales": [...] }, { "priceChanges": [...] },
//   { "zReports": [...] }) ya da doğrudan fiş dizisi.
// - CSV: ilk satır başlık; sütunlar panelde kayıtlı eşlemeyle (dosya kaynağından
//   kopyalanan) okunur, bu yüzden ajan sütun adlarını bilmek zorunda değildir.
//
// Okunan dosya "islenen" klasörüne taşınır (ya da "birak" ayarında yerinde kalır
// ve adı, boyutu, değişme zamanı hatırlanır). Yazılmakta olan dosyaya dokunulmaz.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

import { parseCsv } from '../csv.js';

const SALES_BATCH = 500;
/** Panel bir istekte en çok bu kadar tablo satırı alır. */
const ROWS_BATCH = 20_000;
/** Bu kadar saniyedir değişmeyen dosya okunur (kasa yazmayı bitirmiş sayılır). */
const SETTLE_MS = 5_000;

export function globToRegExp(glob) {
  const esc = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${esc}$`, 'i');
}

const chunks = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

/** Bir dosyanın içeriğini panele gidecek gönderimlere çevirir. */
export function fileToItems(name, text, bicim, ayrac) {
  const items = [];
  if (bicim === 'csv') {
    const rows = parseCsv(text, ayrac ?? undefined);
    if (rows.length < 2) return items;
    const [header, ...data] = rows;
    for (const part of chunks(data, ROWS_BATCH)) items.push({ endpoint: 'rows', body: { fileName: name, rows: [header, ...part] }, kaynak: name });
    return items;
  }
  const json = JSON.parse(text.replace(/^﻿/, ''));
  const sales = Array.isArray(json) ? json : json.sales;
  if (Array.isArray(sales)) for (const part of chunks(sales, SALES_BATCH)) items.push({ endpoint: '', body: { sales: part }, kaynak: name });
  if (Array.isArray(json.priceChanges)) for (const part of chunks(json.priceChanges, SALES_BATCH)) items.push({ endpoint: 'price-changes', body: { priceChanges: part }, kaynak: name });
  if (Array.isArray(json.zReports)) for (const part of chunks(json.zReports, 62)) items.push({ endpoint: 'z-reports', body: { zReports: part }, kaynak: name });
  if (!items.length) {
    const e = new Error(`${name}: tanınan bir alan yok (sales, priceChanges ya da zReports bekleniyordu).`);
    e.code = 'FILE_UNREADABLE';
    throw e;
  }
  return items;
}

export function createKlasorAdapter(cfg, state, { now = () => Date.now() } = {}) {
  const k = cfg.klasor;
  const re = globToRegExp(k.desen);
  const doneDir = join(k.yol, 'islenen');
  const seen = (state.data.klasorGorulen ??= {});

  const candidates = () => {
    if (!existsSync(k.yol)) {
      const e = new Error(`İzlenen klasör bulunamadı: ${k.yol}`);
      e.code = 'FOLDER_MISSING';
      throw e;
    }
    return readdirSync(k.yol)
      .filter((f) => re.test(f))
      .map((f) => ({ name: f, path: join(k.yol, f), st: statSync(join(k.yol, f)) }))
      .filter((f) => f.st.isFile())
      .sort((a, b) => a.st.mtimeMs - b.st.mtimeMs || a.name.localeCompare(b.name));
  };

  const readItems = (f) => {
    let text;
    try {
      text = readFileSync(f.path, k.kodlama);
    } catch (e) {
      const err = new Error(`${f.name} okunamadı: ${e.message}`);
      err.code = 'FILE_UNREADABLE';
      throw err;
    }
    try {
      return fileToItems(f.name, text, k.bicim, k.ayrac);
    } catch (e) {
      if (e.code) throw e;
      const err = new Error(`${f.name} çözümlenemedi: ${e.message}`);
      err.code = 'FILE_UNREADABLE';
      throw err;
    }
  };

  const markDone = (f) => {
    if (k.islenenler === 'tasi') {
      mkdirSync(doneDir, { recursive: true });
      let target = join(doneDir, f.name);
      if (existsSync(target)) target = join(doneDir, `${Date.now()}-${f.name}`);
      renameSync(f.path, target);
    } else {
      seen[f.name] = `${f.st.size}:${Math.round(f.st.mtimeMs)}`;
    }
  };

  return {
    name: 'klasor',
    describe: () => ({ klasor: k.yol, bicim: k.bicim, desen: k.desen }),

    /** Yeni dosyaları okur; her dosya için gönderimleri `enqueue` ile kuyruğa koyar. */
    async read(enqueue) {
      let files = 0;
      for (const f of candidates()) {
        if (now() - f.st.mtimeMs < SETTLE_MS) continue;
        if (k.islenenler === 'birak' && seen[f.name] === `${f.st.size}:${Math.round(f.st.mtimeMs)}`) continue;
        const items = readItems(f);
        for (const it of items) enqueue(it);
        markDone(f);
        files++;
      }
      return { files };
    },

    /** Geçmiş aktarma: değişme tarihi aralıkta olan dosyalar (işlenmişler dahil) yeniden kuyruğa girer. */
    async history(from, to, enqueue) {
      const inRange = (st) => st.mtimeMs >= from.getTime() && st.mtimeMs < to.getTime() + 86_400_000;
      const pool = [...candidates()];
      if (existsSync(doneDir)) {
        for (const name of readdirSync(doneDir).filter((x) => re.test(x.replace(/^\d+-/, '')))) {
          const path = join(doneDir, name);
          const st = statSync(path);
          if (st.isFile()) pool.push({ name: basename(name), path, st });
        }
      }
      let files = 0;
      for (const f of pool.filter((x) => inRange(x.st))) {
        for (const it of readItems(f)) enqueue(it);
        files++;
      }
      return { files };
    },
  };
}
