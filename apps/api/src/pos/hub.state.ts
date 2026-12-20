/**
 * Yerel merkez: şube satırı, dönem sırları, devir listesi ve personel kanıtı
 * (docs/pos-cevrimdisi.md §23.6, §23.9). Nest servislerinden bağımsızdır;
 * `hub.service.ts`, terminal kaldırma (`terminals.service.ts`) ve PIN girişi
 * (`staff.service.ts`) kullanır.
 */
import { Prisma } from '@prisma/client';

import { audit } from '../audit/audit';
import { type Tx } from '../db/prisma.service';
import { openConnectionSecret, sealConnectionSecret } from '../pos-hub/secret';
import { newHubSecret } from './hub.sign';

/** Saklanan dönem sayısı: taşıma ve işlem imzası bu dönemlerin hepsini kabul eder. */
export const HUB_EPOCH_WINDOW = 5;
/** Değiştirilen ana kasanın aktarım yapabileceği süre. */
export const HUB_HANDOVER_MS = 7 * 24 * 3600_000;
/** Aktarım hakkı süren eski ana kasa sayısı (hızlı A→B→C değişiminde A da korunur). */
export const HUB_HANDOVER_MAX = 5;
/**
 * Personel kanıtı: cihazdaki çevrimdışı PIN kaydı son çevrimiçi PIN girişinden 7 gün
 * geçerlidir (`offlinePin.ts`). Pencere işlemin zamanına göre ölçülür, aktarım anına göre değil.
 */
export const HUB_STAFF_PROOF_MS = 7 * 24 * 3600_000;
/**
 * Aktarılan işlemin kabul edilen en eski zamanı (aktarım anından geriye): ana kasa
 * değişince eskisinin aktarım hakkı da bu kadardır. Daha eski (ya da bozuk) `clientAt` bu sınıra çekilir.
 */
export const HUB_OP_MAX_AGE_MS = HUB_HANDOVER_MS;
/** İptal anı ile ana kasanın işlemi aldığı an arasında tanınan pay (gecikme ve saat düzeltmesindeki sapma). */
export const HUB_REVOKE_GRACE_MS = 60_000;
/** Giriş kaydında tutulan geçmiş (personel kanıtı penceresi + en eski aktarılabilir işlem + pay). */
export const STAFF_LOGIN_KEEP_MS = HUB_STAFF_PROOF_MS + HUB_OP_MAX_AGE_MS + 24 * 3600_000;
/** Giriş geçmişinde en çok kayıt; aynı saat içindeki ikinci giriş eklenmez. */
export const STAFF_LOGIN_MAX = 64;
const STAFF_LOGIN_GAP_MS = 3600_000;

export type HubRow = {
  branchId: string;
  accountId: string;
  hubTerminalId: string | null;
  epoch: number;
  keys: unknown;
  handovers: unknown;
  addresses: string[];
  port: number | null;
  reportedAt: Date | null;
  rotatedAt: Date;
};

/** Bir dönemin şifreli sırları: `s` taşıma, `o` işlem; `t` dönemin başladığı an (ms). */
export type KeyEntry = { e: number; s: string; o: string; t?: number };
/** Aktarım hakkı süren eski ana kasa: `until` ISO. */
export type Handover = { terminalId: string; until: string };

/** Süresi dolmamış devirler, yeniden eskiye. */
export function liveHandovers(raw: unknown, now = Date.now()): Handover[] {
  if (!Array.isArray(raw)) return [];
  return (raw as unknown[])
    .filter((h): h is Handover => !!h && typeof h === 'object' && typeof (h as Handover).terminalId === 'string' && typeof (h as Handover).until === 'string')
    .filter((h) => Date.parse(h.until) > now)
    .slice(0, HUB_HANDOVER_MAX);
}

/**
 * Personelin bu cihazdaki giriş geçmişi (`pos_staff_logins.recent`): yeni giriş eklenir,
 * `STAFF_LOGIN_KEEP_MS`'den eskiler düşer; son kayıttan bir saat geçmediyse eklenmez
 * (pencerenin başı korunur).
 */
export function nextLoginHistory(recent: readonly Date[], now: number): Date[] {
  const kept = recent.filter((d) => d.getTime() > now - STAFF_LOGIN_KEEP_MS && d.getTime() <= now).sort((a, b) => a.getTime() - b.getTime());
  const last = kept[kept.length - 1];
  if (!last || now - last.getTime() >= STAFF_LOGIN_GAP_MS) kept.push(new Date(now));
  return kept.slice(-STAFF_LOGIN_MAX);
}

/**
 * Personel kanıtı: işlem anından (`at`) önceki `HUB_STAFF_PROOF_MS` içinde, eşiklerden
 * (oturum geçersizleştirme, eşleme) sonra bu cihazda PIN ile giriş var mı. İşlemden
 * sonraki giriş sayılmaz (`skewMs` cihaz saati payı).
 */
export function staffProven(logins: readonly Date[], at: number, floors: readonly (Date | null | undefined)[], skewMs: number): boolean {
  const floor = Math.max(at - HUB_STAFF_PROOF_MS, ...floors.map((d) => d?.getTime() ?? 0));
  return logins.some((d) => d.getTime() >= floor && d.getTime() <= at + skewMs);
}

export const aad = (branchId: string, epoch: number) => `pos-branch-hub:${branchId}:${epoch}`;
export const opAad = (branchId: string, epoch: number) => `pos-branch-hub-op:${branchId}:${epoch}`;
export const seal = (id: string, secret: Buffer) => sealConnectionSecret(id, secret.toString('base64url'));
export const open = (id: string, sealed: string) => Buffer.from(openConnectionSecret<string>(id, sealed), 'base64url');

/** Pencere içindeki dönemler, yeniden eskiye. */
export function entries(row: Pick<HubRow, 'keys' | 'epoch'> | null): KeyEntry[] {
  if (!row || !Array.isArray(row.keys)) return [];
  return (row.keys as unknown[])
    .filter((k): k is KeyEntry => !!k && typeof k === 'object' && Number.isInteger((k as KeyEntry).e) && typeof (k as KeyEntry).s === 'string' && typeof (k as KeyEntry).o === 'string')
    .filter((k) => k.e <= row.epoch && k.e > row.epoch - HUB_EPOCH_WINDOW)
    .sort((a, b) => b.e - a.e)
    .slice(0, HUB_EPOCH_WINDOW);
}


// ---------------------------------------------------------------- sır

export async function lockedHub(tx: Tx, branchId: string): Promise<HubRow | null> {
  await tx.$queryRaw`SELECT branch_id FROM pos_branch_hubs WHERE branch_id = ${branchId}::uuid FOR UPDATE`;
  return tx.posBranchHub.findUnique({ where: { branchId } });
}

/**
 * Satırı kilitleyip okur; ana kasa terminali kaldırıldıysa seçimi kapatır,
 * son yenilemeden sonra şubede eşlemesi kaldırılan ya da yeniden eşlenen
 * terminal varsa sırrı yeniler. Terminal kaldırılınca (`terminals.service.ts`
 * `revoke`) aynı işlemde hemen çağrılır: iptalden sonraki dönem iptal anından
 * sonra başlar (aktarımda "iptalden sonra" sinyali, §23.6).
 */
export async function refreshBranchHub(tx: Tx, accountId: string, branchId: string, userId: string | null): Promise<HubRow | null> {
  const row = await lockedHub(tx, branchId);
  if (!row?.hubTerminalId) return row;
  const hub = await tx.posTerminal.findUnique({ where: { id: row.hubTerminalId }, select: { branchId: true, revokedAt: true } });
  if (!hub || hub.revokedAt || hub.branchId !== branchId) {
    const next = await rotateHub(tx, accountId, branchId, row, null);
    await audit(tx, { accountId, userId }, { action: 'pos.hub_set', entityType: 'Branch', entityId: branchId, meta: { terminalId: null, previous: row.hubTerminalId, epoch: next.epoch, reason: 'hub_terminal_revoked' } });
    return next;
  }
  const stale = await tx.posTerminal.findFirst({
    where: { branchId, OR: [{ revokedAt: { gt: row.rotatedAt } }, { pairedAt: { gt: row.rotatedAt }, createdAt: { lt: row.rotatedAt } }] },
    select: { id: true },
  });
  if (!stale) return row;
  const next = await rotateHub(tx, accountId, branchId, row, row.hubTerminalId);
  await audit(tx, { accountId, userId }, { action: 'pos.hub_rotated', entityType: 'Branch', entityId: branchId, meta: { terminalId: row.hubTerminalId, epoch: next.epoch, reason: 'terminal_changed', changedTerminalId: stale.id } });
  return next;
}

/**
 * Yeni dönem: ana kasa seçiliyse iki yeni sır eklenir; pencere dışındaki
 * dönemler düşer. Kapatmada (`null`) eski dönemler pencere içinde kalır
 * (eski ana kasanın aktarımı için). Ana kasa değişirse eskisi
 * `HUB_HANDOVER_MS` boyunca aktarım yapabilir; son `HUB_HANDOVER_MAX` değişim
 * ayrı ayrı tutulur (A→B→C'de A'nın hakkı da sürer).
 */
export async function rotateHub(tx: Tx, accountId: string, branchId: string, row: HubRow | null, hubTerminalId: string | null): Promise<HubRow> {
  const now = Date.now();
  const epoch = (row?.epoch ?? 0) + 1;
  const sameHub = !!row?.hubTerminalId && row.hubTerminalId === hubTerminalId;
  const kept = entries(row).filter((k) => k.e > epoch - HUB_EPOCH_WINDOW);
  const keys: KeyEntry[] = hubTerminalId
    ? [{ e: epoch, s: seal(aad(branchId, epoch), newHubSecret()), o: seal(opAad(branchId, epoch), newHubSecret()), t: now }, ...kept].slice(0, HUB_EPOCH_WINDOW)
    : kept;
  const previous = row?.hubTerminalId && !sameHub ? row.hubTerminalId : null;
  const handovers: Handover[] = [
    ...(previous ? [{ terminalId: previous, until: new Date(now + HUB_HANDOVER_MS).toISOString() }] : []),
    // Yeni ana kasa artık devir listesinde durmaz; aynı terminal bir kez (en yeni süresiyle).
    ...liveHandovers(row?.handovers, now).filter((h) => h.terminalId !== previous && h.terminalId !== hubTerminalId),
  ].slice(0, HUB_HANDOVER_MAX);
  const data = {
    hubTerminalId,
    epoch,
    keys: keys as unknown as Prisma.InputJsonValue,
    handovers: handovers as unknown as Prisma.InputJsonValue,
    ...(sameHub ? {} : { addresses: [], port: null, reportedAt: null }),
    rotatedAt: new Date(now),
  };
  return tx.posBranchHub.upsert({ where: { branchId }, create: { branchId, accountId, ...data }, update: data });
}
