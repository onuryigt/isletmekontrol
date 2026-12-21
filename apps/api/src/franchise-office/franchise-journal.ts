/**
 * Merkez–şube cari hareketlerinin yevmiyesi (k-merkez). Muhasebe aktarımının
 * yevmiye üreticisi (`accounting/journal.ts`) bunu işletme başına çağırır.
 *
 * Şube kırılımlıdır: her fiş hareketin şubesiyle (şube tarafı) ya da merkez
 * şubesiyle ve karşı şubenin adıyla (merkez tarafı) yazılır.
 *
 *  - Şube tarafı (şubenin işletmesinde): "Merkeze borçlar" hesabı. Artı tutar
 *    (borç, ortak gider payı, düzeltme, mahsupta alınan mal) şubenin borcudur:
 *    karşı hesap borç, merkez hesabı alacak. Eksi tutar (ödeme, mahsupta
 *    verilen mal) tersidir.
 *  - Merkez tarafı (merkez şubesinin işletmesinde): "Şubelerden alacaklar"
 *    hesabı, şube tarafının aynası. Şubeler arası mahsup merkezin kasasını ya
 *    da gelirini etkilemez; merkez tarafına yazılmaz.
 *  - Ücret faturası cari hareketi yazılmaz: fatura belgeleri (merkezde satış,
 *    şubede alış) yevmiyeye zaten girer; karşı hesapları bu iki hesaptır.
 *
 * Saf `franchiseEntryLines` birim testlidir.
 */
import type { Tx } from '../db/prisma.service';
import { AccountRef, balanceEntry, JournalEntry, JournalLine, MapLookup, systemAccount, type SystemAccount } from '../accounting/accounting';

const dbDay = (day: string) => new Date(`${day}T00:00:00.000Z`);
const dayOf = (d: Date) => d.toISOString().slice(0, 10);

export const FRANCHISE_SOURCE = 'FRANCHISE';

/** Hareket türünün karşı hesabı (şube / merkez tarafı). */
const COUNTER: Record<string, { branch: SystemAccount; hq: SystemAccount | null }> = {
  CHARGE: { branch: 'EXPENSE_DEFAULT', hq: 'SALES_REVENUE' },
  SHARED_COST: { branch: 'EXPENSE_DEFAULT', hq: 'EXPENSE_DEFAULT' },
  ADJUSTMENT: { branch: 'EXPENSE_DEFAULT', hq: 'EXPENSE_DEFAULT' },
  PAYMENT: { branch: 'BANK', hq: 'BANK' },
  TRANSFER: { branch: 'INVENTORY', hq: null },
};

/**
 * Bir hareketin fiş satırları. `side`: şube ya da merkez tarafı. Merkez
 * tarafına yazılmayan türde null döner.
 */
export function franchiseEntryLines(maps: MapLookup, e: { kind: string; amount: number; description: string }, side: 'BRANCH' | 'HQ'): JournalLine[] | null {
  const c = COUNTER[e.kind];
  if (!c || !e.amount) return null;
  const counterKey = side === 'BRANCH' ? c.branch : c.hq;
  if (!counterKey) return null;
  const current: AccountRef = systemAccount(maps, side === 'BRANCH' ? 'FRANCHISE_PAYABLE' : 'FRANCHISE_RECEIVABLE');
  const counter = systemAccount(maps, counterKey);
  const amt = Math.abs(e.amount);
  const text = e.description.slice(0, 200);
  // Şube tarafı: artı tutar merkez hesabını alacaklandırır. Merkez tarafı aynası.
  const currentDebit = side === 'BRANCH' ? e.amount < 0 : e.amount > 0;
  return currentDebit
    ? [
        { account: current, debit: amt, credit: 0, text },
        { account: counter, debit: 0, credit: amt, text },
      ]
    : [
        { account: counter, debit: amt, credit: 0, text },
        { account: current, debit: 0, credit: amt, text },
      ];
}

const KIND_TEXT: Record<string, string> = {
  CHARGE: 'Merkez borç',
  PAYMENT: 'Merkeze ödeme',
  TRANSFER: 'Şubeler arası mahsup',
  SHARED_COST: 'Ortak gider payı',
  ADJUSTMENT: 'Merkez cari düzeltme',
};

/** İşletmenin aralıktaki merkez–şube cari fişleri (iki taraf). */
export async function franchiseJournalEntries(tx: Tx, businessId: string, from: string, to: string, maps: MapLookup): Promise<Omit<JournalEntry, 'no'>[]> {
  const rounding = systemAccount(maps, 'ROUNDING');
  const range = { gte: dbDay(from), lte: dbDay(to) };
  const settings = await tx.franchiseOfficeSettings.findFirst({ select: { hqBranchId: true } });
  const hq = settings?.hqBranchId ? await tx.branch.findUnique({ where: { id: settings.hqBranchId }, select: { id: true, name: true, businessId: true } }) : null;
  const businessBranches = await tx.branch.findMany({ where: { businessId }, select: { id: true, name: true } });
  const own = new Map(businessBranches.map((b) => [b.id, b.name]));
  const hqHere = !!hq && hq.businessId === businessId;
  const where = hqHere ? {} : { branchId: { in: [...own.keys()] } };
  const rows = await tx.franchiseLedgerEntry.findMany({
    where: { ...where, voidedAt: null, kind: { not: 'FEE_BILL' }, entryDate: range },
    select: { id: true, branchId: true, entryDate: true, kind: true, amount: true, description: true, reference: true },
    orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }],
  });
  if (!rows.length) return [];
  const others = rows.filter((r) => !own.has(r.branchId)).map((r) => r.branchId);
  const otherNames = others.length ? await tx.branch.findMany({ where: { id: { in: [...new Set(others)] } }, select: { id: true, name: true } }) : [];
  const nameOf = new Map([...own, ...otherNames.map((b) => [b.id, b.name] as [string, string])]);
  const out: Omit<JournalEntry, 'no'>[] = [];
  const docNo = (r: { id: string; reference: string | null }) => r.reference ?? `MRK-${r.id.slice(0, 8).toUpperCase()}`;
  for (const r of rows) {
    const branchName = nameOf.get(r.branchId) ?? 'Şube';
    if (own.has(r.branchId)) {
      const lines = franchiseEntryLines(maps, r, 'BRANCH');
      if (lines)
        out.push({
          date: dayOf(r.entryDate),
          source: FRANCHISE_SOURCE,
          documentNo: docNo(r),
          description: `${KIND_TEXT[r.kind] ?? r.kind} · ${branchName}`,
          branchName,
          partyName: hq?.name ?? 'Genel merkez',
          partyTaxId: null,
          lines: balanceEntry(lines, rounding),
        });
    }
    if (hqHere && r.branchId !== hq!.id) {
      const lines = franchiseEntryLines(maps, r, 'HQ');
      if (lines)
        out.push({
          date: dayOf(r.entryDate),
          source: FRANCHISE_SOURCE,
          documentNo: docNo(r),
          description: `${KIND_TEXT[r.kind] ?? r.kind} · ${branchName}`,
          branchName: hq!.name,
          partyName: branchName,
          partyTaxId: null,
          lines: balanceEntry(lines.map((l) => ({ ...l, text: `${branchName}: ${l.text}`.slice(0, 200) })), rounding),
        });
    }
  }
  return out;
}

/** Ücret faturasından oluşan belgelerin kimlikleri (yevmiyede cari hesabı merkez–şube hesabıdır). */
export async function feeInvoiceIds(tx: Tx, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await tx.ledgerInvoice.findMany({ where: { id: { in: ids }, franchiseFeeBillId: { not: null } }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}
