/**
 * Satış raporunun şube süzgeci: bölge, şube formatı ve rapordan çıkarılan
 * şube. Hep kişinin zaten görebildiği şubeler (`scope`) üstünde daraltır,
 * hiçbir zaman genişletmez.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';

import type { Tx } from '../db/prisma.service';
import { t, type Lang } from '../i18n/dictionary';
import type { DepthQueryDto } from './dto';
import type { SalesScope, ScopeBranch } from './sales-reports.service';

type UnitQuery = Pick<DepthQueryDto, 'regions' | 'formats' | 'excludeBranches'>;

export interface AppliedUnits {
  /** Seçilen bölge ve formatların adları. */
  regions: string[];
  formats: string[];
  /** Rapordan çıkarılan şubelerin adları; toplama girmezler. */
  excluded: string[];
}

export const NO_UNITS: AppliedUnits = { regions: [], formats: [], excluded: [] };

const ids = (raw: string | undefined) => [...new Set((raw ?? '').toLowerCase().split(',').filter(Boolean))];

/** Ad birden çok işletmede geçebilir: kapsamda birden çok işletme varsa işletmesiyle yazılır. */
function names(branches: ScopeBranch[], all: ScopeBranch[]) {
  const many = new Set(all.map((b) => b.businessId)).size > 1;
  return branches.map((b) => (many ? `${b.businessName} › ${b.name}` : b.name));
}

export async function narrowScope(tx: Tx, scope: SalesScope, q: UnitQuery): Promise<{ branches: ScopeBranch[]; applied: AppliedUnits }> {
  const regionIds = ids(q.regions);
  const formatIds = ids(q.formats);
  // Görülmeyen ya da olmayan şube zaten raporda değildir; varlığı da belli edilmez.
  const excludeIds = new Set(ids(q.excludeBranches));
  if (!regionIds.length && !formatIds.length && !excludeIds.size) return { branches: scope.branches, applied: NO_UNITS };

  const [regions, formats, profiles] = await Promise.all([
    regionIds.length ? tx.networkRegion.findMany({ where: { OR: [{ id: { in: regionIds } }, { parentId: { in: regionIds } }] }, select: { id: true, name: true }, orderBy: { name: 'asc' } }) : [],
    formatIds.length ? tx.branchFormat.findMany({ where: { id: { in: formatIds } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }) : [],
    regionIds.length || formatIds.length ? tx.branchProfile.findMany({ where: { branchId: { in: scope.branchIds } }, select: { branchId: true, regionId: true, formatId: true } }) : [],
  ]);
  const chosen = regions.filter((r) => regionIds.includes(r.id));
  if (chosen.length !== regionIds.length) throw new NotFoundException('Bölge bulunamadı.');
  if (formats.length !== formatIds.length) throw new NotFoundException('Format bulunamadı.');

  const profile = new Map(profiles.map((p) => [p.branchId, p]));
  // Bölge seçilince alanlarının şubeleri de girer.
  const inRegion = new Set(regions.map((r) => r.id));
  const matched = scope.branches.filter((b) => {
    const p = profile.get(b.id);
    return (!regionIds.length || (!!p?.regionId && inRegion.has(p.regionId))) && (!formatIds.length || (!!p?.formatId && formatIds.includes(p.formatId)));
  });
  const branches = matched.filter((b) => !excludeIds.has(b.id));
  // Boş kapsam sıfır ciro gibi görünmesin.
  if (!branches.length) throw new BadRequestException('Seçilen bölge, format ve şubelerle satışını görebildiğiniz şube kalmadı.');
  return {
    branches,
    applied: { regions: chosen.map((r) => r.name), formats: formats.map((f) => f.name), excluded: names(matched.filter((b) => excludeIds.has(b.id)), scope.branches) },
  };
}

/** Süzgecin rapora ve dosyaya yazılan satırları. */
export function unitNotes(a: AppliedUnits, lang: Lang): string[] {
  return [
    ...(a.regions.length ? [t(lang, 'Bölge: {liste}', { liste: a.regions.join(', ') })] : []),
    ...(a.formats.length ? [t(lang, 'Şube formatı: {liste}', { liste: a.formats.join(', ') })] : []),
    ...(a.excluded.length ? [t(lang, 'Rapordan çıkarılan şubeler toplama girmez: {liste}', { liste: a.excluded.join(', ') })] : []),
  ];
}

/** Süzgeç seçenekleri: yalnız kişinin görebildiği şubelerin bölge ve formatları. */
export async function unitOptions(tx: Tx, scope: SalesScope) {
  const profiles = await tx.branchProfile.findMany({ where: { branchId: { in: scope.branchIds } }, select: { regionId: true, formatId: true } });
  const regionIds = [...new Set(profiles.flatMap((p) => p.regionId ?? []))];
  const formatIds = [...new Set(profiles.flatMap((p) => p.formatId ?? []))];
  const own = regionIds.length ? await tx.networkRegion.findMany({ where: { id: { in: regionIds }, archivedAt: null }, select: { id: true, name: true, parentId: true } }) : [];
  const known = new Set(own.map((r) => r.id));
  const parentIds = [...new Set(own.flatMap((r) => (r.parentId && !known.has(r.parentId) ? r.parentId : [])))];
  const parents = parentIds.length ? await tx.networkRegion.findMany({ where: { id: { in: parentIds }, archivedAt: null }, select: { id: true, name: true, parentId: true } }) : [];
  const formats = formatIds.length ? await tx.branchFormat.findMany({ where: { id: { in: formatIds }, archivedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } }) : [];
  return {
    regions: [...own, ...parents].sort((a, b) => a.name.localeCompare(b.name, 'tr')).map((r) => ({ value: r.id, label: r.name, parentId: r.parentId })),
    formats: formats.map((f) => ({ value: f.id, label: f.name })),
    branches: scope.branches.map((b) => ({ value: b.id, label: b.name, business: b.businessName, archived: b.archived })),
  };
}
