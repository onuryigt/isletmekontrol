/** Müşteri kartının tipleri ve istek gövdesi (docs/sozlesme/musteri-karti.md). Tutarlar kuruştur. */
import { tx } from '../../../../i18n';
import type { OrderType } from '../../../../lib/posOps';
import { validateTaxId } from '../../../../lib/taxId';
import type { Address } from '../../../pos/delivery/types';

export interface CustomerType { id: string; name: string; sortOrder: number; customers: number }
export interface CustomerTypes { types: CustomerType[]; freeTexts: { name: string; customers: number }[] }
export interface CustomerTax { taxId: string; kind?: 'VKN' | 'TCKN'; title?: string; firstName?: string; lastName?: string; taxOffice?: string; city?: string; district?: string; address?: string; email?: string }
export interface CardLinks { typeId?: string | null; party?: { id: string; name: string } | null; member?: { id: string; name: string; code: string } | null; hasTax?: boolean }
export interface CardCustomer extends CardLinks {
  id: string; name: string; kind: string; typeId: string | null; createdAt: string; phone: string;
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

export const TAX_FIELDS = ['title', 'firstName', 'lastName', 'taxOffice', 'city', 'district', 'address', 'email'] as const;
export type TaxDraft = Record<'taxId' | (typeof TAX_FIELDS)[number], string>;
export const TAX_LABEL: Record<keyof TaxDraft, string> = {
  taxId: tx('Vergi ya da T.C. kimlik numarası'), title: tx('Şirket unvanı'), firstName: tx('Ad'), lastName: tx('Soyad'), taxOffice: tx('Vergi dairesi'),
  city: tx('İl'), district: tx('İlçe'), address: tx('Fatura adresi'), email: tx('E-posta'),
};
export const TAX_MAX: Record<keyof TaxDraft, number> = { taxId: 40, title: 140, firstName: 60, lastName: 60, taxOffice: 100, city: 80, district: 80, address: 400, email: 254 };
export const taxDraft = (x: CustomerTax | null): TaxDraft =>
  ({ taxId: x?.taxId ?? '', ...Object.fromEntries(TAX_FIELDS.map((k) => [k, x?.[k] ?? ''])) }) as TaxDraft;

export interface CardDraft {
  name: string; phone: string;
  /** "t:<tür kimliği>" ya da "k:<serbest metin>". */
  type: string;
  tax: TaxDraft; partyId: string | null; memberId: string | null;
}
export const cardDraft = (c: CardCustomer): CardDraft => ({
  name: c.name, phone: c.phone, type: c.typeId ? 't:' + c.typeId : 'k:' + c.kind, tax: taxDraft(c.tax), partyId: c.party?.id ?? null, memberId: c.memberLinked ? (c.member?.id ?? null) : null,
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
  if (x.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.email.trim())) e.email = tx('Geçerli bir e-posta adresi yazın.');
  return e;
}

/** Fatura bilgisi bütün olarak yazılır: boş alan ve öteki kimlik türünün adı gönderilmez. */
function taxBody(x: TaxDraft) {
  if (taxEmpty(x)) return null;
  const id = validateTaxId(x.taxId);
  const skip: readonly string[] = id.ok && id.kind === 'TCKN' ? ['title'] : ['firstName', 'lastName'];
  return { taxId: id.ok ? id.value : x.taxId.trim(), ...Object.fromEntries(TAX_FIELDS.filter((k) => !skip.includes(k) && x[k].trim()).map((k) => [k, x[k].trim()])) };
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
  return body;
}
