import { ApiError } from '../../../api/client';
import { newOpId, type PosApi } from '../posApi';

export type CollectionFlags = {
  branchId?: string;
  canReverseCollection?: boolean;
  acceptsRequestId?: boolean;
  acceptsSessionId?: boolean;
  acceptsTickets?: boolean;
  acceptsExpectedBalance?: boolean;
  drawerSessionId?: string | null;
};

// Sekmeler arasında yalnız istek kimliği paylaşılır. Tutar, açıklama ve personel bilgisi saklanmaz.
const marker = (partyId: string) => 'pos.collection.pending.' + partyId;
// Bekleyen işlem silinse bile daha önce açılmış sekmenin aynı parayı tekrar yazmasını önler.
const revisionKey = (partyId: string) => 'pos.collection.revision.' + partyId;
export const collectionRevision = (partyId: string) => localStorage.getItem(revisionKey(partyId));
export class CollectionChanged extends Error {
  constructor(message = 'Tahsilat durumu değişti. Önce kayıtları kontrol edin.') { super(message); }
}

// Eski cihazda bekleyen bir kimlik varsa önce onu sorgula. Yeni kayıtta şubeleri ayır.
function pendingKey(partyId: string, branchId?: string) {
  const key = marker(partyId);
  return branchId && !localStorage.getItem(key) ? key + '.' + branchId : key;
}

export function pendingCollection(partyId: string, branchId?: string) {
  return localStorage.getItem(pendingKey(partyId, branchId));
}

export function clearCollection(partyId: string, id: string, branchId?: string) {
  const key = pendingKey(partyId, branchId);
  if (localStorage.getItem(key) === id) localStorage.removeItem(key);
}

export async function lookupCollection(api: PosApi, partyId: string, id: string) {
  const result = await api.collectionResult(id);
  if (result?.recorded === false) return null;
  // Sıfır tek başına başarılı bir ödeme değildir. Brüt borcun tümü indirimle kapanmış olmalı.
  const fullDiscount = result?.recorded && result.net === 0 && Number.isSafeInteger(result.amount) &&
    (result.amount ?? 0) > 0 && result.discount === result.amount;
  if (!result?.recorded || result.partyId !== partyId || result.kind !== 'COLLECTION' || !Number.isSafeInteger(result.net) || (result.net <= 0 && !fullDiscount)) {
    throw new CollectionChanged('Tahsilat sonucu doğrulanamadı.');
  }
  const { amount, discount, net } = result;
  if ((discount !== undefined && (!Number.isSafeInteger(discount) || discount < 0)) ||
      (amount !== undefined && (!Number.isSafeInteger(amount) || amount !== net + (discount ?? 0)))) {
    throw new CollectionChanged('Tahsilat tutarı ve indirim doğrulanamadı.');
  }
  return result;
}

export function collectionRejected(err: unknown): err is ApiError {
  return err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408;
}

type CollectionReply = {
  net?: number; discount?: number; duplicate?: boolean;
  account?: { id: string };
  entry?: { id: string; kind?: string; amount?: number; method?: string; reversed?: boolean; reversal?: unknown };
};

export async function sendCollection(api: PosApi, partyId: string, flags: CollectionFlags & { revision: string | null },
  body: Parameters<PosApi['collect']>[1], retryId: string | null, active: () => boolean) {
  const data = flags.acceptsSessionId && flags.drawerSessionId ? { ...body, sessionId: flags.drawerSessionId } : body;
  if (body.amount === body.discount && flags.acceptsRequestId !== true) throw new CollectionChanged('Tam indirim için istek takibi gerekli.');
  if (!flags.acceptsRequestId) return api.collect(partyId, data) as Promise<CollectionReply | null>;

  const send = async () => {
    if (!active()) throw new Error('Cari ekranı kapandı.');
    const key = pendingKey(partyId, flags.branchId);
    const pending = localStorage.getItem(key);
    if (pending !== retryId || collectionRevision(partyId) !== flags.revision) throw new CollectionChanged();
    const id = pending ?? newOpId();
    localStorage.setItem(revisionKey(partyId), id);
    localStorage.setItem(key, id);
    try {
      const result = await api.collect(partyId, { ...data, clientRequestId: id }) as CollectionReply;
      // Eski yanıtlar yalnız net tutar içerir. Ayrıntılar geldiyse aynı
      // müşterinin aynı tahsilatına ait olmadan bekleyen isteği kaldırma.
      const cut = body.discount ?? 0;
      const entry = result?.entry;
      if (result?.net !== body.amount - cut ||
          ((result.net === 0 || result.discount !== undefined) && result.discount !== cut) ||
          (result.account !== undefined && result.account?.id !== partyId) ||
          (entry !== undefined && (entry?.id !== id ||
            (entry.kind !== undefined && entry.kind !== 'COLLECTION') ||
            (entry.amount !== undefined && entry.amount !== result.net) ||
            (entry.method !== undefined && entry.method !== body.method)))) {
        throw new CollectionChanged('Tahsilat sonucu doğrulanamadı.');
      }
      if (active()) clearCollection(partyId, id, flags.branchId);
      return result;
    } catch (err) {
      // Ret ekranda gösterilemediyse veya önceki deneme belirsizse yeniden açılışta sonucu sorgula.
      if (active() && !pending && collectionRejected(err) && err.code !== 'REQUEST_ID_REUSED') clearCollection(partyId, id, flags.branchId);
      throw err;
    }
  };
  if (!navigator.locks) return send();
  return navigator.locks.request(marker(partyId), { ifAvailable: true }, lock => {
    if (!lock) throw new CollectionChanged('Bu tahsilat başka sekmede sürüyor.');
    return send();
  });
}

type OpenTicket = Awaited<ReturnType<PosApi['openAccountTickets']>>['items'][number];

// Sunucunun en eski borç sırası korunur. Önceden karşılanan tutar tekrar istenmez.
// Kalanın tamamı kilit altında karşılaştırılır, kısmi ödemede de aynı kontrol yapılır.
export function collectionTickets(rows: OpenTicket[], debt: number, amount: number) {
  let left = Math.min(debt, amount);
  const tickets = [];
  for (const row of rows) {
    if (!left) break;
    if (!Number.isSafeInteger(row.due) || row.due < 0 || !Number.isSafeInteger(row.remaining) || row.remaining < row.due) return null;
    const part = Math.min(left, row.due);
    if (!part) continue;
    if (tickets.length === 200) return null;
    tickets.push({ id: row.id, amount: part, remaining: row.remaining });
    left -= part;
  }
  return left ? null : tickets;
}
