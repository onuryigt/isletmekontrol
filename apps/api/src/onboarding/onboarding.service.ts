import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { followBusinessName } from '../accounts/account-name';
import { audit } from '../audit/audit';
import { countryTimezone } from '../businesses/countries';
import { PrismaService, type Tx } from '../db/prisma.service';
import { OnboardingBusinessDto } from './dto';
import { CELEBRATE_MS, findFirstSale } from './first-sale';
import { markDone, markSkipped, progress, SAVED_STEPS, type SavedStep } from './steps';
import { emailText } from '../members/login-type';
import { closeRatesOnCurrencyChange } from '../pos/currency-rates.service';
import { PosEventsService } from '../pos/events.service';

function validTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const SETUP_MS = 30 * 86_400_000;

/**
 * Hesap sahibi kurulumu sürdürüyor mu: hesap yeni, adımları bitmemiş, kurulum kartı
 * kapatılmamış ve satış başlamamış. Çalışana gösterilir, hiçbir şeyi engellemez.
 */
export async function accountSettingUp(tx: Tx, accountId: string, now = new Date()): Promise<boolean> {
  const account = await tx.account.findUnique({ where: { id: accountId }, select: { createdAt: true } });
  if (!account || account.createdAt.getTime() < now.getTime() - SETUP_MS) return false;
  const row = await tx.accountOnboarding.findUnique({ where: { accountId } });
  if (row?.dismissedAt || row?.firstSaleAt || SAVED_STEPS.every((step) => row?.completed.includes(step) || row?.skipped.includes(step))) return false;
  if (await tx.posSetup.findFirst({ where: { accountId, finishedAt: { not: null } }, select: { id: true } })) return false;
  return !(await findFirstSale(tx, accountId));
}

/** Masalı satış en az bir işletmede açık mı ve hesapta kaç masa var. Ayar yazılmadıysa masalı satış açıktır. */
export async function tableService(tx: Tx, accountId: string): Promise<{ needed: boolean; total: number }> {
  const [businesses, total] = [
    await tx.business.findMany({ where: { accountId, archivedAt: null }, select: { posSettings: { select: { settings: true } } } }),
    await tx.posTable.count({ where: { accountId, archivedAt: null, area: { archivedAt: null } } }),
  ];
  return { needed: businesses.some((b) => (b.posSettings?.settings as { tableSales?: unknown } | undefined)?.tableSales !== false), total };
}

/**
 * İlk kurulum sihirbazı: işletme bilgileri ve ekip daveti (davet mevcut uçla
 * yapılır). Şube sorulmaz; kayıtta işletme adıyla tek şube açılır, ek şube
 * Şubeler sayfasından eklenir. Yalnızca hesap sahibi.
 */
const CONTACT_FIELDS = ['companyType', 'address', 'city', 'district', 'phone', 'contactEmail'] as const;

@Injectable()
export class OnboardingService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService) {}

  /** Hesabın ilk (en eski, arşivlenmemiş) işletmesi ve onun ilk şubesi. */
  private async firstUnits(tx: Tx) {
    const business = await tx.business.findFirst({ where: { archivedAt: null }, orderBy: { createdAt: 'asc' } });
    const branch = business
      ? await tx.branch.findFirst({ where: { businessId: business.id, archivedAt: null }, orderBy: { createdAt: 'asc' } })
      : null;
    return { business, branch };
  }

  private async state(tx: Tx, access: Access) {
    const row = await tx.accountOnboarding.findUnique({ where: { accountId: access.accountId } });
    return row ?? { completed: [] as string[], skipped: [] as string[], dismissedAt: null as Date | null, firstSaleAt: null as Date | null, firstSaleSeenAt: null as Date | null };
  }

  private async save(tx: Tx, access: Access, data: { completed?: string[]; skipped?: string[]; dismissedAt?: Date | null }) {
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

  /** `readOnly`: destek ekibinin salt okunur görüntülemesi; kayıt yazılmaz, kutlama çıkmaz. */
  async get(access: Access, readOnly = false) {
    return this.db.run(access, async (tx) => {
      const [user, s, units, invitations, members] = await Promise.all([
        tx.user.findUniqueOrThrow({ where: { id: access.userId! }, select: { email: true, emailVerifiedAt: true } }),
        this.state(tx, access),
        this.firstUnits(tx),
        tx.invitation.count({ where: { acceptedAt: null, revokedAt: null } }),
        tx.membership.count({ where: { status: 'ACTIVE' } }),
      ]);
      const { business, branch } = units;
      const printers = { archivedAt: null, kind: 'PRINTER' };
      const [printerCount, untested] = [await tx.posPrinter.count({ where: printers }), await tx.posPrinter.count({ where: { ...printers, lastPrintedAt: null } })];
      const tables = await tableService(tx, access.accountId);
      const firstSaleAt = s.firstSaleAt ?? (await findFirstSale(tx, access.accountId));
      if (firstSaleAt && !s.firstSaleAt && !readOnly) {
        // Panel aynı anda iki kez sorabilir: kayıt yoksa bir kez açılır, zaman bir kez yazılır.
        await tx.accountOnboarding.createMany({ data: [{ accountId: access.accountId }], skipDuplicates: true });
        await tx.accountOnboarding.updateMany({ where: { accountId: access.accountId, firstSaleAt: null }, data: { firstSaleAt } });
      }
      return {
        ...progress({ emailVerified: !!user.emailVerifiedAt, completed: s.completed, skipped: s.skipped, dismissed: !!s.dismissedAt }),
        dismissed: !!s.dismissedAt,
        email: emailText(user.email),
        emailVerified: !!user.emailVerifiedAt,
        business: business && {
          id: business.id,
          name: business.name,
          sector: business.sector,
          legalName: business.legalName,
          taxNumber: business.taxNumber,
          taxOffice: business.taxOffice,
          timezone: business.timezone,
          currency: business.currency,
          country: business.country,
          /** Alanın varlığı, kurulumda iletişim bilgisi kabul edildiğini de söyler. */
          companyType: business.companyType,
          address: business.address,
          phone: business.phone,
          contactEmail: business.contactEmail,
          city: business.city,
          district: business.district,
        },
        /** Davetler bu şubeye bağlanır. */
        branch: branch && { id: branch.id, name: branch.name },
        team: { invitations, members },
        /** Gerçek kayıttan okunan ilk adımlar: ilk çıktı ve ilk satış. */
        activation: {
          printers: { total: printerCount, untested },
          tables,
          firstSale: firstSaleAt && { at: firstSaleAt.toISOString(), isNew: !readOnly && !s.firstSaleSeenAt && firstSaleAt.getTime() > Date.now() - CELEBRATE_MS },
        },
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
        ...(dto.country ? { country: dto.country } : {}),
        ...countryTimezone(business, dto),
        ...(dto.currency ? { currency: dto.currency } : {}),
        // Gönderilmeyen alan korunur, boş gönderilen silinir.
        ...Object.fromEntries(CONTACT_FIELDS.filter((k) => dto[k] !== undefined).map((k) => [k, dto[k]])),
      };
      await closeRatesOnCurrencyChange(tx, business.id, dto.currency, this.events);
      await tx.business.update({ where: { id: business.id }, data });
      await audit(tx, access, { action: 'business.updated', entityType: 'Business', entityId: business.id, meta: { fields: Object.keys(data), via: 'onboarding' } });
      await followBusinessName(tx, access, business.name, data.name);

      // Tek şubeli işletmede şube işletmenin adını taşır. Şube adı kayıttaki
      // haliyle duruyorsa (işletmenin eski adı ya da "Merkez") yeni adı alır;
      // elle değiştirilmiş adlara ve birden çok şubeye dokunulmaz.
      const branches = await tx.branch.findMany({ where: { businessId: business.id, archivedAt: null }, select: { id: true, name: true } });
      if (branches.length === 1 && branches[0].name !== data.name && [business.name, 'Merkez'].includes(branches[0].name)) {
        await tx.branch.update({ where: { id: branches[0].id }, data: { name: data.name } });
        await audit(tx, access, { action: 'branch.updated', entityType: 'Branch', entityId: branches[0].id, meta: { fields: ['name'], via: 'onboarding' } });
      }
      await this.complete(tx, access, 'BUSINESS');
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

  async skip(access: Access, step: SavedStep) {
    await this.db.run(access, async (tx) => {
      const s = await this.state(tx, access);
      if (s.completed.includes(step)) return;
      await this.save(tx, access, markSkipped(s, step));
      await audit(tx, access, { action: 'onboarding.step_skipped', entityType: 'Account', entityId: access.accountId, meta: { step } });
    });
    return this.get(access);
  }

  /** İlk satış kutlaması görüldü: hesapta bir daha çıkmaz. */
  async firstSaleSeen(access: Access) {
    await this.db.run(access, (tx) => tx.accountOnboarding.updateMany({ where: { accountId: access.accountId, firstSaleAt: { not: null }, firstSaleSeenAt: null }, data: { firstSaleSeenAt: new Date() } }));
    return this.get(access);
  }

  /** Kurulum kartını panelden kaldırır ya da geri getirir. */
  async setDismissed(access: Access, dismissed: boolean) {
    await this.db.run(access, (tx) => this.save(tx, access, { dismissedAt: dismissed ? new Date() : null }));
    return this.get(access);
  }
}
