/**
 * k4-sadakat: sadakat üyesine doğum günü kutlaması.
 *
 * - Programda anahtar (`birthdayEnabled`, varsayılan kapalı); kapalıyken ne otomatik ne elle gönderim olur.
 * - Doğum günü üyenin profilinden (ay ve gün; müşteri uygulamasıyla ortak `mobile_member_profiles`) okunur.
 * - Yalnız iletişim izni (`contactConsentAt`) ve telefonu olan, uygulamadan otomatik bildirimi
 *   kapatmamış, arşivlenmemiş/dondurulmamış üyeye gider. Kanal SMS (var olan `SMS_SENDER`).
 * - İsteğe bağlı puan/damga (`applyTx`, ADJUST) ve hediye kodu (hediye kataloğundaki ürün için
 *   puansız teslim kodu, `mobile_gift_redemptions`).
 * - Üye başına yılda bir: `loyalty_birthday_sends (member_id, year)` tekliği. Puan ve hediye bu
 *   satırla aynı işlemde verilir; SMS başarısızsa satır FAILED kalır ve elle yeniden denenir
 *   (yeniden denemede yalnız mesaj gider).
 */
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { LoyaltyBirthdaySend, LoyaltyMember, LoyaltyProgram, Prisma } from '@prisma/client';
import { randomInt } from 'node:crypto';

import { Access } from '../access/access';
import { PermissionKey } from '../access/permissions';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName } from '../finance/finance-common';
import { coversAnyBranch, ledgerScope } from '../finance/ledger-common';
import { localParts } from '../mobile-app/mobile-extras.service';
import { asciiOnly, unicodeSms } from '../phone/phone-code';
import { SMS_SENDER, SmsSender, SmsSendError } from '../phone/sms';
import { applyTx, requireLoyalty } from './loyalty.service';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { accountLanguage } from '../i18n/language';

const MANAGE = ['LOYALTY_MANAGE'] as const satisfies readonly PermissionKey[];
const DAY = 86_400_000;
/** Otomatik gönderim işletmenin yerel saatiyle bu aralıkta yapılır. */
export const BIRTHDAY_SEND_FROM_HOUR = 10;
export const BIRTHDAY_SEND_UNTIL_HOUR = 21;
const SMS_MAX = 160;
/** Rusça/Arapça (Unicode) SMS'in tek parça sınırı. */
const SMS_MAX_UNICODE = 70;
export const DEFAULT_BIRTHDAY_MESSAGE = tmsg('Iyi ki dogdun {ad}! {isletme} olarak dogum gununu kutlariz.');

/** Üyenin bugün kutlanmamasının nedeni (ekranda gösterilir). */
export type BirthdayBlock = 'NO_CONSENT' | 'NO_PHONE' | 'OPTED_OUT' | 'ARCHIVED' | 'FROZEN';

const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** Doğum günü bugün mü? 29 Şubat doğumlular artık yıl olmayan yılda 28 Şubat'ta kutlanır. */
export function isBirthdayToday(month: number | null | undefined, day: number | null | undefined, today: { year: number; month: number; day: number }) {
  if (!month || !day) return false;
  if (month === today.month && day === today.day) return true;
  return month === 2 && day === 29 && today.month === 2 && today.day === 28 && !leap(today.year);
}

/** Bugün doğanlar için ay/gün koşulu (28 Şubat'ta, artık yıl değilse 29 Şubat doğumlular da). */
function birthdayWhere(t: { year: number; month: number; day: number }): Prisma.MobileMemberProfileWhereInput {
  const exact = { birthMonth: t.month, birthDay: t.day };
  return t.month === 2 && t.day === 28 && !leap(t.year) ? { OR: [exact, { birthMonth: 2, birthDay: 29 }] } : exact;
}

/**
 * SMS metni: Türkçe karaktersiz, 160 karakteri aşmaz; kod/puan eki kesilmez.
 * `lang` üyenin dilidir (işletmenin varsayılan dili): sabit metinler o dilde;
 * Rusça ve Arapçada metin Unicode gider ve sınır 70 karakterdir.
 */
export function birthdayText(
  template: string | null | undefined,
  v: { name: string; business: string; bonus: number; bonusUnit: string; giftName?: string | null; giftCode?: string | null },
  lang: Lang = 'tr',
) {
  const plain = (s: string) => (unicodeSms(lang) ? s : asciiOnly(s));
  const first = v.name.trim().split(/\s+/)[0] ?? '';
  const unit = v.bonusUnit === 'damga' ? t(lang, 'damga') : v.bonusUnit === 'puan' ? t(lang, 'puan') : v.bonusUnit;
  const parts: string[] = [];
  if (v.bonus > 0) parts.push(t(lang, 'Kartina {sayi} {birim} ekledik.', { sayi: v.bonus, birim: unit }));
  if (v.giftCode) {
    parts.push(
      v.giftName
        ? t(lang, 'Hediye ({hediye}) kodun: {kod}, kasada soyle.', { hediye: v.giftName, kod: v.giftCode })
        : t(lang, 'Hediye kodun: {kod}, kasada soyle.', { kod: v.giftCode }),
    );
  }
  const suffix = plain(parts.join(' ')).trim();
  const body = plain((template?.trim() || t(lang, DEFAULT_BIRTHDAY_MESSAGE)).replaceAll('{ad}', first).replaceAll('{isletme}', v.business.trim())).replace(/\s+/g, ' ').trim();
  const room = (unicodeSms(lang) ? SMS_MAX_UNICODE : SMS_MAX) - (suffix ? suffix.length + 1 : 0);
  const head = body.length > room ? body.slice(0, Math.max(0, room - 1)).trimEnd() + '.' : body;
  return suffix ? `${head} ${suffix}`.trim() : head;
}

const newGiftCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

type Year = { year: number; month: number; day: number; hour: number };

interface SaveMemberBirthday {
  birthMonth?: number | null;
  birthDay?: number | null;
  birthYear?: number | null;
  gender?: 'FEMALE' | 'MALE' | 'OTHER' | null;
  contactConsent?: boolean;
}

@Injectable()
export class LoyaltyBirthdayService {
  private readonly logger = new Logger('LoyaltyBirthday');

  constructor(
    private readonly db: PrismaService,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
  ) {}

  // -------------------------------------------------------------------------
  // Yardımcılar
  // -------------------------------------------------------------------------

  private async today(tx: Tx, businessId: string, now: Date): Promise<Year> {
    const tz = (await tx.branch.findFirst({ where: { businessId, archivedAt: null, timezone: { not: null } }, select: { timezone: true } }))?.timezone ?? 'Europe/Istanbul';
    const t = localParts(now, tz);
    return { year: Number(t.date.slice(0, 4)), month: t.month, day: t.day, hour: t.hour };
  }

  private async assertManager(tx: Tx, access: Access, businessId: string) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, name: true } });
    if (!b) throw new NotFoundException('İşletme bulunamadı.');
    if (!(await coversAnyBranch(tx, access, businessId, MANAGE))) throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
    return b;
  }

  private async loadMember(tx: Tx, access: Access, id: string) {
    const m = await tx.loyaltyMember.findUnique({ where: { id } });
    if (!m || m.deletedAt) throw new NotFoundException('Üye bulunamadı.');
    if (!(await coversAnyBranch(tx, access, m.businessId, MANAGE))) throw new NotFoundException('Üye bulunamadı.');
    return m;
  }

  private block(m: LoyaltyMember, optedOut: boolean): BirthdayBlock | null {
    if (m.archivedAt) return 'ARCHIVED';
    if (m.frozenAt) return 'FROZEN';
    if (!m.contactConsentAt) return 'NO_CONSENT';
    if (!m.phone) return 'NO_PHONE';
    if (optedOut) return 'OPTED_OUT';
    return null;
  }

  private sendView(s: LoyaltyBirthdaySend) {
    return {
      id: s.id,
      memberId: s.memberId,
      year: s.year,
      trigger: s.trigger,
      channel: s.channel,
      status: s.status,
      error: s.error,
      bonusPoints: s.bonusPoints,
      giftName: s.giftName,
      giftCode: s.giftCode,
      attempts: s.attempts,
      sentByName: s.sentByName,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    };
  }

  // -------------------------------------------------------------------------
  // Program ayarı
  // -------------------------------------------------------------------------

  settings(access: Access, businessId: string) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      await this.assertManager(tx, access, businessId);
      const p = await tx.loyaltyProgram.findUnique({ where: { businessId } });
      const gifts = await tx.mobileGiftProduct.findMany({ where: { businessId, active: true }, select: { id: true, name: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
      const recent = await tx.loyaltyBirthdaySend.findMany({ where: { businessId }, orderBy: { createdAt: 'desc' }, take: 30 });
      const names = new Map((await tx.loyaltyMember.findMany({ where: { id: { in: recent.map((r) => r.memberId) } }, select: { id: true, name: true } })).map((m) => [m.id, m.name]));
      return {
        businessId,
        programSaved: !!p,
        programActive: !!p?.active,
        programType: p?.type ?? null,
        enabled: p?.birthdayEnabled ?? false,
        bonus: p?.birthdayBonus ?? 0,
        giftProductId: p?.birthdayGiftProductId ?? null,
        message: p?.birthdayMessage ?? null,
        defaultMessage: DEFAULT_BIRTHDAY_MESSAGE,
        smsEnabled: this.sms.enabled,
        giftProducts: gifts,
        recent: recent.map((r) => ({ ...this.sendView(r), memberName: names.get(r.memberId) ?? '' })),
      };
    });
  }

  saveSettings(access: Access, dto: { businessId: string; enabled: boolean; bonus?: number; giftProductId?: string | null; message?: string | null }) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      await this.assertManager(tx, access, dto.businessId);
      if (!access.coversBusiness('LOYALTY_MANAGE', dto.businessId)) throw new ForbiddenException('Sadakat programını işletmenin tamamında sadakat yönetme yetkisi olan kişi değiştirir.');
      const p = await tx.loyaltyProgram.findUnique({ where: { businessId: dto.businessId } });
      if (!p) throw new ConflictException('Önce sadakat programını kaydedin.');
      const bonus = dto.bonus ?? p.birthdayBonus;
      if (bonus > 0 && p.type === 'DISCOUNT') throw new BadRequestException('Yüzde indirim programında doğum günü puanı verilemez; hediye kodu seçebilirsiniz.');
      let giftProductId = dto.giftProductId !== undefined ? dto.giftProductId : p.birthdayGiftProductId;
      if (giftProductId) {
        const g = await tx.mobileGiftProduct.findFirst({ where: { id: giftProductId, businessId: dto.businessId }, select: { id: true } });
        if (!g) throw new BadRequestException('Hediye ürünü bulunamadı.');
      } else giftProductId = null;
      const message = dto.message !== undefined ? dto.message?.trim() || null : p.birthdayMessage;
      const row = await tx.loyaltyProgram.update({
        where: { id: p.id },
        data: { birthdayEnabled: dto.enabled, birthdayBonus: bonus, birthdayGiftProductId: giftProductId, birthdayMessage: message, updatedById: access.membershipId, updatedByName: await actorName(tx, access) },
      });
      await audit(tx, access, { action: 'loyalty.birthday_settings_saved', entityType: 'LOYALTY_PROGRAM', entityId: row.id, meta: { enabled: row.birthdayEnabled, bonus: row.birthdayBonus, gift: !!row.birthdayGiftProductId } });
      return { enabled: row.birthdayEnabled, bonus: row.birthdayBonus, giftProductId: row.birthdayGiftProductId, message: row.birthdayMessage };
    });
  }

  // -------------------------------------------------------------------------
  // Üyenin doğum günü ve iletişim izni
  // -------------------------------------------------------------------------

  memberBirthday(access: Access, memberId: string) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      const m = await this.loadMember(tx, access, memberId);
      const prof = await tx.mobileMemberProfile.findUnique({ where: { memberId } });
      const sends = await tx.loyaltyBirthdaySend.findMany({ where: { memberId }, orderBy: { year: 'desc' }, take: 10 });
      return {
        memberId,
        birthMonth: prof?.birthMonth ?? null,
        birthDay: prof?.birthDay ?? null,
        birthYear: prof?.birthYear ?? null,
        gender: prof?.gender ?? null,
        contactConsentAt: m.contactConsentAt?.toISOString() ?? null,
        contactConsentSource: m.contactConsentAt ? (m.contactConsentSource ?? 'PANEL') : null,
        optedOut: prof?.autoOff ?? false,
        hasPhone: !!m.phone,
        sends: sends.map((s) => this.sendView(s)),
      };
    });
  }

  saveMemberBirthday(access: Access, memberId: string, dto: SaveMemberBirthday) {
    requireLoyalty(access, MANAGE);
    const month = dto.birthMonth ?? null;
    const day = dto.birthDay ?? null;
    if ((month === null) !== (day === null)) throw new BadRequestException('Doğum günü için ay ve gün birlikte girilir.');
    if (month !== null && day !== null && day > new Date(Date.UTC(2000, month, 0)).getUTCDate()) throw new BadRequestException('Bu ayda bu gün yok.');
    if (dto.birthYear && dto.birthYear > new Date().getUTCFullYear()) throw new BadRequestException('Geçerli bir tarih girin.');
    return this.db.run(access, async (tx) => {
      const m = await this.loadMember(tx, access, memberId);
      // Gönderilmeyen alan olduğu gibi kalır; null siler.
      const data = {
        ...(dto.birthMonth !== undefined || dto.birthDay !== undefined ? { birthMonth: month, birthDay: day } : {}),
        ...(dto.birthYear !== undefined ? { birthYear: dto.birthYear } : {}),
        ...(dto.gender !== undefined ? { gender: dto.gender } : {}),
      };
      const prof = Object.keys(data).length
        ? await tx.mobileMemberProfile.upsert({ where: { memberId }, create: { memberId, accountId: m.accountId, businessId: m.businessId, ...data }, update: data })
        : await tx.mobileMemberProfile.findUnique({ where: { memberId } });
      let consent = m.contactConsentAt;
      if (dto.contactConsent !== undefined && dto.contactConsent !== !!m.contactConsentAt) {
        consent = dto.contactConsent ? new Date() : null;
        // k5-kapanis: izni kim verdi (panel); geri alınınca zaman ve kaynak birlikte silinir.
        await tx.loyaltyMember.update({ where: { id: memberId }, data: { contactConsentAt: consent, contactConsentSource: consent ? 'PANEL' : null } });
      }
      await audit(tx, access, { action: 'loyalty.member_birthday_saved', entityType: 'LOYALTY_MEMBER', entityId: memberId, meta: { code: m.code, birthday: !!prof?.birthMonth, contactConsent: !!consent } });
      const source = consent ? (consent === m.contactConsentAt ? (m.contactConsentSource ?? 'PANEL') : 'PANEL') : null;
      return { memberId, birthMonth: prof?.birthMonth ?? null, birthDay: prof?.birthDay ?? null, birthYear: prof?.birthYear ?? null, gender: prof?.gender ?? null, contactConsentAt: consent?.toISOString() ?? null, contactConsentSource: source };
    });
  }

  // -------------------------------------------------------------------------
  // Pano: bugün doğum günü olan üyeler
  // -------------------------------------------------------------------------

  /** Kişinin sadakat yönettiği işletmelerde doğum günü bugün olan üyeler, kutlama durumuyla. */
  todayList(access: Access, filter: { businessId?: string }, now = new Date()) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      const { businessIds } = await ledgerScope(tx, access, MANAGE, filter.businessId ? { businessId: filter.businessId } : {});
      const ids: string[] = [];
      for (const id of businessIds) if (await coversAnyBranch(tx, access, id, MANAGE)) ids.push(id);
      const programs = ids.length ? await tx.loyaltyProgram.findMany({ where: { businessId: { in: ids } } }) : [];
      const businesses = ids.length ? new Map((await tx.business.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((b) => [b.id, b.name])) : new Map<string, string>();
      const items: unknown[] = [];
      const enabled: { businessId: string; businessName: string; enabled: boolean; programActive: boolean }[] = [];
      for (const p of programs) {
        enabled.push({ businessId: p.businessId, businessName: businesses.get(p.businessId) ?? '', enabled: p.birthdayEnabled, programActive: p.active });
        const t = await this.today(tx, p.businessId, now);
        const profiles = await tx.mobileMemberProfile.findMany({ where: { businessId: p.businessId, ...birthdayWhere(t) }, select: { memberId: true, autoOff: true } });
        if (!profiles.length) continue;
        const off = new Map(profiles.map((x) => [x.memberId, x.autoOff]));
        const members = await tx.loyaltyMember.findMany({ where: { id: { in: profiles.map((x) => x.memberId) }, deletedAt: null }, orderBy: { name: 'asc' }, take: 200 });
        const sends = new Map((await tx.loyaltyBirthdaySend.findMany({ where: { memberId: { in: members.map((m) => m.id) }, year: t.year } })).map((s) => [s.memberId, s]));
        for (const m of members) {
          const s = sends.get(m.id);
          items.push({
            memberId: m.id,
            name: m.name,
            code: m.code,
            businessId: p.businessId,
            businessName: businesses.get(p.businessId) ?? '',
            block: this.block(m, !!off.get(m.id)),
            send: s ? this.sendView(s) : null,
          });
        }
      }
      return { smsEnabled: this.sms.enabled, businesses: enabled, items };
    });
  }

  // -------------------------------------------------------------------------
  // Gönderim
  // -------------------------------------------------------------------------

  /**
   * Yılın kaydını açar (tekil), puanı ve hediye kodunu verir. Kayıt zaten varsa: SENT/PENDING ise
   * `null` (bu yıl kutlandı), FAILED ise aynı kaydı yeniden deneme için döndürür (puan/kod yeniden verilmez).
   */
  private async reserve(tx: Tx, m: LoyaltyMember, p: LoyaltyProgram, year: number, trigger: 'AUTO' | 'MANUAL', by: string, retry: boolean): Promise<LoyaltyBirthdaySend | null> {
    const existing = await tx.loyaltyBirthdaySend.findUnique({ where: { memberId_year: { memberId: m.id, year } } });
    if (existing) {
      if (!retry || existing.status !== 'FAILED') return null;
      return tx.loyaltyBirthdaySend.update({ where: { id: existing.id }, data: { status: 'PENDING', trigger, sentByName: by } });
    }
    // Yarış: aynı anda iki gönderim olursa ikincisi tekillikte düşer.
    const created = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      INSERT INTO loyalty_birthday_sends (id, account_id, business_id, member_id, year, "trigger", channel, status, sent_by_name, updated_at)
      VALUES (gen_random_uuid(), ${m.accountId}::uuid, ${m.businessId}::uuid, ${m.id}::uuid, ${year}, ${trigger}, 'SMS', 'PENDING', ${by}, now())
      ON CONFLICT (member_id, year) DO NOTHING RETURNING id`);
    if (!created.length) return null;
    let bonus = p.type === 'DISCOUNT' ? 0 : p.birthdayBonus;
    if (bonus > 0) {
      // Müşteri uygulamasının doğum günü kuralı bu yıl puan verdiyse ikinci kez verilmez.
      const appGave = await tx.mobileAutoSend.findFirst({ where: { memberId: m.id, periodKey: String(year), bonusPoints: { gt: 0 }, accountId: m.accountId }, select: { id: true, ruleId: true } });
      if (appGave && (await tx.mobileAutoRule.findFirst({ where: { id: appGave.ruleId, kind: 'BIRTHDAY' }, select: { id: true } }))) bonus = 0;
    }
    if (bonus > 0) await applyTx(tx, m, { kind: 'ADJUST', points: bonus, note: 'Doğum günü hediyesi', source: 'BIRTHDAY', createdByName: by });
    let gift: { id: string; code: string; name: string } | null = null;
    if (p.birthdayGiftProductId && p.type !== 'DISCOUNT') {
      const g = await tx.mobileGiftProduct.findFirst({ where: { id: p.birthdayGiftProductId, businessId: m.businessId, active: true } });
      const inStock = g && (g.stock === null || (await tx.mobileGiftProduct.updateMany({ where: { id: g.id, stock: { gt: 0 } }, data: { stock: { decrement: 1 } } })).count > 0);
      if (g && inStock) {
        for (let i = 0; i < 8 && !gift; i++) {
          const code = newGiftCode();
          if (await tx.mobileGiftRedemption.findFirst({ where: { businessId: m.businessId, code, status: 'ISSUED' }, select: { id: true } })) continue;
          const r = await tx.mobileGiftRedemption.create({ data: { accountId: m.accountId, businessId: m.businessId, productId: g.id, memberId: m.id, productName: g.name, points: 0, code, expiresAt: new Date(Date.now() + g.validDays * DAY) } });
          gift = { id: r.id, code, name: g.name };
        }
      }
    }
    return tx.loyaltyBirthdaySend.update({
      where: { id: created[0].id },
      data: { bonusPoints: bonus, giftCode: gift?.code ?? null, giftName: gift?.name ?? null, giftRedemptionId: gift?.id ?? null },
    });
  }

  /** SMS'i gönderir ve sonucu kayda yazar. */
  private async deliver(accountId: string, row: LoyaltyBirthdaySend, to: { phone: string; name: string; business: string; template: string | null; unit: string }) {
    let status: 'SENT' | 'FAILED' = 'SENT';
    let error: string | null = null;
    try {
      // Üyeye giden ileti: işletmenin varsayılan dili.
      const lang = await this.db.run({ accountId }, (tx) => accountLanguage(tx, accountId)).catch((): Lang => 'tr');
      const text = birthdayText(to.template, { name: to.name, business: to.business, bonus: row.bonusPoints, bonusUnit: to.unit, giftName: row.giftName, giftCode: row.giftCode }, lang);
      await this.sms.send({ to: to.phone, text });
    } catch (e) {
      status = 'FAILED';
      error = e instanceof SmsSendError ? e.message.slice(0, 200) : 'SMS gönderilemedi.';
    }
    return this.db.run({ accountId }, (tx) => tx.loyaltyBirthdaySend.update({ where: { id: row.id }, data: { status, error, attempts: { increment: 1 } } }));
  }

  private unit(p: LoyaltyProgram) {
    return p.type === 'STAMP' ? 'damga' : 'puan';
  }

  /** Panodan elle kutlama: anahtar açık, izinli üye, doğum günü bugün; yılda bir (başarısızsa yeniden denenir). */
  async sendManual(access: Access, memberId: string, now = new Date()) {
    requireLoyalty(access, MANAGE);
    if (!this.sms.enabled) throw new ConflictException({ statusCode: 409, code: 'SMS_DISABLED', message: 'SMS gönderimi kapalı; kutlama gönderilemez.' });
    const prep = await this.db.run(access, async (tx) => {
      const m = await this.loadMember(tx, access, memberId);
      const p = await tx.loyaltyProgram.findUnique({ where: { businessId: m.businessId } });
      if (!p?.active) throw new ConflictException({ statusCode: 409, code: 'PROGRAM_INACTIVE', message: 'Sadakat programı etkin değil.' });
      if (!p.birthdayEnabled) throw new ConflictException({ statusCode: 409, code: 'BIRTHDAY_DISABLED', message: 'Doğum günü kutlaması programda kapalı.' });
      const prof = await tx.mobileMemberProfile.findUnique({ where: { memberId } });
      const t = await this.today(tx, m.businessId, now);
      if (!isBirthdayToday(prof?.birthMonth, prof?.birthDay, t)) throw new BadRequestException('Kutlama yalnız doğum günü bugün olan üyeye gönderilir.');
      const block = this.block(m, !!prof?.autoOff);
      if (block) throw new ConflictException({ statusCode: 409, code: `BIRTHDAY_${block}`, message: BLOCK_MESSAGE[block] });
      const by = (await actorName(tx, access)) || 'Panel';
      const row = await this.reserve(tx, m, p, t.year, 'MANUAL', by, true);
      if (!row) throw new ConflictException({ statusCode: 409, code: 'BIRTHDAY_ALREADY_SENT', message: 'Bu üyeye bu yıl kutlama gönderildi.' });
      await audit(tx, access, { action: 'loyalty.birthday_sent', entityType: 'LOYALTY_MEMBER', entityId: memberId, meta: { code: m.code, year: t.year, bonus: row.bonusPoints, gift: !!row.giftCode, retry: row.attempts > 0 } });
      const business = await tx.business.findUnique({ where: { id: m.businessId }, select: { name: true } });
      return { row, to: { phone: m.phone!, name: m.name, business: business?.name ?? '', template: p.birthdayMessage, unit: this.unit(p) } };
    });
    const done = await this.deliver(access.accountId, prep.row, prep.to);
    return this.sendView(done);
  }

  /** Zamanlayıcı: kutlaması açık hesaplar. */
  async runAll(now = new Date()) {
    const accounts = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>`SELECT loyalty_birthday_due_accounts AS id FROM loyalty_birthday_due_accounts()`);
    let total = 0;
    for (const { id } of accounts) {
      try {
        total += await this.runAccount(id, now);
      } catch (e) {
        this.logger.error(`Doğum günü kutlaması yeniden denenecek (${id}): ${(e as Error).message}`);
      }
    }
    return total;
  }

  /**
   * Bir hesabın otomatik kutlamaları: kutlaması açık ve etkin her programda, yerel saatle
   * {@link BIRTHDAY_SEND_FROM_HOUR}–{@link BIRTHDAY_SEND_UNTIL_HOUR} arasında, bugün doğan izinli üyelere.
   * SMS kapalıysa hiçbir şey yapılmaz (yıl kaydı açılmaz, puan verilmez).
   */
  async runAccount(accountId: string, now = new Date()) {
    if (!this.sms.enabled) return 0;
    const programs = await this.db.run({ accountId }, (tx) => tx.loyaltyProgram.findMany({ where: { active: true, birthdayEnabled: true } }));
    let sent = 0;
    for (const p of programs) {
      const jobs = await this.db.run({ accountId }, async (tx) => {
        const t = await this.today(tx, p.businessId, now);
        if (t.hour < BIRTHDAY_SEND_FROM_HOUR || t.hour >= BIRTHDAY_SEND_UNTIL_HOUR) return [];
        const profiles = await tx.mobileMemberProfile.findMany({ where: { businessId: p.businessId, autoOff: false, ...birthdayWhere(t) }, select: { memberId: true } });
        if (!profiles.length) return [];
        const members = await tx.loyaltyMember.findMany({
          where: { id: { in: profiles.map((x) => x.memberId) }, deletedAt: null, archivedAt: null, frozenAt: null, contactConsentAt: { not: null }, phone: { not: null } },
          take: 2000,
        });
        const done = new Set((await tx.loyaltyBirthdaySend.findMany({ where: { memberId: { in: members.map((m) => m.id) }, year: t.year }, select: { memberId: true } })).map((s) => s.memberId));
        const business = (await tx.business.findUnique({ where: { id: p.businessId }, select: { name: true } }))?.name ?? '';
        const out: { row: LoyaltyBirthdaySend; to: { phone: string; name: string; business: string; template: string | null; unit: string } }[] = [];
        for (const m of members) {
          if (done.has(m.id)) continue;
          const row = await this.reserve(tx, m, p, t.year, 'AUTO', 'Sistem', false);
          if (row) out.push({ row, to: { phone: m.phone!, name: m.name, business, template: p.birthdayMessage, unit: this.unit(p) } });
        }
        return out;
      });
      for (const j of jobs) {
        const r = await this.deliver(accountId, j.row, j.to);
        if (r.status === 'SENT') sent++;
      }
    }
    return sent;
  }
}

const BLOCK_MESSAGE: Record<BirthdayBlock, string> = {
  NO_CONSENT: tmsg('Üyenin iletişim izni yok.'),
  NO_PHONE: tmsg('Üyenin telefonu kayıtlı değil.'),
  OPTED_OUT: tmsg('Üye otomatik bildirimleri kapatmış.'),
  ARCHIVED: tmsg('Üye arşivde.'),
  FROZEN: tmsg('Üyenin hesabı donduruldu.'),
};
