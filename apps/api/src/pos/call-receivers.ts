import type { Tx } from '../db/prisma.service';
import { canSell, effectiveSettings, isRole, type TerminalRole } from './settings';

/** Çağrı ekranı olmayan roller: ayar işletme genelinde açık olsa da alıcı sayılmaz. */
const NO_CALLS: readonly TerminalRole[] = ['CUSTOMER_DISPLAY', 'KIOSK', 'PRINT_BRIDGE'];

export interface CallReceiver {
  id: string;
  name: string;
  /** Terminalin zil ayarı. */
  sound: boolean;
  /** false: ayarı kapalı, şubede başka alıcı olmadığı için alıyor. */
  chosen: boolean;
}

/**
 * Masadan gelen çağrıyı (QR, zil, garson çağrısı) alacak terminaller. Görünme,
 * bildirim ve yanıtlama hep buradan sorulur.
 *
 * Ayarı açık satış terminali varsa yalnız ayarı açık olanlar alır. Hiç yoksa
 * çağrı sahipsiz kalmaz, şubenin eşleşmiş bütün satış terminallerine düşer.
 */
export async function callReceivers(tx: Tx, branchId: string): Promise<CallReceiver[]> {
  const rows = await tx.posTerminal.findMany({
    where: { branchId, revokedAt: null, pairedAt: { not: null } },
    select: { id: true, name: true, settings: true, profile: { select: { role: true, settings: true, archivedAt: true } }, branch: { select: { businessId: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (!rows.length) return [];
  const business = await tx.posSettings.findUnique({ where: { businessId: rows[0].branch.businessId }, select: { settings: true } });
  const terminals = rows.map((t) => {
    const profile = t.profile?.archivedAt ? null : t.profile;
    const role: TerminalRole = isRole(profile?.role) ? profile.role : 'CASHIER';
    const { values } = effectiveSettings({ business: business?.settings, profile: profile?.settings, terminal: t.settings });
    return { id: t.id, name: t.name, sells: canSell(role), sound: values.waiterCallBell, chosen: values.waiterCalls && !NO_CALLS.includes(role) };
  });
  const covered = terminals.some((t) => t.chosen && t.sells);
  return terminals.filter((t) => t.chosen || (!covered && t.sells)).map(({ id, name, sound, chosen }) => ({ id, name, sound, chosen }));
}

export async function receivesCalls(tx: Tx, branchId: string, terminalId: string): Promise<boolean> {
  return (await callReceivers(tx, branchId)).some((t) => t.id === terminalId);
}
