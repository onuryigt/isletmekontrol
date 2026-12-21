/**
 * Fiyat versiyonları.
 *
 * İşletme ayarı (`pos_settings.price_versioning`) açıkken panelden girilen
 * fiyat (ürün formu, şube fiyatı, toplu fiyat, Excel ile fiyat) hemen geçmez;
 * işletmenin tek açık taslağına kalem olarak yazılır. Taslak birlikte
 * yayınlanır:
 *
 * - Hemen: bütün kalemler tek veritabanı işleminde uygulanır (ya hepsi ya
 *   hiçbiri; ara "yayınlanıyor" durumu yoktur). Uygulama mevcut fiyat
 *   uygulayıcısıyla (`price-schedule.ts`) yapılır; fiyat değişikliği kaydı
 *   yazılır, kasalar menüyü ETag ile kendiliğinden yeniler.
 * - İleri tarihte: her kalem için ileri tarihli fiyat kaydı açılır; zamanı
 *   gelince mevcut uygulayıcı uygular. Versiyonun durumu okunurken
 *   güncellenir (bütün kayıtlar uygulandıysa "Yayında"; dışarıdan iptal
 *   edilen kayıt varsa "Başarısız" ve kaç kalemin uygulanmadığı yazılır).
 *
 * Yeni ürünün ilk fiyatı taslağa gitmez (canlı fiyatı yoktur); Excel ile
 * ürün içe aktarma da ilk fiyatı doğrudan yazar. Şube fiyatının kaldırılması
 * (merkez fiyatına dönme) ve satış durumu hemen geçer.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type PosPriceVersion } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName } from '../stock/stock-common';
import { effectivePrice } from './catalog.service';
import { lockPriceBatches, salesPeriod } from './catalog-d1b.service';
import { applyBranchPrice, applyDefaultPrice, applyDuePrices, PriceActor } from './price-schedule';
import { versionImpact } from './price-version-impact';
import { CreatePriceVersionDto, PriceVersionItemDto, PublishPriceVersionDto, UpdatePriceVersionDto, VersionStatus } from './price-versions.dto';

const PERM = 'POS_MANAGE';
/** İleri tarihli yayın en çok bu kadar gün sonrası için. */
export const MAX_SCHEDULE_DAYS = 90;
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

type Scope = { accountId: string; businessId: string };
type VersionRow = PosPriceVersion;

/** Versiyon yazımları işletme içinde sıraya girer (taslak açma, yayın, geri çekme). */
async function lockVersions(tx: Tx, businessId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-price-versions:' + businessId}, 0))`;
}

/** İşletmede fiyat versiyonu açık mı. */
export async function priceVersioningOn(tx: Tx, businessId: string): Promise<boolean> {
  const s = await tx.posSettings.findUnique({ where: { businessId }, select: { priceVersioning: true } });
  return !!s?.priceVersioning;
}

/** İşletmenin açık taslağı; yoksa açılır. Çağıran `lockVersions` almış olmalı. */
async function openDraft(tx: Tx, scope: Scope, actor: { id: string | null; name: string | null }, name?: string | null) {
  const draft = await tx.posPriceVersion.findFirst({ where: { businessId: scope.businessId, status: 'DRAFT' } });
  if (draft) return { version: draft, created: false };
  const last = await tx.posPriceVersion.aggregate({ where: { businessId: scope.businessId }, _max: { number: true } });
  const version = await tx.posPriceVersion.create({
    data: { ...scope, number: (last._max.number ?? 0) + 1, name: name || null, status: 'DRAFT', createdById: actor.id, createdByName: actor.name },
  });
  return { version, created: true };
}

/**
 * Fiyatı açık taslağa yazar (ayar açıkken fiyat yazım noktalarından çağrılır).
 * `current`: kapsamdaki şu anki fiyat. Yeni fiyat şu ankiyle aynıysa kalem
 * kaldırılır (değişiklik geri alınmış olur).
 */
export async function draftPrice(tx: Tx, access: Access, v: { businessId: string; itemId: string; branchId: string | null; price: number; current: number }) {
  await lockVersions(tx, v.businessId);
  const name = await actorName(tx, access);
  const { version } = await openDraft(tx, { accountId: access.accountId, businessId: v.businessId }, { id: access.membershipId, name });
  await putLine(tx, access.accountId, version.id, v.itemId, v.branchId, v.price, v.current);
  await tx.posPriceVersion.update({ where: { id: version.id }, data: { updatedAt: new Date() } });
  return { versionId: version.id, number: version.number };
}

async function putLine(tx: Tx, accountId: string, versionId: string, itemId: string, branchId: string | null, price: number, current: number) {
  const line = await tx.posPriceVersionItem.findFirst({ where: { versionId, itemId, branchId } });
  if (price === current) {
    if (line) await tx.posPriceVersionItem.delete({ where: { id: line.id } });
    return null;
  }
  if (line) return tx.posPriceVersionItem.update({ where: { id: line.id }, data: { newPrice: price, oldPrice: current } });
  return tx.posPriceVersionItem.create({ data: { accountId, versionId, itemId, branchId, oldPrice: current, newPrice: price } });
}

/**
 * İleri tarihli versiyonların durumunu günceller: zamanı gelmiş fiyatlar önce
 * uygulanır, sonra her versiyonun kayıtlarına bakılır.
 */
async function settle(tx: Tx, scope: Scope, now: Date) {
  await applyDuePrices(tx, scope.accountId, scope.businessId, now);
  const due = await tx.posPriceVersion.findMany({ where: { businessId: scope.businessId, status: 'SCHEDULED', effectiveAt: { lte: now } } });
  for (const v of due) {
    const lines = await tx.posPriceVersionItem.findMany({ where: { versionId: v.id }, select: { scheduleId: true } });
    const ids = lines.map((l) => l.scheduleId).filter((x): x is string => !!x);
    const rows = await tx.posMenuPriceSchedule.findMany({ where: { id: { in: ids } }, select: { appliedAt: true, cancelledAt: true } });
    const pending = rows.filter((r) => !r.appliedAt && !r.cancelledAt).length;
    if (pending > 0) continue;
    const missed = rows.filter((r) => r.cancelledAt && !r.appliedAt).length + (ids.length - rows.length) + (lines.length - ids.length);
    await tx.posPriceVersion.update({
      where: { id: v.id },
      data: missed
        ? { status: 'FAILED', publishedAt: v.effectiveAt, failure: `${missed} kalem uygulanmadı: ileri tarihli fiyatı sonradan iptal edildi.` }
        : { status: 'PUBLISHED', publishedAt: v.effectiveAt },
    });
  }
}

@Injectable()
export class PosPriceVersionsService {
  constructor(private readonly db: PrismaService) {}

  private assertBusiness(access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException('Bu işletmenin fiyat versiyonlarını yönetme yetkiniz yok.');
  }

  private async ensureBusiness(tx: Tx, businessId: string) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, archivedAt: true, timezone: true } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    return b;
  }

  /** Versiyon bu hesapta mı ve kişi işletmeyi yönetebiliyor mu. */
  private async version(tx: Tx, access: Access, id: string) {
    const v = await tx.posPriceVersion.findUnique({ where: { id } });
    if (!v) throw new NotFoundException('Fiyat versiyonu bulunamadı.');
    this.assertBusiness(access, v.businessId);
    return v;
  }

  private view(v: VersionRow, itemCount: number) {
    return {
      id: v.id,
      businessId: v.businessId,
      number: v.number,
      name: v.name,
      status: v.status as VersionStatus,
      effectiveAt: v.effectiveAt,
      publishedAt: v.publishedAt,
      failure: v.failure,
      createdByName: v.createdByName,
      publishedByName: v.publishedByName,
      createdAt: v.createdAt,
      updatedAt: v.updatedAt,
      itemCount,
    };
  }

  private future(at: string | null | undefined, now: Date): Date | null {
    if (!at) return null;
    const d = new Date(at);
    if (Number.isNaN(d.getTime())) throw bad('POS_VERSION_DATE', 'Geçerli bir tarih ve saat girin.');
    if (d.getTime() <= now.getTime()) throw bad('POS_VERSION_DATE', 'Yayın zamanı gelecekte olmalı.');
    if (d.getTime() > now.getTime() + MAX_SCHEDULE_DAYS * 86_400_000) throw bad('POS_VERSION_DATE', `Yayın en çok ${MAX_SCHEDULE_DAYS} gün sonrası için zamanlanır.`);
    return d;
  }

  // ---- Ayar ----

  setting(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      await this.ensureBusiness(tx, businessId);
      this.assertBusiness(access, businessId);
      return { enabled: await priceVersioningOn(tx, businessId) };
    });
  }

  setSetting(access: Access, businessId: string, enabled: boolean) {
    return this.db.run(access, async (tx) => {
      await this.ensureBusiness(tx, businessId);
      this.assertBusiness(access, businessId);
      const name = await actorName(tx, access);
      await tx.posSettings.upsert({
        where: { businessId },
        create: { accountId: access.accountId, businessId, settings: {}, priceVersioning: enabled, updatedByName: name },
        update: { priceVersioning: enabled, updatedByName: name },
      });
      await audit(tx, access, { action: 'pos.price_versioning_set', entityType: 'Business', entityId: businessId, meta: { enabled } });
      const draft = await tx.posPriceVersion.findFirst({ where: { businessId, status: 'DRAFT' }, select: { id: true } });
      return { enabled, draftId: draft?.id ?? null };
    });
  }

  // ---- Liste ve taslak ----

  list(access: Access, businessId: string, status?: VersionStatus, now = new Date()) {
    return this.db.run(access, async (tx) => {
      await this.ensureBusiness(tx, businessId);
      this.assertBusiness(access, businessId);
      await settle(tx, { accountId: access.accountId, businessId }, now);
      const rows = await tx.posPriceVersion.findMany({ where: { businessId, ...(status ? { status } : {}) }, orderBy: { number: 'desc' }, take: 200 });
      const counts = rows.length ? await tx.posPriceVersionItem.groupBy({ by: ['versionId'], where: { versionId: { in: rows.map((r) => r.id) } }, _count: { _all: true } }) : [];
      const byId = new Map(counts.map((c) => [c.versionId, c._count._all]));
      const draft = await tx.posPriceVersion.findFirst({ where: { businessId, status: 'DRAFT' }, select: { id: true } });
      return { enabled: await priceVersioningOn(tx, businessId), draftId: draft?.id ?? null, versions: rows.map((r) => this.view(r, byId.get(r.id) ?? 0)) };
    });
  }

  /** Açık taslağı döner; yoksa açar. */
  create(access: Access, dto: CreatePriceVersionDto) {
    return this.db.run(access, async (tx) => {
      await this.ensureBusiness(tx, dto.businessId);
      this.assertBusiness(access, dto.businessId);
      await lockVersions(tx, dto.businessId);
      const name = await actorName(tx, access);
      const { version, created } = await openDraft(tx, { accountId: access.accountId, businessId: dto.businessId }, { id: access.membershipId, name }, dto.name);
      if (created) await audit(tx, access, { action: 'pos.price_version_created', entityType: 'PosPriceVersion', entityId: version.id, meta: { number: version.number } });
      return { ...this.view(version, await tx.posPriceVersionItem.count({ where: { versionId: version.id } })), created };
    });
  }

  rename(access: Access, id: string, dto: UpdatePriceVersionDto) {
    return this.db.run(access, async (tx) => {
      const v = await this.version(tx, access, id);
      if (v.status !== 'DRAFT' && v.status !== 'SCHEDULED') throw bad('POS_VERSION_LOCKED', 'Yayınlanmış ya da atılmış versiyon değiştirilemez.');
      const row = await tx.posPriceVersion.update({ where: { id }, data: { name: dto.name || null } });
      return this.view(row, await tx.posPriceVersionItem.count({ where: { versionId: id } }));
    });
  }

  detail(access: Access, id: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      let v = await this.version(tx, access, id);
      await settle(tx, { accountId: access.accountId, businessId: v.businessId }, now);
      v = await tx.posPriceVersion.findUniqueOrThrow({ where: { id } });
      const lines = await tx.posPriceVersionItem.findMany({ where: { versionId: id }, orderBy: { createdAt: 'asc' } });
      const [items, branches, schedules, settingOn] = await Promise.all([
        tx.posMenuItem.findMany({
          where: { id: { in: [...new Set(lines.map((l) => l.itemId))] } },
          select: { id: true, name: true, code: true, price: true, archivedAt: true, menuCategory: { select: { name: true } }, prices: { select: { branchId: true, price: true } } },
        }),
        tx.branch.findMany({ where: { businessId: v.businessId }, select: { id: true, name: true, archivedAt: true }, orderBy: { name: 'asc' } }),
        tx.posMenuPriceSchedule.findMany({ where: { id: { in: lines.map((l) => l.scheduleId).filter((x): x is string => !!x) } }, select: { id: true, appliedAt: true, cancelledAt: true } }),
        priceVersioningOn(tx, v.businessId),
      ]);
      const byItem = new Map(items.map((i) => [i.id, i]));
      const bySchedule = new Map(schedules.map((s) => [s.id, s]));
      return {
        version: this.view(v, lines.length),
        enabled: settingOn,
        maxScheduleDays: MAX_SCHEDULE_DAYS,
        branches: branches.filter((b) => !b.archivedAt).map((b) => ({ id: b.id, name: b.name })),
        items: lines.map((l) => {
          const item = byItem.get(l.itemId);
          const own = l.branchId ? item?.prices.find((p) => p.branchId === l.branchId)?.price ?? null : null;
          const s = l.scheduleId ? bySchedule.get(l.scheduleId) : undefined;
          return {
            id: l.id,
            itemId: l.itemId,
            name: item?.name ?? '',
            code: item?.code ?? null,
            category: item?.menuCategory?.name ?? null,
            archived: !!item?.archivedAt,
            branchId: l.branchId,
            branchName: l.branchId ? (branches.find((b) => b.id === l.branchId)?.name ?? null) : null,
            oldPrice: l.oldPrice,
            newPrice: l.newPrice,
            currentPrice: item ? (own ?? item.price) : l.oldPrice,
            inherited: !!l.branchId && own === null,
            schedule: s ? (s.appliedAt ? 'APPLIED' : s.cancelledAt ? 'CANCELLED' : 'PENDING') : null,
          };
        }),
      };
    });
  }

  // ---- Kalemler ----

  setItem(access: Access, id: string, dto: PriceVersionItemDto) {
    return this.db.run(access, async (tx) => {
      const v = await this.version(tx, access, id);
      await lockVersions(tx, v.businessId);
      const fresh = await tx.posPriceVersion.findUniqueOrThrow({ where: { id } });
      if (fresh.status !== 'DRAFT') throw bad('POS_VERSION_LOCKED', 'Yalnız taslağa kalem eklenir; zamanlanmışsa önce zamanlamayı kaldırın.');
      const item = await tx.posMenuItem.findFirst({ where: { id: dto.itemId, businessId: v.businessId }, include: { prices: true } });
      if (!item) throw new NotFoundException('Ürün bulunamadı.');
      if (item.archivedAt) throw bad('POS_ITEM_ARCHIVED', 'Arşivdeki ürüne fiyat girilmez.');
      let current = item.price;
      if (dto.branchId) {
        const branch = await tx.branch.findFirst({ where: { id: dto.branchId, businessId: v.businessId, archivedAt: null }, select: { id: true } });
        if (!branch) throw new NotFoundException('Şube bulunamadı.');
        current = effectivePrice(item, item.prices.find((p) => p.branchId === dto.branchId)).price;
      }
      const line = await putLine(tx, access.accountId, id, item.id, dto.branchId ?? null, dto.price, current);
      await tx.posPriceVersion.update({ where: { id }, data: { updatedAt: new Date() } });
      return { line: line ? { id: line.id, oldPrice: line.oldPrice, newPrice: line.newPrice } : null, removed: !line };
    });
  }

  removeItem(access: Access, id: string, lineId: string) {
    return this.db.run(access, async (tx) => {
      const v = await this.version(tx, access, id);
      await lockVersions(tx, v.businessId);
      const fresh = await tx.posPriceVersion.findUniqueOrThrow({ where: { id } });
      if (fresh.status !== 'DRAFT') throw bad('POS_VERSION_LOCKED', 'Yalnız taslaktan kalem silinir; zamanlanmışsa önce zamanlamayı kaldırın.');
      const n = await tx.posPriceVersionItem.deleteMany({ where: { id: lineId, versionId: id } });
      if (!n.count) throw new NotFoundException('Kalem bulunamadı.');
      return { ok: true };
    });
  }

  // ---- Yayın ----

  publish(access: Access, id: string, dto: PublishPriceVersionDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const v0 = await this.version(tx, access, id);
      const at = this.future(dto.at, now);
      await lockPriceBatches(tx, v0.businessId);
      await lockVersions(tx, v0.businessId);
      const v = await tx.posPriceVersion.findUniqueOrThrow({ where: { id } });
      if (v.status !== 'DRAFT') throw bad('POS_VERSION_LOCKED', 'Yalnız taslak yayınlanır.');
      const scope = { accountId: access.accountId, businessId: v.businessId };
      await applyDuePrices(tx, scope.accountId, scope.businessId, now);
      // Şube kalemleri önce: merkez fiyatı o şubeye ayrıca yazılmaz.
      const lines = (await tx.posPriceVersionItem.findMany({ where: { versionId: id }, orderBy: { createdAt: 'asc' } })).sort((a, b) => (a.branchId ? 0 : 1) - (b.branchId ? 0 : 1));
      if (!lines.length) throw bad('POS_VERSION_EMPTY', 'Versiyonda kalem yok; önce fiyat ekleyin.');
      const items = await tx.posMenuItem.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.itemId))] }, businessId: v.businessId }, select: { id: true, name: true, archivedAt: true } });
      const archived = items.filter((i) => i.archivedAt).map((i) => i.name);
      if (archived.length || items.length !== new Set(lines.map((l) => l.itemId)).size) {
        throw bad('POS_VERSION_ARCHIVED', `Arşivdeki ya da silinmiş ürün kalemleri var${archived.length ? `: ${archived.slice(0, 5).join(', ')}` : ''}. Bu kalemleri silip yeniden deneyin.`);
      }
      const branchIds = [...new Set(lines.map((l) => l.branchId).filter((b): b is string => !!b))];
      if (branchIds.length && (await tx.branch.count({ where: { id: { in: branchIds }, businessId: v.businessId, archivedAt: null } })) !== branchIds.length) {
        throw bad('POS_VERSION_BRANCH', 'Kapatılmış şubeye ait kalem var; bu kalemleri silip yeniden deneyin.');
      }
      const who = await actorName(tx, access);
      const a: PriceActor = { ...scope, changedById: access.membershipId, changedByName: who };
      const reason = `Fiyat versiyonu #${v.number}${v.name ? ` (${v.name})` : ''}`;
      let changed = 0;
      for (const l of lines) {
        const item = await tx.posMenuItem.findUniqueOrThrow({ where: { id: l.itemId }, include: { prices: true } });
        const current = l.branchId ? effectivePrice(item, item.prices.find((p) => p.branchId === l.branchId)).price : item.price;
        if (at) {
          // Aynı ana bekleyen fiyat varsa versiyonunki onun yerine geçer.
          await tx.posMenuPriceSchedule.updateMany({ where: { itemId: item.id, branchId: l.branchId, effectiveFrom: at, appliedAt: null, cancelledAt: null }, data: { cancelledAt: now } });
          const s = await tx.posMenuPriceSchedule.create({
            data: { accountId: scope.accountId, businessId: scope.businessId, itemId: item.id, branchId: l.branchId, price: l.newPrice, effectiveFrom: at, reason, createdById: a.changedById, createdByName: who },
          });
          await tx.posPriceVersionItem.update({ where: { id: l.id }, data: { scheduleId: s.id, oldPrice: current } });
        } else {
          const tag = `ver-${v.id}`;
          const done = l.branchId ? await applyBranchPrice(tx, a, item, l.branchId, l.newPrice, reason, now, tag) : await applyDefaultPrice(tx, a, item, l.newPrice, reason, now, tag);
          if (done) changed += 1;
          await tx.posPriceVersionItem.update({ where: { id: l.id }, data: { oldPrice: current } });
        }
      }
      const row = await tx.posPriceVersion.update({
        where: { id },
        data: at ? { status: 'SCHEDULED', effectiveAt: at, publishedByName: who } : { status: 'PUBLISHED', effectiveAt: now, publishedAt: now, publishedByName: who },
      });
      await audit(tx, access, { action: at ? 'pos.price_version_scheduled' : 'pos.price_version_published', entityType: 'PosPriceVersion', entityId: id, meta: { number: v.number, lines: lines.length, changed, effectiveAt: row.effectiveAt } });
      return { version: this.view(row, lines.length), changed };
    });
  }

  /** Zamanlamayı kaldırır: bekleyen ileri tarihli fiyatlar iptal edilir, versiyon taslağa döner. */
  unschedule(access: Access, id: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const v0 = await this.version(tx, access, id);
      await lockPriceBatches(tx, v0.businessId);
      await lockVersions(tx, v0.businessId);
      await settle(tx, { accountId: access.accountId, businessId: v0.businessId }, now);
      const v = await tx.posPriceVersion.findUniqueOrThrow({ where: { id } });
      if (v.status !== 'SCHEDULED') throw bad('POS_VERSION_LOCKED', v.status === 'PUBLISHED' || v.status === 'FAILED' ? 'Bu versiyonun zamanı geldi ve uygulandı.' : 'Bu versiyon zamanlanmış değil.');
      const draft = await tx.posPriceVersion.findFirst({ where: { businessId: v.businessId, status: 'DRAFT' }, select: { number: true } });
      if (draft) throw bad('POS_VERSION_DRAFT_OPEN', `Açık bir taslak var (#${draft.number}). Önce onu yayınlayın ya da atın.`);
      const lines = await tx.posPriceVersionItem.findMany({ where: { versionId: id }, select: { scheduleId: true } });
      const ids = lines.map((l) => l.scheduleId).filter((x): x is string => !!x);
      const cancelled = await tx.posMenuPriceSchedule.updateMany({ where: { id: { in: ids }, appliedAt: null, cancelledAt: null }, data: { cancelledAt: now } });
      await tx.posPriceVersionItem.updateMany({ where: { versionId: id }, data: { scheduleId: null } });
      const row = await tx.posPriceVersion.update({ where: { id }, data: { status: 'DRAFT', effectiveAt: null, publishedByName: null } });
      await audit(tx, access, { action: 'pos.price_version_unscheduled', entityType: 'PosPriceVersion', entityId: id, meta: { number: v.number, cancelled: cancelled.count } });
      return this.view(row, lines.length);
    });
  }

  /** Taslağı atar (kalemleri kayıtta kalır, uygulanmaz). */
  discard(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const v0 = await this.version(tx, access, id);
      await lockVersions(tx, v0.businessId);
      const v = await tx.posPriceVersion.findUniqueOrThrow({ where: { id } });
      if (v.status !== 'DRAFT') throw bad('POS_VERSION_LOCKED', v.status === 'SCHEDULED' ? 'Zamanlanmış versiyon atılamaz; önce zamanlamayı kaldırın.' : 'Yalnız taslak atılır.');
      const row = await tx.posPriceVersion.update({ where: { id }, data: { status: 'DISCARDED' } });
      await audit(tx, access, { action: 'pos.price_version_discarded', entityType: 'PosPriceVersion', entityId: id, meta: { number: v.number } });
      return this.view(row, await tx.posPriceVersionItem.count({ where: { versionId: id } }));
    });
  }

  // ---- Etki analizi ----

  impact(access: Access, id: string, days = 30, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const v = await this.version(tx, access, id);
      const b = await this.ensureBusiness(tx, v.businessId);
      const lines = await tx.posPriceVersionItem.findMany({ where: { versionId: id } });
      const [items, branches] = await Promise.all([
        tx.posMenuItem.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.itemId))] } }, select: { id: true, productKey: true, price: true, prices: { select: { branchId: true, price: true } } } }),
        tx.branch.findMany({ where: { businessId: v.businessId, archivedAt: null }, select: { id: true } }),
      ]);
      const keyOf = new Map(items.map((i) => [i.productKey, i.id]));
      const { today, from } = salesPeriod(now, days, b.timezone);
      const day = Prisma.sql`COALESCE(s.business_date, ((s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE ${b.timezone})::date)`;
      const rows = items.length
        ? await tx.$queryRaw<{ key: string; branch: string; quantity: number }[]>(Prisma.sql`
            SELECT i.product_key AS key, s.branch_id::text AS branch,
              COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -i.quantity ELSE i.quantity END), 0)::float8 AS quantity
            FROM sale_items i JOIN sales s ON s.id = i.sale_id
            WHERE s.account_id = ${access.accountId}::uuid AND i.account_id = s.account_id
              AND s.business_id = ${v.businessId}::uuid AND s.status = 'COMPLETED'
              AND ${day} BETWEEN ${from}::date AND ${today}::date
              AND i.product_key = ANY(${items.map((i) => i.productKey)}::text[])
            GROUP BY 1, 2`)
        : [];
      return versionImpact({
        days,
        lines: lines.map((l) => ({ id: l.id, itemId: l.itemId, branchId: l.branchId, newPrice: l.newPrice })),
        items: new Map(items.map((i) => [i.id, { price: i.price, branchPrices: new Map(i.prices.filter((p) => p.price !== null).map((p) => [p.branchId, p.price as number])) }])),
        branchIds: branches.map((x) => x.id),
        sales: rows.filter((r) => keyOf.has(r.key)).map((r) => ({ itemId: keyOf.get(r.key)!, branchId: r.branch, quantity: Number(r.quantity) })),
      });
    });
  }
}
