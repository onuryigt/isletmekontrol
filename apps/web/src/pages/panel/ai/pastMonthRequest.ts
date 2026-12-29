/**
 * Geçmiş ay önerisinin istek kimliği. Yanıtı kaybolan istek (kopan ağ, zaman aşımı) aynı
 * kimlikle yinelenmezse sunucu ikinci sohbet açar ve yorum ikinci kez kredi harcar; bu yüzden
 * kimlik sekme değişince ve sayfa yenilenince de durur. Sonuç alınınca silinir.
 */
import { newOpId } from '../../pos/posApi';

export interface PastMonth { branchId: string; month: string; comment: boolean }

const PREFIX = 'ik.aylik-oneri:';
/** Tarayıcı kayda izin vermiyorsa kimlik sayfa yenilenene kadar burada durur. */
const memory = new Map<string, string>();
const keyOf = (accountId: string | null, { branchId, month, comment }: PastMonth) => PREFIX + JSON.stringify([accountId, branchId, month, comment]);

function read(key: string): string | null {
  const id = memory.get(key);
  if (id) return id;
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function heldRequestId(accountId: string | null, choice: PastMonth): string {
  const key = keyOf(accountId, choice);
  const id = read(key) ?? newOpId();
  memory.set(key, id);
  try {
    sessionStorage.setItem(key, id);
  } catch { /* yalnız bellek */ }
  return id;
}

/** `id`: sonucu alınan istek. Geç gelen eski sonuç, sonradan açılmış isteğin kimliğini silmez. */
export function releaseRequestId(accountId: string | null, choice: PastMonth, id: string) {
  const key = keyOf(accountId, choice);
  if (read(key) !== id) return;
  memory.delete(key);
  try {
    sessionStorage.removeItem(key);
  } catch { /* yalnız bellek */ }
}
