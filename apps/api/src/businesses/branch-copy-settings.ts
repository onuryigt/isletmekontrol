/**
 * Şube kopyalamanın ayar bölümleri: çalışma saatleri, şubeye özel fiş
 * tasarımları, paket servis ayarı ve teslimat bölgeleri. Kopyalama işleminin
 * içinde çağrılır; kaynak şubeye yazmaz.
 */
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import type { Access } from '../access/access';
import { localClock } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import { defaults, json, type Settings } from '../pos/delivery/settings';

type Branch = { id: string; accountId: string; businessId: string; timezone: string | null };

/** Şubenin bugününden sonraki özel günler; geçmiş istisna yeni şubede anlamsızdır. */
async function upcoming(tx: Tx, source: Branch) {
  const tz = source.timezone ?? (await tx.business.findUniqueOrThrow({ where: { id: source.businessId }, select: { timezone: true } })).timezone;
  return { branchId: source.id, date: { gte: new Date(`${localClock(new Date(), tz).day}T00:00:00.000Z`) } };
}

export async function settingCounts(tx: Tx, source: Branch) {
  const where = { branchId: source.id };
  const [workingDays, specialDays, receipts, deliveryZones, deliverySettings] = await Promise.all([
    tx.branchWorkingHours.count({ where }),
    tx.branchSpecialDay.count({ where: await upcoming(tx, source) }),
    tx.posReceiptTemplate.count({ where: { ...where, archivedAt: null } }),
    tx.posDeliveryZone.count({ where }),
    tx.posDeliverySettings.count({ where }),
  ]);
  return { workingDays, specialDays, receipts, deliveryZones, deliverySettings };
}

export async function copyHours(tx: Tx, access: Access, source: Branch, branch: Branch) {
  const to = { accountId: source.accountId, branchId: branch.id };
  const days = await tx.branchWorkingHours.findMany({ where: { branchId: source.id } });
  await tx.branchWorkingHours.createMany({ data: days.map((d) => ({ ...to, weekday: d.weekday, closed: d.closed, openMinute: d.openMinute, closeMinute: d.closeMinute, updatedById: access.userId })) });
  const policy = await tx.branchHolidayPolicy.findUnique({ where: { branchId: source.id } });
  if (policy) await tx.branchHolidayPolicy.create({ data: { ...to, closedOnHolidays: policy.closedOnHolidays, updatedById: access.userId } });
  const special = await tx.branchSpecialDay.findMany({ where: await upcoming(tx, source) });
  await tx.branchSpecialDay.createMany({ data: special.map((d) => ({ ...to, date: d.date, open: d.open, openMinute: d.openMinute, closeMinute: d.closeMinute, note: d.note, createdById: access.userId })) });
  return { workingDays: days.length, specialDays: special.length };
}

/**
 * İşletme geneli tasarım yeni şubede zaten geçerlidir. `stationIds`: kaynağa
 * özel istasyonun kopyası. İstasyonu taşınmayan mutfak tasarımı atlanır; boş
 * istasyon listesi "bütün istasyonlar" demek olurdu.
 */
export async function copyReceipts(tx: Tx, source: Branch, branch: Branch, by: string | null, stationIds: ReadonlyMap<string, string>) {
  const rows = await tx.posReceiptTemplate.findMany({ where: { branchId: source.id, archivedAt: null }, orderBy: { createdAt: 'asc' } });
  const shared = new Set((await tx.posStation.findMany({ where: { businessId: source.businessId, branchId: null, archivedAt: null }, select: { id: true } })).map((s) => s.id));
  const plan = rows.flatMap((r) => {
    const stations = r.stationIds.flatMap((id) => stationIds.get(id) ?? (shared.has(id) ? id : []));
    return stations.length === r.stationIds.length ? [{ r, id: randomUUID(), stations }] : [];
  });
  const start = Date.now();
  await tx.posReceiptTemplate.createMany({
    data: plan.map(({ r, id, stations }, i) => ({
      id, accountId: r.accountId, businessId: r.businessId, branchId: branch.id, kind: r.kind, name: r.name, blocks: r.blocks as Prisma.InputJsonValue, stationIds: stations,
      isActive: r.isActive, version: 1, updatedByName: by, createdAt: new Date(start + i),
    })),
  });
  await tx.posReceiptTemplateVersion.createMany({ data: plan.map(({ r, id }) => ({ accountId: r.accountId, templateId: id, version: 1, name: r.name, blocks: r.blocks as Prisma.InputJsonValue, createdByName: by })) });
  const skipped = rows.length - plan.length;
  return { receipts: plan.length, ...(skipped ? { receiptsSkipped: skipped } : {}) };
}

/** Platform bağlantısı, QR menü ve kurye listesi taşınmaz: ilk ikisi şubeye özel anahtar ve adres taşır, kuryeyi şube seçer. */
export async function copyDelivery(tx: Tx, source: Branch, branch: Branch) {
  const to = { accountId: source.accountId, branchId: branch.id };
  const row = await tx.posDeliverySettings.findFirst({ where: { branchId: source.id } });
  if (row) {
    const from = (row.settings as unknown as Settings).branch;
    const next: Settings = { ...structuredClone(defaults), branch: { ...from, scheduledOrders: from.scheduledOrders ?? true, assign: false, couriers: [] } };
    await tx.posDeliverySettings.create({ data: { ...to, settings: json(next) } });
  }
  const zones = await tx.posDeliveryZone.findMany({ where: { branchId: source.id } });
  await tx.posDeliveryZone.createMany({
    data: zones.map((z) => ({ ...to, name: z.name, neighborhoods: z.neighborhoods, minimum: z.minimum, fee: z.fee, taxRateBp: z.taxRateBp, active: z.active, sortOrder: z.sortOrder })),
  });
  return { deliveryZones: zones.length, deliverySettings: row ? 1 : 0 };
}
