/** Müşteri kartının tipleri ve istek gövdesi (docs/sozlesme/musteri-karti.md). Tutarlar kuruştur. */
import { tx } from '../../../../i18n';
import type { OrderType } from '../../../../lib/posOps';
import { searchKey } from '../../../../lib/searchKey';
import { validateTaxId } from '../../../../lib/taxId';
import type { Address } from '../../../pos/delivery/types';

export interface CustomerType { id: string; name: string; sortOrder: number; customers: number }
/** `results`: sunucu türlerin sonucunu verir ve kullanıcı görebilir. */
export interface CustomerTypes { types: CustomerType[]; freeTexts: { name: string; customers: number }[]; results?: boolean }
/** `typeId` boşsa türü olmayan müşteriler; iki dönemde de gelmeyen tür listede yoktur. */
export interface TypeResults { days: number; currency: string; types: { typeId: string | null; came: number; cameBefore: number; gone: number; orders: number; spend: number; spendBefore: number }[] }
export interface CustomerTax { taxId: string; kind?: 'VKN' | 'TCKN'; title?: string; firstName?: string; lastName?: string; taxOffice?: string; city?: string; district?: string; address?: string; email?: string }
export type Gender = 'FEMALE' | 'MALE';
export interface Extra { label: string; value: string }
export const GENDER_TEXT: Record<Gender, string> = { FEMALE: tx('Kadın|cinsiyet'), MALE: tx('Erkek|cinsiyet') };
export const MAX_EXTRA = 10;
export const MAX_TAXES = 9;
export interface CardLinks { code?: string | null; typeId?: string | null; party?: { id: string; name: string } | null; member?: { id: string; name: string; code: string } | null; hasTax?: boolean }
export interface CardCustomer extends CardLinks {
  id: string; name: string; kind: string; typeId: string | null; createdAt: string; phone: string;
  /** Eski sunucu bunları ve müşteri kodunu döndürmez; o zaman ekranda da çıkmaz. */
  email?: string | null; gender?: Gender | null; extra?: Extra[];
  /** Ana kayıt dışındaki fatura bilgileri. Eski sunucuda alan yoktur; görme yetkisi yoksa null gelir, `taxCount` kaç kayıt olduğunu söyler. */
  taxes?: ({ label: string } & CustomerTax)[] | null; taxCount?: number;
  /** Müşterinin türüne ya da üyesine tanımlanmış açık kampanyalar. */
  promotions?: { id: string; name: string }[];
  tax: CustomerTax | null; billing: ({ source: 'CUSTOMER' | 'PARTY' } & CustomerTax) | null; memberLinked: boolean; addresses: Address[];
}
export interface CardOrder {
  ticketId: string; number: number; at: string; closedAt: string | null; orderType: OrderType; channel: string | null; status: string;
  total: number; refunded: number; net: number; deliveryId: string | null; deliveryStatus: string | null; paymentChannel: string | null;
  items: { name: string; quantity: number; total: number }[];
}
export interface CustomerCard {
  customer: CardCustomer;
  stats: { orders: number; total: number; refunded: number; average: number | null; cancelled: number; open: number; refundedOrders: number; firstAt: string | null; lastAt: string | null };
  history: { page: number; pageSize: number; count: number; orders: CardOrder[] };
}
/** Tahmini maliyet; `state` OK değilse (stok kapalı, yetki yok) tutarlar boştur. */
export interface CustomerCost { state: string; text: string; cost: number | null; base: number | null; grossProfit: number | null; margin: number | null; covered: number; lines: number }

export const TAX_FIELDS = ['title', 'firstName', 'lastName', 'taxOffice', 'city', 'district', 'address', 'email'] as const;
export type TaxDraft = Record<'taxId' | (typeof TAX_FIELDS)[number], string>;
export const TAX_LABEL: Record<keyof TaxDraft, string> = {
  taxId: tx('Vergi ya da T.C. kimlik numarası'), title: tx('Şirket unvanı'), firstName: tx('Ad|kişi'), lastName: tx('Soyad'), taxOffice: tx('Vergi dairesi'),
  city: tx('İl'), district: tx('İlçe'), address: tx('Fatura adresi'), email: tx('E-posta'),
};
export const TAX_MAX: Record<keyof TaxDraft, number> = { taxId: 40, title: 140, firstName: 60, lastName: 60, taxOffice: 100, city: 80, district: 80, address: 400, email: 254 };
export const taxDraft = (x: CustomerTax | null): TaxDraft =>
  ({ taxId: x?.taxId ?? '', ...Object.fromEntries(TAX_FIELDS.map((k) => [k, x?.[k] ?? ''])) }) as TaxDraft;

export interface TaxEntryDraft { label: string; tax: TaxDraft }
export interface CardDraft {
  name: string; phone: string;
  /** "t:<tür kimliği>" ya da "k:<serbest metin>". */
  type: string;
  tax: TaxDraft; partyId: string | null; memberId: string | null;
  code: string; email: string; gender: Gender | ''; extra: Extra[]; taxes: TaxEntryDraft[];
}
export const cardDraft = (c: CardCustomer): CardDraft => ({
  name: c.name, phone: c.phone, type: c.typeId ? 't:' + c.typeId : 'k:' + c.kind, tax: taxDraft(c.tax), partyId: c.party?.id ?? null, memberId: c.memberLinked ? (c.member?.id ?? null) : null,
  code: c.code ?? '', email: c.email ?? '', gender: c.gender ?? '', extra: c.extra ?? [],
  taxes: (c.taxes ?? []).map((x) => ({ label: x.label, tax: taxDraft(x) })),
});

const digits = (v: string) => v.replace(/\D/g, '');
export const taxEmpty = (x: TaxDraft) => Object.values(x).every((v) => !v.trim());

/** Fatura bilgisinin alan hataları; hepsi boşsa bilgi kaldırılır, hata yoktur. */
export function taxErrors(x: TaxDraft): Partial<Record<keyof TaxDraft, string>> {
  if (taxEmpty(x)) return {};
  const id = validateTaxId(x.taxId);
  if (!id.ok) return { taxId: id.message };
  const e: Partial<Record<keyof TaxDraft, string>> = {};
  for (const k of id.kind === 'VKN' ? (['title'] as const) : (['firstName', 'lastName'] as const)) if (!x[k].trim()) e[k] = tx('Bu alan gerekli.');
  if (x.email.trim() && !EMAIL.test(x.email.trim())) e.email = tx('Geçerli bir e-posta adresi yazın.');
  return e;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const extraBody = (rows: Extra[]) => rows.map((r) => ({ label: r.label.trim(), value: r.value.trim() })).filter((r) => r.label || r.value);
/** Ek bilgilerin hataları; ek alanlarda anahtar satırın sırasıdır. */
export function detailErrors(d: Pick<CardDraft, 'code' | 'email' | 'extra'>): Record<string, string> {
  const e: Record<string, string> = {};
  if (d.code.trim() && !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,29}$/.test(d.code.trim())) e.code = tx('Yalnız İngilizce harf, rakam, nokta, tire ve eğik çizgi kullanın.');
  if (d.email.trim() && !EMAIL.test(d.email.trim())) e.email = tx('Geçerli bir e-posta adresi yazın.');
  const seen = new Set<string>();
  d.extra.forEach((r, i) => {
    const label = searchKey(r.label);
    if (!label !== !r.value.trim()) e[`extra.${i}`] = tx('Alanın adını ve değerini birlikte yazın.');
    else if (label && seen.has(label)) e[`extra.${i}`] = tx('Bu ad yukarıda var.');
    if (label) seen.add(label);
  });
  return e;
}

/** Fatura bilgisi bütün olarak yazılır: boş alan ve öteki kimlik türünün adı gönderilmez. */
function taxBody(x: TaxDraft) {
  if (taxEmpty(x)) return null;
  const id = validateTaxId(x.taxId);
  const skip: readonly string[] = id.ok && id.kind === 'TCKN' ? ['title'] : ['firstName', 'lastName'];
  return { taxId: id.ok ? id.value : x.taxId.trim(), ...Object.fromEntries(TAX_FIELDS.filter((k) => !skip.includes(k) && x[k].trim()).map((k) => [k, x[k].trim()])) };
}

const entryEmpty = (x: TaxEntryDraft) => !x.label.trim() && taxEmpty(x.tax);
/** Ek fatura kayıtlarının hataları, satır sırasıyla. Bütünüyle boş satır gönderilmez, hata da vermez. */
export function taxesErrors(rows: TaxEntryDraft[]): Partial<Record<'label' | keyof TaxDraft, string>>[] {
  const seen = new Set<string>();
  return rows.map((x) => {
    if (entryEmpty(x)) return {};
    const label = searchKey(x.label);
    const e: Partial<Record<'label' | keyof TaxDraft, string>> = taxEmpty(x.tax) ? { taxId: tx('Bu alan gerekli.') } : taxErrors(x.tax);
    if (!label) e.label = tx('Bu alan gerekli.');
    else if (seen.has(label)) e.label = tx('Bu ad yukarıda var.');
    seen.add(label);
    return e;
  });
}
const taxesBody = (rows: TaxEntryDraft[]) => rows.filter((x) => !entryEmpty(x)).map((x) => ({ label: x.label.trim(), ...taxBody(x.tax) }));

/** Ek kaydı ana kayıt yapar; eski ana kayıt unvanıyla ek kayıtlara geçer. */
export function makeMain(d: CardDraft, i: number): Pick<CardDraft, 'tax' | 'taxes'> {
  const old = d.tax;
  const name = (old.title.trim() || [old.firstName.trim(), old.lastName.trim()].filter(Boolean).join(' ') || old.taxId.trim()).slice(0, 40).trim();
  return { tax: d.taxes[i].tax, taxes: d.taxes.flatMap((x, j) => (j !== i ? [x] : taxEmpty(old) ? [] : [{ label: name, tax: old }])) };
}

/** Yalnız değişen alanlar: başka ekranda bu arada yapılan değişiklik ezilmez. */
export function cardChanges(before: CardDraft, d: CardDraft): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (d.name.trim() !== before.name) body.name = d.name.trim();
  if (digits(d.phone) !== digits(before.phone)) body.phone = d.phone.trim();
  if (d.type !== before.type) body[d.type.startsWith('t:') ? 'typeId' : 'kind'] = d.type.slice(2);
  if (JSON.stringify(taxBody(d.tax)) !== JSON.stringify(taxBody(before.tax))) body.tax = taxBody(d.tax);
  if (d.partyId !== before.partyId) body.partyId = d.partyId;
  if (d.memberId !== before.memberId) body.memberId = d.memberId;
  if (d.code.trim().toUpperCase() !== before.code) body.code = d.code.trim() || null;
  if (d.email.trim().toLowerCase() !== before.email) body.email = d.email.trim() || null;
  if (d.gender !== before.gender) body.gender = d.gender || null;
  if (JSON.stringify(extraBody(d.extra)) !== JSON.stringify(extraBody(before.extra))) body.extra = extraBody(d.extra);
  if (JSON.stringify(taxesBody(d.taxes)) !== JSON.stringify(taxesBody(before.taxes))) body.taxes = taxesBody(d.taxes);
  return body;
}
