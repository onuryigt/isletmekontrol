import { ApiError } from '../../../api/client';
import type { GiftLoad, GiftView, PosApi } from '../posApi';

export type Pending = GiftLoad & { cashier: string };
const key = (terminal: string, card: string) => 'pos:gift-load:' + JSON.stringify([terminal, card]);
const revisionKey = (terminal: string) => 'pos:gift-revision:' + terminal;
export const giftRevision = (terminal: string) => localStorage.getItem(revisionKey(terminal));
const changed = () => new Error('Kart işlemi değişti. Tekrar para almadan kartı yeniden sorgulayın.');

export function validGift(view: GiftView, number: string) {
  const card = view?.card;
  return !!card?.id && card.number === number && Number.isSafeInteger(card.balance) && card.balance >= 0 &&
    Array.isArray(view.entries) && view.entries.every(e => e?.id && Number.isSafeInteger(e.amount) && Number.isSafeInteger(e.balanceAfter));
}

export function pendingGift(terminal: string, card: string): Pending | null {
  const raw = localStorage.getItem(key(terminal, card));
  if (raw === null) return null;
  const value = JSON.parse(raw) as Pending;
  if (!value?.cashier || !value.sessionId || !value.clientRequestId || !Number.isSafeInteger(value.amount) ||
      value.amount < 1 || value.amount > 100_000_000 || !['CASH', 'CARD'].includes(value.method)) throw changed();
  return value;
}

async function withGiftLock<T>(terminal: string, work: () => Promise<T>) {
  if (!navigator.locks) return work();
  return navigator.locks.request(revisionKey(terminal), { ifAvailable: true }, lock => {
    if (!lock) throw changed();
    return work();
  });
}

function matchingLoad(view: GiftView, attempt: Pending) {
  const matches = view.entries.filter(e => e.id === attempt.clientRequestId);
  const entry = matches[0];
  if (matches.length === 1 && entry.kind === 'LOAD' && entry.method === attempt.method &&
      entry.amount === attempt.amount && typeof entry.reversed === 'boolean') return entry;
}

// Vardiya değişse de aynı hareketi sunucudan okumak yeterli. Görünmemesi ret kanıtı değildir.
export async function reconcileGift(api: Pick<PosApi, 'giftLoadStatus' | 'giftLookup'>, terminal: string, view: GiftView, attempt: Pending,
  revision: string | null, active: () => boolean) {
  let entry: { reversed?: boolean } | undefined = matchingLoad(view, attempt);
  let current = view;
  let gift: GiftView['gift'];
  if (entry && !entry.reversed) {
    // Hediye kodu hareketlerde yoktur; okunamazsa yükleme yine doğrulanmıştır.
    const status = await api.giftLoadStatus(attempt.clientRequestId).catch(() => null);
    if (status?.recorded) ({ gift } = status);
  } else if (!entry) {
    // Aynı numaralı çelişkili bir satırı ikinci sorguyla geçerli sayma.
    if (view.entries.some(e => e.id === attempt.clientRequestId)) return;
    const status = await api.giftLoadStatus(attempt.clientRequestId);
    if (status?.recorded !== true || status.cardId !== view.card.id || status.amount !== attempt.amount ||
        status.method !== attempt.method || typeof status.reversed !== 'boolean') return;
    // Durum okuması sürmekte olan işlemi bekleyebilir. Önceki bakiye artık geçerli olmayabilir.
    if (!active()) throw changed();
    current = await api.giftLookup(view.card.number);
    if (!validGift(current, view.card.number) || current.card.id !== view.card.id) throw changed();
    const refreshed = matchingLoad(current, attempt);
    if ((!refreshed && current.entries.some(e => e.id === attempt.clientRequestId)) ||
        (status.reversed && refreshed?.reversed === false)) throw changed();
    entry = refreshed ?? status;
    ({ gift } = status);
  }
  return withGiftLock(terminal, async () => {
    if (!active() || giftRevision(terminal) !== revision ||
        JSON.stringify(pendingGift(terminal, view.card.id)) !== JSON.stringify(attempt)) throw changed();
    localStorage.removeItem(key(terminal, view.card.id));
    return { reversed: entry.reversed, current: gift ? { ...current, gift } : current };
  });
}

// Kart numarası, telefon ve kod kayda girmez. Tekrar yalnız önceki istekle yapılır.
export async function loadGift(api: Pick<PosApi, 'giftLoad'>, terminal: string, view: GiftView, attempt: Pending,
  retry: boolean, active: () => boolean, revision: string | null) {
  const { id, number } = view.card;
  const storageKey = key(terminal, id);
  const send = async () => {
    const old = pendingGift(terminal, id);
    if (!active() || giftRevision(terminal) !== revision || (retry ? !old || JSON.stringify(old) !== JSON.stringify(attempt) : !!old)) throw changed();
    if (!old) {
      localStorage.setItem(revisionKey(terminal), attempt.clientRequestId);
      localStorage.setItem(storageKey, JSON.stringify(attempt));
    }
    const clear = () => {
      if (active() && pendingGift(terminal, id)?.clientRequestId === attempt.clientRequestId) localStorage.removeItem(storageKey);
    };
    const { method, amount, sessionId, clientRequestId } = attempt;
    try {
      const result = await api.giftLoad(id, { method, amount, sessionId, clientRequestId });
      if (!validGift(result, number) || result.card.id !== id || result.entryId !== clientRequestId) throw changed();
      if (matchingLoad(result, attempt)?.reversed !== false) throw changed();
      clear();
      return result;
    } catch (err) {
      if (!retry && err instanceof ApiError && [400, 403, 404, 409, 422].includes(err.status) &&
          err.code !== 'REQUEST_ID_REUSED') clear();
      throw err;
    }
  };
  return withGiftLock(terminal, send);
}
