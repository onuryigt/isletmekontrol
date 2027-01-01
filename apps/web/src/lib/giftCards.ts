/** Hediye ve ön ödemeli kart paneli (docs/sozlesme/hediye-karti.md). Tutarlar kuruştur. */
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import type { MapCell } from '../components/ColumnMapper';
import type { Status } from '../components/ui';
import { t, tx } from '../i18n';
import { parseTl } from './corporate';
import { financeQs } from './finance';
import { useSession } from './session';

export const GIFT_ROOT = '/finance/gift-cards';
/** Sunucunun bir istekte kabul ettiği kart sayısı. */
export const GIFT_BATCH_MAX = 5000;
export const GIFT_INVALIDATE = ['gift-groups', 'gift-results', 'gift-cards', 'gift-movements', 'ledger-parties', 'ledger-party'];

export interface GiftGroup {
  id: string; name: string;
  /** Boş: bütün şubeler. */
  branchIds: string[];
  validDays: number | null; smsRequired: boolean;
  /** Bakiye her iş günü başında bu tutara döner; null: günlük değil. */
  dailyAmount: number | null;
  /** Yüklenen paraya eklenen bonus (1000 = %10). */
  loadBonusBp?: number;
  archived: boolean; cards: number; balance: number; loaded: number; granted: number; spent: number;
}
export interface GiftGroups { items: GiftGroup[]; balance: number; canManage: boolean; smsEnabled: boolean; /** Yoksa sunucu yükleme bonusunu bilmez; alan gösterilmez. */ acceptsLoadBonus?: boolean; /** Sunucu kartların sonucunu hesaplıyor. */ results?: boolean; }
export type GiftCardState = 'ACTIVE' | 'BLOCKED' | 'EXPIRED' | 'ARCHIVED';
export interface GiftCard {
  id: string; number: string; groupId: string; groupName: string; holderName: string | null; phone: string | null;
  balance: number; dailyAmount: number | null; expiresOn: string | null; state: GiftCardState; blockedReason: string | null; createdAt: string;
}
export type GiftKind = 'LOAD' | 'LOAD_BACK' | 'GRANT' | 'SPEND' | 'RETURN' | 'RESET';
export interface GiftMovement {
  id: string; kind: GiftKind; amount: number; balanceAfter: number; methodLabel: string | null; note: string | null; ticketNumber: number | null;
  byName: string; businessDate: string; createdAt: string; reversed?: boolean; cardId?: string; cardNumber?: string; holderName?: string | null;
}
interface Page { page: number; pageSize: number; total: number }
export interface GiftMovements extends Page { items: GiftMovement[]; totals: { kind: GiftKind; count: number; amount: number }[] }
/** Kartla gelen hesaplar ve kartlarda duran para. */
export interface GiftResults {
  days: number; bills: number; card: number; extra: number; extraBills: number;
  idle: { days: number; cards: number; balance: number }; expiring: { days: number; cards: number; balance: number };
}
/** Kart listesinde durumdan başka süzgeçler. */
export const GIFT_WAITING = { IDLE: tx('Parası uzun süredir duran'), EXPIRING: tx('Parası varken süresi dolacak') } as const;
export type GiftCardFilter = GiftCardState | keyof typeof GIFT_WAITING;
export interface GiftBatch { batchId: string; count: number; amount: number; skipped?: number; duplicate?: boolean }

export const GIFT_STATE: Record<GiftCardState, { label: string; status: Status }> = {
  ACTIVE: { label: tx('Kullanımda'), status: 'ontrack' },
  BLOCKED: { label: tx('Kapalı|kart'), status: 'critical' },
  EXPIRED: { label: tx('Süresi doldu'), status: 'behind' },
  ARCHIVED: { label: tx('Kaldırıldı'), status: 'locked' },
};
export const GIFT_KIND: Record<GiftKind, string> = {
  LOAD: tx('Para yükleme'), LOAD_BACK: tx('Yükleme iadesi'), GRANT: tx('Bedelsiz bakiye'), SPEND: tx('Harcama|kart'), RETURN: tx('Karta iade'), RESET: tx('Gün sonu sıfırlama'),
};

export interface CardFilter { businessId?: string; groupId?: string; state?: string; q?: string; page?: number }
export interface MovementFilter { businessId?: string; groupId?: string; cardId?: string; branchId?: string; kind?: string; from?: string; to?: string; page?: number }

function useGift<T>(name: string, path: string, enabled: boolean) {
  const { api, accountId } = useSession();
  // Sayfa değişirken eski sayfa durur; başka işletmenin satırı görünmesin diye hesap anahtarın içindedir.
  return useQuery({ queryKey: [name, accountId, path], queryFn: () => api.get<T>(`${GIFT_ROOT}/${path}`), enabled });
}
export const useGiftGroups = (businessId: string | undefined, archived: boolean) => useGift<GiftGroups>('gift-groups', `groups${financeQs({ businessId, archived })}`, !!businessId);
export const useGiftResults = (businessId: string, enabled: boolean) => useGift<GiftResults>('gift-results', `results${financeQs({ businessId })}`, enabled);
export function useGiftCards(f: CardFilter) {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: ['gift-cards', accountId, f], queryFn: () => api.get<Page & { items: GiftCard[]; canManage: boolean }>(`${GIFT_ROOT}/cards${financeQs(f)}`), enabled: !!f.businessId, placeholderData: f.page ? keepPreviousData : undefined });
}
export const useGiftMovements = (f: MovementFilter, enabled = true) => useGift<GiftMovements>('gift-movements', `movements${financeQs(f)}`, enabled && !!f.businessId);

/** Kart numarasını dörtlü gruplar: 1234 5678 9012 3456. */
export const cardNo = (n: string) => (/^\d+$/.test(n) ? n.replace(/(.{4})(?=.)/g, '$1 ') : n);

export interface ImportCard { number: string; holderName?: string; phone?: string; amount?: number }
export interface ImportRow { row: number; card: ImportCard; problem: string | null }

const text = (v: MapCell | undefined) => String(v ?? '').trim();
/** Sunucuyla aynı anahtar: boşluk ve tire sayılmaz, büyük harf. */
const keyOf = (v: string) => v.replace(/[\s-]/g, '').toUpperCase();

/**
 * Dosya satırlarını kart isteğine çevirir. Excel 15 haneden uzun sayının son
 * hanelerini sıfıra çevirir; böyle numara sessizce yanlış kart açacağı için kabul edilmez.
 */
export function importRows(rows: { row: number; values: Record<string, MapCell> }[]): ImportRow[] {
  const seen = new Map<string, number>();
  return rows.map(({ row, values: v }) => {
    const number = text(v.number), amountText = v.amount;
    const amount = typeof amountText === 'number' ? Math.round(amountText * 100) : parseTl(text(amountText));
    const card: ImportCard = {
      number,
      ...(text(v.holderName) ? { holderName: text(v.holderName) } : {}),
      ...(text(v.phone) ? { phone: text(v.phone) } : {}),
      ...(amount ? { amount } : {}),
    };
    const key = keyOf(number), first = seen.get(key);
    if (key && first === undefined) seen.set(key, row);
    const problem = !number ? t('Kart numarası boş.')
      : typeof v.number === 'number' && (v.number >= 1e15 || !Number.isInteger(v.number)) ? t('Numara Excel’de sayı olarak kayıtlı, son haneleri bozulmuş olabilir. Sütunu “Metin” biçimine çevirip yeniden yükleyin.')
        : !/^[A-Z0-9]{4,32}$/.test(key) ? t('Numara 4-32 harf ya da rakam olmalı.')
          : first !== undefined ? t('Numara dosyada iki kez geçiyor (satır {n}).', { n: first })
            : amount !== null && (Number.isNaN(amount) || amount < 0) ? t('Bakiyeyi tutar olarak yazın.') : null;
    return { row, card, problem };
  });
}
