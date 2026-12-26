/**
 * Kurye vardiyası açık kişinin hesaptan çıkması, pasife alınması, ayrılması
 * ya da satış yetkisini yitirmesi. Elindeki nakit ve yoldaki paketler sahipsiz
 * kalmasın diye önce vardiyası satış ekranında kapatılır (`shift/close`;
 * yöneticinin PIN oturumu herkesinkini kapatır, kişinin etkin olması gerekmez).
 *
 *  - Nakdi ya da teslim edilmemiş paketi olan vardiya: 409.
 *  - Boş vardiya kapatılır. `shift/close` da boş vardiyada yalnız bunu yapar;
 *    açık bırakılsaydı şubenin kurye ayarları kaydedilemezdi.
 *  - Kasası artık açılamayan şubedeki vardiya (şube ya da işletme kapatılmış,
 *    satış ekranı kapalı) kimseyi bağlamaz: orada teslim alınamazdı. Nakdi
 *    varsa kayıt olduğu gibi durur.
 *
 * Kilit sırası: hesabın PIN kilidi → şubelerin paket kilitleri (kimlik
 * sırasıyla) → üyelik satırı. Paket kilidi `shift/close` ve teslimatınkiyle
 * aynıdır: o anda biten teslimatın nakdi görülmeden karar verilmez.
 */
import { ConflictException } from '@nestjs/common';

import type { Access, BranchRef } from '../../access/access';
import { audit } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { branchBlocks } from '../../modules/branch-policy';
import { loadModuleState } from '../../modules/module-state';
import { membersWithAccess, type MemberFilter } from '../members';
import { settings } from './settings';

export interface CourierShift {
  id: string;
  membershipId: string;
  openedAt: Date;
  branch: BranchRef & { name: string };
  cash: number;
  /** Teslim edilmemiş paket sayısı. */
  packages: number;
  /** Şubenin kasası açılabiliyor: vardiya orada kapatılabilir. */
  closable: boolean;
}

/** Kişilerin açık kurye vardiyaları (kilitsiz okuma). */
export async function openCourierShifts(tx: Tx, accountId: string, ids: string[]): Promise<CourierShift[]> {
  const rows = ids.length ? await tx.posCourierShift.findMany({ where: { membershipId: { in: ids }, closedAt: null }, orderBy: { createdAt: 'asc' } }) : [];
  if (!rows.length) return [];
  const [branches, deliveries, modules, blocks] = await Promise.all([
    tx.branch.findMany({ where: { id: { in: rows.map((r) => r.branchId) } }, select: { id: true, businessId: true, name: true, archivedAt: true, business: { select: { archivedAt: true } } } }),
    tx.posDelivery.findMany({ where: { shiftId: { in: rows.map((r) => r.id) }, completedAt: null }, select: { shiftId: true } }),
    loadModuleState(tx, accountId),
    branchBlocks(tx, accountId),
  ]);
  const till = modules.active.includes('POS') && modules.active.includes('SALES');
  return rows.map((r) => {
    const branch = branches.find((b) => b.id === r.branchId)!;
    return {
      id: r.id,
      membershipId: r.membershipId,
      openedAt: r.createdAt,
      branch: { id: branch.id, businessId: branch.businessId, name: branch.name },
      cash: r.cash,
      packages: deliveries.filter((d) => d.shiftId === r.id).length,
      closable: till && !branch.archivedAt && !branch.business.archivedAt && !blocks.some((b) => b.branchId === branch.id && b.blocked.includes('POS')),
    };
  });
}

/**
 * Kişilerin vardiyası olan ve kurye olarak atandıkları şubelerin paket
 * kilitlerini alır, sonra vardiyaları okur. Üyelik satırı kilitlenmeden önce
 * çağrılır.
 */
export async function lockCourierShifts(tx: Tx, accountId: string, ids: string[]): Promise<CourierShift[]> {
  if (!ids.length) return [];
  const who = new Set(ids);
  const assigned = (await tx.posDeliverySettings.findMany({ select: { branchId: true, settings: true } })).filter((row) => {
    const couriers = (row.settings as { branch?: { couriers?: string[] } } | null)?.branch?.couriers ?? [];
    return couriers.some((id) => who.has(id));
  });
  const branches = new Set([...assigned.map((r) => r.branchId), ...(await openCourierShifts(tx, accountId, ids)).map((s) => s.branch.id)]);
  for (const branchId of [...branches].sort()) await settings(tx, { accountId, branchId }, true);
  const shifts = await openCourierShifts(tx, accountId, ids);
  if (shifts.some((s) => !branches.has(s.branch.id))) {
    throw new ConflictException({ statusCode: 409, code: 'MEMBER_CHANGED', message: 'Kişinin bilgileri siz düzenlerken değişti. Sayfayı yenileyip yeniden deneyin.' });
  }
  return shifts;
}

const holding = (s: CourierShift) => s.closable && (s.cash !== 0 || s.packages > 0);

/** Verilen vardiyalarda iş kalmadıysa kapatır, kaldıysa 409 verir. `ofRole`: ileti kişi değil rol için yazılır. */
export async function settleCourierShifts(tx: Tx, access: Access, shifts: CourierShift[], ofRole = false): Promise<void> {
  const busy = new Set(shifts.filter(holding).map((s) => s.membershipId));
  if (busy.size) {
    throw new ConflictException({
      statusCode: 409,
      code: 'MEMBER_COURIER_SHIFT_OPEN',
      message: ofRole
        ? tmsg('Bu roldeki {sayi} kişinin kapanmamış kurye vardiyası var. Önce satış ekranında paketleri sonuçlandırın, ellerindeki nakdi teslim alıp vardiyaları kapatın.', { sayi: busy.size })
        : tmsg('Bu kişinin kapanmamış kurye vardiyası var. Önce satış ekranında paketleri sonuçlandırın, elindeki nakdi teslim alıp vardiyayı kapatın.'),
    });
  }
  for (const s of shifts) {
    if (s.cash !== 0 || s.packages > 0) continue;
    await tx.posCourierShift.update({ where: { id: s.id, branchId: s.branch.id }, data: { closedAt: new Date() } });
    await audit(tx, access, { action: 'pos.courier_shift_closed', entityType: 'PosCourierShift', entityId: s.id, meta: { membershipId: s.membershipId, branchId: s.branch.id } });
  }
}

/** Kişinin satış yapabildiği vardiya şubeleri. Kapalı modül yetkiyi kaldırmış sayılmaz. */
export async function sellingShifts(tx: Tx, accountId: string, shifts: CourierShift[], who: Pick<MemberFilter, 'ids' | 'roleId'>): Promise<Set<string>> {
  if (!shifts.length) return new Set();
  const members = new Map((await membersWithAccess(tx, accountId, { ...who, anyStatus: true, everyModule: true })).map((m) => [m.membershipId, m.access]));
  return new Set(shifts.filter((s) => members.get(s.membershipId)?.scopeCoversBranch('POS_SELL', s.branch)).map((s) => s.id));
}
