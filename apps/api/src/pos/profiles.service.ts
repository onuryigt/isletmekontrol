/**
 * POS-3: satış ekranı ayarları (işletme katmanı) ve terminal profilleri
 * (panel, POS_MANAGE işletme kapsamında); terminalin geçerli ayarı ve rolü.
 *
 * Kalıtım `settings.ts`'te: varsayılan → işletme → profil → terminal.
 * Ayar değişince işletmenin bütün şubelerine `settings` olayı gider;
 * terminaller 2 sn içinde yeni ayarı okur.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName } from '../stock/stock-common';
import { PosEventsService } from './events.service';
import { CreateProfileDto, PutSettingsDto, UpdateProfileDto } from './pos3.dto';
import { type PayButton, type PosSettingsValues, canSell, DEFAULT_OFFLINE, DEFAULT_SETTINGS, effectiveSettings, legacyLanguages, LINK_SCREENS, POS_LANGUAGES, isBusinessOnly, isRole, MOBILE_TIP_KEYS, TOP_UP_KEYS, mobileTipValues, normalizePartial, payButtonsAt, readLayer, readOffline, ROLE_LABEL, SETTING_KEYS, SettingsError, type TerminalRole } from './settings';
import { tmsg } from '../i18n/msg';
import { escapeLike } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

const PERM = 'POS_MANAGE';
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

export function parseLayer(raw: unknown, target: 'business' | 'profile' | 'terminal' = 'profile') {
  try {
    const layer = normalizePartial(raw);
    if (target !== 'terminal' && 'marketplaceWatch' in layer) throw new SettingsError(tmsg('Yemek platformu eşitlemesi yalnız terminale özel ayarlardan değiştirilebilir.'));
    if (target !== 'business' && Object.keys(layer).some(isBusinessOnly)) throw new SettingsError(tmsg('Bu ayar yalnız işletme genelinde değiştirilebilir.'));
    if (layer.mobileTipDefault != null && !mobileTipValues({ ...DEFAULT_SETTINGS, ...layer }).includes(layer.mobileTipDefault)) throw new SettingsError(tmsg('Varsayılan bahşiş seçeneklerden biri olmalı.'));
    if (layer.topUpDefault != null && !(layer.topUpAmounts ?? DEFAULT_SETTINGS.topUpAmounts).includes(layer.topUpDefault)) throw new SettingsError(tmsg('Varsayılan yükleme tutarı listedekilerden biri olmalı.'));
    return layer;
  } catch (e) {
    if (e instanceof SettingsError) throw bad('POS_SETTINGS_INVALID', e.message);
    throw e;
  }
}

/** Terminalin geçerli rolü ve ayarı (cihaz uçları). */
export async function terminalSettings(tx: Tx, terminalId: string) {
  const t = await tx.posTerminal.findUniqueOrThrow({
    where: { id: terminalId },
    select: { id: true, settings: true, branch: { select: { businessId: true } }, profile: { select: { id: true, name: true, role: true, settings: true, archivedAt: true } }, bridge: { select: { id: true, name: true, revokedAt: true } } },
  });
  const business = await tx.posSettings.findUnique({ where: { businessId: t.branch.businessId }, select: { settings: true, offline: true } });
  const profile = t.profile && !t.profile.archivedAt ? t.profile : null;
  const role: TerminalRole = profile && isRole(profile.role) ? profile.role : 'CASHIER';
  const { values, source } = effectiveSettings({ business: business?.settings, profile: profile?.settings, terminal: t.settings });
  values.payButtons = payButtonsAt(values.payButtons, terminalId);
  if (!canSell(role)) {
    values.marketplaceWatch = false;
    source.marketplaceWatch = 'default';
  }
  const body = {
    role,
    roleLabel: labelText(ROLE_LABEL[role]),
    profile: profile ? { id: profile.id, name: profile.name } : null,
    bridge: t.bridge && !t.bridge.revokedAt ? { id: t.bridge.id, name: t.bridge.name } : null,
    settings: { ...values, languages: legacyLanguages(values.languages) },
    source,
    /** Kasanın bütün dilleri (ilki varsayılan). `settings.languages` eski ekranın bildikleriyle sınırlıdır. */
    languages: values.languages,
    /** POS-10a: çevrimdışı satış (işletme düzeyi). */
    offline: readOffline(business?.offline),
  };
  const version = createHash('sha1').update(JSON.stringify(body)).digest('base64url').slice(0, 16);
  return { ...body, version };
}
/**
 * Bir ayar değişikliği (işletme, profil ya da terminal) menüde olmayan ürün satışını hangi
 * terminallerde kapattıysa onlara kapanış anını yazar. Değişiklikle aynı işlemde çalışır.
 */
export async function trackCustomItemsOff<T>(tx: Tx, where: Prisma.PosTerminalWhereInput, change: () => Promise<T>): Promise<T> {
  const open = async () => {
    const terminals = await tx.posTerminal.findMany({ where: { ...where, revokedAt: null }, select: { id: true, settings: true, profile: { select: { settings: true, archivedAt: true } }, branch: { select: { businessId: true } } } });
    const rows = await tx.posSettings.findMany({ where: { businessId: { in: [...new Set(terminals.map((t) => t.branch.businessId))] } }, select: { businessId: true, settings: true } });
    const business = new Map(rows.map((r) => [r.businessId, r.settings]));
    return new Set(terminals.filter((t) => effectiveSettings({ business: business.get(t.branch.businessId), profile: t.profile && !t.profile.archivedAt ? t.profile.settings : null, terminal: t.settings }).values.customItems).map((t) => t.id));
  };
  const before = await open();
  const result = await change();
  if (!before.size) return result;
  const after = await open();
  const closed = [...before].filter((id) => !after.has(id));
  if (closed.length) await tx.posTerminal.updateMany({ where: { id: { in: closed } }, data: { customItemsOffAt: new Date() } });
  return result;
}

/** Terminalde menüde olmayan ürün satışı şimdi kapalı; `at` anında açık mıydı? Kapanış anı ya da `at` bilinmiyorsa hayır. */
export async function customItemsWereOn(tx: Tx, terminalId: string | null | undefined, at: Date | null) {
  if (!terminalId || !at) return false;
  const t = await tx.posTerminal.findUnique({ where: { id: terminalId }, select: { customItemsOffAt: true } });
  return !!t?.customItemsOffAt && at < t.customItemsOffAt;
}
export type TerminalSettings = Awaited<ReturnType<typeof terminalSettings>>;

@Injectable()
export class PosProfilesService {
  constructor(
    private readonly db: PrismaService,
    private readonly events: PosEventsService,
  ) {}

  private assert(access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException('Bu işletmenin satış ekranı ayarlarını yönetme yetkiniz yok.');
  }

  /**
   * İşletme bu hesapta mı? Hesap kapsamlı izin (`ACCOUNT`) her kimliği
   * kapsar; başka hesabın işletmesi satır düzeyi güvenlik yüzünden burada
   * görünmez ve 404 olur. Bu denetim olmadan yazma, veritabanının RLS/FK
   * reddine çarpıp 500 dönüyordu.
   */
  private async business(tx: Tx, businessId: string) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, name: true, archivedAt: true } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    return b;
  }

  private async branchIds(tx: Tx, businessId: string) {
    return (await tx.branch.findMany({ where: { businessId }, select: { id: true } })).map((b) => b.id);
  }

  private async notify(branchIds: string[]) {
    if (branchIds.length) this.events.publish(branchIds, { type: 'settings' });
  }

  /** İşletme ayarları, profiller (terminal sayısıyla) ve anahtar listesi. */
  get(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      this.assert(access, businessId);
      const b = await this.business(tx, businessId);
      const [row, profiles, terminals, memberRoles] = await Promise.all([
        tx.posSettings.findUnique({ where: { businessId } }),
        tx.posTerminalProfile.findMany({ where: { businessId }, orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }], include: { _count: { select: { terminals: { where: { revokedAt: null } } } } } }),
        tx.posTerminal.findMany({ where: { branch: { businessId }, revokedAt: null }, orderBy: [{ branch: { name: 'asc' } }, { name: 'asc' }], select: { id: true, name: true, branch: { select: { name: true } } } }),
        tx.role.findMany({ where: { accountId: access.accountId, isOwner: false }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
      ]);
      const business = parseLayerSafe(row?.settings);
      return {
        business: { id: b.id, name: b.name },
        settings: business,
        effective: effectiveSettings({ business }).values,
        defaults: DEFAULT_SETTINGS,
        // POS-10a: çevrimdışı satış (işletme düzeyi; PUT /pos/settings `offline` ile değişir).
        offline: readOffline(row?.offline),
        offlineDefaults: DEFAULT_OFFLINE,
        keys: SETTING_KEYS,
        /** Ödeme düğmesine renk, boy, kasa ve rol verilebilir (docs/sozlesme/odeme-dugmesi.md); alan yoksa sunucu bilmiyor. */
        payButtonFor: {
          terminals: terminals.map((x) => ({ id: x.id, name: x.name, branchName: x.branch.name })),
          roles: memberRoles,
          /** Düğme satış ekranında da gösterilebilir. */
          onTicket: true,
        },
        /** Bağlantı düğmesine ekran, renk ve boy verilebilir; alan yoksa sunucu bilmiyor. */
        tillLinkFor: { screens: LINK_SCREENS },
        /** Seçilebilen kasa dilleri. */
        languages: POS_LANGUAGES,
        updatedByName: row?.updatedByName ?? null,
        updatedAt: row?.updatedAt ?? null,
        roles: Object.entries(ROLE_LABEL).map(([key, label]) => ({ key, label })),
        profiles: profiles.map((p) => ({
          id: p.id,
          name: p.name,
          role: p.role,
          settings: parseLayerSafe(p.settings),
          effective: effectiveSettings({ business, profile: p.settings }).values,
          archived: !!p.archivedAt,
          terminalCount: p._count.terminals,
          updatedByName: p.updatedByName,
        })),
      };
    });
  }

  /**
   * İşletme ayarları. `settings` verilirse katman tümüyle değişir; POS-10a:
   * `offline` verilirse çevrimdışı ayarının yalnız verilen alanları değişir;
   * `changes` verilirse katmanın yalnız verilen anahtarları değişir.
   * Birinden biri gerekli.
   */
  async put(access: Access, dto: PutSettingsDto) {
    if (dto.settings !== undefined && dto.changes !== undefined) throw bad('POS_SETTINGS_INVALID', tmsg('Ayarların hepsi ve bir bölümü aynı istekte gönderilemez.'));
    if (dto.settings === undefined && dto.changes === undefined && dto.offline === undefined) throw bad('POS_SETTINGS_INVALID', tmsg('Değiştirilecek ayar gönderilmedi.'));
    let settings = dto.settings === undefined ? undefined : parseLayer(dto.settings, 'business');
    const ids = await this.db.run(access, async (tx) => {
      this.assert(access, dto.businessId);
      await this.business(tx, dto.businessId);
      // İki yönetici aynı anda kaydederse ikincisi birincinin yazdığını okur.
      if (dto.changes) await tx.$executeRaw`SELECT 1 FROM pos_settings WHERE business_id = ${dto.businessId}::uuid FOR UPDATE`;
      const before = await tx.posSettings.findUnique({ where: { businessId: dto.businessId } });
      const by = await actorName(tx, access);
      if (dto.changes) settings = this.withChanges(readLayer(before?.settings), dto.changes);
      const offlineBefore = readOffline(before?.offline);
      const offline = dto.offline === undefined ? undefined : { ...offlineBefore, ...stripUndefined({ ...dto.offline }) };
      // Dokunulmayan düğmeler yeniden denetlenmez: sonradan arşivlenen indirim başka ayarın kaydını durdurmaz.
      const buttonsSent = dto.changes ? 'payButtons' in dto.changes : true;
      if (buttonsSent && settings?.payButtons?.length) await this.assertPayButtons(tx, dto.businessId, settings.payButtons);
      // Bahşiş, yükleme tutarı ya da ödeme ve bağlantı düğmelerini bilmeyen ekran tam listeyi onlarsız yollar: kayıtlı tercih silinmez, null kaldırır.
      if (settings && dto.settings) {
        const saved = readLayer(before?.settings);
        for (const k of [...MOBILE_TIP_KEYS, ...TOP_UP_KEYS, 'payButtons', 'tillLinks'] as const) if (!(k in dto.settings!) && saved[k] !== undefined) Object.assign(settings, { [k]: saved[k] });
        if (!('mobileTipDefault' in dto.settings!) && settings.mobileTipDefault != null && !mobileTipValues({ ...DEFAULT_SETTINGS, ...settings }).includes(settings.mobileTipDefault)) delete settings.mobileTipDefault;
        if (!('topUpDefault' in dto.settings!) && settings.topUpDefault != null && !(settings.topUpAmounts ?? DEFAULT_SETTINGS.topUpAmounts).includes(settings.topUpDefault)) delete settings.topUpDefault;
      }
      const data = {
        ...(settings !== undefined ? { settings: settings as Prisma.InputJsonValue } : {}),
        ...(offline !== undefined ? { offline: offline as unknown as Prisma.InputJsonValue } : {}),
        updatedByName: by,
      };
      await trackCustomItemsOff(tx, { branch: { businessId: dto.businessId } }, () => tx.posSettings.upsert({
        where: { businessId: dto.businessId },
        create: { accountId: access.accountId, businessId: dto.businessId, settings: (settings ?? {}) as Prisma.InputJsonValue, ...(offline !== undefined ? { offline: offline as unknown as Prisma.InputJsonValue } : {}), updatedByName: by },
        update: data,
      }));
      await audit(tx, access, {
        action: 'pos.settings_updated',
        entityType: 'Business',
        entityId: dto.businessId,
        meta: {
          before: (before?.settings ?? {}) as Prisma.InputJsonValue,
          after: (settings ?? before?.settings ?? {}) as Prisma.InputJsonValue,
          ...(offline !== undefined ? { offline: { before: offlineBefore, after: offline } } : {}),
        },
      });
      return this.branchIds(tx, dto.businessId);
    });
    await this.notify(ids);
    return this.get(access, dto.businessId);
  }

  /** Kayıtlı katmanın üstüne yalnız gönderilen anahtarlar işlenir; başkasının listeden çıkardığı varsayılan düşer. */
  private withChanges(saved: Partial<PosSettingsValues>, changes: Record<string, unknown>) {
    const next: Record<string, unknown> = { ...saved, ...changes };
    const values = { ...DEFAULT_SETTINGS, ...readLayer(next) };
    if (!('mobileTipDefault' in changes) && saved.mobileTipDefault != null && !mobileTipValues(values).includes(saved.mobileTipDefault)) delete next.mobileTipDefault;
    if (!('topUpDefault' in changes) && saved.topUpDefault != null && !values.topUpAmounts.includes(saved.topUpDefault)) delete next.topUpDefault;
    return parseLayer(next, 'business');
  }

  /** Düğmenin yöntemi ve indirimi bu işletmede açık olmalı. */
  private async assertPayButtons(tx: Tx, businessId: string, buttons: PayButton[]) {
    const steps = buttons.flatMap((b) => b.steps);
    const methods = [...new Set(steps.flatMap((s) => (s.type === 'PAY' ? [s.paymentMethodId] : [])))];
    const discounts = [...new Set(steps.flatMap((s) => (s.type === 'DISCOUNT' ? [s.discountId] : [])))];
    const [m, d] = await Promise.all([
      tx.posPaymentMethod.count({ where: { businessId, id: { in: methods }, archivedAt: null } }),
      tx.posDiscount.count({ where: { businessId, id: { in: discounts }, archivedAt: null } }),
    ]);
    if (m !== methods.length || d !== discounts.length) throw bad('POS_SETTINGS_INVALID', tmsg('Ödeme düğmesindeki yöntem ya da indirim kaldırılmış. Düğmeyi düzenleyin.'));
  }

  private async assertName(tx: Tx, businessId: string, name: string, exceptId?: string) {
    const dup = await tx.posTerminalProfile.findFirst({ where: { businessId, archivedAt: null, name: { equals: escapeLike(name.trim()), mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (dup) throw bad('POS_PROFILE_NAME_TAKEN', tmsg('Bu adla bir terminal profili var.'));
  }

  async create(access: Access, dto: CreateProfileDto) {
    const settings = parseLayer(dto.settings);
    const id = await this.db.run(access, async (tx) => {
      this.assert(access, dto.businessId);
      await this.business(tx, dto.businessId);
      await this.assertName(tx, dto.businessId, dto.name);
      const p = await tx.posTerminalProfile.create({ data: { accountId: access.accountId, businessId: dto.businessId, name: dto.name, role: dto.role, settings: settings as Prisma.InputJsonValue, updatedByName: await actorName(tx, access) } });
      await audit(tx, access, { action: 'pos.profile_created', entityType: 'PosTerminalProfile', entityId: p.id, meta: { name: p.name, role: p.role } });
      return p.id;
    });
    return (await this.get(access, dto.businessId)).profiles.find((p) => p.id === id)!;
  }

  async update(access: Access, id: string, dto: UpdateProfileDto) {
    const settings = dto.settings === undefined ? undefined : parseLayer(dto.settings);
    const res = await this.db.run(access, async (tx) => {
      const p = await tx.posTerminalProfile.findUnique({ where: { id } });
      if (!p) throw new NotFoundException('Profil bulunamadı.');
      this.assert(access, p.businessId);
      const data: Prisma.PosTerminalProfileUpdateInput = { updatedByName: await actorName(tx, access) };
      if (dto.name !== undefined && dto.name !== p.name) {
        await this.assertName(tx, p.businessId, dto.name, p.id);
        data.name = dto.name;
      }
      if (dto.role !== undefined) data.role = dto.role;
      if (settings !== undefined) data.settings = settings as Prisma.InputJsonValue;
      if (dto.archived !== undefined && dto.archived !== !!p.archivedAt) {
        if (dto.archived) {
          const used = await tx.posTerminal.count({ where: { profileId: id, revokedAt: null } });
          if (used) throw new ConflictException({ statusCode: 409, code: 'POS_PROFILE_IN_USE', message: tmsg('Bu profil {used} terminalde kullanılıyor; önce terminallerin profilini değiştirin.', { used }) });
          data.archivedAt = new Date();
        } else {
          await this.assertName(tx, p.businessId, typeof data.name === 'string' ? data.name : p.name, p.id);
          data.archivedAt = null;
        }
      }
      await trackCustomItemsOff(tx, { profileId: id }, () => tx.posTerminalProfile.update({ where: { id }, data }));
      await audit(tx, access, { action: 'pos.profile_updated', entityType: 'PosTerminalProfile', entityId: id, meta: { changes: Object.keys(dto), before: { role: p.role, settings: (p.settings ?? {}) as Prisma.InputJsonValue } } });
      return { businessId: p.businessId, ids: await this.branchIds(tx, p.businessId) };
    });
    await this.notify(res.ids);
    return (await this.get(access, res.businessId)).profiles.find((p) => p.id === id)!;
  }
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

function parseLayerSafe(raw: unknown) {
  try {
    const layer = normalizePartial(raw);
    delete layer.marketplaceWatch;
    return layer;
  } catch {
    return {};
  }
}

export { ROLE_LABEL };
