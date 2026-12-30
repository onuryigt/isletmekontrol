/**
 * Açık satış raporunun modele gidecek hâli. Veritabanına dokunmaz.
 *
 * Metin sütunları varsayılan olarak gizlenir: yerine @1, @2 gibi imler gider,
 * yanıttaki imler sunucuda gerçek adla değiştirilir. Yalnız kişi adı ya da elle
 * yazılmış not taşımayan sütunlar açık gider. Rapora sonradan eklenen bir sütun
 * bu listeye yazılmadıkça gizli kalır.
 */
import { labelText } from '../i18n/label-text';
import { PAYMENT_LABEL } from '../sales/normalized';
import type { Card, Col, ColKind, Row, Section } from '../sales/sales-depth.service';

const MAX_ROWS = 80;
const SECTION_ROWS = 30;
const MAX_CHARS = 40_000;

const OPEN_KEYS = new Set([
  'day', 'previousDay', 'at', 'opened', 'closed', 'last', 'week', 'period', 'hour', 'rate', 'rates', 'branch', 'business', 'name', 'product', 'category', 'group', 'option', 'type',
  'menu', 'slot', 'component', 'method', 'channel', 'orderType', 'section', 'unit', 'coverage', 'costStatus', 'kitchen', 'state', 'status', 'saleStatus', 'dimension', 'mode', 'limits', 'alert', 'compare',
]);
/** `label` sütunu kırılıma göre kişi, sebep ya da ürün olur; açık giden başlıklar. */
const OPEN_LABELS = new Set(['Kaynak', 'Saat', 'Gün', 'Kırılım', 'Şube', 'Kanal', 'Bölüm', 'Ödeme', 'Ödeme kaynağı', 'Banka', 'Kategori', 'Ürün', 'Kalem', 'Satış türü', 'Tür', 'İş günü', 'Platform / kanal', 'Rapor grubu', 'KDV oranı']);
/** Yorumda işe yaramayan kimlikler hiç gitmez. */
const DROPPED = new Set(['receipt', 'code', 'authCode', 'reference', 'terminal', 'batch', 'card']);

/** Ödeme adını kasa elle yazabilir ("Veresiye Ahmet"): yalnız bilinen yöntem adları açık gider. */
const METHOD_NAMES = Object.values(PAYMENT_LABEL);
/** Rapor satırı yöntemin adını soranın dilinde taşıyabilir. */
const knownMethod = (name: string) => METHOD_NAMES.some((m) => m === name || labelText(m) === name);
const isPaymentName = (c: Col, row: Row) => c.key === 'label' && (c.label === 'Ödeme' || row.section === 'Ödeme tipi');

const openColumn = (c: Col) => OPEN_KEYS.has(c.key) || (c.key === 'label' && OPEN_LABELS.has(c.label)) || c.label === 'Neden';
const open = (c: Col, row: Row) => (isPaymentName(c, row) ? knownMethod(String(row[c.key])) : openColumn(c));
const isEmpty = (v: unknown) => v === null || v === undefined || v === '';

export interface CommentInput {
  title: string;
  range?: { fromDay: string; toDay: string };
  currency: string | null;
  columns: Col[];
  rows: Row[];
  totals?: Row | null;
  cards?: Card[];
  sections?: Section[];
  notes?: string[];
  count?: number;
  branchCount: number;
  /** Seçili süzgeçlerin adları; değerleri (kişi, arama metni) gitmez. */
  filters: string[];
}

export function commentContext(r: CommentInput) {
  const names: string[] = [];
  const marks = new Map<string, string>();
  const hide = (v: string) => {
    let mark = marks.get(v);
    if (!mark) marks.set(v, (mark = `@${names.push(v)}`));
    return mark;
  };
  const value = (kind: ColKind, v: unknown) => {
    if (isEmpty(v) || typeof v === 'boolean') return v ?? null;
    return kind === 'money' ? Math.round(Number(v)) / 100 : Number(v);
  };
  const table = (columns: Col[], rows: Row[]) => {
    const shown = columns.filter((c) => !DROPPED.has(c.key));
    const cell = (c: Col, row: Row) => {
      const kind = c.kind === 'rowkind' ? ((row._kind as ColKind | undefined) ?? 'number') : c.kind;
      const v = row[c.key];
      if (kind !== 'text') return value(kind, v);
      return isEmpty(v) ? null : open(c, row) ? String(v) : hide(String(v));
    };
    return { sutunlar: shown.map((c) => c.label), satirlar: rows.map((row) => shown.map((c) => cell(c, row))) };
  };

  const total = Math.max(r.count ?? 0, r.rows.length);
  let used = Math.min(MAX_ROWS, r.rows.length);
  const main = table(r.columns, r.rows.slice(0, used));
  const sections = (r.sections ?? []).map((s) => ({ baslik: s.title, ...table(s.columns, s.rows.slice(0, SECTION_ROWS)) }));
  const totals = r.totals
    // Sütun sırasıyla: aynı adlı iki şubenin toplamı birbirini ezmez.
    ? r.columns.filter((c) => !DROPPED.has(c.key)).map((c) => (c.kind === 'text' || c.kind === 'rowkind' ? null : value(c.kind, r.totals![c.key])))
    : null;
  // Kart, açıklama ve not cümle içinde ad taşıyabilir: gizlenen her ad orada da değişir.
  const cards = (r.cards ?? []).map((c) => ({ ad: c.label, deger: c.kind === 'text' ? (isEmpty(c.value) ? null : hide(String(c.value))) : value(c.kind, c.value), ...(c.hint ? { aciklama: c.hint } : {}) }));
  // Tek geçiş ve tam ad: masa adı "12" cümledeki "123 fiş" sayısını, bir im de öbürünü bozmaz.
  const swept = [...marks.keys()].filter((name) => name.trim().length > 1 && /\p{L}/u.test(name)).sort((a, b) => b.length - a.length);
  const pattern = swept.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${swept.map((name) => name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'gu') : null;
  const sweep = (text: string) => (pattern ? text.replace(pattern, (name) => marks.get(name) ?? name) : text);
  const context = {
    rapor: r.title,
    donem: r.range ? { ilkGun: r.range.fromDay, sonGun: r.range.toDay } : null,
    paraBirimi: r.currency,
    subeSayisi: r.branchCount,
    secilenSuzgecler: r.filters,
    satirSayisi: total,
    gonderilenSatir: used,
    toplam: totals,
    ozet: cards.map((c) => ('aciklama' in c ? { ...c, aciklama: sweep(c.aciklama!) } : c)),
    ...main,
    bolumler: sections,
    notlar: (r.notes ?? []).map(sweep),
  };
  // Çok sütunlu rapor sağlayıcının sınırına sığana kadar kısalır; model kaç satır gördüğünü bilir.
  while (used > 1 && JSON.stringify(context).length > MAX_CHARS) {
    used = Math.floor(used / 2);
    context.satirlar = context.satirlar.slice(0, used);
    context.gonderilenSatir = used;
  }
  return {
    context,
    rowsUsed: used,
    rowCount: total,
    /** Yanıttaki imleri gerçek adla değiştirir; bilinmeyen im olduğu gibi kalır. */
    reveal: (text: string) => text.replace(/@(\d+)/g, (m, n) => names[Number(n) - 1] ?? m),
  };
}
