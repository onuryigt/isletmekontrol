import { newOpId, type PosApi } from '../posApi';

// Tutar ve notu depoya yazmayız. Yalnız aynı sekme, vardiya, görevli ve aynı
// sayım için yanıtı gelmemiş işlem numarası kullanılabilir.
type Attempt = { id: string; key: string };
const memory = new WeakMap<PosApi, Attempt>();
const prefix = 'pos.spot.pending.';
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

async function storageKey(data: string) {
  const bytes = new TextEncoder().encode(data);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return prefix + Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

export async function beginSpot(api: PosApi, data: string) {
  const previous = memory.get(api);
  let key: string | undefined;
  let id = previous?.key === data ? previous.id : newOpId();
  try {
    key = await storageKey(data);
    const prior = sessionStorage.getItem(key);
    if (prior && uuid.test(prior)) id = prior;
    else sessionStorage.setItem(key, id);
  } catch { /* Güvenli sekme deposu yoksa açık uygulamada aynı işlem korunur. */ }
  memory.set(api, { key: data, id });
  return { id, finish() {
    if (memory.get(api)?.id === id) memory.delete(api);
    try {
      if (key && sessionStorage.getItem(key) === id) sessionStorage.removeItem(key);
    } catch { /* Aynı kimliği tekrar göndermek ikinci sayım oluşturmaz. */ }
  } };
}
