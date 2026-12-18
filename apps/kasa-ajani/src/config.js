// Yapılandırma dosyası (kasa-ajani.json): panelden "Yerel ajan > Kur" ile indirilir.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { KopruConfigError, normalizeKopru } from './yazdirma/ayarlar.js';

export const VERSION = '1.0.1';
export const ADAPTERS = ['klasor', 'ornek'];
/** Yalnız yazdırma köprüsü çalışan kurulumda satış okunmaz: "adaptor": "yok". */
export const NO_ADAPTER = 'yok';

export class ConfigError extends Error {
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

/** Dosyayı okur, doğrular ve varsayılanları doldurur. */
export function loadConfig(path, opts = {}) {
  const file = resolve(path);
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch (e) {
    throw new ConfigError(`Yapılandırma dosyası okunamadı (${file}): ${e.message}`);
  }
  return normalizeConfig(raw, dirname(file), opts);
}

/** opts.kopru: komut satırından köprü istendi (--kopru, --kopru-esle, --yazici-dene). */
export function normalizeConfig(raw, baseDir = process.cwd(), opts = {}) {
  if (!raw || typeof raw !== 'object') throw new ConfigError('Yapılandırma dosyası boş.');
  const sunucu = String(raw.sunucu ?? '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(sunucu)) throw new ConfigError('"sunucu" adresi http:// ya da https:// ile başlamalı.');
  let kopru;
  try {
    kopru = normalizeKopru(raw);
    if (opts.kopru) kopru.kopru.etkin = true;
  } catch (e) {
    if (e instanceof KopruConfigError) throw new ConfigError(e.message);
    throw e;
  }
  // Yalnız köprü: satış anahtarı ve adaptör gerekmez.
  const onlyBridge = (raw.adaptor ?? NO_ADAPTER) === NO_ADAPTER && kopru.kopru.etkin;
  const anahtar = String(raw.anahtar ?? '');
  if (!onlyBridge && !anahtar.startsWith('ikp_')) throw new ConfigError('"anahtar" geçersiz. Panelden yeni yapılandırma dosyası indirin.');
  const adaptor = onlyBridge ? NO_ADAPTER : String(raw.adaptor ?? '');
  if (!onlyBridge && !ADAPTERS.includes(adaptor)) throw new ConfigError(`"adaptor" ${ADAPTERS.join(' ya da ')} olmalı (yalnız yazdırma köprüsü için "kopru": {"etkin": true} ile "yok").`);
  const cfg = {
    sunucu,
    anahtar,
    ad: String(raw.ad ?? 'Yerel kasa ajanı').slice(0, 100),
    sube: raw.sube ?? null,
    kaynak: raw.kaynak ?? null,
    adaptor,
    zamanlama: {
      okumaSaniye: num(raw.zamanlama?.okumaSaniye, 60, 5, 3600),
      kalpAtisiSaniye: num(raw.zamanlama?.kalpAtisiSaniye, 60, 15, 3600),
    },
    kuyruk: { enFazlaDosya: num(raw.kuyruk?.enFazlaDosya, 5000, 10, 1_000_000) },
    veriKlasoru: resolve(baseDir, String(raw.veriKlasoru ?? 'kasa-ajani-veri')),
    ...kopru,
  };
  if (adaptor === 'klasor') {
    const k = raw.klasor ?? {};
    if (!k.yol) throw new ConfigError('Klasör adaptöründe "klasor.yol" gerekli.');
    const bicim = k.bicim === 'csv' ? 'csv' : 'json';
    cfg.klasor = {
      yol: resolve(baseDir, String(k.yol)),
      bicim,
      desen: String(k.desen ?? (bicim === 'csv' ? '*.csv' : '*.json')),
      islenenler: k.islenenler === 'birak' ? 'birak' : 'tasi',
      ayrac: k.ayrac ? String(k.ayrac).slice(0, 1) : null,
      kodlama: k.kodlama === 'latin1' ? 'latin1' : 'utf8',
    };
  } else if (adaptor === 'ornek') {
    // Örnek fişler varsayılan olarak yalnızca denenir (dryRun); "gercek": true ile satış olarak yazılır.
    cfg.ornek = { fisPerTur: num(raw.ornek?.fisPerTur, 3, 1, 50), gercek: raw.ornek?.gercek === true };
  }
  return cfg;
}

export const dataPath = (cfg, ...parts) => join(cfg.veriKlasoru, ...parts);
