/**
 * Finans listelerinin ortak görünüm yardımcıları: bağlantıyla açılan hazır
 * görünümler (ör. "Alış faturaları"), etiket listesinde arama ve yön süzgeci,
 * cari listesinde sütun sıralaması. Hepsi saf işlevdir; sayfalar ve testler
 * aynı kuralları kullanır.
 */
import type { InvoiceKind, Party, PartyRole } from '../../../lib/ledger';
import { t as translate } from '../../../i18n';

/** Bağlantıdaki `tur` değerleri: kısa Türkçe adlar da, sunucu anahtarları da kabul edilir. */
const KIND_ALIASES: Record<string, InvoiceKind> = {
  satis: 'SALES',
  alis: 'PURCHASE',
  odeme: 'PAYMENT',
  tahsilat: 'COLLECTION',
  irsaliye: 'DISPATCH',
  SALES: 'SALES',
  PURCHASE: 'PURCHASE',
  PAYMENT: 'PAYMENT',
  COLLECTION: 'COLLECTION',
  DISPATCH: 'DISPATCH',
};

/** Bağlantıdaki tür değerini belge türüne çevirir; tanınmayan değer süzgeçsiz demektir. */
export function kindFromParam(raw: string | null): InvoiceKind | '' {
  return (raw && KIND_ALIASES[raw]) || '';
}

/** Belge türüne göre listenin başlığı ve açıklaması. */
export function invoiceListCopy(kind: InvoiceKind | ''): { title: string; subtitle: string } {
  switch (kind) {
    case 'SALES':
      return { title: translate('Satış faturaları'), subtitle: translate('Müşteri işletmelere ve şubelere kesilen gelir faturaları. Onaylanınca alacak bakiyesine yazılır.') };
    case 'PURCHASE':
      return { title: translate('Alış faturaları'), subtitle: translate('Tedarikçilerden gelen gider faturaları. Onaylanınca borç bakiyesine ve stoğa yazılır.') };
    case 'PAYMENT':
      return { title: translate('Ödemeler'), subtitle: translate('Tedarikçilere yapılan ödemeler. Onaylanınca borç bakiyesinden düşer.') };
    case 'COLLECTION':
      return { title: translate('Tahsilatlar'), subtitle: translate('Müşteri işletmelerden alınan tahsilatlar. Onaylanınca alacak bakiyesinden düşer.') };
    case 'DISPATCH':
      return { title: translate('İrsaliyeler'), subtitle: translate('Mal teslim belgeleri. Cari bakiyeyi etkilemez.') };
    default:
      return { title: translate('Faturalar'), subtitle: translate('Gelir ve gider faturaları, irsaliyeler, ödemeler ve tahsilatlar. Belge onaylanınca cari bakiyeyi etkiler.') };
  }
}

/** Fatura listesine hazır süzgeçle giden yol (ör. bir etiketin ya da carinin belgeleri). */
export function invoicesPath(f: { tur?: InvoiceKind | ''; etiket?: string; cari?: string; durum?: string } = {}): string {
  const q = new URLSearchParams();
  if (f.tur) q.set('tur', f.tur);
  if (f.durum) q.set('durum', f.durum);
  if (f.etiket) q.set('etiket', f.etiket);
  if (f.cari) q.set('cari', f.cari);
  const s = q.toString();
  return `/panel/finans/faturalar${s ? `?${s}` : ''}`;
}

/** Cari listesinden ilgili KDV raporu sekmesine giden yol. */
export const vatReportPath = (role: PartyRole) => `/panel/finans/kdv-raporlari?sekme=${role === 'SUPPLIER' ? 'tedarikci' : 'musteri'}`;

/** Büyük-küçük harf ve Türkçe harf farkını gözetmeyen arama anahtarı. */
export const searchKey = (s: string) => s.toLocaleLowerCase('tr-TR').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').trim();

export type TagDirectionFilter = '' | 'INCOME' | 'EXPENSE';

/**
 * Etiketleri ada ve yöne göre süzer. "Gelir ve gider" yönlü etiket iki yönde de
 * kullanılabildiği için gelir ya da gider süzgecinde de görünür.
 */
export function filterTags<T extends { name: string; direction: 'BOTH' | 'INCOME' | 'EXPENSE' }>(items: T[], q: string, direction: TagDirectionFilter): T[] {
  const key = searchKey(q);
  return items.filter((t) => (!direction || t.direction === direction || t.direction === 'BOTH') && (!key || searchKey(t.name).includes(key)));
}

export type PartySortKey = 'name' | 'balance' | 'overdue' | 'lastDocument';
export type SortDir = 'asc' | 'desc';

/** Cari kartları sıralar; bakiye ve vade tutarı cari türüne göre (borç ya da alacak) alınır. */
export function sortParties(items: Party[], role: PartyRole, key: PartySortKey, dir: SortDir): Party[] {
  const balance = (p: Party) => (role === 'SUPPLIER' ? p.payable : p.receivable);
  const overdue = (p: Party) => (role === 'SUPPLIER' ? p.overduePayable : p.overdueReceivable);
  const sign = dir === 'asc' ? 1 : -1;
  const cmp = (a: Party, b: Party): number => {
    if (key === 'name') return a.name.localeCompare(b.name, 'tr-TR');
    if (key === 'balance') return balance(a) - balance(b);
    if (key === 'overdue') return overdue(a) - overdue(b);
    // Belgesi olmayan kartlar yönden bağımsız olarak sona kalır.
    if (!a.lastDocumentDate || !b.lastDocumentDate) return 0;
    return a.lastDocumentDate.localeCompare(b.lastDocumentDate);
  };
  return [...items].sort((a, b) => {
    if (key === 'lastDocument' && !a.lastDocumentDate !== !b.lastDocumentDate) return a.lastDocumentDate ? -1 : 1;
    return sign * cmp(a, b) || a.name.localeCompare(b.name, 'tr-TR');
  });
}
