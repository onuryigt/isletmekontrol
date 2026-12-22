/**
 * Cari satış ile "diğer" türdeki ödemenin finans kapanışındaki kalemi. Bu iki
 * tür banka havalesi değildir; havale kalemine ancak işletme bağladıysa ya da
 * ödemenin adı havale ise yazılır.
 */
import type { Tx } from '../../db/prisma.service';
import type { LineRow } from '../../finance/finance-common';

interface Payment { kind: string; name?: string | null }
export interface MethodLink { kind: string; name: string; closingLineId: string | null }

const FREE = ['ACCOUNT', 'OTHER'];
const norm = (s?: string | null) => (s ?? '').trim().toLocaleLowerCase('tr');
const keyOf = (p: Payment) => p.kind + '|' + norm(p.name);
/** İşletmede uygun kalem yoksa açılır. Cari kaleminin adı eşleşmeli olur ki genel "diğer" ödemeler ona düşmesin. */
const SYSTEM = { ACCOUNT: 'Cari hesap', OTHER: 'Diğer' } as const;

/** İşletmenin bağladığı kalem, adı ya da eşleşmesi tutan kalem, sonra türün genel kalemi. */
export function pickLine(p: Payment, lines: LineRow[], links: MethodLink[]): LineRow | undefined {
  const linked = links.find(m => m.kind === p.kind && norm(m.name) === norm(p.name))?.closingLineId;
  // Nakit kaleminin beyanı sayımdan hesaplanır, başka ödeme eklenemez.
  const usable = lines.filter(l => l.kind !== 'CASH');
  const free = usable.filter(l => l.kind === 'OTHER' || l.kind === 'TRANSFER');
  const names = [norm(p.name), ...(p.kind === 'ACCOUNT' ? [norm(SYSTEM.ACCOUNT)] : [])].filter(Boolean);
  const named = usable.find(l => l.id === linked)
    ?? free.find(l => l.labelMatch.some(v => names.includes(norm(v))))
    ?? free.find(l => names.includes(norm(l.name)));
  if (named || p.kind === 'ACCOUNT') return named;
  const generic = (kind: string) => free.find(l => l.kind === kind && !l.labelMatch.length);
  return (/(^|[^\p{L}])(havale\p{L}*|eft|fast)(?!\p{L})/u.test(norm(p.name)) ? generic('TRANSFER') : undefined) ?? generic('OTHER');
}

/** Ödemelerin kalemleri; gereken sistem kalemi yoksa açılır ve `lines` listesine eklenir. */
export async function freeLines(tx: Tx, accountId: string, businessId: string, lines: LineRow[], payments: Payment[]) {
  const wanted = new Map(payments.filter(p => FREE.includes(p.kind)).map(p => [keyOf(p), p]));
  const found = new Map<string, LineRow>();
  if (wanted.size) {
    const links = await tx.posPaymentMethod.findMany({ where: { businessId, archivedAt: null, kind: { in: ['ACCOUNT', 'OTHER'] }, closingLineId: { not: null } },
      select: { kind: true, name: true, closingLineId: true } });
    // Hep aynı sırayla açılır: aynı anda kapanan iki şube birbirinin açtığı kalemi karşılıklı beklemez.
    for (const [key, p] of [...wanted].sort(([a], [b]) => (a < b ? -1 : 1))) {
      let line = pickLine(p, lines, links);
      if (!line) {
        line = await systemLine(tx, accountId, businessId, p.kind as keyof typeof SYSTEM, Math.max(-1, ...lines.map(l => l.sortOrder)) + 1);
        if (!lines.some(l => l.id === line!.id)) lines.push(line);
      }
      found.set(key, line);
    }
  }
  return (kind: string, name?: string | null) => found.get(keyOf({ kind, name }));
}

/** Aynı anda kapanan iki şube tek kalem açar. İşletme kalemi arşivlediyse yenisi açılmaz, o kullanılır. */
async function systemLine(tx: Tx, accountId: string, businessId: string, key: keyof typeof SYSTEM, sortOrder: number): Promise<LineRow> {
  await tx.closingPaymentLine.createMany({ data: [{ accountId, businessId, name: SYSTEM[key], kind: 'OTHER', systemKey: key,
    labelMatch: key === 'ACCOUNT' ? [SYSTEM.ACCOUNT] : [], sortOrder }], skipDuplicates: true });
  const l = await tx.closingPaymentLine.findUniqueOrThrow({ where: { businessId_systemKey: { businessId, systemKey: key } } });
  return { id: l.id, name: l.name, kind: l.kind as LineRow['kind'], labelMatch: l.labelMatch, sortOrder: l.sortOrder, archived: !!l.archivedAt };
}
