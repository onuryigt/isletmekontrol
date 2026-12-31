/**
 * Fiyat versiyonları.
 *
 * İşletme ayarı (`pos_settings.price_versioning`) açıkken panelden girilen
 * fiyat (ürün formu, şube fiyatı, toplu fiyat, Excel ile fiyat) hemen geçmez;
 * işletmenin tek açık taslağına kalem olarak yazılır. Taslak birlikte
 * yayınlanır:
 *
 * - Hemen: bütün kalemler tek veritabanı işleminde uygulanır (ya hepsi ya
 *   hiçbiri; ara "yayınlanıyor" durumu yoktur). Kalemler ortak fiyat
 *   yazıcısıyla (`price-writer.ts`) toplu yazılır; fiyat değişikliği kaydı
 *   yazılır, kasalar menüyü ETag ile kendiliğinden yeniler.
 * - İleri tarihte: her kalem için ileri tarihli fiyat kaydı açılır; zamanı
 *   gelince mevcut uygulayıcı uygular. Versiyonun durumu okunurken
 *   güncellenir (bütün kayıtlar uygulandıysa "Yayında"; dışarıdan iptal
 *   edilen kayıt varsa "Başarısız" ve kaç kalemin uygulanmadığı yazılır).
 *
 * Kanal fiyatı (menu2): kalemin `channel` alanı doluysa kalem o şubenin o
 * satış kanalındaki ürün fiyatıdır (`pos_channel_prices`, hedef `item:<id>`).
 * Hemen yayında kanal fiyatı yazılır; ileri tarihte ileri tarihli fiyat
 * kaydı kanalla açılır ve uygulayıcı kanal fiyatına yazar. Ayar açıkken
 * kanal fiyatları sayfasındaki ürün fiyatı da taslağa gider (seçenek ve menü
 * bölümü farkları, kanal fiyatının kaldırılması hemen geçer).
 *
 * Yeni ürünün ilk fiyatı taslağa gitmez (canlı fiyatı yoktur); Excel ile
 * ürün içe aktarma da ilk fiyatı doğrudan yazar. Şube fiyatının kaldırılması
 * (merkez fiyatına dönme) ve satış durumu hemen geçer.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type PosPriceVersion } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changeRows, rowsOf } from '../audit/changes';
import { idList } from '../db/id-list';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName } from '../stock/stock-common';
import { effectivePrice } from './catalog.service';
import { byItem } from './catalog-rows';
import { lockPriceBatches, salesPeriod } from './catalog-d1b.service';
import { applyDuePrices } from './price-schedule';
import { itemTarget, PriceActor, pricedItems, PriceWriter } from './price-writer';
import { LABELS } from './delivery/workflow';
import { COUNTABLE_CHANNELS, versionImpact } from './price-version-impact';
import { CreatePriceVersionDto, PriceVersionItemDto, PublishPriceVersionDto, UpdatePriceVersionDto, VersionStatus } from './price-versions.dto';
import { tmsg } from '../i18n/msg';
import { reachCounts } from './version-reach';

const PERM = 'POS_MANAGE';
/** İleri tarihli yayın en çok bu kadar gün sonrası için. */
export const MAX_SCHEDULE_DAYS = 90;
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

type Scope = { accountId: string; businessId: string };
type VersionRow = PosPriceVersion;

/** Versiyon yazımları işletme içinde sıraya girer (taslak açma, yayın, geri çekme). Ürün kilidinden (`lockItems`) önce alınır. */
export async function lockVersions(tx: Tx, businessId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-price-versions:' + businessId}, 0))`;
}

/** İşletmede fiyat versiyonu açık mı. */
export async function priceVersioningOn(tx: Tx, businessId: string): Promise<boolean> {
  const s = await tx.posSettings.findUnique({ where: { businessId }, select: { priceVersioning: true } });
  return !!s?.priceVersioning;
}

/** Fiyatı taslağa yazabilecek işlem, ürünleri kilitlemeden önce versiyon kilidini alır (yayınla aynı sıra). */
export async function lockDrafting(tx: Tx, businessId: string) {
  if (await priceVersioningOn(tx, businessId)) await lockVersions(tx, businessId);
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

/** Taslağa yazılacak fiyat. `current`: kapsamdaki şu anki fiyat. */
export interface DraftLine {
  itemId: string;
  branchId: string | null;
  price: number;
  current: number;
  channel?: string | null;
}

/** Fiyatı açık taslağa yazar (ayar açıkken fiyat yazım noktalarından çağrılır). */
export function draftPrice(tx: Tx, access: Access, { businessId, ...line }: DraftLine & { businessId: string }) {
  return draftPrices(tx, access, businessId, [line]);
}

/** Fiyatı yazan: oturumdaki kişi ya da adıyla dış program (`membershipId` boş). */
export type CatalogActor = Access | { accountId: string; userId: null; membershipId: null; name: string; keyPrefix: string };

/** Fiyatları açık taslağa toplu yazar; taslağın numarası döner. */
export async function draftPrices(tx: Tx, access: CatalogActor, businessId: string, lines: DraftLine[]) {
  await lockVersions(tx, businessId);
  const name = 'name' in access ? access.name : await actorName(tx, access);
  const { version } = await openDraft(tx, { accountId: access.accountId, businessId }, { id: access.membershipId, name });
  await putLines(tx, access.accountId, version.id, lines);
  await tx.posPriceVersion.update({ where: { id: version.id }, data: { updatedAt: new Date() } });
  return { versionId: version.id, number: version.number };
}

/** Ürünün şubede o kanaldaki geçerli fiyatı: kanal fiyatı, yoksa şubenin geçerli fiyatı. */
export async function channelCurrent(tx: Tx, item: { id: string; price: number; active: boolean; archivedAt: Date | null; prices: { branchId: string; price: number | null; available: boolean }[] }, branchId: string, channel: string) {
  const row = await tx.posChannelPrice.findUnique({ where: { branchId_channel_target: { branchId, channel, target: itemTarget(item.id) } }, select: { price: true } });
  return row?.price ?? effectivePrice(item, item.prices.find((p) => p.branchId === branchId)).price;
}

/**
 * menu2: kanal fiyatları sayfasından gelen ürün fiyatını (ayar açıkken)
 * taslağa yazar. Denetim kaydı yazılır; taslağın numarası döner.
 */
export async function draftChannelPrice(tx: Tx, access: Access, v: { businessId: string; branchId: string; channel: string; itemId: string; price: number }) {
  const item = await tx.posMenuItem.findFirst({ where: { id: v.itemId, businessId: v.businessId }, include: { prices: true } });
  if (!item) throw new NotFoundException('Ürün bulunamadı.');
  const current = await channelCurrent(tx, item, v.branchId, v.channel);
  const draft = await draftPrice(tx, access, { businessId: v.businessId, itemId: item.id, branchId: v.branchId, channel: v.channel, price: v.price, current });
  await audit(tx, access, { action: 'pos.channel_price_drafted', entityType: 'PosPriceVersion', entityId: draft.versionId, meta: { number: draft.number, item: item.name, branchId: v.branchId, channel: v.channel, price: v.price, current } });
  return draft;
}

/**
 * Kalemleri versiyona yazar. Yeni fiyat şu ankiyle aynıysa kalem kaldırılır
 * (değişiklik geri alınmış olur). Yeni kalemler verilen sırayla en sona eklenir:
 * versiyon sayfası oluşturulma anına göre sıralar.
 */
async function putLines(tx: Tx, accountId: string, versionId: string, lines: DraftLine[]) {
  const keyOf = (l: { itemId: string; branchId: string | null; channel?: string | null }) => `${l.itemId}:${l.branchId ?? ''}:${l.channel ?? ''}`;
  const wanted = new Map(lines.map((l) => [keyOf(l), l]));
  const old = new Map((await tx.posPriceVersionItem.findMany({ where: { versionId, itemId: { in: [...new Set(lines.map((l) => l.itemId))] } } })).map((l) => [keyOf(l), l.id]));
  const removed: string[] = [];
  const changed: LineUpdate[] = [];
  const added: DraftLine[] = [];
  for (const [key, l] of wanted) {
    const id = old.get(key);
    if (l.price === l.current) {
      if (id) removed.push(id);
    } else if (id) changed.push({ id, old: l.current, price: l.price });
    else added.push(l);
  }
  if (removed.length) await tx.posPriceVersionItem.deleteMany({ where: { id: { in: removed } } });
  await updateLines(tx, accountId, versionId, changed);
  if (added.length) {
    const last = await tx.posPriceVersionItem.aggregate({ where: { versionId }, _max: { createdAt: true } });
    const first = Math.max(Date.now() - added.length + 1, (last._max.createdAt?.getTime() ?? 0) + 1);
    await tx.posPriceVersionItem.createMany({
      data: added.map((l, i) => ({ accountId, versionId, itemId: l.itemId, branchId: l.branchId, channel: l.channel ?? null, oldPrice: l.current, newPrice: l.price, createdAt: new Date(first + i) })),
    });
  }
}

/** Kalemin eski fiyatı; verilirse yeni fiyatı ve ileri tarihli kaydı. */
interface LineUpdate {
  id: string;
  old: number;
  price?: number;
  schedule?: string;
}

async function updateLines(tx: Tx, accountId: string, versionId: string, rows: LineUpdate[]) {
  if (!rows.length) return;
  await tx.$executeRaw`
    UPDATE pos_price_version_items l SET old_price = v.old, new_price = COALESCE(v.price, l.new_price), schedule_id = COALESCE(v.schedule, l.schedule_id), updated_at = ${new Date()}::timestamp
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS v(id uuid, old int, price int, schedule uuid)
    WHERE l.id = v.id AND l.account_id = ${accountId}::uuid AND l.version_id = ${versionId}::uuid`;
}

const scheduleIds = (lines: { scheduleId: string | null }[]) => lines.map((l) => l.scheduleId).filter((x): x is string => !!x);

/** Kalemlerin ileri tarihli kayıtları. Kimlikler tek dizi değişkeniyle gider: kalem sayısı sorgunun değişken sınırını (32.767) aşabilir. */
const scheduleStates = (tx: Tx, accountId: string, ids: string[]) =>
  tx.$queryRaw<{ id: string; appliedAt: Date | null; cancelledAt: Date | null }[]>`
    SELECT s.id::text AS id, s.applied_at AS "appliedAt", s.cancelled_at AS "cancelledAt"
    FROM ${idList(ids)} JOIN pos_menu_price_schedules s ON s.id = w.id WHERE s.account_id = ${accountId}::uuid`;

/**
 * İleri tarihli versiyonların durumunu günceller: zamanı gelmiş fiyatlar önce
 * uygulanır, sonra her versiyonun kayıtlarına bakılır.
 */
async function settle(tx: Tx, scope: Scope, now: Date) {
  await applyDuePrices(tx, scope.accountId, scope.businessId, now);
  const due = await tx.posPriceVersion.findMany({ where: { businessId: scope.businessId, status: 'SCHEDULED', effectiveAt: { lte: now } } });
  for (const v of due) {
    const lines = await tx.posPriceVersionItem.findMany({ where: { versionId: v.id }, select: { scheduleId: true } });
    const ids = scheduleIds(lines);
    const rows = await scheduleStates(tx, scope.accountId, ids);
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
    if (Number.isNaN(d.getTime())) throw bad('POS_VERSION_DATE', tmsg('Geçerli bir tarih ve saat girin.'));
    if (d.getTime() <= now.getTime()) throw bad('POS_VERSION_DATE', tmsg('Yayın zamanı gelecekte olmalı.'));
    if (d.getTime() > now.getTime() + MAX_SCHEDULE_DAYS * 86_400_000) throw bad('POS_VERSION_DATE', tmsg('Yayın en çok {MAX_SCHEDULE_DAYS} gün sonrası için zamanlanır.', { MAX_SCHEDULE_DAYS }));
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
      const reach = await reachCounts(tx, businessId, rows, now);
      return { enabled: await priceVersioningOn(tx, businessId), draftId: draft?.id ?? null, versions: rows.map((r) => ({ ...this.view(r, byId.get(r.id) ?? 0), reach: reach.get(r.id) ?? null })) };
    }, { timeoutMs: 60_000 });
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
      if (v.status !== 'DRAFT' && v.status !== 'SCHEDULED') throw bad('POS_VERSION_LOCKED', tmsg('Yayınlanmış ya da atılmış versiyon değiştirilemez.'));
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
      const channelLines = lines.filter((l) => l.channel && l.branchId);
      const itemIds = [...new Set(lines.map((l) => l.itemId))];
      const [items, prices, branches, schedules, settingOn, channelRows] = await Promise.all([
        tx.posMenuItem.findMany({
          where: { id: { in: itemIds } },
          select: { id: true, name: true, code: true, price: true, archivedAt: true, menuCategory: { select: { name: true } } },
        }),
        tx.posMenuItemPrice.findMany({ where: { itemId: { in: itemIds } }, select: { itemId: true, branchId: true, price: true } }),
        tx.branch.findMany({ where: { businessId: v.businessId }, select: { id: true, name: true, archivedAt: true }, orderBy: { name: 'asc' } }),
        scheduleStates(tx, access.accountId, scheduleIds(lines)),
        priceVersioningOn(tx, v.businessId),
        channelLines.length
          ? tx.posChannelPrice.findMany({ where: { branchId: { in: [...new Set(channelLines.map((l) => l.branchId!))] }, target: { in: [...new Set(channelLines.map((l) => itemTarget(l.itemId)))] } }, select: { branchId: true, channel: true, target: true, price: true } })
          : [],
      ]);
      const itemOf = new Map(items.map((i) => [i.id, i]));
      const pricesOf = byItem(prices);
      const channelPrice = new Map(channelRows.map((r) => [`${r.branchId}:${r.channel}:${r.target}`, r.price]));
      const bySchedule = new Map(schedules.map((s) => [s.id, s]));
      return {
        version: this.view(v, lines.length),
        enabled: settingOn,
        maxScheduleDays: MAX_SCHEDULE_DAYS,
        branches: branches.filter((b) => !b.archivedAt).map((b) => ({ id: b.id, name: b.name })),
        items: lines.map((l) => {
          const item = itemOf.get(l.itemId);
          const own = l.branchId ? pricesOf(l.itemId).find((p) => p.branchId === l.branchId)?.price ?? null : null;
          const s = l.scheduleId ? bySchedule.get(l.scheduleId) : undefined;
          // Kanal kalemi: şu anki kanal fiyatı; yoksa şubenin geçerli fiyatı (miras).
          const ch = l.channel && l.branchId ? (channelPrice.get(`${l.branchId}:${l.channel}:${itemTarget(l.itemId)}`) ?? null) : null;
          const base = item ? (own ?? item.price) : l.oldPrice;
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
            channel: l.channel,
            currentPrice: l.channel ? (ch ?? base) : base,
            inherited: l.channel ? ch === null : !!l.branchId && own === null,
            schedule: s ? (s.appliedAt ? 'APPLIED' : s.cancelledAt ? 'CANCELLED' : 'PENDING') : null,
          };
        }),
      };
    }, { timeoutMs: 60_000 });
  }

  // ---- Kalemler ----

  setItem(access: Access, id: string, dto: PriceVersionItemDto) {
    return this.db.run(access, async (tx) => {
      const v = await this.version(tx, access, id);
      await lockVersions(tx, v.businessId);
      const fresh = await tx.posPriceVersion.findUniqueOrThrow({ where: { id } });
      if (fresh.status !== 'DRAFT') throw bad('POS_VERSION_LOCKED', tmsg('Yalnız taslağa kalem eklenir; zamanlanmışsa önce zamanlamayı kaldırın.'));
      const item = await tx.posMenuItem.findFirst({ where: { id: dto.itemId, businessId: v.businessId }, include: { prices: true } });
      if (!item) throw new NotFoundException('Ürün bulunamadı.');
      if (item.archivedAt) throw bad('POS_ITEM_ARCHIVED', tmsg('Arşivdeki ürüne fiyat girilmez.'));
      const channel = dto.channel ?? null;
      if (channel && !dto.branchId) throw bad('POS_VERSION_CHANNEL_BRANCH', tmsg('Kanal fiyatı şubeye göredir; önce şube seçin.'));
      let current = item.price;
      if (dto.branchId) {
        const branch = await tx.branch.findFirst({ where: { id: dto.branchId, businessId: v.businessId, archivedAt: null }, select: { id: true } });
        if (!branch) throw new NotFoundException('Şube bulunamadı.');
        current = channel ? await channelCurrent(tx, item, dto.branchId, channel) : effectivePrice(item, item.prices.find((p) => p.branchId === dto.branchId)).price;
      }
      const scope = { itemId: item.id, branchId: dto.branchId ?? null, channel };
      await putLines(tx, access.accountId, id, [{ ...scope, price: dto.price, current }]);
      const line = await tx.posPriceVersionItem.findFirst({ where: { versionId: id, ...scope } });
      await tx.posPriceVersion.update({ where: { id }, data: { updatedAt: new Date() } });
      return { line: line ? { id: line.id, oldPrice: line.oldPrice, newPrice: line.newPrice } : null, removed: !line };
    });
  }

  removeItem(access: Access, id: string, lineId: string) {
    return this.db.run(access, async (tx) => {
      const v = await this.version(tx, access, id);
      await lockVersions(tx, v.businessId);
      const fresh = await tx.posPriceVersion.findUniqueOrThrow({ where: { id } });
      if (fresh.status !== 'DRAFT') throw bad('POS_VERSION_LOCKED', tmsg('Yalnız taslaktan kalem silinir; zamanlanmışsa önce zamanlamayı kaldırın.'));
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
      if (v.status !== 'DRAFT') throw bad('POS_VERSION_LOCKED', tmsg('Yalnız taslak yayınlanır.'));
      const scope = { accountId: access.accountId, businessId: v.businessId };
      await applyDuePrices(tx, scope.accountId, scope.businessId, now);
      // Şube kalemleri önce: merkez fiyatı o şubeye ayrıca yazılmaz.
      const lines = (await tx.posPriceVersionItem.findMany({ where: { versionId: id }, orderBy: { createdAt: 'asc' } })).sort((a, b) => (a.branchId ? 0 : 1) - (b.branchId ? 0 : 1));
      if (!lines.length) throw bad('POS_VERSION_EMPTY', tmsg('Versiyonda kalem yok; önce fiyat ekleyin.'));
      if (lines.some((l) => l.channel && !l.branchId)) throw bad('POS_VERSION_CHANNEL_BRANCH', tmsg('Şubesi olmayan kanal fiyatı kalemi var; bu kalemleri silip yeniden deneyin.'));
      const items = await pricedItems(tx, scope, lines.map((l) => l.itemId));
      const archived = [...items.values()].filter((i) => i.archivedAt).map((i) => i.name);
      if (archived.length || items.size !== new Set(lines.map((l) => l.itemId)).size) {
        throw bad('POS_VERSION_ARCHIVED', archived.length ? tmsg('Arşivdeki ya da silinmiş ürün kalemleri var: {items}. Bu kalemleri silip yeniden deneyin.', { items: archived.slice(0, 5).join(', ') }) : tmsg('Arşivdeki ya da silinmiş ürün kalemleri var. Bu kalemleri silip yeniden deneyin.'));
      }
      const branchIds = [...new Set(lines.map((l) => l.branchId).filter((b): b is string => !!b))];
      if (branchIds.length && (await tx.branch.count({ where: { id: { in: branchIds }, businessId: v.businessId, archivedAt: null } })) !== branchIds.length) {
        throw bad('POS_VERSION_BRANCH', tmsg('Kapatılmış şubeye ait kalem var; bu kalemleri silip yeniden deneyin.'));
      }
      const who = await actorName(tx, access);
      const a: PriceActor = { ...scope, changedById: access.membershipId, changedByName: who };
      const reason = `Fiyat versiyonu #${v.number}${v.name ? ` (${v.name})` : ''}`;
      const note = { reason, at: now, tag: `ver-${v.id}` };
      const w = await PriceWriter.open(tx, scope, lines.flatMap((l) => (l.channel && l.branchId ? [{ itemId: l.itemId, branchId: l.branchId }] : [])));
      let changed = 0;
      const updates = lines.map((l): LineUpdate => {
        const item = items.get(l.itemId)!;
        const old = w.current(item, l.branchId, l.channel);
        if (at) return { id: l.id, old, schedule: randomUUID() };
        const done = l.channel && l.branchId ? w.setChannel(a, item, l.branchId, l.channel, l.newPrice, note) : l.branchId ? w.setBranch(a, item, l.branchId, l.newPrice, note) : w.setDefault(a, item, l.newPrice, note);
        if (done) changed += 1;
        return { id: l.id, old };
      });
      if (at) {
        // Aynı ana bekleyen fiyat varsa versiyonunki onun yerine geçer.
        await tx.$executeRaw`
          UPDATE pos_menu_price_schedules s SET cancelled_at = ${now}::timestamp
          FROM jsonb_to_recordset(${JSON.stringify(lines.map((l) => ({ item: l.itemId, branch: l.branchId, channel: l.channel })))}::jsonb) AS v(item uuid, branch uuid, channel text)
          WHERE s.item_id = v.item AND s.branch_id IS NOT DISTINCT FROM v.branch AND s.channel IS NOT DISTINCT FROM v.channel
            AND s.account_id = ${scope.accountId}::uuid AND s.effective_from = ${at}::timestamp AND s.applied_at IS NULL AND s.cancelled_at IS NULL`;
        await tx.posMenuPriceSchedule.createMany({
          data: lines.map((l, i) => ({ id: updates[i].schedule, ...scope, itemId: l.itemId, branchId: l.branchId, channel: l.channel, price: l.newPrice, effectiveFrom: at, reason, createdById: a.changedById, createdByName: who })),
        });
      } else await w.flush();
      await updateLines(tx, scope.accountId, id, updates);
      const row = await tx.posPriceVersion.update({
        where: { id },
        data: at ? { status: 'SCHEDULED', effectiveAt: at, publishedByName: who } : { status: 'PUBLISHED', effectiveAt: now, publishedAt: now, publishedByName: who },
      });
      await audit(tx, access, { action: at ? 'pos.price_version_scheduled' : 'pos.price_version_published', entityType: 'PosPriceVersion', entityId: id, meta: { number: v.number, lines: lines.length, changed, effectiveAt: row.effectiveAt, ...changeRows(lines.flatMap((l, i) => rowsOf({ item: items.get(l.itemId)!.name, branchId: l.branchId, channel: l.channel }, { price: updates[i].old }, { price: l.newPrice }))) } });
      return { version: this.view(row, lines.length), changed };
    }, { timeoutMs: 60_000 });
  }

  /** Zamanlamayı kaldırır: bekleyen ileri tarihli fiyatlar iptal edilir, versiyon taslağa döner. */
  unschedule(access: Access, id: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const v0 = await this.version(tx, access, id);
      await lockPriceBatches(tx, v0.businessId);
      await lockVersions(tx, v0.businessId);
      await settle(tx, { accountId: access.accountId, businessId: v0.businessId }, now);
      const v = await tx.posPriceVersion.findUniqueOrThrow({ where: { id } });
      if (v.status !== 'SCHEDULED') throw bad('POS_VERSION_LOCKED', v.status === 'PUBLISHED' || v.status === 'FAILED' ? tmsg('Bu versiyonun zamanı geldi ve uygulandı.') : tmsg('Bu versiyon zamanlanmış değil.'));
      const draft = await tx.posPriceVersion.findFirst({ where: { businessId: v.businessId, status: 'DRAFT' }, select: { number: true } });
      if (draft) throw bad('POS_VERSION_DRAFT_OPEN', tmsg('Açık bir taslak var (#{number}). Önce onu yayınlayın ya da atın.', { number: draft.number }));
      const lines = await tx.posPriceVersionItem.findMany({ where: { versionId: id }, select: { scheduleId: true } });
      // Liste birleştirilmez, bir kez açılıp aranır (IS TRUE bunu zorunlu kılar): bekleyenler dizini boşken alınan
      // istatistikte planlayıcı tek satır bekleyip listeyi her fiyat için baştan tarıyordu (35.000 fiyat: iki dakika).
      const cancelled = await tx.$executeRaw`
        UPDATE pos_menu_price_schedules s SET cancelled_at = ${now}::timestamp
        WHERE s.account_id = ${access.accountId}::uuid AND s.applied_at IS NULL AND s.cancelled_at IS NULL
          AND (s.id IN (SELECT w.id FROM ${idList(scheduleIds(lines))})) IS TRUE`;
      await tx.posPriceVersionItem.updateMany({ where: { versionId: id }, data: { scheduleId: null } });
      const row = await tx.posPriceVersion.update({ where: { id }, data: { status: 'DRAFT', effectiveAt: null, publishedByName: null } });
      await audit(tx, access, { action: 'pos.price_version_unscheduled', entityType: 'PosPriceVersion', entityId: id, meta: { number: v.number, cancelled } });
      return this.view(row, lines.length);
    }, { timeoutMs: 60_000 });
  }

  /** Taslağı atar (kalemleri kayıtta kalır, uygulanmaz). */
  discard(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const v0 = await this.version(tx, access, id);
      await lockVersions(tx, v0.businessId);
      const v = await tx.posPriceVersion.findUniqueOrThrow({ where: { id } });
      if (v.status !== 'DRAFT') throw bad('POS_VERSION_LOCKED', v.status === 'SCHEDULED' ? tmsg('Zamanlanmış versiyon atılamaz; önce zamanlamayı kaldırın.') : tmsg('Yalnız taslak atılır.'));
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
      const channelLines = lines.filter((l) => l.channel && l.branchId);
      const itemIds = [...new Set(lines.map((l) => l.itemId))];
      const [items, prices, branches, channelRows] = await Promise.all([
        tx.posMenuItem.findMany({ where: { id: { in: itemIds } }, select: { id: true, productKey: true, price: true } }),
        tx.posMenuItemPrice.findMany({ where: { itemId: { in: itemIds } }, select: { itemId: true, branchId: true, price: true } }),
        tx.branch.findMany({ where: { businessId: v.businessId, archivedAt: null }, select: { id: true } }),
        channelLines.length
          ? tx.posChannelPrice.findMany({ where: { branchId: { in: [...new Set(channelLines.map((l) => l.branchId!))] }, target: { in: [...new Set(channelLines.map((l) => itemTarget(l.itemId)))] } }, select: { branchId: true, channel: true, target: true, price: true } })
          : [],
      ]);
      const pricesOf = byItem(prices);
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
      // menu2: paket servis/platform kanal kalemleri, satış kaydındaki kanal adıyla sayılır.
      const counted = channelLines.filter((l) => COUNTABLE_CHANNELS.includes(l.channel!));
      const labelOf = new Map(COUNTABLE_CHANNELS.map((c) => [LABELS[c] ?? c, c]));
      const channelSales = counted.length
        ? await tx.$queryRaw<{ key: string; branch: string; channel: string; quantity: number }[]>(Prisma.sql`
            SELECT i.product_key AS key, s.branch_id::text AS branch, s.channel AS channel,
              COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -i.quantity ELSE i.quantity END), 0)::float8 AS quantity
            FROM sale_items i JOIN sales s ON s.id = i.sale_id
            WHERE s.account_id = ${access.accountId}::uuid AND i.account_id = s.account_id
              AND s.business_id = ${v.businessId}::uuid AND s.status = 'COMPLETED'
              AND ${day} BETWEEN ${from}::date AND ${today}::date
              AND s.branch_id = ANY(${[...new Set(counted.map((l) => l.branchId!))]}::uuid[])
              AND s.channel = ANY(${[...new Set(counted.map((l) => LABELS[l.channel!] ?? l.channel!))]}::text[])
              AND i.product_key = ANY(${items.map((i) => i.productKey)}::text[])
            GROUP BY 1, 2, 3`)
        : [];
      return versionImpact({
        days,
        lines: lines.map((l) => ({ id: l.id, itemId: l.itemId, branchId: l.branchId, newPrice: l.newPrice, channel: l.channel })),
        channelSales: channelSales
          .filter((r) => keyOf.has(r.key) && labelOf.has(r.channel))
          .map((r) => ({ itemId: keyOf.get(r.key)!, branchId: r.branch, channel: labelOf.get(r.channel)!, quantity: Number(r.quantity) })),
        items: new Map(
          items.map((i) => [
            i.id,
            {
              price: i.price,
              branchPrices: new Map(pricesOf(i.id).filter((p) => p.price !== null).map((p) => [p.branchId, p.price as number])),
              channelPrices: new Map(channelRows.filter((r) => r.target === itemTarget(i.id)).map((r) => [`${r.branchId}:${r.channel}`, r.price])),
            },
          ]),
        ),
        branchIds: branches.map((x) => x.id),
        sales: rows.filter((r) => keyOf.has(r.key)).map((r) => ({ itemId: keyOf.get(r.key)!, branchId: r.branch, quantity: Number(r.quantity) })),
      });
    });
  }
}
