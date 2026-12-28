import { ApiError } from '../../../api/client';
import { newOpId, type PosApi } from '../posApi';

export type CollectionFlags = {
  acceptsRequestId?: boolean;
  acceptsSessionId?: boolean;
  acceptsTickets?: boolean;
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

export function pendingCollection(partyId: string) {
  return localStorage.getItem(marker(partyId));
}

export function clearCollection(partyId: string, id: string) {
  if (pendingCollection(partyId) === id) localStorage.removeItem(marker(partyId));
}

export async function lookupCollection(api: PosApi, partyId: string, id: string) {
  const result = await api.collectionResult(id);
  if (result?.recorded === false) return null;
  if (!result?.recorded || result.partyId !== partyId || result.kind !== 'COLLECTION' || !Number.isSafeInteger(result.net) || result.net <= 0) {
    throw new Error('Tahsilat sonucu doğrulanamadı.');
  }
  return result;
}

type CollectionReply = { net?: number; duplicate?: boolean; entry?: { reversed?: boolean; reversal?: unknown } };

export async function sendCollection(api: PosApi, partyId: string, flags: CollectionFlags & { revision: string | null },
  body: Parameters<PosApi['collect']>[1], retryId: string | null, active: () => boolean) {
  const data = flags.acceptsSessionId && flags.drawerSessionId ? { ...body, sessionId: flags.drawerSessionId } : body;
  if (!flags.acceptsRequestId) return api.collect(partyId, data) as Promise<CollectionReply | null>;

  const send = async () => {
    if (!active()) throw new Error('Cari ekranı kapandı.');
    const pending = pendingCollection(partyId);
    if (pending !== retryId || collectionRevision(partyId) !== flags.revision) throw new CollectionChanged();
    const id = pending ?? newOpId();
    localStorage.setItem(revisionKey(partyId), id);
    localStorage.setItem(marker(partyId), id);
    try {
      const result = await api.collect(partyId, { ...data, clientRequestId: id }) as CollectionReply;
      if (result?.net !== body.amount - (body.discount ?? 0)) throw new Error('Tahsilat sonucu doğrulanamadı.');
      if (active()) clearCollection(partyId, id);
      return result;
    } catch (err) {
      // Kesin reddedilen ilk istek yazılmadı. Önceki denemenin sonucunu aynı hatadan çıkaramayız.
      if (!pending && err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.code !== 'REQUEST_ID_REUSED') clearCollection(partyId, id);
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
