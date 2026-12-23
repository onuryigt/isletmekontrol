import { newOpId, type PosApi } from '../posApi';

// Sekme depolamasına tutar, açıklama, fotoğraf veya onay bilgisi yazılmaz.
const attempts = new WeakMap<PosApi, Map<string, string>>();

export function readCash(api: PosApi, key: string) {
  const current = attempts.get(api)?.get(key);
  if (current !== undefined) return current;
  try { return sessionStorage.getItem(key) ?? ''; } catch { return ''; }
}

export function writeCash(api: PosApi, key: string, value: string) {
  const local = attempts.get(api) ?? new Map<string, string>();
  attempts.set(api, local);
  local.set(key, value);
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch { /* Sekme deposu kapalıysa aynı kasa bağlantısında belleği kullan. */ }
}

export function cashRequestId(value: string) {
  const parts = value.split('|');
  return parts.length === 3 && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(parts[2]) ? parts[2] : undefined;
}

export async function cashAttempt(action: string, body: object, previous: string) {
  const data = JSON.stringify(body, (key, value) => key === 'approval' ? undefined : value);
  let digest = '';
  try {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
    digest = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
  } catch { /* Özet alınamıyorsa tekrar öncesi hareket listesi kontrol edilir. */ }
  const fields = body as { kind?: string; id?: string; remove?: boolean };
  const expected = action === 'open' ? 'OPEN' : action === 'movements' ? fields.kind :
    fields.remove ? 'EXPENSE_DELETE' : fields.id ? 'EXPENSE_EDIT' : 'EXPENSE';
  const [kind, prior] = previous.split('|');
  const id = cashRequestId(previous);
  if (previous) {
    if (!digest || expected !== kind || digest !== prior || !id) return null;
    return { id, marker: previous };
  }
  const fresh = newOpId();
  return { id: fresh, marker: [expected, digest, fresh].join('|') };
}
