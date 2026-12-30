/**
 * Ekrana giden satış raporunun sabit yazıları istek dilinde: rapor adı ve
 * açıklaması, sütun, kart, bölüm ve grafik adları, notlar. Satır değerleri
 * (ürün, şube, kategori adı) kayıttaki gibi kalır; ekran bazı satırları
 * Türkçe adından tanır. Personel demografisinin grup adları raporun kendisinindir, çevrilir.
 *
 * Dışa aktarım kendi yazılarını `report-export.ts` içinde çevirir.
 */
import { lookup, t as tr, translateText, type Lang } from '../i18n/dictionary';
import type { CatalogEntry, Card, Col, ReportResult, Row } from './sales-depth.service';

/** Yazılarını panel kendi sözlüğünden çevirdiği raporlar (`reportTexts.ts`); Türkçe adla tanıdığı için dokunulmaz. */
const PANEL_TRANSLATES = new Set(['menu-engineering', 'branch-sell-counts', 'branch-count-diff', 'branch-vat', 'branch-invoices']);

/** Yalnız kasa özetinin (`register`) panelde Türkçe adından tanınıp çevrilen bölümleri. */
const PANEL_SECTIONS = new Set(['KDV dökümü', 'Sebebe göre iptal ve iade']);

/** Değeri kayıttan değil sabit listeden gelen sütunlar (fiş ve ödeme durumu, ödeme tipi, satış türü, mutfak). */
export const FIXED_VALUES = new Set(['status', 'saleStatus', 'state', 'method', 'orderType', 'kitchen']);

/** Sabit adın istek dilindeki karşılığı; sözlükte yoksa null. */
export const fixedValue = (lang: Lang, v: string): string | null => (lang === 'tr' ? null : (lookup(lang, v) ?? null));

function valueLabels(lang: Lang, tables: { columns: Col[]; rows: Row[] }[]): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const { columns, rows } of tables)
    for (const { key } of columns.filter((c) => FIXED_VALUES.has(c.key)))
      for (const v of new Set(rows.map((r) => r[key]))) {
        const text = typeof v === 'string' ? fixedValue(lang, v) : null;
        if (text) out[v as string] = text;
      }
  return Object.keys(out).length ? out : null;
}

/** "KDV %10", "Matrah %20" gibi oranlı sütun adı; oranlı değilse null. */
export function rateLabel(lang: Lang, label: string): string | null {
  if (lang === 'tr') return null;
  const rate = /^(KDV|Matrah) %(\d+(?:[.,]\d+)?)?$/.exec(label);
  return rate && `${lookup(lang, rate[1]!) ?? rate[1]} ${rate[2] ?? ''}%`;
}

export function screenEntry(entry: CatalogEntry, lang: Lang): CatalogEntry {
  if (lang === 'tr') return entry;
  const group = translateText(lang, entry.group);
  if (PANEL_TRANSLATES.has(entry.slug)) return { ...entry, group };
  return { ...entry, group, title: translateText(lang, entry.title), description: translateText(lang, entry.description) };
}

/** Raporun kendi grup adı ("18 altı", "Kadın (gizli)"); kayıttan gelen ad sözlükte yoksa aynen kalır. */
export function groupName(lang: Lang, text: string): string {
  if (lang === 'tr') return text;
  const hidden = /^(.+) \(gizli\)$/.exec(text);
  return hidden ? `${lookup(lang, hidden[1]!) ?? hidden[1]} (${lookup(lang, 'Gizli') ?? 'gizli'})` : (lookup(lang, text) ?? text);
}

export function screenReport<T extends ReportResult & { slug: string; title: string; description: string }>(res: T, lang: Lang): T {
  if (lang === 'tr' || PANEL_TRANSLATES.has(res.slug)) return res;
  // Kısa adlar yalnız birebir aranır: şablon geri okuması "Fiş başı" gibi bir adı başka cümleye benzetir.
  const name = (s: string) => lookup(lang, s) ?? s;
  const text = (s: string) => translateText(lang, s);
  // Gün sütunu: "2026-12-29 Salı", "2026-12-29 (14:00 itibarıyla)".
  const label = (s: string): string => {
    const until = /^(.+) \((\d{2}:\d{2}) itibarıyla\)$/.exec(s);
    if (until) return tr(lang, '{gun} ({saat} itibarıyla)', { gun: label(until[1]!), saat: until[2]! });
    const rate = rateLabel(lang, s);
    if (rate) return rate;
    // "Fiş (2026-12-29)", "Tutar (2026-12-01 / 2026-12-07)", "Diğer (4)": ayraç içi tarih ya da sayıdır.
    const dated = /^(.+) \(([\d\s/–-]+)\)$/.exec(s);
    if (dated) return `${name(dated[1]!)} (${dated[2]})`;
    const day = /^(\d{4}-\d{2}-\d{2}) (\S+)$/.exec(s);
    return day ? `${day[1]} ${name(day[2]!)}` : name(s);
  };
  // `b_` ile başlayan sütunun adı veridir (gün, ürün, personel).
  const cols = (list: Col[]) => list.map((c) => (c.key.startsWith('b_') ? c : { ...c, label: label(c.label) }));
  const card = (c: Card): Card => ({ ...c, label: label(c.label), ...(c.hint ? { hint: text(c.hint) } : {}) });
  // Seri adı ürün ya da kanal adı da olabilir: yalnız raporun kendi sütun ve kart adı çevrilir.
  const values = valueLabels(lang, [res, ...(res.sections ?? [])]);
  const own = new Set([...res.columns.filter((c) => !c.key.startsWith('b_')).map((c) => c.label), ...(res.cards ?? []).map((c) => c.label)]);
  return {
    ...res,
    title: name(res.title),
    description: text(res.description),
    columns: cols(res.columns),
    ...(values ? { valueLabels: values } : {}),
    ...(res.slug === 'staff-demographics' ? { rows: res.rows.map((r) => ({ ...r, dimension: groupName(lang, String(r.dimension)), group: groupName(lang, String(r.group)) })) } : {}),
    ...(res.cards ? { cards: res.cards.map(card) } : {}),
    ...(res.notes ? { notes: res.notes.map(text) } : {}),
    ...(res.basis ? { basis: text(res.basis) } : {}),
    ...(res.costInfo ? { costInfo: { ...res.costInfo, text: text(res.costInfo.text) } } : {}),
    ...(res.sections ? { sections: res.sections.map((s) => (res.slug === 'register' && PANEL_SECTIONS.has(s.title) ? s : { ...s, title: text(s.title), columns: cols(s.columns) })) } : {}),
    ...(res.chart ? { chart: { ...res.chart, series: res.chart.series.map((s) => (own.has(s.name) ? { ...s, name: name(s.name) } : s)) } } : {}),
  };
}
