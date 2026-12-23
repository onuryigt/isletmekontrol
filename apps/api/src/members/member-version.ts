/**
 * Kişinin sürümü: kişi listesi, kart ve değişiklik yanıtlarındaki `version`.
 * Form açıkken başka bir yöneticinin kaydettiği ayrılış, pasife alma, rol ya
 * da şube değişikliği, formun eski haliyle sessizce geri alınmasın diye
 * istemci bunu `expectedVersion` olarak geri gönderir.
 *
 * Sayaç ya da `updatedAt` değil, kişinin kendi verisinin özetidir: hiçbir
 * yazan yer onu ilerletmeyi unutamaz (birimler ve ad başka tablolardadır,
 * üyelik satırının tarihine yansımaz), kişinin panel dilini seçmesi gibi
 * ilgisiz bir yazma da formu düşürmez. Aynı hale dönen kişinin sürümü de
 * eskisidir: o durumda formun ezeceği bir değişiklik kalmamıştır.
 *
 * PIN girmez: hiçbir kişi formu PIN'i yazmaz ve kart açıkken PIN yenilemek
 * aynı karttaki kaydı düşürmemelidir. Rolün adı ve izinleri de girmez; kişiye
 * verilen rol girer.
 */
import { ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';

interface MemberState {
  id: string;
  userId: string;
  roleId: string;
  status: string;
  hiredOn: Date | null;
  shiftEnabled: boolean;
  leftOn: Date | null;
  leaveReason: string | null;
  leaveNote: string | null;
  departedAt: Date | null;
  user: { fullName: string; tillAccountId: string | null };
  units: { businessId: string | null; branchId: string | null }[];
}

export function memberVersion(m: MemberState): string {
  const state = [
    m.id,
    m.userId,
    m.user.fullName,
    m.user.tillAccountId,
    m.roleId,
    m.status,
    m.hiredOn,
    m.shiftEnabled,
    m.leftOn,
    m.leaveReason,
    m.leaveNote,
    m.departedAt,
    m.units.map((u) => `${u.businessId ?? ''}/${u.branchId ?? ''}`).sort(),
  ];
  return createHash('sha256').update(JSON.stringify(state)).digest('base64url');
}

/**
 * Üyelik satırı kilitlendikten sonra okunan kişiyle çağrılır. Sürüm
 * göndermeyen eski istemci denetlenmez.
 */
export function assertMemberVersion(expected: string | null | undefined, m: MemberState): void {
  if (expected == null || expected === memberVersion(m)) return;
  throw new ConflictException({ statusCode: 409, code: 'MEMBER_CHANGED', message: 'Kişinin bilgileri siz düzenlerken değişti. Sayfayı yenileyip yeniden deneyin.' });
}
