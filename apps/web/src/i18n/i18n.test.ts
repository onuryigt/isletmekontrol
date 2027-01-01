import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';

import { DATA_FILES, inScope, LANGS, listSources, partsOf, placeholders, POS_PANEL_FILES, POS_TERMINAL_FILES, readLanguage, sameTranslation, scanFile, scanTree, skipped, splitContext as splitContextLib, txConstantsOfTree } from '../../scripts/i18n-lib.mjs';
import { NAV_DESCRIPTIONS } from '../lib/navDescriptions';
import { MODULE_LABEL } from '../lib/modules';
import { NAV_GROUPS, navFor } from '../pages/panel/PanelLayout';
import { ownerAccess } from '../test/fakeApi';
import { fmtDate, fmtMoney, fmtPct } from '../lib/format';
import { flipDeclaration } from './rtl';
import { __setDictionaryForTest, currentLanguage, guessLanguage, LANGUAGE_STORAGE_KEY, setLanguage, signMark, splitContext, t, tx, withSign } from './index';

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

  it('bütün dillerde aynı metinler çevrili: hiçbirinde eksik ya da fazla satır yok', () => {
    const keys = (lang: string) => readLanguage(src, lang).merged;
    const en = keys('en');
    expect(en.size).toBeGreaterThan(18_000);
    for (const lang of LANGS) {
      const dict = keys(lang);
      const missing = [...en.keys()].filter((k) => !dict.get(k)?.trim());
      const extra = [...dict.keys()].filter((k) => !en.has(k));
      expect({ lang, missing, extra }).toEqual({ lang, missing: [], extra: [] });
    }
  });

  it('kurulum asistanı parçası her dilde aynı anahtarları taşır, çevirisi boş kalmaz', () => {
    const dictOf = (l: string) => readLanguage(src, l).parts.get('assistant-setup')!;
    const en = [...dictOf('en').keys()].sort();
    expect(en).toContain('Hangi hizmetleri sunuyorsunuz?');
    for (const l of LANGS) {
      const dict = dictOf(l);
      expect({ l, keys: [...dict.keys()].sort() }).toEqual({ l, keys: en });
      expect({ l, empty: [...dict].filter(([, v]) => !v.trim()).map(([k]) => k) }).toEqual({ l, empty: [] });
      expect({ l, vars: [...dict].filter(([k, v]) => placeholders(v) !== placeholders(k)).map(([k]) => k) }).toEqual({ l, vars: [] });
    }
  });

  it('birinci aşama kapsamında (kabuk, menü, ortak bileşenler, giriş/kayıt) sarılmamış metin yok', () => {
    const left = scans.filter((s) => inScope(s.file)).flatMap((s) => s.unwrapped.map((u) => `${s.file}:${u.line} ${u.text}`));
    expect(left).toEqual([]);
  });

  it('panelde açılan her pages/pos dosyası denetimin kapsamında ya da nedeniyle dışında', () => {
    const read = (file: string) => readFileSync(join(src, file), 'utf8');
    const resolveImport = (from: string, spec: string) => {
      const base = posix.join(posix.dirname(from), spec);
      return ['.ts', '.tsx', '/index.ts', '/index.tsx'].map((e) => base + e).find((f) => existsSync(join(src, f)));
    };
    // Rotalar: `Page:` ile panele konan ve pages/pos içinden yüklenen sayfalar.
    const pages = ['pages/pos/routes.tsx', 'pages/pos/pos6Routes.tsx'].flatMap((file) => {
      const text = read(file);
      const loaded = new Map([...text.matchAll(/^const (\w+) = .*import\('([^']+)'\)/gm)].map((m) => [m[1], m[2]]));
      return [...text.matchAll(/\bPage: (\w+)/g)].flatMap((m) => resolveImport(file, loaded.get(m[1]) ?? '') ?? []);
    });
    expect(pages).toContain('pages/pos/ApprovalPage.tsx');
    const seen = new Set<string>();
    const queue = [...listSources(src).filter((f) => f.startsWith('pages/panel/')), ...pages];
    for (let file = queue.pop(); file; file = queue.pop()) {
      if (seen.has(file)) continue;
      seen.add(file);
      if (file in POS_TERMINAL_FILES) continue;
      for (const { fileName } of ts.preProcessFile(read(file), true, true).importedFiles) {
        const target = fileName.startsWith('.') && resolveImport(file, fileName);
        if (target && /^pages\/(panel|pos)\//.test(target)) queue.push(target);
      }
    }
    const reached = [...seen].filter((f) => f.startsWith('pages/pos/')).sort();
    expect(reached).toEqual([...POS_PANEL_FILES, ...Object.keys(POS_TERMINAL_FILES)].sort());

    const txNames = txConstantsOfTree(src);
    const left = POS_PANEL_FILES.flatMap((f) => scanFile(f, read(f), { wide: true, txNames }).unwrapped.map((u) => `${f}:${u.line} "${u.text}"`));
    expect(left).toEqual([]);
  });

  it('modül düzeyinde t() yok (yükleme anında bir kez çalışır; tx() kullanılmalı)', () => {
    const bad = scans.flatMap((s) => s.moduleLevel.map((l) => `${s.file}:${l}`));
    expect(bad).toEqual([]);
  });

  it('parçalar arası çelişkide bölünmez boşluk (U+00A0, U+202F) düz boşlukla eşit sayılır (fr: kabuk düz, alan parçaları bölünmez boşluk)', () => {
    expect(sameTranslation('Total : 3', 'Total\u00a0: 3')).toBe(true);
    expect(sameTranslation('« Oui »', '«\u202fOui\u202f»')).toBe(true);
    expect(sameTranslation('Total : 3', 'Total : 4')).toBe(false);
  });

  it('lib/printRender (sunucudaki fiş çiziminin kopyası) sayım dışında', () => {
    expect(skipped('lib/printRender/receipt-render.ts')).toBe(true);
    expect(scans.some((s) => s.file.startsWith('lib/printRender/'))).toBe(false);
  });

  it('menü verisi dosyaları denetimde tanınıyor', () => {
    for (const f of DATA_FILES) expect(scans.some((s) => s.file === f), f).toBe(true);
  });
});

describe('panel dili: bağlamlı anahtar (Metin|bağlam)', () => {
  afterEach(async () => {
    await setLanguage('tr');
    localStorage.clear();
  });

  it('ayırıcı kuralı: yalnız SON |; sonrası boşluksuz, küçük harfli, en çok 24 karakter; öncesi boş değil ve boşlukla bitmez', () => {
    for (const split of [splitContext, splitContextLib]) {
      expect(split('İptal|sayı')).toEqual({ text: 'İptal', context: 'sayı' });
      expect(split('Puan|değerlendirme')).toEqual({ text: 'Puan', context: 'değerlendirme' });
      expect(split('{n} gün|son-gun2')).toEqual({ text: '{n} gün', context: 'son-gun2' });
      expect(split('A|B|ay')).toEqual({ text: 'A|B', context: 'ay' });
      // Bağlam değil: metnin parçası olan |.
      expect(split('Nakit | kart')).toEqual({ text: 'Nakit | kart' });
      expect(split('Nakit|Kart')).toEqual({ text: 'Nakit|Kart' });
      expect(split('Nakit |kart')).toEqual({ text: 'Nakit |kart' });
      expect(split('|sayı')).toEqual({ text: '|sayı' });
      expect(split('A|iki sözcük')).toEqual({ text: 'A|iki sözcük' });
      expect(split('A|' + 'x'.repeat(25))).toEqual({ text: 'A|' + 'x'.repeat(25) });
      expect(split('Kaydet')).toEqual({ text: 'Kaydet' });
    }
  });

  it('Türkçede ve çevirisi olmayan dilde etiket atılır; önce tam anahtar, yoksa bağlamsız çeviri', async () => {
    expect(t('İptal|sayı')).toBe('İptal');
    expect(t('{n} iptal|sayı', { n: 3 })).toBe('3 iptal');
    expect(tx('İptal|sayı')).toBe('İptal|sayı');
    __setDictionaryForTest('es', { İptal: 'Cancelar', 'İptal|sayı': 'Cancelaciones', Puan: 'Puntos' });
    await setLanguage('es', { remember: false });
    expect(t('İptal')).toBe('Cancelar');
    expect(t('İptal|sayı')).toBe('Cancelaciones');
    expect(t('Puan|değerlendirme')).toBe('Puntos');
    expect(t('Sözlükte yok|etiket')).toBe('Sözlükte yok');
    expect(t('Nakit | kart')).toBe('Nakit | kart');
  });

  it('denetim: bağlamlı anahtar ayrı anahtardır; bağlamsızla farklı çevirisi çelişki sayılmaz', () => {
    const r = scanFile('x.tsx', "export const A = () => <p>{t('İptal|sayı')}{t('İptal')}</p>;");
    expect(r.keys).toEqual(['İptal|sayı', 'İptal']);
    expect(placeholders('{n} iptal|sayı')).toBe(placeholders('{n} iptal'));
  });
});

describe('panel dili: geniş denetim kipi (--genis)', () => {
  const sample = [
    "import { t, tx } from './i18n';",
    "const DURUM = { A: tx('Açık'), K: tx('Kapalı') };",
    'export function X({ open, ad, kod }: { open: boolean; ad?: string; kod: keyof typeof DURUM }) {',
    '  return (',
    '    <div className="kart-govde" data-testid="kart-1">',
    "      <h2>{open ? 'Kapat' : 'Gider ekle'}</h2>",
    '      <Row k="Tutar" v={1} />',
    "      <TextField label=\"Not\" placeholder={ad || 'Adsız'} name=\"tutarAlani\" />",
    "      <Button variant=\"contained\" href=\"/panel/x\">{t('Kaydet')}</Button>",
    '      <span>{DURUM[kod]}</span>',
    "      <span>{t(DURUM[kod])}</span>",
    "      <i title=\"dd.MM.yyyy\" aria-label=\"HH:mm\" />",
    "      <b>{'KDV'}</b>",
    '      <TextField label="KDV" placeholder="adet" helperText="GG.AA.YYYY" title="API" alt="https://x" aria-label="EGT-2027-XX" />',
    "      <TextField label={'E-posta'} placeholder=\"https://… ya da /menu\" title=\"°C\" />",
    '    </div>',
    '  );',
    '}',
  ].join('\n');

  it('varsayılan sayım: JSX çocuğundaki Türkçe harfsiz metin ve tx sabiti sayılmaz; görünen özniteliğe yazılan düz dizgi kısaltma da olsa sayılır', () => {
    const texts = scanFile('ornek.tsx', sample).unwrapped.map((u) => u.text);
    // Eski kural: Türkçe harfli metin ya da metin özniteliğindeki büyük harfli tek sözcük.
    expect(texts).toEqual(['Not', 'Adsız', 'KDV', 'adet', 'GG.AA.YYYY', 'E-posta', 'https://… ya da /menu']);
  });

  it('geniş kip: JSX çocuğu, görünür öznitelik ve t()\'siz tx sabiti sayılır; kimlik, sınıf, adres, biçim dizgisi, kısaltma sayılmaz', () => {
    const texts = scanFile('ornek.tsx', sample, { wide: true }).unwrapped.map((u) => u.text);
    expect(texts).toEqual(['Kapat', 'Gider ekle', 'Tutar', 'Not', 'Adsız', '‹tx sabiti› DURUM[kod]', 'KDV', 'adet', 'GG.AA.YYYY', 'E-posta', 'https://… ya da /menu']);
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
    // Kutu etiketi ve anahtar düğmesi pikselle kayar; ortalama yüzdesi yön değiştirmez.
    expect(flipDeclaration('transform', 'translate(14px, -9px) scale(0.75)')).toEqual(['transform', 'translate(-14px, -9px) scale(0.75)']);
    expect(flipDeclaration('transform', 'translateX(-20px)')).toEqual(['transform', 'translateX(20px)']);
    expect(flipDeclaration('transform', 'translate(-50%, -50%)')).toEqual(['transform', 'translate(-50%, -50%)']);
    expect(flipDeclaration('transform-origin', 'top left')).toEqual(['transform-origin', 'top right']);
  });

  it('Arapçada artı ve eksi sayının başında, Latin adlar kendi yönünde kalır', async () => {
    await setLanguage('ar', { remember: false });
    // Tutarın yön işareti önce, eksi ondan sonra gelir; Intl'in kendi eksisiyle aynı sıra.
    expect(withSign('−', fmtMoney(9_800))).toMatch(/^\u200f\u200e−98/u);
    expect(fmtMoney(-9_800)).toMatch(/^\u200f\u200e-98/u);
    expect(withSign('', fmtMoney(9_800))).toBe(fmtMoney(9_800));
    expect(signMark('+')).toBe('\u200e+');
    expect(fmtPct(-4)).toMatch(/^\u200e-4/u);
    expect(t('Fark {tutar}', { tutar: 'Ayşe' })).toContain('\u2068Ayşe\u2069');
    await setLanguage('tr', { remember: false });
    expect(withSign('−', '₺98,00')).toBe('−₺98,00');
    expect(t('Fark {tutar}', { tutar: 'Ayşe' })).toBe('Fark Ayşe');
  });
});
