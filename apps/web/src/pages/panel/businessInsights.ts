/** İşletme özetleri: vergi numarası denetimi, fatura bilgisi tamlığı, ekip ve şube sayıları. */
import type { Branch, Business, Member } from '../../api/types';
import { t as translate } from '../../i18n';

const digits = (s: string) => s.split('').map(Number);

/** 10 haneli vergi kimlik numarası (VKN) kontrol hanesi. */
export function isValidVkn(v: string): boolean {
  if (!/^\d{10}$/.test(v)) return false;
  const d = digits(v);
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const tmp = (d[i] + 10 - (i + 1)) % 10;
    sum += tmp === 9 ? 9 : (tmp * 2 ** (10 - (i + 1))) % 9;
  }
  return (10 - (sum % 10)) % 10 === d[9];
}

/** 11 haneli T.C. kimlik numarası (şahıs şirketlerinde vergi numarası yerine) kontrol haneleri. */
export function isValidTckn(v: string): boolean {
  if (!/^[1-9]\d{10}$/.test(v)) return false;
  const d = digits(v);
  const odd = d[0] + d[2] + d[4] + d[6] + d[8];
  const even = d[1] + d[3] + d[5] + d[7];
  const tenth = (((odd * 7 - even) % 10) + 10) % 10;
  const eleventh = d.slice(0, 10).reduce((a, b) => a + b, 0) % 10;
  return d[9] === tenth && d[10] === eleventh;
}

/** Vergi numarası alanı için uyarı; boşsa ya da geçerliyse null. */
export function taxNumberProblem(v: string): string | null {
  const t = v.trim();
  if (!t) return null;
  if (!/^\d+$/.test(t)) return translate('Yalnız rakam girin.');
  if (t.length === 10) return isValidVkn(t) ? null : translate('Bu vergi numarası geçerli görünmüyor; rakamları kontrol edin.');
  if (t.length === 11) return isValidTckn(t) ? null : translate('Bu T.C. kimlik numarası geçerli görünmüyor; rakamları kontrol edin.');
  return translate('Vergi numarası 10, T.C. kimlik numarası 11 hanelidir.');
}

export interface InvoiceCheck {
  label: string;
  done: boolean;
}

type InvoiceFields = Pick<Business, 'legalName' | 'taxOffice' | 'taxNumber' | 'country'>;

/** Faturada gereken işletme bilgileri. Vergi dairesi ve numara denetimi Türkiye'ye göredir. */
export function invoiceReadiness(b: InvoiceFields): InvoiceCheck[] {
  if (b.country && b.country !== 'TR') {
    return [
      { label: translate('Ticari unvan'), done: !!b.legalName?.trim() },
      { label: translate('Vergi numarası'), done: !!b.taxNumber?.trim() },
    ];
  }
  return [
    { label: translate('Ticari unvan'), done: !!b.legalName?.trim() },
    { label: translate('Vergi dairesi'), done: !!b.taxOffice?.trim() },
    { label: translate('Vergi numarası'), done: !!b.taxNumber?.trim() && !taxNumberProblem(b.taxNumber) },
  ];
}

export const invoiceReady = (b: InvoiceFields) => invoiceReadiness(b).every((c) => c.done);

/** İşletmede çalışan (sahip dışındaki, etkin) kişi sayısı: işletmeye ya da şubelerinden birine bağlı olanlar. */
export function businessStaff(businessId: string, branches: Pick<Branch, 'id' | 'businessId'>[], members: Member[]): number {
  const ids = new Set(branches.filter((b) => b.businessId === businessId).map((b) => b.id));
  return members.filter((m) => m.status === 'ACTIVE' && !m.role.isOwner && m.units.some((u) => u.businessId === businessId || (u.branchId && ids.has(u.branchId)))).length;
}
