import { newOpId, type PosApi } from '../posApi';

// Tutar ve notu depoya yazmayız. Yalnız aynı sekme, vardiya, görevli ve aynı
// sayım için yanıtı gelmemiş işlem numarası kullanılabilir.
type Attempt = { id: string; key: string };
const memory = new WeakMap<PosApi, Map<string, Attempt>>();
const prefix = 'pos.spot.pending.';
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

async function storageKey(data: string) {
  const bytes = new TextEncoder().encode(data);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return prefix + Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

export async function beginSpot(api: PosApi, scope: string, data: string) {
  const attempts = memory.get(api) ?? new Map<string, Attempt>();
  memory.set(api, attempts);
  const previous = attempts.get(scope);
  let key: string | undefined;
  let stored: string | undefined;
  let id = previous?.key === data ? previous.id : newOpId();
  try {
    key = await storageKey(scope);
    const fingerprint = await storageKey(data);
    const prior = sessionStorage.getItem(key);
    const parts = prior?.split('|');
    if (!previous && parts?.length === 2 && parts[0] === fingerprint && uuid.test(parts[1])) id = parts[1];
    stored = fingerprint + '|' + id;
    if (prior !== stored) {
      if (prior) sessionStorage.removeItem(key);
      sessionStorage.setItem(key, stored);
    }
  } catch { /* Güvenli sekme deposu yoksa açık uygulamada aynı işlem korunur. */ }
  attempts.set(scope, { key: data, id });
  return { id, finish() {
    if (attempts.get(scope)?.id === id) attempts.delete(scope);
    try {
      if (key && sessionStorage.getItem(key) === stored) sessionStorage.removeItem(key);
    } catch { /* Aynı kimliği tekrar göndermek ikinci sayım oluşturmaz. */ }
  } };
}
