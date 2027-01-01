import { BadRequestException, NotFoundException } from '@nestjs/common';
import { businessCountry } from '../businesses/countries';
import type { Tx } from '../db/prisma.service';
import { assertWholePackage } from './packages/packages';

type Scope = { accountId: string; businessId: string };

/** `branchIds`: katalog yetkisi olmayan şube yöneticisi yalnız kendi şubelerinin yazıcılarını görür. */
export async function catalogSettings(tx: Tx, scope: Scope, editable: boolean, branchIds: string[] = []) {
  const [printers, routes, taxGroups, portions, country] = await Promise.all([
    editable || branchIds.length ? tx.posPrinter.findMany({
      where: { ...scope, archivedAt: null, deviceType: { not: 'LABEL' }, branch: { ...scope, archivedAt: null }, ...(editable ? {} : { branchId: { in: branchIds } }) },
      select: { id: true, branchId: true, name: true, kind: true }, orderBy: { name: 'asc' },
    }) : [],
    editable ? tx.posStationRoute.findMany({
      where: scope,
      select: { menuItemId: true, menuCategoryId: true, printerId: true, station: { select: { name: true, accountId: true, businessId: true, archivedAt: true } } },
    }) : [],
    editable ? tx.posTaxGroup.findMany({ where: scope, select: { id: true, name: true, rateBp: true }, orderBy: { rateBp: 'asc' } }) : [],
    tx.posOption.findMany({
      where: { accountId: scope.accountId, group: { ...scope, archivedAt: null, kind: 'PORTION' }, archivedAt: null, barcode: { not: null } },
      select: { id: true, name: true, groupId: true, barcode: true },
    }),
    businessCountry(tx, scope.businessId),
  ]);
  const active = new Set(printers.map(p => p.id));
  const bySource = new Map<string, string[]>();
  const stations = new Map<string, string[]>();
  for (const r of routes) {
    const key = r.menuItemId ? 'item:' + r.menuItemId : 'category:' + r.menuCategoryId;
    if (r.station && !r.station.archivedAt && r.station.accountId === scope.accountId && r.station.businessId === scope.businessId) {
      stations.set(key, [...(stations.get(key) ?? []), r.station.name]);
    }
    if (r.printerId && active.has(r.printerId)) {
      const ids = bySource.get(key) ?? [];
      ids.push(r.printerId);
      bySource.set(key, ids);
    }
  }
  return { taxRates: country.rates, defaultTaxBp: country.defaultRate, printers, taxGroups, portions, bySource, stations };
}

/** Kaynak kimliği aynı işlemde açılan ya da yetkisi denetlenen satırdan gelir. İstasyonlara dokunulmaz. */
export async function savePrinters(tx: Tx, scope: Scope, source: { menuItemId: string } | { menuCategoryId: string }, ids?: string[]) {
  if (ids === undefined) return;
  const selected = [...new Set(ids)];
  if (selected.length) {
    const count = await tx.posPrinter.count({
      where: { ...scope, id: { in: selected }, archivedAt: null, deviceType: { not: 'LABEL' }, branch: { ...scope, archivedAt: null } },
    });
    if (count !== selected.length) throw new NotFoundException('Yazıcı bulunamadı veya yönlendirmeye kapalı.');
  }
  await tx.posStationRoute.deleteMany({ where: { ...scope, ...source, printerId: { not: null }, stationId: null } });
  if (selected.length) await tx.posStationRoute.createMany({ data: selected.map(printerId => ({ ...scope, ...source, printerId })) });
}

// Oranı mevcut pos_product_tax_rate tetikleyicisi kilitli okur.
// Burada yabancı kimliği veritabanı hatasına düşmeden reddediyoruz.
export async function checkTaxGroup(tx: Tx, scope: Scope, id?: string | null) {
  if (!id) return;
  if (!await tx.posTaxGroup.count({ where: { ...scope, id } })) throw new NotFoundException('KDV grubu bulunamadı.');
}

export function checkNights(saleUnit: string, quantity: number) {
  if (saleUnit === 'LODGING' && !Number.isInteger(quantity)) {
    throw new BadRequestException({ statusCode: 400, code: 'POS_QUANTITY_INVALID', message: 'Gece sayısı tam sayı olmalı.' });
  }
}

export async function checkChangedQuantity(tx: Tx, scope: Scope, id: string | null, quantity: number) {
  if (!id || Number.isInteger(quantity)) return;
  const item = await tx.posMenuItem.findFirst({ where: { accountId: scope.accountId, businessId: scope.businessId, id }, select: { saleUnit: true } });
  if (item) checkNights(item.saleUnit, quantity);
  await assertWholePackage(tx, id, quantity);
}
