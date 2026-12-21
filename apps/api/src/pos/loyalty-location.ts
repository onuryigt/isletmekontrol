/**
 * u-sadakat-qr 15: cüzdan kartında şube konumu harita bağlantısıyla. Kart
 * ayarında şube seçilir; bağlantı şubenin koordinatından (yoksa adresinden)
 * üretilir. Haritalar uygulaması olan telefon bağlantıyı uygulamada açar.
 */
import { NotFoundException } from '@nestjs/common';

import { Tx } from '../db/prisma.service';

export interface MapBranch { latitude: number | null; longitude: number | null; address: string | null; name: string }

/** Koordinat varsa koordinat, yoksa adres; ikisi de yoksa bağlantı yok. */
export function mapUrl(b: MapBranch | null | undefined): string | null {
  if (!b) return null;
  const lat = b.latitude, lng = b.longitude;
  if (lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)) {
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(`${lat.toFixed(6)},${lng.toFixed(6)}`);
  }
  const address = b.address?.trim();
  return address ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(`${b.name}, ${address}`) : null;
}

const select = { id: true, name: true, address: true, latitude: true, longitude: true, archivedAt: true } as const;

/** Kart için seçilebilecek şubeler (arşivlenmemiş) ve her birinin bağlantısı. */
export async function cardBranches(tx: Tx, businessId: string) {
  const rows = await tx.branch.findMany({ where: { businessId, archivedAt: null }, select, orderBy: { name: 'asc' } });
  return rows.map((b) => ({ id: b.id, name: b.name, address: b.address, mapUrl: mapUrl(b) }));
}

/** Kaydetmede: seçilen şube bu işletmenin arşivlenmemiş şubesi ve haritada bulunabilir olmalı. */
export async function checkCardBranch(tx: Tx, businessId: string, branchId: string) {
  const b = await tx.branch.findFirst({ where: { id: branchId, businessId, archivedAt: null }, select });
  if (!b) throw new NotFoundException('Kart konumu için seçilen şube bulunamadı.');
  return mapUrl(b);
}

/** Kartta gösterilecek konum: kayıtlı şube arşivlendiyse bağlantı düşer, metin kalır. */
export async function cardLocation(tx: Tx, businessId: string, rules: unknown) {
  const r = (rules ?? {}) as { location?: unknown; locationBranchId?: unknown };
  const text = typeof r.location === 'string' ? r.location : '';
  const branchId = typeof r.locationBranchId === 'string' ? r.locationBranchId : null;
  const b = branchId ? await tx.branch.findFirst({ where: { id: branchId, businessId, archivedAt: null }, select }) : null;
  return { location: text, mapUrl: mapUrl(b), branchId: b?.id ?? null };
}
