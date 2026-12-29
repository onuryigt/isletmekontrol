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

export function heldRequestId(accountId: string | null, choice: PastMonth): string {
  const key = keyOf(accountId, choice);
  let id = memory.get(key) ?? null;
  try {
    id ??= sessionStorage.getItem(key);
  } catch { /* yalnız bellek */ }
  id ??= newOpId();
  memory.set(key, id);
  try {
    sessionStorage.setItem(key, id);
  } catch { /* yalnız bellek */ }
  return id;
}

export function releaseRequestId(accountId: string | null, choice: PastMonth) {
  const key = keyOf(accountId, choice);
  memory.delete(key);
  try {
    sessionStorage.removeItem(key);
  } catch { /* yalnız bellek */ }
}
