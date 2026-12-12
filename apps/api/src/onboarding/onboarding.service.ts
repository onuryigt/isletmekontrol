import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { crossesMidnight, hourInOpenHours, validOpenHours } from '../common/clock';
import { PrismaService, type Tx } from '../db/prisma.service';
import { API_KEY_PREFIX, hashApiKey, newApiKey } from '../sales/sources.service';
import { defaultIntradayFrom, validateHours } from '../sales/targets.service';
import { OnboardingBranchDto, OnboardingBusinessDto, OnboardingSalesDto } from './dto';
import { markDone, markSkipped, progress, type SavedStep } from './steps';

function validTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * İlk kurulum sihirbazı. Kayıtta açılan ilk işletme ve ilk şube burada
 * tamamlanır; ekip daveti mevcut davet ucuyla yapılır. Yalnızca hesap sahibi.
 */
@Injectable()
export class OnboardingService {
  constructor(private readonly db: PrismaService) {}

  /** Hesabın ilk (en eski, arşivlenmemiş) işletmesi ve onun ilk şubesi. */
  private async firstUnits(tx: Tx) {
    const business = await tx.business.findFirst({ where: { archivedAt: null }, orderBy: { createdAt: 'asc' } });
    const branch = business
      ? await tx.branch.findFirst({ where: { businessId: business.id, archivedAt: null }, orderBy: { createdAt: 'asc' }, include: { salesTarget: true } })
      : null;
    return { business, branch };
  }

  private async state(tx: Tx, access: Access) {
    const row = await tx.accountOnboarding.findUnique({ where: { accountId: access.accountId } });
    return row ?? { completed: [] as string[], skipped: [] as string[], salesMethod: null as string | null, dismissedAt: null as Date | null };
  }

  private async save(tx: Tx, access: Access, data: { completed?: string[]; skipped?: string[]; salesMethod?: string | null; dismissedAt?: Date | null }) {
    await tx.accountOnboarding.upsert({
      where: { accountId: access.accountId },
      create: { accountId: access.accountId, updatedById: access.userId, ...data },
      update: { updatedById: access.userId, ...data },
    });
  }

  private async complete(tx: Tx, access: Access, step: SavedStep, meta: Record<string, unknown> = {}) {
    const s = await this.state(tx, access);
    await this.save(tx, access, markDone(s, step));
    await audit(tx, access, { action: 'onboarding.step_completed', entityType: 'Account', entityId: access.accountId, meta: { step, ...meta } });
  }

  async get(access: Access) {
    return this.db.run(access, async (tx) => {
      const [user, s, units, invitations, members, sources] = await Promise.all([
        tx.user.findUniqueOrThrow({ where: { id: access.userId! }, select: { email: true, emailVerifiedAt: true } }),
        this.state(tx, access),
        this.firstUnits(tx),
        tx.invitation.count({ where: { acceptedAt: null, revokedAt: null } }),
        tx.membership.count({ where: { status: 'ACTIVE' } }),
        tx.salesSource.findMany({ where: { archivedAt: null }, select: { id: true, name: true, kind: true }, orderBy: { createdAt: 'asc' } }),
      ]);
      const { business, branch } = units;
      return {
        ...progress({ emailVerified: !!user.emailVerifiedAt, completed: s.completed, skipped: s.skipped, dismissed: !!s.dismissedAt }),
        dismissed: !!s.dismissedAt,
        email: user.email,
        emailVerified: !!user.emailVerifiedAt,
        salesMethod: s.salesMethod,
        business: business && {
          id: business.id,
          name: business.name,
          sector: business.sector,
          legalName: business.legalName,
          taxNumber: business.taxNumber,
          taxOffice: business.taxOffice,
          timezone: business.timezone,
          currency: business.currency,
        },
        branch: branch && {
          id: branch.id,
          name: branch.name,
          address: branch.address,
          latitude: branch.latitude,
          longitude: branch.longitude,
          geofenceRadiusM: branch.geofenceRadiusM,
          openHour: branch.salesTarget?.openHour ?? null,
          closeHour: branch.salesTarget?.closeHour ?? null,
        },
        team: { invitations, members },
        sales: { sources },
      };
    });
  }

  async saveBusiness(access: Access, dto: OnboardingBusinessDto) {
    if (dto.timezone && !validTimeZone(dto.timezone)) throw new BadRequestException('Saat dilimi geçersiz.');
    await this.db.run(access, async (tx) => {
      const { business } = await this.firstUnits(tx);
      if (!business) throw new NotFoundException('İşletme bulunamadı.');
      const data = {
        name: dto.name,
        sector: dto.sector ?? null,
        legalName: dto.legalName ?? null,
        taxNumber: dto.taxNumber ?? null,
        taxOffice: dto.taxOffice ?? null,
        ...(dto.timezone ? { timezone: dto.timezone } : {}),
        ...(dto.currency ? { currency: dto.currency.toUpperCase() } : {}),
      };
      await tx.business.update({ where: { id: business.id }, data });
      await audit(tx, access, { action: 'business.updated', entityType: 'Business', entityId: business.id, meta: { fields: Object.keys(data), via: 'onboarding' } });
      await this.complete(tx, access, 'BUSINESS');
    });
    return this.get(access);
  }

  async saveBranch(access: Access, dto: OnboardingBranchDto) {
    const hours = { openHour: dto.openHour, closeHour: dto.closeHour };
    if (!validOpenHours(hours)) throw new BadRequestException('Açılış ve kapanış saati aynı olamaz.');
    if ((dto.latitude === undefined) !== (dto.longitude === undefined)) throw new BadRequestException('Konum için enlem ve boylamın ikisi de gerekli.');
    await this.db.run(access, async (tx) => {
      const { branch } = await this.firstUnits(tx);
      if (!branch) throw new NotFoundException('Şube bulunamadı.');
      const data = {
        name: dto.name,
        address: dto.address ?? null,
        latitude: dto.latitude ?? null,
        longitude: dto.longitude ?? null,
        geofenceRadiusM: dto.latitude !== undefined ? (dto.geofenceRadiusM ?? 100) : null,
      };
      await tx.branch.update({ where: { id: branch.id }, data });
      await audit(tx, access, { action: 'branch.updated', entityType: 'Branch', entityId: branch.id, meta: { fields: Object.keys(data), via: 'onboarding' } });

      // Çalışma saatleri ciro hedefi kaydında durur. Hedef yoksa tutarları 0 (hedef yok) olan bir kayıt açılır.
      const t = branch.salesTarget;
      const intradayFromHour = t && hourInOpenHours(t.intradayFromHour, hours) ? t.intradayFromHour : defaultIntradayFrom(hours);
      const checkHour = crossesMidnight(hours) && (t?.checkHour ?? 9) < hours.closeHour ? hours.closeHour : (t?.checkHour ?? 9);
      validateHours({ ...hours, intradayFromHour, checkHour, noSalesMinutes: t?.noSalesMinutes ?? 0 });
      const fields = { ...hours, intradayFromHour, checkHour, updatedById: access.userId };
      await tx.branchSalesTarget.upsert({
        where: { accountId_branchId: { accountId: access.accountId, branchId: branch.id } },
        create: { accountId: access.accountId, branchId: branch.id, dailyAmounts: [0, 0, 0, 0, 0, 0, 0], ...fields },
        update: fields,
      });
      await audit(tx, access, { action: 'sales.target_set', entityType: 'BRANCH', entityId: branch.id, meta: { ...hours, via: 'onboarding' } });
      await this.complete(tx, access, 'BRANCH');
    });
    return this.get(access);
  }

  /** Ekip adımı: en az bir davet gönderilmiş ya da hesapta başka kişi olmalı. */
  async completeTeam(access: Access) {
    await this.db.run(access, async (tx) => {
      const [invitations, members] = await Promise.all([
        tx.invitation.count({ where: { revokedAt: null } }),
        tx.membership.count({ where: { status: 'ACTIVE' } }),
      ]);
      if (invitations === 0 && members < 2) throw new BadRequestException('Önce en az bir kişiyi davet edin ya da bu adımı atlayın.');
      await this.complete(tx, access, 'TEAM', { invitations, members });
    });
    return this.get(access);
  }

  /**
   * Satışların yolu. FILE: ilk şubeye yazan bir dosya kaynağı açılır.
   * API: kasa bağlantısı kaynağı ve ilk şube için anahtar (anahtar yalnızca
   * bu yanıtta görünür; şubenin geçerli anahtarı varsa yenisi açılmaz).
   * LATER: adım atlanır.
   */
  async saveSales(access: Access, dto: OnboardingSalesDto) {
    let key: { name: string; prefix: string; key: string } | null = null;
    await this.db.run(access, async (tx) => {
      if (dto.method === 'LATER') {
        const s = await this.state(tx, access);
        await this.save(tx, access, { ...markSkipped(s, 'SALES'), salesMethod: 'LATER' });
        await audit(tx, access, { action: 'onboarding.step_skipped', entityType: 'Account', entityId: access.accountId, meta: { step: 'SALES' } });
        return;
      }
      const { business, branch } = await this.firstUnits(tx);
      if (!business || !branch) throw new NotFoundException('Şube bulunamadı.');
      let source = await tx.salesSource.findFirst({ where: { archivedAt: null, kind: dto.method, businessId: business.id }, orderBy: { createdAt: 'asc' } });
      if (!source) {
        source = await tx.salesSource.create({
          data: {
            accountId: access.accountId,
            businessId: business.id,
            branchId: dto.method === 'FILE' ? branch.id : null,
            name: dto.method === 'FILE' ? 'Satış dosyası' : 'Kasa bağlantısı',
            kind: dto.method,
          },
        });
        await audit(tx, access, { action: 'sales.source_created', entityType: 'SALES_SOURCE', entityId: source.id, meta: { name: source.name, kind: source.kind, via: 'onboarding' } });
      }
      if (dto.method === 'API') {
        const existing = await tx.salesApiKey.count({ where: { sourceId: source.id, branchId: branch.id, revokedAt: null } });
        if (existing === 0) {
          const raw = newApiKey();
          const row = await tx.salesApiKey.create({
            data: {
              accountId: access.accountId,
              sourceId: source.id,
              branchId: branch.id,
              name: `${branch.name} kasası`.slice(0, 80),
              prefix: raw.slice(0, API_KEY_PREFIX.length + 6),
              keyHash: hashApiKey(raw),
              createdById: access.userId,
            },
          });
          await audit(tx, access, { action: 'sales.api_key_created', entityType: 'SALES_API_KEY', entityId: row.id, meta: { sourceId: source.id, branchId: branch.id, prefix: row.prefix, via: 'onboarding' } });
          key = { name: row.name, prefix: row.prefix, key: raw };
        }
      }
      const s = await this.state(tx, access);
      await this.save(tx, access, { ...markDone(s, 'SALES'), salesMethod: dto.method });
      await audit(tx, access, { action: 'onboarding.step_completed', entityType: 'Account', entityId: access.accountId, meta: { step: 'SALES', method: dto.method } });
    });
    return { ...(await this.get(access)), apiKey: key };
  }

  async skip(access: Access, step: SavedStep) {
    await this.db.run(access, async (tx) => {
      const s = await this.state(tx, access);
      if (s.completed.includes(step)) return;
      await this.save(tx, access, markSkipped(s, step));
      await audit(tx, access, { action: 'onboarding.step_skipped', entityType: 'Account', entityId: access.accountId, meta: { step } });
    });
    return this.get(access);
  }

  /** Kurulum kartını panelden kaldırır ya da geri getirir. */
  async setDismissed(access: Access, dismissed: boolean) {
    await this.db.run(access, (tx) => this.save(tx, access, { dismissedAt: dismissed ? new Date() : null }));
    return this.get(access);
  }
}
