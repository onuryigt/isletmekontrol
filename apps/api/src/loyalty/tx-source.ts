import type { Prisma } from '@prisma/client';

/**
 * Sadakat hareketinin kaynağı. Tür (`kind`) bakiye hesabının dilidir ve değişmez:
 * uygulamadan alınan hediye de elle düzeltme de ADJUST'tır. Kaynak ikisini ayırır.
 * SALE satış, MANUAL personelin elle yazdığı, GIFT katalog hediyesi, GIFT_RETURN
 * hediyenin iadesi, TRANSFER üyeler arası hediye puan, BIRTHDAY doğum günü puanı,
 * REFUND iadede düzeltilen puan, EXPIRY süre dolumu.
 */
export const TX_SOURCES = ['SALE', 'MANUAL', 'GIFT', 'GIFT_RETURN', 'TRANSFER', 'BIRTHDAY', 'REFUND', 'EXPIRY'] as const;
export type TxSource = (typeof TX_SOURCES)[number];

/** Puan dışındaki üye hareketleri (bkz. member-activity.service.ts): ürün paketi ve hediye kartı. */
export const ACTIVITY_TYPES = ['PACKAGE_SALE', 'PACKAGE_USE', 'CARD_LOAD', 'CARD_LOAD_BACK', 'CARD_GRANT', 'CARD_SPEND', 'CARD_RETURN', 'CARD_RESET'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

/** Kaynak alanından önce yazılmış satırlar notlarının başından tanınır. */
const GIFT = 'Uygulama hediyesi: ';
const LEGACY: [TxSource, string][] = [
  ['GIFT', GIFT],
  ['GIFT_RETURN', 'Hediye iadesi ('],
  ['TRANSFER', 'Uygulamadan hediye: '],
  ['BIRTHDAY', 'Doğum günü hediyesi'],
];
const SALE_NOTE = 'Adisyon #';
/** Kısmi iadede geri verilen puanın notu, iade edilen ödemenin kimliğini taşır. */
const REFUND_NOTE = ' · ödeme ';

export interface SourceRow {
  kind: string;
  source: string | null;
  saleId: string | null;
  note: string | null;
  createdById: string | null;
}

export function sourceOf(r: SourceRow): TxSource {
  if (r.source) return r.source as TxSource;
  const note = r.note ?? '';
  if (r.kind === 'EXPIRE') return 'EXPIRY';
  if (r.kind === 'EARN') return r.saleId ? 'SALE' : 'MANUAL';
  if (r.kind === 'REDEEM') return note.startsWith(SALE_NOTE) ? 'SALE' : 'MANUAL';
  if (r.saleId || note.includes(REFUND_NOTE)) return 'REFUND';
  // Personelin yazdığı düzeltmenin kimliği vardır; notu benzese de hediye sayılmaz.
  return (!r.createdById && LEGACY.find(([, head]) => note.startsWith(head))?.[0]) || 'MANUAL';
}

/** `sourceOf` ile aynı kural, veritabanı süzgeci olarak. */
export function sourceWhere(source: TxSource): Prisma.LoyaltyTransactionWhereInput {
  const old = (where: Prisma.LoyaltyTransactionWhereInput): Prisma.LoyaltyTransactionWhereInput => ({ OR: [{ source }, { source: null, ...where }] });
  const refund: Prisma.LoyaltyTransactionWhereInput = { OR: [{ saleId: { not: null } }, { note: { contains: REFUND_NOTE } }] };
  switch (source) {
    case 'EXPIRY':
      return old({ kind: 'EXPIRE' });
    case 'SALE':
      return old({ OR: [{ kind: 'EARN', saleId: { not: null } }, { kind: 'REDEEM', note: { startsWith: SALE_NOTE } }] });
    case 'REFUND':
      return old({ kind: 'ADJUST', ...refund });
    case 'MANUAL':
      return old({
        OR: [
          { kind: 'EARN', saleId: null },
          { kind: 'REDEEM', OR: [{ note: null }, { NOT: { note: { startsWith: SALE_NOTE } } }] },
          { kind: 'ADJUST', saleId: null, OR: [
            { note: null },
            { NOT: { note: { contains: REFUND_NOTE } }, OR: [{ createdById: { not: null } }, { NOT: { OR: LEGACY.map(([, head]) => ({ note: { startsWith: head } })) } }] },
          ] },
        ],
      });
    default:
      return old({ kind: 'ADJUST', saleId: null, createdById: null, note: { startsWith: LEGACY.find(([s]) => s === source)![1] }, NOT: { note: { contains: REFUND_NOTE } } });
  }
}

/** Hediye hareketinin ürünü (katalogdaki ad notta durur). */
export const giftName = (note: string | null) => (note?.startsWith(GIFT) ? note.slice(GIFT.length) : null);

/** İadede geri verilen puanın bağlı olduğu ödeme. */
export const refundedPayment = (note: string | null) => /· ödeme ([0-9a-f-]{36})$/.exec(note ?? '')?.[1] ?? null;
