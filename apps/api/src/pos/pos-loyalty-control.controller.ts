import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Inject, Logger, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf } from 'class-validator';

import { localClock } from '../common/clock';
import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { CurrentAccess, Public, RequirePermission } from '../common/decorators';
import { RateLimit } from '../common/rate-limit';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName } from '../finance/finance-common';
import { LoyaltyBusinessQueryDto } from '../loyalty/loyalty.dto';
import { saveScope } from '../loyalty/loyalty-scope';
import { branchBalances, holdProgram, lockRules, pooled } from '../loyalty/loyalty-pool';
import { pauseTiers } from '../loyalty/loyalty-tiers';
import { applyTx } from '../loyalty/loyalty.service';
import { MAIL_SENDER, MailSender } from '../mail/mail';
import { campaignReady, emailDigest, FLAG_RULES, flagsFor, insightsFor, prepareVerification, readEmailToken, runLoyalty, verificationMail, verifyEmailRequired } from './loyalty-control';
import { rangeOf } from './loyalty-records';
import { t } from '../i18n/dictionary';
import { requestLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';

class FlagsQueryDto extends LoyaltyBusinessQueryDto {
  @IsOptional() @IsISO8601({ strict: true }) from?: string;
  @IsOptional() @IsISO8601({ strict: true }) to?: string;
  @IsOptional() @IsIn(['open', 'reviewed', 'all']) state?: 'open' | 'reviewed' | 'all';
}

class ReviewDto extends LoyaltyBusinessQueryDto {
  @IsUUID() memberId!: string;
  @IsIn(Object.keys(FLAG_RULES)) rule!: string;
  @IsString() @Length(1, 60) windowKey!: string;
  @IsIn(['CLEARED', 'SUSPICIOUS']) status!: 'CLEARED' | 'SUSPICIOUS';
  @IsOptional() @IsString() @Length(0, 300) note?: string;
}

class RequestsQueryDto extends LoyaltyBusinessQueryDto {
  @IsOptional() @IsIn(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'ALL']) status?: string;
}

class DecideDto extends LoyaltyBusinessQueryDto {
  @IsOptional() @IsString() @Length(0, 300) note?: string;
}

class CorrectionDto extends LoyaltyBusinessQueryDto {
  /** Bakiyeye eklenecek (eksi: düşülecek) damga ya da puan. Hareketin tersi yönünde ve en çok onun kadar. */
  @IsInt() @Min(-100_000_000) @Max(100_000_000) points!: number;
  @IsString() @Length(3, 200) note!: string;
}

class FreezeDto extends LoyaltyBusinessQueryDto {
  @IsString() @Length(3, 200) reason!: string;
}

class ControlsDto extends LoyaltyBusinessQueryDto {
  /** Mutlak değeri bu eşiğe ulaşan düzeltme onaya gider (damga ya da kuruş). Boş: onaysız. */
  @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) @Max(100_000_000) adjustApprovalLimit!: number | null;
}

class ReceiptClaimSettingDto extends LoyaltyBusinessQueryDto {
  @IsBoolean() receiptClaim!: boolean;
}

class VerifyDto extends LoyaltyBusinessQueryDto {
  @IsUUID() memberId!: string;
}

class EmailVerifyDto {
  @IsString() @Length(20, 220) token!: string;
}

const Id = () => Param('id', new ParseUUIDPipe());
const DAY = 86_400_000;

/**
 * Kasada sadakat denetimi: içgörüler ve kademe dağılımı, kural tabanlı uyarılar
 * ve incelemeleri, eşik üstü düzeltmelerde dört göz onayı, hesap dondurma,
 * kurulumu sunucuda sıfırlama ve üye e-postasının doğrulanması.
 */
@Controller('pos-admin/loyalty/control')
@RequirePermission('LOYALTY_MANAGE')
export class PosLoyaltyControlController {
  private readonly logger = new Logger('LoyaltyControl');
  constructor(private readonly db: PrismaService, @Inject(MAIL_SENDER) private readonly mail: MailSender) {}

  private run<T>(access: Access, businessId: string, work: (tx: Tx) => Promise<T>) {
    return runLoyalty(this.db, access, businessId, work);
  }

  @Get('insights')
  insights(@CurrentAccess() access: Access, @Query() { businessId }: LoyaltyBusinessQueryDto) {
    return this.run(access, businessId, async (tx) => {
      const program = await tx.loyaltyProgram.findUnique({ where: { businessId }, select: { type: true, active: true, adjustApprovalLimit: true, receiptClaim: true } });
      const verifyEmail = await verifyEmailRequired(tx, businessId);
      const now = new Date();
      const flags = await flagsFor(tx, businessId, { gte: new Date(now.getTime() - 30 * DAY), lt: new Date(now.getTime() + 60_000) }, program);
      return {
        ...await insightsFor(tx, businessId, program, verifyEmail, now),
        programType: program?.type ?? null, programActive: !!program?.active, verifyEmail,
        adjustApprovalLimit: program?.adjustApprovalLimit ?? null,
        receiptClaim: !!program?.receiptClaim,
        openFlags: flags.filter((f) => !f.review).length,
      };
    });
  }

  @Get('flags')
  async flags(@CurrentAccess() access: Access, @Query() q: FlagsQueryDto) {
    const lang = await requestLanguage();
    const now = Date.now();
    const range = rangeOf(q.from ?? new Date(now - 30 * DAY).toISOString(), q.to ?? new Date(now + 60_000).toISOString());
    if (range.lt!.getTime() - range.gte!.getTime() > 93 * DAY) throw new BadRequestException('Uyarılar en çok üç aylık aralıkta taranır.');
    return this.run(access, q.businessId, async (tx) => {
      const program = await tx.loyaltyProgram.findUnique({ where: { businessId: q.businessId }, select: { type: true, adjustApprovalLimit: true } });
      const all = await flagsFor(tx, q.businessId, { gte: range.gte!, lt: range.lt! }, program, lang);
      const state = q.state ?? 'open';
      return { items: all.filter((f) => state === 'all' || (state === 'open' ? !f.review : !!f.review)), rules: Object.fromEntries(Object.entries(FLAG_RULES).map(([k, v]) => [k, t(lang, v)])) };
    });
  }

  @Post('flags/review')
  review(@CurrentAccess() access: Access, @Body() dto: ReviewDto) {
    return this.run(access, dto.businessId, async (tx) => {
      const member = await tx.loyaltyMember.findFirst({ where: { id: dto.memberId, businessId: dto.businessId }, select: { id: true, code: true } });
      if (!member) throw new NotFoundException('Üye bulunamadı.');
      const by = await actorName(tx, access);
      const key = { accountId_memberId_rule_windowKey: { accountId: access.accountId, memberId: dto.memberId, rule: dto.rule, windowKey: dto.windowKey } };
      const data = { status: dto.status, note: dto.note?.trim() || null, reviewedById: access.membershipId, reviewedByName: by, createdAt: new Date() };
      await tx.loyaltyFraudReview.upsert({ where: key, create: { accountId: access.accountId, businessId: dto.businessId, memberId: dto.memberId, rule: dto.rule, windowKey: dto.windowKey, ...data }, update: data });
      await audit(tx, access, { action: 'loyalty.flag_reviewed', entityType: 'LOYALTY_MEMBER', entityId: dto.memberId, meta: { code: member.code, rule: dto.rule, windowKey: dto.windowKey, status: dto.status } });
      return { saved: true };
    });
  }

  @Get('adjust-requests')
  requests(@CurrentAccess() access: Access, @Query() q: RequestsQueryDto) {
    return this.run(access, q.businessId, async (tx) => {
      const status = q.status ?? 'PENDING';
      const rows = await tx.loyaltyAdjustRequest.findMany({
        where: { businessId: q.businessId, ...(status === 'ALL' ? {} : { status }) },
        include: { member: { select: { name: true, code: true, balance: true } } },
        orderBy: { createdAt: 'desc' }, take: 200,
      });
      const own = await branchBalances(tx, q.businessId, [...new Set(rows.map((r) => r.memberId))]);
      const ownOf = (r: { memberId: string; programBranchId: string | null }) => own.get(r.memberId)?.find((b) => b.branchId === r.programBranchId);
      return {
        items: rows.map((r) => ({
          id: r.id, memberId: r.memberId, memberName: r.member.name, memberCode: r.member.code, balance: r.programBranchId ? (ownOf(r)?.balance ?? 0) : r.member.balance, programBranchId: r.programBranchId, programBranchName: ownOf(r)?.branchName ?? null,
          points: r.points, note: r.note, status: r.status, requestedByName: r.requestedByName, createdAt: r.createdAt,
          decidedByName: r.decidedByName, decidedAt: r.decidedAt, decisionNote: r.decisionNote,
          mine: r.requestedById === access.membershipId, sourceTransactionId: r.sourceTransactionId,
        })),
      };
    });
  }

  /**
   * u-sadakat-qr 18: hareket satırından düzeltme talebi. Tutar eşiğinden
   * bağımsız olarak her zaman dört göz onayına gider (talep eden onaylayamaz).
   * Düzeltme hareketin tersi yönündedir ve hareketten büyük olamaz; aynı
   * hareket için bekleyen ya da onaylanmış ikinci talep açılamaz (veritabanı
   * tekil dizini de bunu zorlar).
   */
  @Post('transactions/:id/correction')
  correction(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CorrectionDto) {
    const note = dto.note.trim();
    if (note.length < 3) throw new BadRequestException('Düzeltme nedenini yazın.');
    return this.run(access, dto.businessId, async (tx) => {
      await holdProgram(tx, access.accountId, dto.businessId);
      const t = await tx.loyaltyTransaction.findFirst({ where: { id, businessId: dto.businessId }, include: { member: { select: { id: true, code: true, balance: true, deletedAt: true } } } });
      if (!t || t.member.deletedAt) throw new NotFoundException('Hareket bulunamadı.');
      if (t.reversedAt) throw new ConflictException('Bu hareket iadeyle zaten geri alınmış.');
      if (!t.points) throw new BadRequestException('Puanı olmayan hareket düzeltilemez.');
      if (!dto.points || Math.sign(dto.points) === Math.sign(t.points) || Math.abs(dto.points) > Math.abs(t.points)) {
        throw new BadRequestException(tmsg('Düzeltme hareketin tersi yönünde ve en çok {points} olmalı.', { points: Math.abs(t.points) }));
      }
      await tx.$queryRawUnsafe('SELECT id FROM loyalty_members WHERE account_id=$1::uuid AND id=$2::uuid FOR UPDATE', access.accountId, t.memberId);
      if (await tx.loyaltyAdjustRequest.count({ where: { sourceTransactionId: id, status: { in: ['PENDING', 'APPROVED'] } } })) throw new ConflictException('Bu hareket için açılmış bir düzeltme var.');
      if (await tx.loyaltyAdjustRequest.count({ where: { memberId: t.memberId, status: 'PENDING' } })) throw new ConflictException('Bu üyenin onay bekleyen bir düzeltmesi var.');
      const { balance } = await pooled(tx, await tx.loyaltyMember.findUniqueOrThrow({ where: { id: t.memberId } }), t.programBranchId);
      if (balance + dto.points < 0) throw new BadRequestException('Düzeltme bakiyeyi eksiye düşürür.');
      const by = await actorName(tx, access);
      const { timezone } = await tx.business.findUniqueOrThrow({ where: { id: dto.businessId }, select: { timezone: true } });
      const when = localClock(t.createdAt, timezone).day;
      const request = await tx.loyaltyAdjustRequest.create({
        data: { accountId: access.accountId, businessId: dto.businessId, memberId: t.memberId, points: dto.points, note: `${note} · Hareket ${when}`.slice(0, 300), requestedById: access.membershipId, requestedByName: by, sourceTransactionId: id, programBranchId: t.programBranchId },
      });
      await audit(tx, access, { action: 'loyalty.adjust_requested', entityType: 'LOYALTY_MEMBER', entityId: t.memberId, meta: { code: t.member.code, points: dto.points, requestId: request.id, sourceTransactionId: id, sourceKind: t.kind } });
      return { id: request.id, status: request.status, points: request.points };
    });
  }

  private async pending(tx: Tx, businessId: string, id: string) {
    await tx.$queryRawUnsafe('SELECT id FROM loyalty_adjust_requests WHERE id=$1::uuid FOR UPDATE', id);
    const r = await tx.loyaltyAdjustRequest.findFirst({ where: { id, businessId } });
    if (!r) throw new NotFoundException('Düzeltme talebi bulunamadı.');
    if (r.status !== 'PENDING') throw new ConflictException('Bu talep zaten karara bağlandı.');
    return r;
  }

  @Post('adjust-requests/:id/approve')
  approve(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: DecideDto) {
    return this.run(access, dto.businessId, async (tx) => {
      await holdProgram(tx, access.accountId, dto.businessId);
      const r = await this.pending(tx, dto.businessId, id);
      if (r.requestedById && r.requestedById === access.membershipId) throw new ForbiddenException('Kendi düzeltme talebinizi onaylayamazsınız; başka bir yönetici onaylamalı.');
      await tx.$queryRawUnsafe('SELECT id FROM loyalty_members WHERE account_id=$1::uuid AND id=$2::uuid FOR UPDATE', access.accountId, r.memberId);
      const row = await tx.loyaltyMember.findFirst({ where: { id: r.memberId, deletedAt: null } });
      if (!row) throw new NotFoundException('Üye bulunamadı.');
      const m = await pooled(tx, row, r.programBranchId);
      if (m.balance + r.points < 0) throw new ConflictException('Onaylanırsa bakiye eksiye düşer; talebi reddedin.');
      const by = await actorName(tx, access);
      const t = await applyTx(tx, m, { kind: 'ADJUST', points: r.points, note: `${r.note} · Onaylayan: ${by}`.slice(0, 300), createdById: r.requestedById, createdByName: r.requestedByName });
      await tx.loyaltyAdjustRequest.update({ where: { id }, data: { status: 'APPROVED', decidedById: access.membershipId, decidedByName: by, decidedAt: new Date(), decisionNote: dto.note?.trim() || null, transactionId: t.id } });
      await audit(tx, access, { action: 'loyalty.adjust_approved', entityType: 'LOYALTY_MEMBER', entityId: m.id, meta: { code: m.code, points: r.points, requestId: id, requestedBy: r.requestedByName } });
      return { status: 'APPROVED', balance: m.balance + r.points };
    });
  }

  @Post('adjust-requests/:id/reject')
  reject(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: DecideDto) {
    return this.run(access, dto.businessId, async (tx) => {
      const r = await this.pending(tx, dto.businessId, id);
      // Talep eden yalnız geri çekebilir; reddetmek başka yöneticinin işi.
      const own = !!r.requestedById && r.requestedById === access.membershipId;
      const by = await actorName(tx, access);
      const status = own ? 'CANCELLED' : 'REJECTED';
      await tx.loyaltyAdjustRequest.update({ where: { id }, data: { status, decidedById: access.membershipId, decidedByName: by, decidedAt: new Date(), decisionNote: dto.note?.trim() || null } });
      await audit(tx, access, { action: 'loyalty.adjust_rejected', entityType: 'LOYALTY_MEMBER', entityId: r.memberId, meta: { points: r.points, requestId: id, status } });
      return { status };
    });
  }

  private async freezeTo(access: Access, id: string, dto: LoyaltyBusinessQueryDto, reason: string | null) {
    return this.run(access, dto.businessId, async (tx) => {
      const m = await tx.loyaltyMember.findFirst({ where: { id, businessId: dto.businessId, deletedAt: null }, select: { id: true, code: true, frozenAt: true } });
      if (!m) throw new NotFoundException('Üye bulunamadı.');
      if (!!m.frozenAt === !!reason) throw new ConflictException(reason ? 'Hesap zaten dondurulmuş.' : 'Hesap dondurulmuş değil.');
      const by = await actorName(tx, access);
      await tx.loyaltyMember.update({ where: { id }, data: reason ? { frozenAt: new Date(), frozenReason: reason, frozenByName: by } : { frozenAt: null, frozenReason: null, frozenByName: null } });
      await audit(tx, access, { action: 'loyalty.member_frozen', entityType: 'LOYALTY_MEMBER', entityId: id, meta: { code: m.code, frozen: !!reason, reason } });
      return { frozen: !!reason };
    });
  }

  @Post('members/:id/freeze')
  freeze(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: FreezeDto) {
    const reason = dto.reason.trim();
    if (reason.length < 3) throw new BadRequestException('Dondurma nedenini yazın.');
    return this.freezeTo(access, id, dto, reason);
  }

  @Post('members/:id/unfreeze')
  unfreeze(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: LoyaltyBusinessQueryDto) {
    return this.freezeTo(access, id, dto, null);
  }

  /** Kartını göstermeyi unutan müşteri puanını dijital fişinden alabilsin mi. */
  @Put('receipt-claim')
  receiptClaim(@CurrentAccess() access: Access, @Body() dto: ReceiptClaimSettingDto) {
    if (!access.coversBusiness('LOYALTY_MANAGE', dto.businessId)) throw new ForbiddenException('İşletmenin sadakat yetkisi gerekli.');
    return this.run(access, dto.businessId, async (tx) => {
      const program = await tx.loyaltyProgram.findUnique({ where: { businessId: dto.businessId } });
      if (!program) throw new NotFoundException('Önce sadakat programını kurun.');
      await tx.loyaltyProgram.update({ where: { businessId: dto.businessId }, data: { receiptClaim: dto.receiptClaim } });
      await audit(tx, access, { action: 'loyalty.controls_saved', entityType: 'LOYALTY_PROGRAM', entityId: program.id, meta: { receiptClaim: dto.receiptClaim } });
      return { saved: true };
    });
  }

  @Put('settings')
  settings(@CurrentAccess() access: Access, @Body() dto: ControlsDto) {
    if (!access.coversBusiness('LOYALTY_MANAGE', dto.businessId)) throw new ForbiddenException('İşletmenin sadakat yetkisi gerekli.');
    return this.run(access, dto.businessId, async (tx) => {
      const program = await tx.loyaltyProgram.findUnique({ where: { businessId: dto.businessId } });
      if (!program) throw new NotFoundException('Önce sadakat programını kurun.');
      await tx.loyaltyProgram.update({ where: { businessId: dto.businessId }, data: { adjustApprovalLimit: dto.adjustApprovalLimit } });
      await audit(tx, access, { action: 'loyalty.controls_saved', entityType: 'LOYALTY_PROGRAM', entityId: program.id, meta: { adjustApprovalLimit: dto.adjustApprovalLimit } });
      return { saved: true };
    });
  }

  /**
   * Kurulumu sıfırlar: program kapanır, kasa kuralları (ürün listeleri, kart
   * görünümü) silinir, bütün ödeme yöntemleri yeniden sadakate açılır. Üyeler
   * ve bakiyeleri korunur; program türü değiştirilmek istenirse bakiyeli üye
   * kuralı kaydetmede yine geçerlidir.
   */
  @Post('reset')
  reset(@CurrentAccess() access: Access, @Body() { businessId }: LoyaltyBusinessQueryDto) {
    if (!access.coversBusiness('POS_MANAGE', businessId)) throw new ForbiddenException('Satış ekranı yönetme yetkisi gerekli.');
    return this.run(access, businessId, async (tx) => {
      await lockRules(tx, access.accountId, businessId);
      const program = await tx.loyaltyProgram.findUnique({ where: { businessId } });
      const who = { accountId: access.accountId, businessId, membershipId: access.membershipId, name: await actorName(tx, access) };
      if (program) await tx.loyaltyProgram.update({ where: { businessId }, data: { active: false, updatedById: access.membershipId, updatedByName: who.name } });
      // Program yeniden açılınca eski kademe oranı kendiliğinden geri gelmez.
      const owns = await tx.loyaltyBranchProgram.findMany({ where: { businessId, endedAt: null }, select: { branchId: true } });
      for (const branchId of [null, ...owns.map((o) => o.branchId)]) await pauseTiers(tx, who, branchId);
      await tx.loyaltyBranchProgram.updateMany({ where: { businessId, endedAt: null }, data: { active: false } });
      await tx.posOpsPolicy.updateMany({ where: { businessId }, data: { loyaltyRules: Prisma.DbNull, qrTopUp: false } });
      await saveScope(tx, who, { earnScope: null, rewardScope: null });
      const methods = await tx.posPaymentMethod.updateMany({ where: { businessId, archivedAt: null, kind: { not: 'LOYALTY' }, loyaltyAllowed: false }, data: { loyaltyAllowed: true } });
      const kept = await tx.loyaltyMember.count({ where: { businessId, deletedAt: null } });
      await audit(tx, access, { action: 'loyalty.setup_reset', entityType: 'LOYALTY_PROGRAM', entityId: program?.id ?? businessId, meta: { methodsReopened: methods.count, membersKept: kept } });
      return { reset: true, membersKept: kept };
    });
  }

  /** Üyeye e-posta doğrulama bağlantısı gönderir (gerçek gönderim sistemin posta sürücüsüyle). */
  @Post('verify-email')
  async sendVerification(@CurrentAccess() access: Access, @Body() dto: VerifyDto) {
    const prepared = await this.run(access, dto.businessId, (tx) => prepareVerification(tx, access, dto.businessId, dto.memberId));
    if (prepared.status !== 'send') return { sent: false, ...prepared };
    try {
      await this.mail.send(verificationMail(prepared));
    } catch {
      this.logger.warn('Sadakat e-posta doğrulama iletisi gönderilemedi.');
      return { sent: false, status: 'failed' };
    }
    return { sent: true, status: 'sent' };
  }
}

/** Üyenin e-postadaki bağlantıyla adresini doğruladığı herkese açık uç. */
@Controller('pos/loyalty-email')
@Public()
@RateLimit({ name: 'sadakat-eposta', limit: 20, windowSec: 60, by: ['ip'] })
export class LoyaltyEmailController {
  constructor(private readonly db: PrismaService) {}

  @Post('verify')
  verify(@Body() dto: EmailVerifyDto) {
    const { accountId, memberId, digest } = readEmailToken(dto.token);
    return this.db.run({ accountId }, async (tx) => {
      const member = await tx.loyaltyMember.findFirst({ where: { id: memberId, deletedAt: null }, select: { id: true, code: true, businessId: true, posWallet: true } });
      const wallet = member?.posWallet;
      // Adres sonradan değiştiyse eski bağlantı yeni adresi doğrulamaz.
      if (!member || !wallet?.email || emailDigest(wallet.email) !== digest) throw new ForbiddenException('Doğrulama bağlantısı geçersiz ya da süresi dolmuş.');
      const business = await tx.business.findUnique({ where: { id: member.businessId }, select: { name: true } });
      if (!wallet.verifiedAt) {
        await tx.posMemberWallet.update({ where: { accountId_memberId: { accountId, memberId } }, data: { verifiedAt: new Date() } });
        await audit(tx, { accountId, userId: null }, { action: 'loyalty.email_verified', entityType: 'LOYALTY_MEMBER', entityId: memberId, meta: { code: member.code } });
      }
      const verifyEmail = await verifyEmailRequired(tx, member.businessId);
      return { verified: true, business: business?.name ?? '', campaign: campaignReady({ ...wallet, verifiedAt: wallet.verifiedAt ?? new Date() }, verifyEmail) };
    });
  }
}
