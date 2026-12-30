import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { AUDIT_ACTIONS } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import { dayStartIn } from '../reports/period';
import { canSeeActivity, categoryOfAction, prefixesOf, scopeIdsOf, subjectOf, visibleCategories } from './activity';
import { addDays, daysBetween, fromDay, MAX_PERIOD_DAYS } from './period-range';
import { tmsg } from '../i18n/msg';
import { labelText } from '../i18n/label-text';

export interface ActivityQuery {
  category?: string;
  from?: string;
  to?: string;
  branchId?: string;
  actorUserId?: string;
  /** Bu anın öncesi (sayfalama). */
  before?: string;
  limit?: number;
}

const DEFAULT_TZ = 'Europe/Istanbul';
const SCAN_BATCH = 200;
const SCAN_MAX = 3000;

/**
 * Durum akışı: hesabın işlem kaydından, kişinin görebileceği satırlar
 * (bkz. activity.ts). Yeni tablo yoktur; kayıt değişmez, yalnızca okunur.
 * Görünürlük satır satır süzüldüğünden sayfa, en çok SCAN_MAX satır
 * taranarak doldurulur; `nextBefore` kalınan yeri verir.
 */
@Injectable()
export class ActivityService {
  constructor(private readonly db: PrismaService) {}

  async list(access: Access, q: ActivityQuery) {
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 500);
    const cats = visibleCategories(access);
    if (q.category && !cats.some((c) => c.key === q.category)) throw new BadRequestException('Bu türü görme yetkiniz yok.');
    if (q.from && q.to && (q.from > q.to || daysBetween(q.from, q.to) > MAX_PERIOD_DAYS)) {
      throw new BadRequestException(tmsg('Tarih aralığı geçersiz ya da {gun} günden uzun.', { gun: MAX_PERIOD_DAYS }));
    }
    return this.db.run(access, async (tx) => {
      const tzRow = await tx.business.findFirst({ where: { archivedAt: null }, select: { timezone: true }, orderBy: { createdAt: 'asc' } });
      const tz = tzRow?.timezone ?? DEFAULT_TZ;
      const createdAt: Prisma.DateTimeFilter = {};
      if (q.from) createdAt.gte = dayStartIn(fromDay(q.from), tz);
      if (q.to) createdAt.lt = dayStartIn(fromDay(addDays(q.to, 1)), tz);
      if (q.before) {
        const b = new Date(q.before);
        if (Number.isNaN(b.getTime())) throw new BadRequestException('Sayfa imi geçersiz.');
        if (!createdAt.lt || b < (createdAt.lt as Date)) createdAt.lt = b;
      }
      const and: Prisma.AuditLogWhereInput[] = [];
      if (Object.keys(createdAt).length) and.push({ createdAt });
      if (q.actorUserId) and.push({ actorUserId: q.actorUserId });
      if (q.branchId) and.push({ meta: { path: ['branchId'], equals: q.branchId } });
      if (q.category) {
        const prefixes = q.category === 'other' ? [] : prefixesOf(q.category);
        if (q.category === 'other') {
          const known = cats.flatMap((c) => c.prefixes);
          and.push({ NOT: { OR: known.map((p) => ({ action: { startsWith: `${p}.` } })) } });
        } else {
          and.push({ OR: prefixes.map((p) => ({ action: { startsWith: `${p}.` } })) });
        }
      } else if (!access.isOwner) {
        const prefixes = cats.flatMap((c) => c.prefixes);
        and.push({ OR: [{ actorUserId: access.userId }, ...prefixes.map((p) => ({ action: { startsWith: `${p}.` } }))] });
      }
      const where: Prisma.AuditLogWhereInput = and.length ? { AND: and } : {};

      // Şube kimliklerinden işletmeyi bulmak için (kapsam denetimi ve şube adı).
      const branches = await tx.branch.findMany({ select: { id: true, name: true, businessId: true } });
      const branchOf = new Map(branches.map((b) => [b.id, b]));
      type Row = Awaited<ReturnType<typeof tx.auditLog.findMany>>[number];
      const picked: Row[] = [];
      let scanned = 0;
      let cursor: Date | undefined;
      let exhausted = false;
      while (picked.length < limit && scanned < SCAN_MAX) {
        const batch = await tx.auditLog.findMany({
          where: cursor ? { AND: [where, { createdAt: { lt: cursor } }] } : where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: SCAN_BATCH,
        });
        scanned += batch.length;
        for (const r of batch) {
          const ids = scopeIdsOf(r.meta);
          const branch = ids.branchId ? (branchOf.get(ids.branchId) ?? null) : null;
          const row = { action: r.action, actorUserId: r.actorUserId, branch: branch ? { id: branch.id, businessId: branch.businessId } : null, businessId: branch?.businessId ?? ids.businessId };
          if (canSeeActivity(access, row)) picked.push(r);
          if (picked.length >= limit) break;
        }
        if (batch.length < SCAN_BATCH) {
          exhausted = true;
          break;
        }
        cursor = batch[batch.length - 1]!.createdAt;
      }
      const last = picked[picked.length - 1];
      const nextBefore = exhausted && picked.length < limit ? null : picked.length >= limit ? (last?.createdAt.toISOString() ?? null) : (cursor?.toISOString() ?? null);

      const actorIds = [...new Set(picked.map((r) => r.actorUserId).filter((x): x is string => !!x))];
      const actors = actorIds.length ? await tx.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, fullName: true } }) : [];
      const nameOf = new Map(actors.map((a) => [a.id, a.fullName]));
      const items = picked.map((r) => {
        const ids = scopeIdsOf(r.meta);
        const platform = !!r.meta && typeof r.meta === 'object' && (r.meta as Record<string, unknown>).platform === true;
        const cat = categoryOfAction(r.action);
        return {
          id: r.id,
          at: r.createdAt.toISOString(),
          action: r.action,
          label: labelText((AUDIT_ACTIONS as Record<string, string>)[r.action]) ?? r.action,
          category: cat.key,
          categoryLabel: labelText(cat.label),
          actorName: platform ? labelText('Destek ekibi') : r.actorUserId ? (nameOf.get(r.actorUserId) ?? labelText('Silinmiş kişi')) : labelText('Sistem'),
          actorUserId: platform ? null : r.actorUserId,
          mine: r.actorUserId === access.userId,
          branchName: ids.branchId ? (branchOf.get(ids.branchId)?.name ?? null) : null,
          subject: subjectOf(r.meta),
          entityType: r.entityType,
        };
      });
      return {
        items,
        nextBefore,
        categories: cats.map((c) => ({ key: c.key, label: labelText(c.label) })),
        scanned,
      };
    });
  }
}
