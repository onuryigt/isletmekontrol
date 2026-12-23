import { newOpId, type PosApi } from '../posApi';

// Sekme depolamasına yalnız işlemin türü ve tutarı yazılır: sayfa yenilenince kişi
// hangi işlemin beklediğini görmeli. Açıklama, fotoğraf ve onay bilgisi yazılmaz.
const attempts = new WeakMap<PosApi, Map<string, string>>();

export type CashAction = 'expenses' | 'movements' | 'open';
export type CashDraft = { marker: string; action: CashAction; body: CashBody; photo?: File; approval: boolean };
export type CashBody = {
  kind?: string; cashierId?: string; opening?: number;
  id?: string; remove?: boolean; description?: string; categoryId?: string;
  amount?: number; reason?: string; approval?: { membershipId: string; pin: string };
};
// Aynı bilgilerle yeniden göndermek için yalnız bellekte durur; sayfa yenilenince silinir.
const drafts = new WeakMap<PosApi, Map<string, CashDraft>>();

export function keepDraft(api: PosApi, key: string, { body: { approval, ...body }, ...draft }: Omit<CashDraft, 'approval'>) {
  const local = drafts.get(api) ?? new Map<string, CashDraft>();
  drafts.set(api, local);
  local.set(key, { ...draft, body, approval: !!approval });
}

/** Bekleyen işlemin kendisi değilse taslak verilmez. */
export function readDraft(api: PosApi, key: string, marker: string) {
  const draft = drafts.get(api)?.get(key);
  return marker && draft?.marker === marker ? draft : undefined;
}

export function readCash(api: PosApi, key: string) {
  const current = attempts.get(api)?.get(key);
  if (current !== undefined) return current;
  try { return sessionStorage.getItem(key) ?? ''; } catch { return ''; }
}

export function writeCash(api: PosApi, key: string, value: string) {
  const local = attempts.get(api) ?? new Map<string, string>();
  attempts.set(api, local);
  local.set(key, value);
  if (!value) drafts.get(api)?.delete(key);
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch { /* Sekme deposu kapalıysa aynı kasa bağlantısında belleği kullan. */ }
}

export function cashRequestId(value: string) {
  const parts = value.split('|');
  return (parts.length === 3 || parts.length === 4) && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(parts[2]) ? parts[2] : undefined;
}

export function cashAmount(value: string) {
  const amount = value.split('|')[3];
  return amount && /^\d{1,10}$/.test(amount) ? Number(amount) : undefined;
}

/**
 * Kasa değişince bu kişinin önceki kasada sonucu bilinmeyen işlemi. `prefix` kişiyi ve
 * kasayı taşır. Açılış aranmaz: kasanın açılıp açılmadığı zaten görünür.
 */
export function pastCash(api: PosApi, prefix: string, current: string) {
  const local = attempts.get(api);
  const keys = new Set(local?.keys());
  try { for (let i = 0; i < sessionStorage.length; i++) keys.add(sessionStorage.key(i)!); } catch { /* Bellekteki kayıtlar yeter. */ }
  for (const key of keys) {
    if (key === current || !key.startsWith(prefix)) continue;
    const value = readCash(api, key);
    if (cashRequestId(value) && !value.startsWith('OPEN|')) return { key, value };
  }
  return undefined;
}

export async function cashAttempt(action: string, body: object, previous: string) {
  const data = JSON.stringify(body, (key, value) => key === 'approval' ? undefined : value);
  let digest = '';
  try {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
    digest = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
  } catch { /* Özet alınamıyorsa tekrar öncesi hareket listesi kontrol edilir. */ }
  const fields = body as CashBody;
  const expected = action === 'open' ? 'OPEN' : action === 'movements' ? fields.kind :
    fields.remove ? 'EXPENSE_DELETE' : fields.id ? 'EXPENSE_EDIT' : 'EXPENSE';
  const [kind, prior] = previous.split('|');
  const id = cashRequestId(previous);
  if (previous) {
    if (!digest || expected !== kind || digest !== prior || !id) return null;
    return { id, marker: previous };
  }
  const fresh = newOpId();
  const amount = action === 'open' ? fields.opening : fields.amount;
  return { id: fresh, marker: [expected, digest, fresh, ...(amount === undefined ? [] : [amount])].join('|') };
}
