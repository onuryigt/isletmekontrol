import { recordedDayShift } from '../../common/clock';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { Prisma } from '@prisma/client';
import type { Access } from '../../access/access';
import type { PermissionKey } from '../../access/permissions';
import type { Tx } from '../../db/prisma.service';
import { audit, type AuditActor } from '../../audit/audit';
import { changeRows, rowsOf } from '../../audit/changes';
import { actorName } from '../../finance/finance-common';
import { sealConnectionSecret } from '../../pos-hub/secret';
import { membersWithAccess } from '../members';
import { loadMenuDefs } from '../option-defs';
import { editor, trackChannel } from '../menu-changes';
import { draftChannelPrice, priceVersioningOn, lockDrafting } from '../price-versions.service';
import { bridgeMode, marketplaces } from './bridge';
import { channelPrices } from './channels';
import { channelImages, cleanChannels } from '../qr/channel-content';
import type { AppSettings } from '../qr/app-settings.dto';
import type { SalesCounter } from '../qr/sales-counter.dto';
import type { Busy } from './busy';
import type { KioskSettings } from '../qr/kiosk-settings.dto';
import { COMMISSION_PLATFORMS, commissionOf, setCommission } from './commission';
import { CARRIERS, BranchDto, MenuContentDto, MenuDto, PlatformDto, PREP_MINUTES, PriceDto, PROVIDERS, QrItemDto } from './delivery.dto';
import { requirePosAddon } from '../branch-availability';
import { Connection, connectionId, DeliveryDrivers, Scope, serverWatchEnabled } from './drivers';

export type BranchScope = Scope & { businessId: string; timezone: string; /** İş günü kayması (dakika); yoksa gün gece yarısı döner. */ dayShift?: number };
export interface Settings {
  branch: BranchDto;
  platforms: Record<string, Connection>;
  qr: MenuDto;
  /** Kioska özel ayarlar; QR menü ayarından bağımsız yazılır. */
  kiosk?: KioskSettings;
  /** Üye uygulamasındaki menüye özel ayarlar. */
  app?: AppSettings;
  /** Misafire gösterilen "bugün satılan" sayacı. */
  salesCounter?: SalesCounter;
  /** Kasadan açılan geçici yoğunluk; süresi geçmişse yok sayılır. */
  busy?: Busy;
}
export const defaults: Settings = {
  branch: { phone: true, assign: false, printOnAccept: true, requireMinutes: false, scheduledOrders: false, alertMinutes: 10, minimum: 0, retention: 365, couriers: [] },
  platforms: {},
  qr: {
    published: false, orders: false, calls: false, gps: false, showRequestPrice: true, validateProductRequest: true,
    start: '00:00', end: '00:00', color: '#167461', theme: 'LIGHT', wifi: '', social: '', reviews: '', logo: '', cover: '', products: []
  },
};
export const json = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value));
export async function settings(tx: Tx, s: Scope, lock = false): Promise<Settings> {
  if (lock) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-delivery:' + s.branchId},0))`;
  const row = await tx.posDeliverySettings.findFirst({ where: { branchId: s.branchId } });
  if (!row) return structuredClone(defaults);
  const cfg = row.settings as unknown as Settings;
  // Existing branches already supported scheduled orders before this switch.
  cfg.branch.scheduledOrders ??= true;
  for (const channel of Object.values(cfg.platforms ?? {})) {
    if (channel && typeof channel === 'object') channel.serverWatch ??= false;
  }
  return cfg;
}
export async function saveSettings(tx: Tx, s: Scope, value: Settings) {
  const { accountId, branchId } = s;
  const settings = json(value);
  await tx.posDeliverySettings.upsert({ where: { accountId_branchId: { accountId, branchId } }, create: { accountId, branchId, settings }, update: { settings } });
  return { ok: true };
}
/** `anyOf`: izinlerden biri şubeyi kapsıyorsa yeter. Satış ekranı modülü her durumda açık olmalıdır. */
export async function adminScope(tx: Tx, access: Access, branchId: string, anyOf: readonly PermissionKey[] = ['POS_MANAGE']) {
  const branch = await tx.branch.findFirst({ where: { id: branchId, archivedAt: null, business: { archivedAt: null } }, include: { business: { select: { timezone: true } }, salesTarget: { select: { openHour: true, closeHour: true } } } });
  if (!branch) throw new NotFoundException('Şube bulunamadı.');
  // Satış ekranı izinleri modülü kendisi denetler; gider izni gibi başka modülün izni için ayrıca bakılır.
  const posOn = () => access.moduleEnabled('POS') && !access.moduleBlockedAt('POS', branch.id);
  if (!anyOf.some((p) => access.coversBranch(p, branch) && (p.startsWith('POS_') || posOn()))) throw new ForbiddenException('Şubeyi yönetme yetkiniz yok.');
  return { branchId: branch.id, businessId: branch.businessId, accountId: access.accountId, timezone: branch.timezone ?? branch.business.timezone ?? 'Europe/Istanbul',
    dayShift: recordedDayShift(branch.dayCutoffHour, branch.salesTarget) };
}
/** Kişiyi şubenin kurye listesine ekler; öteki paket ayarlarına dokunmaz. */
export async function addCourier(tx: Tx, access: Access, branchId: string, membershipId: string) {
  const s = await adminScope(tx, access, branchId);
  const cfg = await settings(tx, s, true);
  if (cfg.branch.couriers.includes(membershipId)) return;
  if (cfg.branch.couriers.length >= 300) throw new BadRequestException('Şubenin kurye listesi dolu.');
  if (cfg.branch.assign) await requireRetest(tx, s, 'courier');
  cfg.branch.couriers.push(membershipId);
  await saveSettings(tx, s, cfg);
}
export async function staffList(tx: Tx, s: BranchScope) {
  return (await membersWithAccess(tx, s.accountId)).filter(m => m.access.coversBranch('POS_SELL', { id: s.branchId, businessId: s.businessId }))
    .map(m => ({ membershipId: m.membershipId, name: m.fullName }));
}
// Same transaction and branch lock as the configuration change. Create a
// revision even before the first observation so a stale form cannot approve it.
export async function requireRetest(tx: Tx, s: BranchScope, task: string) {
  if (marketplaces.includes(task)) {
    await tx.$executeRaw`INSERT INTO pos_channel_labs(account_id,branch_id,platform,revision)
      VALUES(${s.accountId}::uuid,${s.branchId}::uuid,${task},1)
      ON CONFLICT (account_id,branch_id,platform) DO UPDATE SET revision=pos_channel_labs.revision+1,
        checks='[]'::jsonb,local_at=NULL,stage='pending',stage_at=NULL`;
  }
  await invalidateField(tx,s,task);
}
export async function invalidateField(tx: Tx, s: BranchScope, task: string) {
  await tx.$executeRaw`INSERT INTO pos_field_checks(account_id,branch_id,task,status,revision)
    VALUES(${s.accountId}::uuid,${s.branchId}::uuid,${task},'pending',1)
    ON CONFLICT (account_id,branch_id,task) DO UPDATE SET
      revision=pos_field_checks.revision+1,
      status=CASE WHEN pos_field_checks.status='failed' THEN 'failed' ELSE 'pending' END`;
}
/** Ürün satırında yalnız yeni ekranın bildiği alanlar. */
const LATER_ITEM_KEYS = ['showOnApp', 'prepMinutes', 'wideImageUrl', 'channels'] as const;
function keepUnsent(row: QrItemDto, saved?: QrItemDto): QrItemDto {
  const next: QrItemDto = { ...row };
  for (const key of LATER_ITEM_KEYS) {
    const sent = key === 'channels' && row.channels ? cleanChannels(row.channels) : row[key];
    const value = sent === undefined ? saved?.[key] : sent;
    if (value == null || value === '') delete next[key];
    else Object.assign(next, { [key]: value });
  }
  return next;
}
/** Alanı bilmeyen (göndermeyen) ekran kayıtlı tercihi silmesin; null bilerek kaldırır. */
export function mergeMenu(old: MenuDto, dto: MenuDto): MenuDto {
  const saved = new Map(old.products.map((p) => [p.itemId, p]));
  const products = dto.products.map((p) => keepUnsent(p, saved.get(p.itemId)));
  const next = { ...dto, products, suggestions: dto.suggestions ?? old.suggestions, foreignPrices: dto.foreignPrices ?? old.foreignPrices, showBill: dto.showBill ?? old.showBill, priceSource: dto.priceSource === undefined ? old.priceSource : dto.priceSource };
  if (next.priceSource == null) delete next.priceSource;
  return next;
}
/** İçerikteki ürünler bu işletmenin, görseller bu hesabın olmalı. Satıştan kalkmış ürünün kayıtlı satırı (`saved`) kalabilir. */
export function checkMenuContent(s: Scope, dto: MenuContentDto, defs: { items: ReadonlyMap<string, unknown> }, saved: MenuContentDto) {
  const known = new Set(saved.products.map(item => item.itemId));
  if (dto.products.some(item => !defs.items.has(item.itemId) && !known.has(item.itemId))) throw new BadRequestException('QR ürünü bulunamadı.');
  for (const url of [dto.logo, dto.cover, ...(dto.slides ?? []), ...channelImages(dto.products), ...dto.products.map((p) => p.wideImageUrl)]) {
    if (url && (!url.startsWith('/pos/images/' + s.accountId + '/') || !/^\/pos\/images\/[\da-f-]{36}\/[\da-f-]{36}\.(jpg|png|webp)$/.test(url))) {
      throw new BadRequestException('Hesabınıza ait bir görsel seçin.');
    }
  }
}
export async function change(tx: Tx, s: BranchScope, dto: BranchDto | PriceDto | PlatformDto | MenuDto, drivers: DeliveryDrivers, access?: Access) {
  // Kanal fiyatı taslağa gidebilir: versiyon kilidi şubenin ayar kilidinden önce alınır (menü yüklemesiyle aynı sıra).
  if ('target' in dto) await lockDrafting(tx, s.businessId);
  const cfg = await settings(tx, s, true);
  if ('couriers' in dto) {
    const staff = await staffList(tx, s);
    if (dto.couriers.some(id => !staff.some(m => m.membershipId === id))) throw new BadRequestException('Kurye bu şubede çalışmıyor.');
    if (cfg.branch.assign && await tx.posCourierShift.findFirst({
      where: { branchId: s.branchId, closedAt: null, ...(dto.assign ? { membershipId: { notIn: dto.couriers } } : {}) },
      select: { id: true },
    })) throw new ConflictException('Önce ilgili kuryelerin açık vardiyalarını kapatın.');
    if (cfg.branch.assign !== dto.assign || !isDeepStrictEqual([...cfg.branch.couriers].sort(), [...dto.couriers].sort()))
      await requireRetest(tx, s, 'courier');
    cfg.branch = { ...dto, scheduledOrders: dto.scheduledOrders ?? cfg.branch.scheduledOrders,
      courierLimit: dto.courierLimit ?? cfg.branch.courierLimit, courierMinutes: dto.courierMinutes ?? cfg.branch.courierMinutes };
  } else {
    const defs = await loadMenuDefs(tx, s.businessId, s.branchId, null);
    if ('target' in dto) {
      if (!channelPrices(defs.items.values(), new Map()).some(t => t.target === dto.target)) throw new NotFoundException('Fiyat hedefi bulunamadı.');
      const key = { branchId: s.branchId, target: dto.target, channel: dto.channel };
      // menu2: fiyat versiyonu açıkken ürün fiyatı taslağa gider (fark ve kaldırma hemen geçer).
      if (dto.price != null && access && dto.target.startsWith('item:') && await priceVersioningOn(tx, s.businessId))
        return { ok: true, draft: await draftChannelPrice(tx, access, { businessId: s.businessId, branchId: s.branchId, channel: dto.channel, itemId: dto.target.slice(5), price: dto.price }) };
      const write = async () => {
        if (dto.price == null) await tx.posChannelPrice.deleteMany({ where: key });
        else await tx.posChannelPrice.upsert({ where: { branchId_channel_target: key }, create: { accountId: s.accountId, ...key, price: dto.price }, update: { price: dto.price } });
      };
      if (access && dto.target.startsWith('item:')) await trackChannel(tx, s, editor(access, await actorName(tx, access)), dto.target.slice(5), [s.branchId], dto.channel, write);
      else await write();
      return { ok: true };
    }
    if ('platform' in dto) {
      // Bağlantıyı kapatmak ve ayarını saklamak her zaman serbesttir; açmak modül ister.
      if (dto.enabled && COMMISSION_PLATFORMS.includes(dto.platform)) await requirePosAddon(tx, s.accountId, s.branchId, 'CHANNELS');
      const { key, ...rest } = dto;
      if (CARRIERS.includes(dto.platform) && cfg.platforms[dto.platform]?.remoteBranch !== dto.remoteBranch &&
          await tx.posDelivery.findFirst({ where: { branchId: s.branchId, courier: dto.platform, completedAt: null }, select: { id: true } })) {
        throw new ConflictException('Şube kodunu değiştirmeden önce açık kurye siparişlerini tamamlayın.');
      }
      if (dto.mappings.some(m => !defs.items.has(m.itemId))) throw new BadRequestException('Eşlenen ürün bulunamadı.');
      if (new Set(dto.mappings.map(m => m.code.trim())).size !== dto.mappings.length || dto.mappings.some(m => !m.code.trim())) {
        throw new BadRequestException('Her dış ürün kodunu bir kez girin.');
      }
      rest.mappings = dto.mappings.map(m => ({ ...m, code: m.code.trim() }));
      const driver = bridgeMode() && marketplaces.includes(dto.platform) ? 'bridge' as const : undefined;
      const old = cfg.platforms[dto.platform];
      if (old && !CARRIERS.includes(dto.platform) && (old.remoteBranch !== dto.remoteBranch || old.driver !== driver)) {
        if (await tx.posDelivery.findFirst({ where: { branchId: s.branchId, channel: dto.platform, completedAt: null }, select: { id: true } })) {
          throw new ConflictException('Bağlantıyı değiştirmeden önce açık platform siparişlerini tamamlayın.');
        }
        if (marketplaces.includes(dto.platform)) {
          const unresolved = await tx.$queryRaw<{ pending: number }[]>`
            SELECT 1 AS pending FROM pos_marketplace_receipts
            WHERE account_id=${s.accountId}::uuid AND branch_id=${s.branchId}::uuid
              AND platform=${dto.platform} AND remote_branch=${old.remoteBranch} LIMIT 1`;
          if (unresolved.length) throw new ConflictException('Bağlantıyı değiştirmeden önce bu mağazanın bekleyen sipariş kayıtlarını çözün.');
        }
      }
      const secret = key ? sealConnectionSecret(connectionId(s, dto.platform) + (driver ? ':bridge' : ''), key)
        : old?.driver === driver ? old?.secret : undefined;
      if (!secret || !dto.remoteBranch.trim()) throw new BadRequestException('Bağlantı anahtarı ve şube kodu gerekli.');
      if (dto.platform !== 'MAXIJETT' && !PREP_MINUTES.includes(dto.minutes)) throw new BadRequestException('Hazırlama süresini seçin.');
      // isletme-48: oran geçmişiyle ayrı saklanır; ayardaki sayı yalnız bugünkü oranın kopyasıdır.
      const now = new Date();
      const rate = await commissionOf(tx, s, dto.platform, old, now) ?? 0;
      const commissionBp = dto.commissionBp ?? rate;
      if (COMMISSION_PLATFORMS.includes(dto.platform) && commissionBp !== rate) {
        await setCommission(tx, s, old, access ? await actorName(tx, access) : 'Kanal ayarı', { platform: dto.platform, rateBp: commissionBp || null }, now);
      }
      const connection = { ...rest, commissionBp, driver, secret, serverWatch: dto.serverWatch ?? false,
        ...(old?.optionMappings ? { optionMappings: old.optionMappings } : {}) };
      if (connection.serverWatch !== false && !serverWatchEnabled(connection, dto.platform)) {
        throw new BadRequestException('Sunucudan takip yalnız açık bir yemek platformu test köprüsünde kullanılabilir.');
      }
      if (dto.enabled && !await drivers.provider(s, connection).test()) throw new BadRequestException('Anahtarı ve şube kodunu kontrol edin.');
      if (marketplaces.includes(dto.platform) && !isDeepStrictEqual(old && { ...old, commissionBp: rate }, json(connection)))
        await requireRetest(tx, s, dto.platform);
      cfg.platforms[dto.platform] = connection;
    } else {
      await requirePosAddon(tx, s.accountId, s.branchId, 'QR');
      checkMenuContent(s, dto, defs, cfg.qr);
      cfg.qr = mergeMenu(cfg.qr, dto);
    }
  }
  return saveSettings(tx, s, cfg);
}
export async function toggle(tx: Tx, s: BranchScope, platform: string, enabled: boolean, drivers: DeliveryDrivers) {
  const cfg = await settings(tx, s, true);
  const c = cfg.platforms[platform];
  if (!PROVIDERS.includes(platform) || !c) throw new BadRequestException('Önce bağlantı ayarlarını tamamlayın.');
  if (enabled && COMMISSION_PLATFORMS.includes(platform)) await requirePosAddon(tx, s.accountId, s.branchId, 'CHANNELS');
  if (enabled && !await drivers.provider(s, c).test()) throw new BadRequestException('Bağlantı sınaması başarısız.');
  if (c.enabled !== enabled && marketplaces.includes(platform)) await requireRetest(tx, s, platform);
  // Reopening a channel must not silently restart background polling.
  if (!enabled || !c.enabled) c.serverWatch = false;
  c.enabled = enabled;
  return saveSettings(tx, s, cfg);
}
/** Açma kapama ve kaydı; durum zaten buysa hiçbir şey yapmaz. */
export async function switchChannel(tx: Tx, s: BranchScope, actor: AuditActor, platform: string, enabled: boolean, drivers: DeliveryDrivers) {
  const before = (await settings(tx, s, true)).platforms[platform]?.enabled;
  if (before === enabled) return false;
  await toggle(tx, s, platform, enabled, drivers);
  await audit(tx, actor, { action: 'pos.channel_switched', entityType: 'Branch', entityId: s.branchId, meta: { platform, enabled } });
  return true;
}
/** Bağlantı aynı kalır: sınama istenmez, sipariş takibi durmaz. */
export async function setPrepTime(tx: Tx, s: BranchScope, actor: AuditActor, platform: string, minutes: number) {
  const cfg = await settings(tx, s, true);
  const c = cfg.platforms[platform];
  if (!c) throw new BadRequestException('Önce bağlantı ayarlarını tamamlayın.');
  if (c.minutes === minutes) return false;
  const old = c.minutes;
  c.minutes = minutes;
  await saveSettings(tx, s, cfg);
  await audit(tx, actor, { action: 'pos.channel_prep_time', entityType: 'Branch', entityId: s.branchId, meta: { platform, minutes, ...changeRows(rowsOf({ channel: platform }, { prepMinutes: old }, { prepMinutes: minutes })) } });
  return true;
}
