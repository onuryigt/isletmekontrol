/**
 * Şube kopyalamanın ayar bölümleri: çalışma saatleri, şubeye özel fiş
 * tasarımları, paket servis ayarı, teslimat bölgeleri, yazıcı ve cihazlar. Kopyalama işleminin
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
  const [workingDays, specialDays, receipts, deliveryZones, deliverySettings, printers, terminals, drawers] = await Promise.all([
    tx.branchWorkingHours.count({ where }),
    tx.branchSpecialDay.count({ where: await upcoming(tx, source) }),
    tx.posReceiptTemplate.count({ where: { ...where, archivedAt: null } }),
    tx.posDeliveryZone.count({ where }),
    tx.posDeliverySettings.count({ where }),
    tx.posPrinter.count({ where: { ...where, archivedAt: null } }),
    tx.posTerminal.count({ where: { ...where, revokedAt: null } }),
    tx.posDrawer.count({ where: { ...where, archivedAt: null } }),
  ]);
  return { workingDays, specialDays, receipts, deliveryZones, deliverySettings, printers, terminals, drawers };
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

type Ids = ReadonlyMap<string, string>;

/**
 * Yazıcılar, kasalar ve terminaller; aralarındaki bağ yeni şubenin kayıtlarına
 * kurulur. Ağ yazıcısının adresi boş gelir: aynı ağdaki ikinci şubenin fişi
 * kaynağın yazıcısından çıkmasın. Terminal eşleşmemiş açılır; anahtarı, kuyruğu
 * ve oturumu kaynakta kalır. Salonu ya da istasyonu taşınmayan bağ düşer.
 */
export async function copyDevices(tx: Tx, access: Access, source: Branch, branch: Branch, by: string | null, ids: { areas: Ids; centers: Ids; stations: Ids }) {
  const from = { branchId: source.id };
  const to = { accountId: source.accountId, branchId: branch.id };
  const order = [{ sortOrder: 'asc' as const }, { id: 'asc' as const }];
  const printers = await tx.posPrinter.findMany({ where: { ...from, archivedAt: null }, orderBy: order });
  const terminals = await tx.posTerminal.findMany({ where: { ...from, revokedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const drawers = await tx.posDrawer.findMany({ where: { ...from, archivedAt: null }, orderBy: order });
  const fresh = (rows: { id: string }[]) => new Map(rows.map((r) => [r.id, randomUUID() as string]));
  const [printerIds, terminalIds, drawerIds] = [fresh(printers), fresh(terminals), fresh(drawers)];
  const at = (map: Ids, id: string | null) => (id && map.get(id)) || null;
  const shared = new Set((await tx.posStation.findMany({ where: { businessId: source.businessId, branchId: null, archivedAt: null }, select: { id: true } })).map((s) => s.id));
  const start = Date.now();

  await tx.posDrawer.createMany({
    data: drawers.map((d) => ({ ...to, id: drawerIds.get(d.id)!, name: d.name, main: d.main, sortOrder: d.sortOrder, noSaleLimit: d.noSaleLimit, treatPoints: d.treatPoints, deviation: d.deviation, resetStock: d.resetStock, maxOpenHours: d.maxOpenHours })),
  });
  await tx.posTerminal.createMany({
    data: terminals.map((x, i) => ({
      ...to, id: terminalIds.get(x.id)!, name: x.name, createdById: access.userId, createdAt: new Date(start + i), profileId: x.profileId, settings: terminalSettings(x.settings, ids.areas),
      printBridgeId: at(terminalIds, x.printBridgeId), billPrinterId: at(printerIds, x.billPrinterId), labelPrinterId: at(printerIds, x.labelPrinterId), kitchenScreenId: at(printerIds, x.kitchenScreenId), drawerId: at(drawerIds, x.drawerId),
      revenueCenterId: at(ids.centers, x.revenueCenterId), paymentDrawerEnabled: x.paymentDrawerEnabled,
    })),
  });
  await tx.posPrinter.createMany({
    data: printers.map((p, i) => ({
      ...to, id: printerIds.get(p.id)!, businessId: p.businessId, createdAt: new Date(start + i), name: p.name, kind: p.kind, deviceType: p.deviceType, connection: p.connection,
      host: null, port: p.port, usbName: p.usbName, bridgeTerminalId: at(terminalIds, p.bridgeTerminalId), columns: p.columns,
      stationId: at(ids.stations, p.stationId) ?? (p.stationId && shared.has(p.stationId) ? p.stationId : null),
      isDefault: p.isDefault, copies: p.copies, settings: p.connection === 'CLOUD' || p.settings === null ? Prisma.DbNull : (p.settings as Prisma.InputJsonValue), sortOrder: p.sortOrder, updatedByName: by,
    })),
  });
  // Kendi tablosuna bakan bağlar, satırların hepsi yazıldıktan sonra.
  for (const x of terminals) if (at(terminalIds, x.bridgeTerminalId)) await tx.posTerminal.update({ where: { id: terminalIds.get(x.id)! }, data: { bridgeTerminalId: at(terminalIds, x.bridgeTerminalId) } });
  for (const p of printers) if (at(printerIds, p.backupPrinterId)) await tx.posPrinter.update({ where: { id: printerIds.get(p.id)! }, data: { backupPrinterId: at(printerIds, p.backupPrinterId) } });
  const routes = await tx.posStationRoute.findMany({ where: { printerId: { in: [...printerIds.keys()] }, stationId: null } });
  await tx.posStationRoute.createMany({ data: routes.map((r) => ({ accountId: r.accountId, businessId: r.businessId, printerId: printerIds.get(r.printerId!)!, menuItemId: r.menuItemId, menuCategoryId: r.menuCategoryId })) });
  const blank = printers.filter((p) => p.connection === 'NETWORK').length;
  return { printers: printers.length, terminals: terminals.length, drawers: drawers.length, ...(blank ? { printersWithoutAddress: blank } : {}) };
}

/** Terminale özel bölüm seçimi yeni şubenin bölümlerine çevrilir; karşılığı yoksa seçim düşer (bütün bölümler). */
function terminalSettings(value: Prisma.JsonValue, areas: Ids) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return Prisma.DbNull;
  const { areaIds, startAreaId, ...rest } = value as Record<string, Prisma.JsonValue>;
  const mapped = Array.isArray(areaIds) ? areaIds.flatMap((id) => areas.get(String(id)) ?? []) : [];
  const first = typeof startAreaId === 'string' ? areas.get(startAreaId) : undefined;
  return { ...rest, ...(mapped.length ? { areaIds: mapped } : {}), ...(first ? { startAreaId: first } : {}) } as Prisma.InputJsonValue;
}
