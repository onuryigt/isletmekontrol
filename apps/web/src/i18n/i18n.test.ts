import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { DATA_FILES, inScope, LANGS, partsOf, placeholders, readLanguage, scanTree } from '../../scripts/i18n-lib.mjs';
import { NAV_DESCRIPTIONS } from '../lib/navDescriptions';
import { MODULE_LABEL } from '../lib/modules';
import { NAV_GROUPS, navFor } from '../pages/panel/PanelLayout';
import { ownerAccess } from '../test/fakeApi';
import { fmtDate, fmtMoney, fmtPct } from '../lib/format';
import { flipDeclaration } from './rtl';
import { __setDictionaryForTest, currentLanguage, guessLanguage, LANGUAGE_STORAGE_KEY, setLanguage, t } from './index';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const scans = scanTree(src);

/** Menü ve modül adları veri olarak durur; çalışma anında toplanır. */
function runtimeKeys(): string[] {
  const out = new Set<string>();
  const add = (s?: string) => { if (s) out.add(s); };
  for (const g of NAV_GROUPS) {
    add(g.label);
    for (const i of g.items) { add(i.label); add(i.section); add(i.desc); }
  }
  for (const model of ['SINGLE', 'MULTI_BRANCH', 'FRANCHISE'] as const) {
    const a = ownerAccess();
    const { groups, locked } = navFor({ ...a, account: { ...a.account, businessModel: model } });
    for (const g of groups) { add(g.label); for (const i of g.items) add(i.section); }
    for (const l of locked) add(l.label);
  }
  Object.values(NAV_DESCRIPTIONS).forEach(add);
  Object.values(MODULE_LABEL).forEach(add);
  return [...out];
}

const staticKeys = [...new Set(scans.flatMap((s) => s.keys))];
const allKeys = [...new Set([...staticKeys, ...runtimeKeys()])].sort();

describe('panel dili: sözlükler', () => {
  if (process.env.I18N_DUMP) writeFileSync(process.env.I18N_DUMP, JSON.stringify(allKeys, null, 1));

  it.each(LANGS)('%s: kaynaktaki her anahtarın çevirisi var, yer tutucular aynı', (lang) => {
    const dict = readLanguage(src, lang).merged;
    const missing = allKeys.filter((k) => !dict.get(k)?.trim());
    const badVars = allKeys.filter((k) => dict.has(k) && placeholders(dict.get(k)!) !== placeholders(k));
    expect({ lang, missing: missing.length, örnek: missing.slice(0, 15), badVars }).toEqual({ lang, missing: 0, örnek: [], badVars: [] });
  });

  it.each(LANGS)('%s: aynı anahtar iki sözlük parçasında farklı çevrilmemiş', (lang) => {
    const { conflicts, parts } = readLanguage(src, lang);
    const detail = conflicts.map((c) => `${c.key}: ${c.parts.map((p) => `${p}=${parts.get(p)!.get(c.key)}`).join(' | ')}`);
    expect(detail).toEqual([]);
  });

  it('her dilde aynı sözlük parçaları var; kabuk parçası duruyor', () => {
    const en = partsOf(src, 'en');
    expect(en).toContain('kabuk');
    for (const l of LANGS) expect({ l, parts: partsOf(src, l) }).toEqual({ l, parts: en });
  });

  it('birinci aşama kapsamında (kabuk, menü, ortak bileşenler, giriş/kayıt) sarılmamış metin yok', () => {
    const left = scans.filter((s) => inScope(s.file)).flatMap((s) => s.unwrapped.map((u) => `${s.file}:${u.line} ${u.text}`));
    expect(left).toEqual([]);
  });

  it('modül düzeyinde t() yok (yükleme anında bir kez çalışır; tx() kullanılmalı)', () => {
    const bad = scans.flatMap((s) => s.moduleLevel.map((l) => `${s.file}:${l}`));
    expect(bad).toEqual([]);
  });

  it('menü verisi dosyaları denetimde tanınıyor', () => {
    for (const f of DATA_FILES) expect(scans.some((s) => s.file === f), f).toBe(true);
  });
});

describe('panel dili: çalışma', () => {
  afterEach(async () => {
    await setLanguage('tr');
    localStorage.clear();
  });

  it('seçilen dil yüklenir; çevirisi olmayan metin Türkçe kalır; yer tutucu doldurulur', async () => {
    __setDictionaryForTest('de', { Kaydet: 'Speichern', '{n} onay bekliyor': '{n} warten auf Freigabe' });
    expect(t('Kaydet')).toBe('Kaydet');
    await setLanguage('de');
    expect(currentLanguage()).toBe('de');
    expect(t('Kaydet')).toBe('Speichern');
    expect(t('Sözlükte olmayan metin')).toBe('Sözlükte olmayan metin');
    expect(t('{n} onay bekliyor', { n: 3 })).toBe('3 warten auf Freigabe');
    expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('de');
  });

  it('gerçek dil dosyası yalnız istenince yüklenir', async () => {
    await setLanguage('en');
    expect(t('Kaydet')).toBe('Save');
    await setLanguage('ar');
    expect(t('Kaydet')).not.toBe('Kaydet');
  });

  it('giriş ekranı dili: cihazda seçilen, yoksa tarayıcı dili, yoksa Türkçe', () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, 'fr');
    expect(guessLanguage()).toBe('fr');
    localStorage.clear();
    expect(['tr', 'en', 'de', 'fr', 'es', 'ru', 'ar']).toContain(guessLanguage());
  });

  it('tarih ve sayı biçimi seçilen dile göre; para birimi TL kalır', async () => {
    expect([fmtMoney(123450), fmtPct(23.3), fmtDate('2026-12-21')]).toEqual(['₺1.234,50', '%23,3', '21 Ara 2026']);
    await setLanguage('en');
    expect([fmtMoney(123450), fmtPct(23.3), fmtDate('2026-12-21')]).toEqual(['₺1,234.50', '23.3%', '21 Dec 2026']);
    await setLanguage('de');
    expect(fmtMoney(123450)).toMatch(/^1\.234,50\s₺$/u);
  });

  it('sağdan sola: sol/sağ kenar ve hizalama çevrilir', () => {
    expect(flipDeclaration('margin-left', '8px')).toEqual(['margin-right', '8px']);
    expect(flipDeclaration('padding-right', '4px')).toEqual(['padding-left', '4px']);
    expect(flipDeclaration('border-top-left-radius', '4px')).toEqual(['border-top-right-radius', '4px']);
    expect(flipDeclaration('left', '0')).toEqual(['right', '0']);
    expect(flipDeclaration('text-align', 'left')).toEqual(['text-align', 'right']);
    expect(flipDeclaration('margin', '1px 2px 3px 4px')).toEqual(['margin', '1px 4px 3px 2px']);
    expect(flipDeclaration('color', 'red')).toEqual(['color', 'red']);
  });
});
